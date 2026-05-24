# NEVARA 2.0 — Current Codebase Audit

**Audit Date:** 2026-05-24  
**Auditor:** Claude Code (AUDIT ONLY — no code modified)

---

## 1. EXISTING ARCHITECTURE

### Stack
| Layer | Technology |
|---|---|
| Frontend | React 18, Vite, Wouter (routing), TanStack Query, Tailwind CSS, Shadcn/ui |
| Backend | Express.js (TypeScript), ESM modules |
| Database | PostgreSQL via Drizzle ORM (Neon serverless adapter) |
| GEE | `@google/earthengine` v1.7.25 (Node.js SDK) |
| Auth | JWT (jsonwebtoken + bcrypt), in-memory lockout |
| Storage | Custom `ObjectStorageService` (PRIVATE_OBJECT_DIR env var) |
| Python MRV | FastAPI microservice in `mrv-service/` |
| Report | Puppeteer (PDF render) + jsPDF (legacy fallback) + Handlebars-style templates |
| Realtime | SSE (Server-Sent Events) |

### Directory Layout
```
/server/
  index.ts                  ← App bootstrap, GEE init, worker start
  routes.ts                 ← ALL routes registered here (2077 lines)
  auth.ts                   ← JWT middleware
  geeService.ts             ← GEE SDK wrapper (multi-index, tile URLs)
  storage.ts                ← DB access layer (memory + DB modes)
  db.ts                     ← Drizzle connection
  objectStorage.ts          ← File upload service
  auditLog.ts               ← Audit trail
  blockchain.ts             ← Proof hash utilities
  carbonCalculation.ts      ← CO2 calculation
  mrv/                      ← MRV orchestration layer (8 files)
  gis/                      ← GIS polygon parsing + enrichment (4 files)
  intelligence/             ← Analysis aggregation + intelligence hub (8 files)
  reports/                  ← Report generation (4 files)
  realtime/                 ← SSE manager
  scheduler/                ← Monitoring scheduler
  verifier/                 ← Verifier workflow service
  ecology/                  ← Ecological initialization
  observability/            ← Health, audit events, perf profiler

/client/
  src/pages/
    new-landing/            ← Landing, HowItWorks, WhyNevara, Roadmap, About
    login.tsx
    user-dashboard.tsx      ← Contributor portal
    operations-dashboard.tsx ← Ops/Verifier unified dashboard
    project-intelligence.tsx ← Intelligence Hub per-project
    mrv-report.tsx          ← MRV report viewer
    privacy.tsx, terms.tsx
  src/components/
    intelligence/           ← 10 intelligence UI components
    gis-land-map.tsx
    mrv-workflow.tsx
    project-submission-form.tsx
    navbar.tsx
  src/lib/
    auth-context.tsx
    intelligence-api.ts
    queryClient.ts

/shared/
  schema.ts                 ← Drizzle tables: users, projects, audit_logs, ndvi_measurements, mrv_scores, mrv_audit_log
  schema.foundation.ts      ← eco_monitoring schema: project_site_profiles, monitoring_cycles, environmental_observations

/mrv-service/               ← Python FastAPI microservice
  main.py, ndvi_pipeline.py, report_generator.py, scoring_engine.py
  templates/mrv_report.html
  reports/{project-id}/     ← Generated HTML + PDF reports

/migrations/
  0004_mrv_system.sql
  0005_foundation_postgis_and_project_geometry.sql
  0006_foundation_monitoring_and_observations.sql
  0007_verifier_reporting_foundation.sql
  0008_gee_reporting_phase.sql
  0009_field_validation_and_calibration_foundation.sql
```

---

## 2. EXISTING MRV FLOW

```
User triggers /api/mrv/trigger (POST)
  ↓
MonitoringOrchestratorService.triggerBaselineAnalysis()
  or .triggerScheduledMonitoring()
  ↓
AnalysisQueueService.enqueue() → in-memory or Bull queue
  ↓
processAnalysisJob(payload)
  ↓
GEEIntegrationService.runBaselineAnalysis()
  or .runScheduledMonitoringAnalysis()
  ↓
runMultiIndexPipeline() → geeService.getMultiIndexAnalysis()
  → Computes: NDVI, EVI, SAVI, NDWI, NDMI, NBR, BSI
  → Returns: zonal stats + tile URLs (NDVI only tile exposed)
  ↓
observationProcessingService.persistResult()
  → Saves to eco_monitoring.environmental_observations
  ↓
storage.createNdviMeasurement() → ndvi_measurements table
storage.createMrvScore() → mrv_scores table
  ↓
reportGeneratorService.generateReport() (auto, fire-and-forget)
  → Renders HTML from report-templates.ts
  → Puppeteer PDF (or jsPDF fallback)
  → Saves to mrv-service/reports/{projectId}/{reportId}.html/.pdf
  ↓
storage.updateProjectMrvStatus("COMPLETED")
SSE push to /api/sse/mrv-progress
```

