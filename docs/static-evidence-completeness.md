# NEVARA 2.0 — Boundary Overview & Static Evidence Completeness

**Phase:** 2F  
**Date:** 2026-05-24  
**Status:** Implemented

---

## 1. Overview

Phase 2F closes the static evidence image gap before GCS or report consumption work. It
adds deterministic local PNG exports for:

| Asset | Purpose | Source |
|---|---|---|
| `boundary-overview.png` | Project boundary overview | Project polygon |
| `true-color.png` | Pseudo true-colour visual context | NDVI, NDWI, LULC |
| `ndwi.png` | Water/moisture indicator | Existing NDWI observation |

All assets are generated in-process with the existing PNG encoder (`zlib` + CRC32). No GCS,
external services, report changes, or API changes were introduced.

---

## 2. Evidence Workflow Update

```
Step 1  — LST
Step 2  — LULC
Step 3  — Historical
Step 4  — DEM/Hydrology
Step 5  — Restoration
Step 6  — Risk Engine
Step 7  — PNG Exports
          ├── boundary-overview.png   [NEW Phase 2F]
          ├── true-color.png          [NEW Phase 2F]
          ├── ndvi.png
          ├── ndwi.png                [NEW Phase 2F]
          ├── lst.png
          ├── lulc.png
          ├── historical-trend.png
          ├── hydrology.png
          ├── restoration.png
          └── risk.png
Step 8  — metrics.json
Step 9  — evidence-manifest.json
```

PNG export remains isolated. A failure in any static asset does not block other image
exports, metrics generation, manifest generation, or MRV completion.

---

## 3. Rendering Methods

### boundary-overview.png

Uses the project polygon rings. Coordinates are normalized to the 256×128 canvas with
padding, then rendered over a deterministic pale map-grid background.

### true-color.png

This is a deterministic pseudo true-colour placeholder, not a satellite RGB export. It
uses:

```
NDVI → green channel strength
NDWI → blue/moisture strength
LULC builtup_pct → red/gray influence
LULC barren_pct → dry/bare influence
```

The interface is compatible with future real GEE/GCS true-colour exports because callers
only depend on `true-color.png` as an evidence asset.

### ndwi.png

Colour-scaled from the existing NDWI mean:

| NDWI | Colour |
|---:|---|
| `< -0.2` | Dry/bare brown |
| `>= -0.2` and `< 0` | Low-moisture olive |
| `>= 0` and `< 0.2` | Moderate moisture teal |
| `>= 0.2` | High-moisture blue |

---

## 4. Manifest Changes

`evidence-manifest.json` now includes:

- Three additional `AssetRecord` entries:
  - `boundary-overview.png`
  - `true-color.png`
  - `ndwi.png`
- One additional `WorkflowRecord`:
  - `workflow-static-evidence`

No `metrics.json` schema change was required for Phase 2F.

---

## 5. Blueprint Asset Reconciliation

Principal blueprint evidence asset status after Phase 2F:

| Blueprint Asset | Status | Current Implementation |
|---|---|---|
| `true-color.png` | Implemented | Deterministic pseudo true-colour PNG |
| `ndvi.png` | Implemented | Deterministic NDVI colour-scale PNG |
| `ndwi.png` | Implemented | Deterministic NDWI colour-scale PNG |
| `lulc.png` | Implemented | Deterministic LULC proportional bar PNG |
| `lst.png` | Implemented | Deterministic LST colour-scale PNG |
| `restoration.png` | Implemented | Deterministic restoration suitability PNG |
| `risk.png` | Implemented | Deterministic ecological risk PNG |
| `historical-YYYY.png × 4` | Partially implemented | Current asset is `historical-trend.png`; year-specific map exports are deferred |
| `boundary-overview.png` | Implemented | Deterministic polygon overview PNG |
| `metrics.json` | Implemented | v1.5 metrics package |
| `observations.json` | Deferred | AI layer intentionally not implemented |

Additional evidence asset currently produced:

| Asset | Reason |
|---|---|
| `hydrology.png` | Added by Phase 2D DEM/Hydrology Engine |

---

## 6. Limitations

| # | Limitation | Mitigation |
|---|---|---|
| STATIC-01 | `true-color.png` is pseudo true-colour, not real Sentinel RGB | Future GEE/GCS export can replace internals without caller changes |
| STATIC-02 | `boundary-overview.png` is a normalized sketch, not a basemap tile | Future basemap/GEE export can replace internals |
| STATIC-03 | Blueprint year-specific `historical-YYYY.png` assets are still missing | Future historical map export phase should add these |
| STATIC-04 | `observations.json` is still absent | Deferred until AI interpretation layer |

