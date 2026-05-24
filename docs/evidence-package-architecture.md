# NEVARA 2.0 — Evidence Package Architecture

**Phase:** 1 (Evidence Package Foundation)  
**Date:** 2026-05-24  
**Status:** Implemented

---

## 1. Overview

Every MRV analysis run produces an immutable evidence package stored at:

```
evidence/{projectId}/{runId}/
  metrics.json
  evidence-manifest.json
```

The run-id is a timestamp-prefixed identifier that guarantees uniqueness and chronological ordering:

```
20260524T123456-a1b2c3d4
```

---

## 2. Directory Structure

```
/evidence/                               ← project root; created on first MRV trigger
  {projectId}/
    {runId}/
      metrics.json                       ← all GEE outputs + trust score for this run
      evidence-manifest.json             ← checksums, workflow list, execution metadata
    {runId2}/
      ...
```

---

## 3. Run Lifecycle

```
MRV trigger (POST /api/mrv/trigger)
  └── generateRunId()                    → "20260524T123456-a1b2c3d4"
  └── storage.createAnalysisRun()        → status: "created"  (non-blocking)
  └── enqueue job with runId
        ↓
processAnalysisJob()
  └── GEE analysis runs
  └── observationProcessingService persists to DB
  └── storage.createNdviMeasurement + createMrvScore
  └── storage.updateProjectMrvStatus("COMPLETED")
        ↓
  └── evidenceService.buildAndSavePackage()  (fire-and-forget, non-blocking)
        └── ensureEvidenceDir()
        └── writeJsonFile("metrics.json")
        └── writeJsonFile("evidence-manifest.json")
        └── storage.updateAnalysisRun(runId, { status: "complete", evidencePath })
```

**Rule:** Evidence build failure never fails the MRV run. The MRV pipeline completes regardless.

---

## 4. metrics.json Schema (v1.0)

```json
{
  "schema_version": "1.0",
  "run_id": "20260524T123456-a1b2c3d4",
  "project_id": "proj-abc",
  "generated_at": "2026-05-24T12:34:56.000Z",
  "boundary": {
    "area_ha": 42.5,
    "area_sqm": 425000,
    "perimeter_km": 3.2,
    "centroid_lat": 13.054,
    "centroid_lng": 77.648
  },
  "vegetation": {
    "ndvi_mean": 0.62,
    "ndvi_min": 0.10,
    "ndvi_max": 0.91,
    "evi_mean": 0.48,
    "savi_mean": 0.55,
    "ndwi_mean": 0.21,
    "ndmi_mean": 0.18,
    "nbr_mean": 0.39,
    "bsi_mean": -0.12
  },
  "trust": {
    "trust_score": 87,
    "confidence": "HIGH",
    "ecosystem_health_index": 84.5,
    "ndvi_delta_pct": 3.2,
    "baseline_ndvi": 0.60
  },
  "monitoring": {
    "cycle_type": "baseline",
    "cycle_id": "cycle-xyz",
    "triggered_by": "user:admin",
    "start_date": "2026-04-09",
    "end_date": "2026-05-24",
    "satellite_source": "Sentinel-2",
    "cloud_cover_pct": 15.0,
    "fallback_used": false,
    "observation_count": 7
  }
}
```

**Invariant:** All numeric values come exclusively from GEE outputs or DB records. No values are invented or estimated. Fields unavailable in Phase 1 are `null`.

---

## 5. evidence-manifest.json Schema (v1.0)

```json
{
  "schema_version": "1.0",
  "run_id": "20260524T123456-a1b2c3d4",
  "project_id": "proj-abc",
  "created_at": "2026-05-24T12:34:50.000Z",
  "completed_at": "2026-05-24T12:35:01.000Z",
  "status": "complete",
  "evidence_path": "/app/evidence/proj-abc/20260524T123456-a1b2c3d4",
  "execution_duration_ms": 11000,
  "workflows": [
    {
      "workflow_id": "workflow-01-multi-index",
      "name": "Multi-Index Spectral Analysis (NDVI/EVI/SAVI/NDWI/NDMI/NBR/BSI)",
      "status": "complete",
      "duration_ms": 11000,
      "outputs": ["metrics.json"]
    }
  ],
  "assets": [
    {
      "filename": "metrics.json",
      "path": "/app/evidence/proj-abc/.../metrics.json",
      "size_bytes": 842,
      "checksum_sha256": "e3b0c44...",
      "generated_at": "2026-05-24T12:35:01.000Z"
    }
  ],
  "gee_execution": {
    "fallback_used": false,
    "datasets": ["COPERNICUS/S2_SR_HARMONIZED"],
    "cloud_threshold_pct": 15.0,
    "observation_count": 7
  }
}
```

---

## 6. Database Table

```sql
CREATE TABLE public.analysis_runs (
  id            TEXT PRIMARY KEY,
  run_id        TEXT NOT NULL UNIQUE,
  project_id    TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'created'  -- created | running | complete | failed
                  CHECK (status IN ('created', 'running', 'complete', 'failed')),
  started_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at  TIMESTAMPTZ,
  evidence_path TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

Migration: `migrations/0010_evidence_package_foundation.sql`

---

## 7. API Endpoints

Both endpoints require `verifier` or `admin` role.

### GET /api/evidence/:projectId

Returns all analysis run metadata for a project.

```json
{
  "projectId": "proj-abc",
  "runCount": 2,
  "runs": [
    {
      "runId": "20260524T123456-a1b2c3d4",
      "status": "complete",
      "startedAt": "2026-05-24T12:34:50.000Z",
      "completedAt": "2026-05-24T12:35:01.000Z",
      "evidencePath": "/app/evidence/proj-abc/20260524T123456-a1b2c3d4"
    }
  ],
  "fsRunIds": ["20260524T123456-a1b2c3d4"]
}
```

### GET /api/evidence/:projectId/:runId

Returns full manifest + metrics for a specific run.

```json
{
  "run": { "runId": "...", "status": "complete", ... },
  "manifest": { ... },
  "metrics": { ... }
}
```

---

## 8. Extension Points (Future Phases)

| Phase | Addition |
|---|---|
| Phase 1+ | GEE Scripts 2–6 outputs appended to `metrics.json` (thermal, lulc, historical, dem, restoration sections) |
| Phase 1+ | PNG exports written to `evidence/{projectId}/{runId}/ndvi.png` etc. |
| Phase 2 | `pack_id` column on `analysis_runs`; workflow list driven by `pack.json` |
| Phase 3 | `observations.json` added by AI layer after metrics.json is complete |
| Phase 3 | Report generator reads from `evidence/` instead of live DB queries |
| Future | GCS upload replaces local disk; `evidence_path` stores `gs://` URI |

---

## 9. Key Files

| File | Role |
|---|---|
| `server/evidence/evidenceTypes.ts` | TypeScript types: MetricsJson, EvidenceManifest, AnalysisRunRecord |
| `server/evidence/evidenceStorage.ts` | FS primitives: mkdir, read/write JSON, checksum, fileSize |
| `server/evidence/evidenceService.ts` | Build metrics, build manifest, read/list evidence |
| `server/storage.ts` | IStorage + MemStorage + DbStorage for `analysis_runs` table |
| `shared/schema.ts` | Drizzle `analysisRuns` table definition |
| `server/mrv/types.ts` | `runId?: string` on `AnalysisJobPayload` |
| `server/mrv/monitoring-orchestrator.ts` | Generates runId on trigger; builds evidence package on complete |
| `server/routes.ts` | GET /api/evidence/:projectId and /:runId |
| `migrations/0010_evidence_package_foundation.sql` | DDL for analysis_runs table |
