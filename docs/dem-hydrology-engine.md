# NEVARA 2.0 — DEM & Hydrology Engine

**Phase:** 2D  
**Date:** 2026-05-24  
**Status:** Implemented

---

## 1. Overview

Phase 2D adds GEE Script 4 — the DEM & Hydrology Engine. It computes terrain-derived
elevation, slope, runoff-risk, water-retention, and hydrological-stress metrics for every
MRV run, then feeds mean slope into the Restoration Suitability Engine.

| Addition | Source | Output |
|---|---|---|
| DEM/Hydrology metrics | `server/gee/workflow-04-dem-hydro.ts` | `metrics.json → hydrology` section |
| Hydrology visualization | `server/evidence/imageExportService.ts` | `hydrology.png` |
| Restoration slope integration | `server/gee/workflow-03-restoration.ts` | `restoration.slope_condition` from `hydrology.mean_slope` |

All work runs after the main MRV pipeline completes, inside the evidence fire-and-forget
block. Hydrology failure never fails MRV.

---

## 2. Workflow Sequence (Updated — Phase 2D)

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
        └── Step 1: runLSTWorkflow()             ← isolated try/catch
        └── Step 2: runLULCWorkflow()            ← isolated try/catch
        └── Step 3: runHistoricalWorkflow()      ← isolated try/catch
        └── Step 4: runDemHydrologyWorkflow()    ← isolated try/catch  [NEW Phase 2D]
        └── Step 5: runRestorationWorkflow()     ← consumes hydrology.mean_slope
        └── Step 6: exportAllImages()            ← isolated try/catch (6 PNGs)
        └── Step 7: metrics.json                 ← v1.4
        └── Step 8: evidence-manifest.json
