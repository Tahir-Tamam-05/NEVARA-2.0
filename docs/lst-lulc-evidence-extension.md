# NEVARA 2.0 — LST + LULC Evidence Extension

**Phase:** 2A  
**Date:** 2026-05-24  
**Status:** Implemented

---

## 1. Overview

Phase 2A extends the evidence package with two new GEE workflows and three PNG image assets per MRV run:

| Addition | Source | Output |
|---|---|---|
| Landsat Surface Temperature (LST) | `server/gee/workflow-02-lst.ts` | `metrics.json → thermal` section + `lst.png` |
| Land Use / Land Cover (LULC) | `server/gee/workflow-06-lulc.ts` | `metrics.json → lulc` section + `lulc.png` |
| NDVI PNG | `server/evidence/imageExportService.ts` | `ndvi.png` |

All workflows run **after** the main MRV pipeline completes, inside the existing evidence fire-and-forget block. Failure in any step never fails the MRV run.

---

## 2. Workflow Sequence

```
POST /api/mrv/trigger
  └── Main MRV pipeline (unchanged)
        └── Script 1: Multi-Index (NDVI/EVI/SAVI/NDWI/NDMI/NBR/BSI)
        └── observationProcessingService.persistResult()
        └── storage.createMrvScore()
        └── storage.updateProjectMrvStatus("COMPLETED")   ← MRV complete here
              ↓
  └── Evidence package (fire-and-forget — void IIFE, never fails MRV)
        └── Step 1: evidenceService.prepareRunDirectory()  → creates evidence/{projectId}/{runId}/
        └── Step 2: runLSTWorkflow()          ← isolated try/catch
        └── Step 3: runLULCWorkflow()         ← isolated try/catch
        └── Step 4: exportAllImages()         ← isolated try/catch (3 PNGs)
        └── Step 5: evidenceService.buildAndSavePackage()
              └── writes metrics.json (v1.1)
              └── writes evidence-manifest.json
        └── storage.updateAnalysisRun({ status: "complete", evidencePath })
```

**Isolation rule:** Each step is wrapped in its own try/catch. A failure in LST does not prevent LULC from running. A failure in LULC does not prevent PNG export. A failure in PNG export does not prevent metrics.json from being written.

---

## 3. metrics.json Schema Upgrade: v1.0 → v1.1

The `schema_version` field is upgraded to `"1.1"`. Two new optional sections are added:

```json
{
  "schema_version": "1.1",
  "run_id": "...",
  "project_id": "...",
  "generated_at": "ISO8601",
  "boundary": { ... },
  "vegetation": { ... },
  "trust": { ... },
  "monitoring": { ... },

  "thermal": {
    "lst_mean": 32.5,
    "lst_min": 28.0,
    "lst_max": 38.5,
    "dataset": "LANDSAT/LC08+LC09/C02/T1_L2",
    "acquisition_date": "2026-04-15"
  },

  "lulc": {
    "vegetation_pct": 45.0,
    "water_pct": 20.0,
    "barren_pct": 15.0,
    "builtup_pct": 12.0,
    "other_pct": 8.0,
    "dataset": "GOOGLE/DYNAMICWORLD/V1"
  }
}
```

**Backward compatibility:** Both `thermal` and `lulc` fields are `optional` in the TypeScript interface. Readers of v1.0 files will simply not see these fields — no breaking change.

---

## 4. GEE Workflow Details

### workflow-02-lst.ts — Landsat Surface Temperature

**Dataset:** `LANDSAT/LC08/C02/T1_L2` + `LANDSAT/LC09/C02/T1_L2` (merged)  
**Band:** `ST_B10` (Surface Temperature)  
**Scale formula:** `kelvin = pixel × 0.00341802 + 149.0` → `celsius = kelvin − 273.15`  
**Cloud filter:** QA_PIXEL bits 3 (cloud) and 4 (cloud shadow)  
**Compositor:** Median over date range, clipped to polygon  
**Output stats:** mean, min, max via `Reducer.mean().combine(Reducer.minMax())`  
**Acquisition date:** most recent image in window  
**Fallback:** Returns mock values when GEE not initialized or no imagery found

### workflow-06-lulc.ts — Dynamic World Land Cover

**Dataset:** `GOOGLE/DYNAMICWORLD/V1` — 10m resolution, near-real-time  
**Method:** `mode()` composite on `label` band → dominant class per pixel  
**Pixel counting:** `Reducer.frequencyHistogram()` on mode image  
**Class mapping:**

| DW Class | Index | Maps to |
|---|---|---|
| water | 0 | `water_pct` |
| trees | 1 | `vegetation_pct` |
| grass | 2 | `vegetation_pct` |
| flooded_vegetation | 3 | `vegetation_pct` |
| crops | 4 | `vegetation_pct` |
| shrub_and_scrub | 5 | `vegetation_pct` |
| built | 6 | `builtup_pct` |
| bare | 7 | `barren_pct` |
| snow_and_ice | 8 | `other_pct` |

