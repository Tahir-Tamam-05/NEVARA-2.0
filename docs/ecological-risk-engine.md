# NEVARA 2.0 — Ecological Risk & Priority Engine

**Phase:** 2E  
**Date:** 2026-05-24  
**Status:** Implemented

---

## 1. Overview

Phase 2E adds a unified ecological risk layer that combines all implemented evidence
workflow outputs into one risk assessment for every MRV run.

| Addition | Source | Output |
|---|---|---|
| Risk metrics | `server/intelligence/workflow-risk-engine.ts` | `metrics.json → risk` section |
| Risk visualization | `server/evidence/imageExportService.ts` | `risk.png` |

The Risk Engine is deterministic and in-process. It does not call AI, GEE, GCS, or any
external service. Failure is isolated and never fails MRV.

---

## 2. Workflow Sequence (Updated — Phase 2E)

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
        └── Step 1: LST
        └── Step 2: LULC
        └── Step 3: Historical
        └── Step 4: DEM/Hydrology
        └── Step 5: Restoration
        └── Step 6: Risk Engine                 [NEW Phase 2E]
        └── Step 7: PNG exports                 (7 PNGs)
        └── Step 8: metrics.json                v1.5
        └── Step 9: evidence-manifest.json
```

---

## 3. Inputs

The engine combines:

| Input | Source |
|---|---|
| NDVI | Main multi-index GEE result |
| EVI | Main multi-index GEE result |
| SAVI | Main multi-index GEE result |
| NDMI | Main multi-index GEE result |
| BSI | Main multi-index GEE result |
| LST | `workflow-02-lst.ts` |
| LULC | `workflow-06-lulc.ts` |
| Historical trend | `workflow-05-historical.ts` |
| Hydrology metrics | `workflow-04-dem-hydro.ts` |
| Restoration suitability | `workflow-03-restoration.ts` |

Missing inputs are scored as neutral risk `50`, preserving backward compatibility and
non-blocking evidence generation.

---

## 4. Component Risk Formulas

All component risks are normalized to `0–100`, where higher means worse risk.

### Vegetation Risk

```
ndvi_risk = inverse(NDVI, 0.1, 0.7)
evi_risk  = inverse(EVI,  0.05, 0.55)
savi_risk = inverse(SAVI, 0.1, 0.65)
lulc_vegetation_risk = 100 − vegetation_pct

vegetation_risk =
  ndvi_risk × 0.40 +
  evi_risk  × 0.25 +
  savi_risk × 0.20 +
  lulc_vegetation_risk × 0.15
```

### Moisture Risk

```
ndmi_risk = inverse(NDMI, -0.2, 0.45)
water_risk = clamp(80 − water_pct × 2, 0, 100)

moisture_risk = ndmi_risk × 0.75 + water_risk × 0.25
```

### Thermal Risk

```
thermal_risk = positive(LST_mean, 25°C, 45°C)
```

### Soil Risk

```
bsi_risk = positive(BSI, -0.2, 0.45)
barren_risk = clamp(barren_pct × 2, 0, 100)

soil_risk = bsi_risk × 0.70 + barren_risk × 0.30
```

### Hydrology Risk

```
hydrology_risk = hydrology.hydro_stress_score
```

### Trend Risk

```
declining trend: trend_risk = clamp(55 + trend_strength × 2000, 55, 100)
improving trend: trend_risk = clamp(45 − trend_strength × 1500, 0, 45)
stable trend:    trend_risk = 45
```

---

## 5. Weighted Aggregation

```
restoration_risk = 100 − restoration.suitability_score

overall_risk_score =
  vegetation_risk  × 0.22 +
  moisture_risk    × 0.16 +
  thermal_risk     × 0.14 +
  soil_risk        × 0.16 +
  hydrology_risk   × 0.14 +
  trend_risk       × 0.12 +
  restoration_risk × 0.06
```

Weights emphasize degradation signals while retaining hydrology, thermal, historical, and
restoration-priority context.

---

## 6. Recommendation Classification

### Restoration Priority

Computed from `restoration_risk = 100 − suitability_score`.

| restoration_risk | restoration_priority |
|---:|---|
| `>= 70` | `high` |
| `>= 40` and `< 70` | `moderate` |
| `< 40` | `low` |

### Intervention Urgency

Computed from `overall_risk_score`.

| overall_risk_score | intervention_urgency |
|---:|---|
| `>= 70` | `urgent` |
| `>= 40` and `< 70` | `elevated` |
| `< 40` | `routine` |

### Monitoring Priority

Computed from overall and trend risk:

| Condition | monitoring_priority |
|---|---|
| `overall_risk_score >= 70` or `trend_risk >= 70` | `intensive` |
| `overall_risk_score >= 40` or `trend_risk >= 55` | `increased` |
| otherwise | `standard` |

---

## 7. Confidence Calculation

Confidence is based on data completeness minus fallback penalties:

```
data_completeness =
  available_inputs / total_inputs

fallback_penalty =
  5 points × number_of_fallback_workflows

confidence_score =
  clamp(data_completeness × 100 − fallback_penalty, 0, 100)
```

Inputs counted:

```
NDVI, EVI, SAVI, NDMI, BSI, LST, LULC, Historical, Hydrology, Restoration
```

Fallback workflows counted:

```
main GEE result, LST, LULC, Historical, Hydrology, Restoration
```

---

## 8. metrics.json Schema Upgrade: v1.4 → v1.5

`schema_version` is upgraded to `"1.5"`. One optional section is added:

```json
{
  "schema_version": "1.5",
  "risk": {
    "overall_risk_score": 42.8,
    "vegetation_risk": 35.2,
    "moisture_risk": 48.1,
    "thermal_risk": 55.0,
    "soil_risk": 31.4,
    "hydrology_risk": 24.9,
    "trend_risk": 18.3,
    "restoration_priority": "moderate",
    "intervention_urgency": "elevated",
    "monitoring_priority": "increased",
    "confidence_score": 90,
    "methodology_version": "ecological-risk-v1.0"
  }
}
```

**Backward compatibility:** `risk` is optional. Existing v1.0 through v1.4 evidence readers
remain valid.

---

## 9. Risk Asset — risk.png

**Dimensions:** 256×128 pixels, RGB PNG.  
**Encoder:** Existing in-process PNG encoder (`zlib` + CRC32), no external services.

| Risk score | Colour |
|---:|---|
| `< 40` | Green |
| `>= 40` and `< 70` | Yellow |
| `>= 70` | Red |

The renderer adds deterministic texture derived only from score and pixel coordinates.

---

## 10. Limitations

| # | Limitation | Mitigation |
|---|---|---|
| RISK-01 | Risk weights are methodology v1.0 and should be calibrated with field outcomes | Versioned methodology supports future recalibration |
| RISK-02 | Missing inputs score neutral `50` | Confidence score exposes input completeness |
| RISK-03 | No AI recommendations are generated | Phase 2E intentionally produces classifications only |
| RISK-04 | `risk.png` is a deterministic summary visualization, not a spatial raster | Future GEE/GCS export can replace internals without caller changes |
| RISK-05 | Risk is project-level, not pixel-level | Future phase can compute spatial risk rasters |
