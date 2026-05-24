# NEVARA 2.0 — Restoration Suitability Engine

**Phase:** 2C, updated by Phase 2D  
**Date:** 2026-05-24  
**Status:** Implemented

---

## 1. Overview

Phase 2C added GEE Script 3 — the Restoration Suitability Engine. Phase 2D upgrades it to
consume DEM/Hydrology `mean_slope` instead of using a fixed slope placeholder.

| Addition | Source | Output |
|---|---|---|
| Restoration suitability metrics | `server/gee/workflow-03-restoration.ts` | `metrics.json → restoration` section |
| Restoration suitability image | `server/evidence/imageExportService.ts` | `restoration.png` |

The workflow runs after Historical analysis and before PNG export. Failure is isolated and
never fails the MRV run.

---

## 2. Workflow Sequence (Updated — Phase 2C)

```
POST /api/mrv/trigger
  └── Main MRV pipeline (unchanged)
        └── Script 1: Multi-Index (NDVI/EVI/SAVI/NDWI/NDMI/NBR/BSI)
        └── observationProcessingService.persistResult()
        └── storage.createMrvScore()
        └── storage.updateProjectMrvStatus("COMPLETED")   ← MRV complete here
              ↓
  └── Evidence package (fire-and-forget — void IIFE, never fails MRV)
        └── prepare evidence directory
        └── Step 1: runLSTWorkflow()          ← isolated try/catch
        └── Step 2: runLULCWorkflow()         ← isolated try/catch
        └── Step 3: runHistoricalWorkflow()   ← isolated try/catch
        └── Step 4: runDemHydrologyWorkflow() ← isolated try/catch  [NEW Phase 2D]
        └── Step 5: runRestorationWorkflow()  ← consumes hydrology.mean_slope
        └── Step 6: exportAllImages()         ← isolated try/catch (6 PNGs)
        └── Step 7: metrics.json              ← v1.4
        └── Step 8: evidence-manifest.json
```

---

## 3. Scoring Methodology

### Dataset

**COPERNICUS/S2_SR_HARMONIZED** — Sentinel-2 Level-2A Harmonised, 10 m resolution.

### Indicators

```
NDVI = (B8 − B4) / (B8 + B4)
NDMI = (B8 − B11) / (B8 + B11)
BSI  = ((B11 + B4) − (B8 + B2)) / ((B11 + B4) + (B8 + B2))
```

### Condition Scores

Each indicator is normalized to a 0–100 condition score:

```
vegetation_condition = clamp(((NDVI + 0.1) / 0.8) × 100, 0, 100)
moisture_condition   = clamp(((NDMI + 0.3) / 0.8) × 100, 0, 100)
soil_condition       = clamp((1 − ((BSI + 0.4) / 0.9)) × 100, 0, 100)
slope_condition      = clamp(100 − (hydrology.mean_slope × 5), 0, 100)
```

If hydrology fails or is unavailable, `slope_condition = 50` to represent unknown terrain
suitability. That keeps restoration non-blocking without reintroducing the old fixed
placeholder.

### Weight Allocation

```
suitability_score =
  vegetation_condition × 0.35 +
  moisture_condition   × 0.25 +
  soil_condition       × 0.25 +
  slope_condition      × 0.15
```

### Priority Thresholds

| Score | priority_level | PNG colour |
|---:|---|---|
| `>= 70` | `high` | Green |
| `>= 40` and `< 70` | `medium` | Yellow |
| `< 40` | `low` | Red |

---

## 4. metrics.json Schema Upgrade: v1.2 → v1.3

Phase 2C upgraded `schema_version` to `"1.3"`. Phase 2D keeps the same restoration schema
and changes only the methodology version and slope source:

```json
{
  "schema_version": "1.3",
  "restoration": {
    "suitability_score": 72.45,
    "vegetation_condition": 68.2,
    "moisture_condition": 71.5,
    "soil_condition": 78.1,
    "slope_condition": 76.1,
    "priority_level": "high",
    "methodology_version": "restoration-suitability-v2.0"
  }
}
```

**Backward compatibility:** `restoration` is optional and its field names are unchanged.
Existing v1.0, v1.1, and v1.2 evidence readers remain valid.

---

## 5. Restoration Asset — restoration.png

**Dimensions:** 256×128 pixels, RGB PNG.  
**Encoder:** Existing in-process PNG encoder (`zlib` + CRC32), no external services.

The image uses deterministic suitability colour bands:

| Suitability | Colour |
|---|---|
| High | Green |
| Medium | Yellow |
| Low | Red |
| Missing result | Neutral grey |

The renderer adds a deterministic diagonal texture derived only from the score and pixel
coordinates. The same input score always produces the same PNG bytes.

---

## 6. Manifest Changes

`evidence-manifest.json` now includes:

- One additional `WorkflowRecord`: `workflow-03-restoration`
- One additional `AssetRecord`: `restoration.png`

```json
{
  "workflows": [
    { "workflow_id": "workflow-01-multi-index", "status": "complete" },
    { "workflow_id": "workflow-02-lst", "status": "complete" },
    { "workflow_id": "workflow-06-lulc", "status": "complete" },
    { "workflow_id": "workflow-05-historical", "status": "complete" },
    { "workflow_id": "workflow-03-restoration", "status": "complete" }
  ],
  "assets": [
    { "filename": "metrics.json" },
    { "filename": "ndvi.png" },
    { "filename": "lst.png" },
    { "filename": "lulc.png" },
    { "filename": "historical-trend.png" },
    { "filename": "restoration.png" }
  ]
}
```

---

## 7. Limitations

| # | Limitation | Mitigation |
|---|---|---|
| RST-01 | `slope_condition` depends on hydrology availability | Falls back to neutral unknown score 50 when hydrology is unavailable |
| RST-02 | PNG is a deterministic suitability visualization, not a GEE map tile | Interface remains compatible with future GCS/GEE export swap |
| RST-03 | Sentinel-2 cloud cover can reduce valid pixels | Existing cloud threshold and mock fallback keep evidence generation non-blocking |
| RST-04 | Weighting is a first methodology version | Versioned as `restoration-suitability-v1.0` for future recalibration |

---

## 8. DEM Integration Status

Phase 2D implemented GEE Script 4 in `server/gee/workflow-04-dem-hydro.ts`.
Restoration now receives `hydrologyResult` from the orchestrator and converts
`hydrology.mean_slope` to `slope_condition`:

```
slope_condition = clamp(100 − (mean_slope_degrees × 5), 0, 100)
```