**What GEE actually computes today:**
- NDVI, EVI, SAVI, NDWI, NDMI, NBR, BSI (Script 1 equivalent — multi-index)
- Tile URL for NDVI map overlay only
- No: LST (Script 2), Restoration (Script 3), DEM/Hydro (Script 4), Historical change (Script 5), LULC (Script 6), Boundary/area from GEE (Script 0)

---

## 3. EXISTING CONTRIBUTOR WORKFLOW

```
/dashboard → user-dashboard.tsx
  ↓
ProjectSubmissionForm → POST /api/projects
  - Polygon draw via Leaflet + leaflet-draw
  - GIS validation: parsePolygonFromLandBoundary → validatePolygonGeometry
  - Spatial metrics: gisEnrichmentService.computeMetrics() (turf.js, synchronous)
  - Carbon estimate: calculateCarbonSequestration()
  - DB insert → background: ecological init, GIS enrichment, audit log
  ↓
User sees project card with status badge:
  pending → needs_clarification → verified/rejected
  (mrvStatus separately: IDLE → RUNNING → COMPLETED/FAILED)
  ↓
User can view MRV report at /projects/:id/mrv-report
```

---

## 4. EXISTING OPERATIONS WORKFLOW

```
/operations → operations-dashboard.tsx
  ↓
Ops sees all projects (verifier/admin roles)
  - Review queue (pending projects)
  - Approve / Reject / Request Clarification
  - Assign verifier
  - Trigger MRV analysis → POST /api/mrv/trigger
  - View project card with MRV score badge
  ↓
/operations/project/:id → ProjectIntelligenceOverview
  - Intelligence tabs: Summary, Historical, Timeline, Satellite, Changes,
    Risk Score, Alerts, Field Evidence, Registry
  - Report Preview Panel → generate / view / download reports
  - MRV Live Progress (SSE)
  - GIS Map overlay (NDVI tile)
```

---

## 5. EXISTING INTELLIGENCE HUB FLOW

Route: `/operations/project/:id` → `project-intelligence.tsx`

API calls via `intelligence-api.ts`:
| Endpoint | Service |
|---|---|
| `/api/projects/:id/environmental-summary` | ProjectIntelligenceAggregationService |
| `/api/projects/:id/timeline` | ProjectIntelligenceAggregationService |
| `/api/projects/:id/monitoring-timeline` | MonitoringCycleRepository |
| `/api/projects/:id/satellite-artifacts` | ProjectIntelligenceAggregationService |
| `/api/projects/:id/changes` | EnvironmentalChangeFoundation |
| `/api/projects/:id/baseline-vs-current` | CachedIntelligence |
| `/api/projects/:id/trend-anomalies` | AnomalyDetectionFoundationService |
| `/api/projects/:id/restoration-risk-score` | ProjectIntelligenceAggregationService |
| `/api/projects/:id/monitoring-alerts` | CachedIntelligence |
| `/api/projects/:id/indicator-history` | HistoricalAnalysisService |
| `/api/projects/:id/seasonal-patterns` | ProjectIntelligenceAggregationService |
| `/api/projects/:id/notification-foundations` | CachedIntelligence |
| `/api/projects/:id/reports` | ReportFoundationService |

All intelligence endpoints: `requireAuth + requireRole("verifier", "admin")` with rate limiting (60 req/min).

---

## 6. EXISTING REPORT FLOW

```
POST /api/projects/:id/reports/generate
  → reportFoundationService.generateReport(projectId, reportType)
  → [alias] reportGeneratorService.generateReport()
    ↓
    Parallel fetch:
      - environmentalSummary
      - timeline
      - satelliteArtifacts
      - historicalAnalysis
      - calibrationProfile
      - fieldVsSatelliteComparison
    ↓
    renderBaselineReportHtml() or renderMonitoringReportHtml()
      → /server/reports/report-templates.ts (inline HTML strings)
    ↓
    renderHtmlToPdf() → /server/reports/pdf-renderer.ts (Puppeteer)
    ↓
    Saved to: mrv-service/reports/{projectId}/{reportId}.html/.pdf
    ↓
    Record stored in memoryStore (or eco_monitoring.report_metadata if DB mode)

GET /api/projects/:id/reports/latest-view → serves HTML inline
GET /api/projects/:id/reports/:reportId/view → serves specific HTML
GET /api/projects/:id/reports/:reportId/download → PDF or HTML fallback
GET /api/mrv/report/:projectId → legacy jsPDF endpoint (basic NDVI PDF)
```

**Report types currently supported:**
`BASELINE_ENVIRONMENTAL`, `MONITORING_PERIODIC`, `SEASONAL_COMPARISON`, `ANNUAL_SUMMARY`, `RESTORATION_PROGRESS`, `VERIFIER_ASSESSMENT`

**Report data today:**
- NDVI mean only (no NDWI, LST, restoration score, risk score, LULC in report payload)
- No GEE-exported images embedded (tile URLs only, not downloaded PNGs)
- No `metrics.json` or `observations.json` pattern — data fetched live at render time
- Template is TypeScript inline strings in `report-templates.ts`, not Handlebars/Mustache files