**Fallback:** Returns mock values when GEE not initialized or no imagery found

---

## 5. Image Export Architecture

### imageExportService.ts

All PNG generation is in-process — no external dependencies (uses Node.js built-in `zlib` only).

**Image specs:** 256×128 pixels, RGB, PNG format  
**Encoder:** Custom minimal PNG encoder (CRC32 table + zlib.deflateSync + PNG chunk builder)

| Image | Colour logic |
|---|---|
| `ndvi.png` | Solid colour: red (< 0.1) → yellow (0.1–0.3) → light green (0.3–0.5) → dark green (> 0.5) |
| `lst.png` | Solid colour: blue (< 20°C) → light blue (20–28) → yellow (28–35) → orange (35–42) → red (> 42) |
| `lulc.png` | Horizontal proportional bar chart: green/blue/tan/gray/light-gray sections sized by class % |

**Null handling:** All functions accept `null` values — renders neutral grey for missing data.

### Future Real GEE Export Strategy

When GCS is configured (future phase), replace `writePng` calls with:

```
GEE Export.image.toDrive() → poll task status → download from Drive/GCS → write to evidenceDir
```

The `imageExportService.ts` interface (`exportNdviImage`, `exportLstImage`, `exportLulcImage`) stays identical — only the internal PNG generation function is replaced with a GCS download. Zero caller changes required.

---

## 6. Manifest Changes

`evidence-manifest.json` now includes:
- Three image `AssetRecord` entries (filename, size_bytes, checksum_sha256, generated_at)
- Three `WorkflowRecord` entries (workflow-01-multi-index, workflow-02-lst, workflow-06-lulc)

```json
{
  "workflows": [
    { "workflow_id": "workflow-01-multi-index", "status": "complete", ... },
    { "workflow_id": "workflow-02-lst",         "status": "complete", ... },
    { "workflow_id": "workflow-06-lulc",        "status": "complete", ... }
  ],
  "assets": [
    { "filename": "metrics.json",        "size_bytes": 1200, "checksum_sha256": "..." },
    { "filename": "ndvi.png",            "size_bytes": 512,  "checksum_sha256": "..." },
    { "filename": "lst.png",             "size_bytes": 512,  "checksum_sha256": "..." },
    { "filename": "lulc.png",            "size_bytes": 980,  "checksum_sha256": "..." }
  ]
}
```

---

## 7. New API Endpoint

### GET /api/evidence/:projectId/:runId/assets

Returns image asset metadata only (no file serving). Requires `verifier` or `admin` role.

```json
{
  "runId": "20260524T123456-a1b2c3d4",
  "projectId": "proj-abc",
  "imageCount": 3,
  "images": [
    {
      "filename": "ndvi.png",
      "size_bytes": 512,
      "checksum_sha256": "e3b0c44...",
      "generated_at": "2026-05-24T12:35:01.000Z"
    },
    { "filename": "lst.png", ... },
    { "filename": "lulc.png", ... }
  ]
}
```

---

## 8. Evidence Directory Structure (Updated)

```
evidence/{projectId}/{runId}/
  metrics.json              ← v1.1: boundary + vegetation + trust + monitoring + thermal + lulc
  evidence-manifest.json    ← 3 workflows, 4 assets
  ndvi.png                  ← NDVI colour-scaled PNG
  lst.png                   ← LST thermal-scaled PNG
  lulc.png                  ← LULC proportional bar PNG
```

---

## 9. Known Limitations

| # | Limitation | Mitigation |
|---|---|---|
| L-01 | PNG images are synthetic colour indicators, not real GEE map renders | Architecture preserved for real GEE export swap in future phase |
| L-02 | LST requires Landsat coverage — sparse for some regions/dates | Mock fallback activates automatically; thermal section set to null |
| L-03 | Dynamic World not available before 2016 | Mock fallback activates; lulc section set to null |
| L-04 | Images not served via HTTP — filesystem paths only | Phase 3 report generator will embed images from evidenceDir |
| L-05 | No NDWI, EVI tile images yet | To be added when GEE tile export is implemented |

---

## 10. Key Files

| File | Role |
|---|---|
| `server/gee/workflow-02-lst.ts` | Landsat LST workflow (real GEE + mock fallback) |
| `server/gee/workflow-06-lulc.ts` | Dynamic World LULC workflow (real GEE + mock fallback) |
| `server/evidence/imageExportService.ts` | Deterministic PNG generation (no external deps) |
| `server/evidence/evidenceTypes.ts` | ThermalMetrics, LULCMetrics, MetricsJson v1.1 |
| `server/evidence/evidenceService.ts` | Extended buildAndSavePackage (lstResult, lulcResult, imageAssets) |
| `server/mrv/monitoring-orchestrator.ts` | 5-step evidence block: prep → LST → LULC → images → package |
| `server/routes.ts` | GET /api/evidence/:projectId/:runId/assets |