```

---

## 3. Dataset

**USGS/SRTMGL1_003** — SRTM 30 m global DEM.

The workflow uses:

```
elevation = SRTM elevation band
slope     = ee.Terrain.slope(elevation)
```

The project polygon is simplified to 100 m before reduction to match the existing evidence
workflow pattern and keep GEE calls bounded.

---

## 4. Terrain Metrics

The workflow reduces the terrain image over the project polygon:

```
mean_elevation = mean(elevation)
min_elevation  = min(elevation)
max_elevation  = max(elevation)
mean_slope     = mean(slope)
relief         = max_elevation − min_elevation
```

All elevation values are meters. Slope is degrees.

---

## 5. Slope Methodology

`mean_slope` is classified into slope classes:

| mean_slope | slope_class |
|---:|---|
| `< 2°` | `flat` |
| `>= 2°` and `< 5°` | `gentle` |
| `>= 5°` and `< 15°` | `moderate` |
| `>= 15°` | `steep` |

Restoration v2.0 converts slope to terrain suitability:

```
slope_condition = clamp(100 − (mean_slope × 5), 0, 100)
```

If hydrology is unavailable, restoration uses `slope_condition = 50` to represent unknown
terrain suitability. This preserves non-blocking evidence generation without reintroducing
the old fixed placeholder.

---

## 6. Runoff Methodology

Runoff risk is a deterministic terrain proxy based on mean slope and relief:

```
runoff_index = clamp((mean_slope × 4) + (relief × 0.05), 0, 100)
```

| runoff_index | runoff_risk |
|---:|---|
| `>= 60` | `high` |
| `>= 30` and `< 60` | `medium` |
| `< 30` | `low` |

This is not a hydrodynamic model. It is a terrain-driven evidence indicator suitable for
ranking restoration risk until precipitation, soils, and drainage-network data are added.

---

## 7. Hydrological Indicators

```
water_retention_score = clamp(100 − runoff_index, 0, 100)
hydro_stress_score    = runoff_index
```

Interpretation:

| Indicator | Meaning |
|---|---|
| `water_retention_score` | Higher is better; flatter, lower-relief terrain is more retention-friendly |
| `hydro_stress_score` | Higher is worse; steeper, higher-relief terrain has greater runoff stress |
| `runoff_risk` | Categorical summary of `hydro_stress_score` |

---

## 8. metrics.json Schema Upgrade: v1.3 → v1.4

`schema_version` is upgraded to `"1.4"`. One optional section is added:

```json
{
  "schema_version": "1.4",
  "hydrology": {
    "mean_elevation": 742.35,
    "min_elevation": 701.12,
    "max_elevation": 812.44,
    "mean_slope": 4.78,
    "slope_class": "gentle",
    "runoff_risk": "low",
    "water_retention_score": 75.12,
    "hydro_stress_score": 24.88,
    "dataset": "USGS/SRTMGL1_003",
    "methodology_version": "dem-hydrology-v1.0"
  }
}
```

**Backward compatibility:** `hydrology` is optional. Existing v1.0 through v1.3 evidence
readers remain valid.

---

## 9. Restoration Integration

Restoration Suitability now uses `hydrology.mean_slope`:

```
slope_condition = clamp(100 − (hydrology.mean_slope × 5), 0, 100)
```

The restoration methodology version is upgraded:

```
restoration-suitability-v1.0 → restoration-suitability-v2.0
```

The `restoration` schema is unchanged, so existing consumers do not need a field migration.
Only the meaning of `slope_condition` is improved from placeholder to terrain-derived.

---

## 10. Hydrology Asset — hydrology.png

**Dimensions:** 256×128 pixels, RGB PNG.  
**Encoder:** Existing in-process PNG encoder (`zlib` + CRC32), no external services.

The image is a deterministic elevation/slope visualization:

| Visual element | Source |
|---|---|
| Elevation gradient | `mean_elevation`, `min_elevation`, `max_elevation` |
| Ridge texture | `mean_slope` |
| Stress tint | `hydro_stress_score` |

The renderer is future-compatible with real GEE exports: callers only depend on
`exportHydrologyImage(evidenceDir, hydrologyResult)`.

---

## 11. Manifest Changes

`evidence-manifest.json` now includes:

- One additional `WorkflowRecord`: `workflow-04-dem-hydro`
- One additional `AssetRecord`: `hydrology.png`

```json
{
  "workflows": [
    { "workflow_id": "workflow-01-multi-index", "status": "complete" },
    { "workflow_id": "workflow-02-lst", "status": "complete" },
    { "workflow_id": "workflow-06-lulc", "status": "complete" },
    { "workflow_id": "workflow-05-historical", "status": "complete" },
    { "workflow_id": "workflow-04-dem-hydro", "status": "complete" },
    { "workflow_id": "workflow-03-restoration", "status": "complete" }
  ],
  "assets": [
    { "filename": "metrics.json" },
    { "filename": "ndvi.png" },
    { "filename": "lst.png" },
    { "filename": "lulc.png" },
    { "filename": "historical-trend.png" },
    { "filename": "hydrology.png" },
    { "filename": "restoration.png" }
  ]
}
```

---

## 12. Limitations

| # | Limitation | Mitigation |
|---|---|---|
| HYD-01 | SRTM is 30 m resolution and can smooth small terrain features | Future: support Copernicus DEM where available |
| HYD-02 | Runoff risk is a terrain proxy, not a hydrological simulation | Future: add rainfall, soils, flow accumulation, and drainage network inputs |
| HYD-03 | No watershed delineation yet | Future: add catchment and flow-direction analysis |
| HYD-04 | PNG is synthetic evidence visualization, not a GEE raster tile | Future GCS/GEE export can replace internal renderer without caller changes |
| HYD-05 | Hydrology fallback is deterministic mock terrain | Keeps MRV and evidence package non-blocking when GEE is unavailable |

---

## 13. Future Enhancements

Recommended next extensions:

1. Replace SRTM with Copernicus DEM where region coverage is better.
2. Add flow accumulation and drainage density.
3. Add watershed/catchment delineation.
4. Add rainfall intensity and soil infiltration layers.
5. Export real DEM/slope raster PNGs through the future GCS export path.