---

## 7. EXISTING GEE INTEGRATION POINTS

### Files
| File | Role |
|---|---|
| `server/geeService.ts` | GEE SDK init + `getMultiIndexAnalysis()` + legacy `getNDVI()` |
| `server/mrv/gee-multi-index-pipeline.ts` | Pipeline runner: builds observations from GEE output |
| `server/mrv/gee-integration-service.ts` | Orchestrator façade: runs baseline/scheduled, delta computation |
| `server/mrv/gee-integration-service.ts` | Calls Python MRV service via `GEE_SERVICE_URL` if configured |

### GEE Scripts Wired vs Blueprint
| Script | What it computes | Blueprint | Current status |
|---|---|---|---|
| 0 | Boundary + area | Not wired | **Area computed via turf.js (not GEE)** |
| 1 | NDVI, NDWI, EVI, SAVI, NBR, BSI | NDVI only wired (blueprint) | **All 7 indices wired** (multi-index pipeline) |
| 2 | LST (Landsat thermal) | Not wired | **Not wired** |
| 3 | Restoration suitability index | Not wired | **Not wired** |
| 4 | DEM, slope, hydrology | Not wired | **Not wired** |
| 5 | Historical NDVI change (2020→2025) | Not wired | **Not wired** |
| 6 | LULC classification | Not wired | **Not wired** |

**Note:** The platform already exceeds the blueprint's Script 1 scope — NDWI, EVI, SAVI, NBR, BSI are computed alongside NDVI in a single GEE pass. However Scripts 0, 2, 3, 4, 5, 6 remain unwired.

### GEE Auth
- Private key file: `server/gee-key.json.json` (also `gee-key.json.json` at root)
- Auth mode: `ee.data.authenticateViaPrivateKey(key, ...)`
- Falls back to mock mode if key is missing or contains `MOCK_KEY`

---

## 8. EXISTING STORAGE STRATEGY

| Asset type | Current storage |
|---|---|
| Generated reports (HTML + PDF) | `mrv-service/reports/{projectId}/{reportId}.{html,pdf}` — local disk |
| Field evidence / proof files | `ObjectStorageService` (PRIVATE_OBJECT_DIR env var → local or S3-compatible) |
| GEE tile URLs | Stored in `ndvi_measurements.rawGeeResponse` as JSON string |
| GEE raster images | NOT exported. Only tile map URLs returned by GEE API. |
| Evidence package (`metrics.json`) | Does NOT exist. No structured evidence directory. |
| `observations.json` | Does NOT exist. No AI layer present. |

**Blueprint gap:** No GCS bucket integration. No `evidence/{project-id}/{run-id}/` structure. No `metrics.json`. No `evidence-manifest.json`. Reports are generated from live DB queries, not from a stored evidence package.

---

## 9. EXISTING PROJECT LIFECYCLE STATES

### DB states (projectStatusEnum)
`pending` → `needs_clarification` → `verified` / `rejected`
Plus MRV-specific: `IDLE`, `RUNNING`, `COMPLETED`, `FAILED`, `CANCELLED`

### mrvStatus field (text column on projects table)
`NONE` → `IDLE` → `RUNNING` → `COMPLETED` / `FAILED` / `CANCELLED`

### Monitoring cycle status (eco_monitoring schema)
`pending` → `imagery_collection` → `analyzing` → `analysis_complete` → `under_review` → `verified` / `flagged` / `failed`

**Blueprint gap:** No `analysis-launched`, `evidence-ready`, `report-draft`, `delivered` states. The blueprint's 6-state lifecycle (`submitted → under-review → analysis-launched → evidence-ready → report-draft → delivered`) is not implemented.

---

## 10. DATABASE SCHEMA SUMMARY

### Public schema (Drizzle ORM)
- `users` — id, name, email, password, role, creditsPurchased, rewardPoints
- `projects` — full project record including landBoundary, polygon, mrvStatus, baselineCompletedAt
- `audit_logs` — immutable action log
- `warnings` — contributor warnings
- `ndvi_measurements` — per-cycle NDVI stats + rawGeeResponse (tile URL JSON)
- `mrv_scores` — trust score, baseline/current NDVI, deltas
- `mrv_audit_log` — chained hash audit trail

### eco_monitoring schema (SQL migrations)
- `project_site_profiles` — elevation, climate, soil, flood risk
- `monitoring_cycles` — cycle type, status, timestamps, cloud cover
- `environmental_observations` — per-observation type (17 types), zonal stats, asset paths
- `report_metadata` — report records (content hash, PDF rendered, versions)
- `report_versions` — immutable version history
- `dataset_attributions` — satellite dataset provenance per cycle
- `environmental_quality_scores` — composite A-F grade per cycle
- `verifier_assessment_records` — from migration 0007
- `field_evidence_records` — from migration 0009
- `ecological_review_notes` — from migration 0009
- `verifier_override_logs` — from migration 0009
- `ecological_calibration_profiles` — from migration 0009
