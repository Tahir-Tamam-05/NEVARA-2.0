# NEVARA 2.0 — Historical Change Analysis Engine

**Phase:** 2B  
**Date:** 2026-05-24  
**Status:** Implemented

---

## 1. Overview

Phase 2B adds GEE Script 5 — the Historical NDVI Change Analysis workflow. It generates a
multi-year ecological baseline for every MRV run by fetching annual median NDVI composites
from 2020 to the current year, computing per-year deltas, fitting a linear trend, and
producing a `historical-trend.png` line chart.

| Addition | Source | Output |
|---|---|---|
| Annual NDVI composites | `server/gee/workflow-05-historical.ts` | `metrics.json → historical` section |
| Historical trend chart | `server/evidence/imageExportService.ts` | `historical-trend.png` |

All work runs **after** the main MRV pipeline completes, inside the existing evidence
fire-and-forget block. Failure never fails the MRV run.

---

## 2. Workflow Sequence (Updated — Phase 2B)

```
POST /api/mrv/trigger
  └── Main MRV pipeline (unchanged)
        └── Script 1: Multi-Index (NDVI/EVI/SAVI/NDWI/NDMI/NBR/BSI)
        └── observationProcessingService.persistResult()
        └── storage.createMrvScore()
        └── storage.updateProjectMrvStatus("COMPLETED")   ← MRV complete here
              ↓
  └── Evidence package (fire-and-forget — void IIFE, never fails MRV)
        └── Step 1: evidenceService.prepareRunDirectory()
        └── Step 2: runLSTWorkflow()          ← isolated try/catch
        └── Step 3: runLULCWorkflow()         ← isolated try/catch
        └── Step 4: runHistoricalWorkflow()   ← isolated try/catch  [NEW Phase 2B]
        └── Step 5: exportAllImages()         ← isolated try/catch (4 PNGs)
        └── Step 6: evidenceService.buildAndSavePackage()
              └── writes metrics.json (v1.2)
              └── writes evidence-manifest.json
        └── storage.updateAnalysisRun({ status: "complete", evidencePath })
```

---

## 3. Algorithm

### Dataset

**COPERNICUS/S2_SR_HARMONIZED** — Sentinel-2 Level-2A Harmonised, 10 m resolution.

Available globally from 2017 onwards. The workflow defaults to 2020 as the baseline year
to align with NEVARA's project tracking period.

### NDVI Computation

```
NDVI = (B8 − B4) / (B8 + B4)
```

B8 = Near-infrared (NIR), B4 = Red.

### Annual Aggregation Method

For each year in the range [startYear, endYear]:

1. **Filter** the Sentinel-2 collection to the calendar year (`YYYY-01-01` → `YYYY-12-31`)
   and to the project polygon (`filterBounds`).
2. **Cloud filter** — retain images with `CLOUDY_PIXEL_PERCENTAGE < 30`.
3. **NDVI map** — compute NDVI per image using `normalizedDifference(["B8", "B4"])`.
4. **Median composite** — `collection.median()` produces one cloud-free representative
   image per year, suppressing remaining cloud artefacts.
5. **Spatial mean** — `reduceRegion(Reducer.mean(), polygon, scale=10)` extracts a
   single NDVI value for the project boundary.
6. **Delta** — `ndvi[year] − ndvi[year − 1]`. Null for the baseline year.

### Trend Calculation Method

Ordinary least-squares linear regression over the sequence of valid (non-null) annual
NDVI values:

```
x_i = index of year i (0, 1, 2, …)
y_i = ndvi_mean for year i

slope = Σ((x_i − x̄)(y_i − ȳ)) / Σ((x_i − x̄)²)
```

**trend_direction:**

| Slope | Direction |
|---|---|
| slope > +0.005 / year | `"improving"` |
| slope < −0.005 / year | `"declining"` |
| −0.005 ≤ slope ≤ +0.005 | `"stable"` |

**trend_strength** = `|slope|` rounded to 4 decimal places.
Represents average NDVI change per year. A value of `0.018` means +0.018 NDVI units/year.

Requires at least 2 valid data points to compute. Returns `"stable"` with strength `0`
when fewer than 2 points are available.

### Mock Fallback

When GEE is not initialised or returns an error, the workflow returns deterministic mock
values:

- Base NDVI: `0.38 + random(0..0.08)` → typical tropical forest range
- Annual increment: `+0.015/year` with ±0.01 noise → slight improving trend
- `fallback_used: true`
- `dataset: "mock"`

The mock fallback activates silently. Downstream processing continues unchanged.

---

## 4. metrics.json Schema Upgrade: v1.1 → v1.2

`schema_version` is upgraded to `"1.2"`. One new optional section is added:

```json
{
  "schema_version": "1.2",
  "run_id": "...",
  "project_id": "...",
  "generated_at": "ISO8601",
  "boundary": { ... },
  "vegetation": { ... },
  "trust": { ... },
  "monitoring": { ... },
  "thermal": { ... },
  "lulc": { ... },

  "historical": {
    "baseline_year": 2020,
    "current_year": 2026,
    "trend_direction": "improving",
    "trend_strength": 0.0183,
    "yearly_metrics": [
      { "year": 2020, "ndvi_mean": 0.4102, "delta": null },
      { "year": 2021, "ndvi_mean": 0.4287, "delta": 0.0185 },
      { "year": 2022, "ndvi_mean": 0.4441, "delta": 0.0154 },
      { "year": 2023, "ndvi_mean": 0.4619, "delta": 0.0178 },
      { "year": 2024, "ndvi_mean": 0.4801, "delta": 0.0182 },
      { "year": 2025, "ndvi_mean": 0.4978, "delta": 0.0177 },
      { "year": 2026, "ndvi_mean": 0.5103, "delta": 0.0125 }
    ],
    "dataset": "COPERNICUS/S2_SR_HARMONIZED"
  }
}
```

**Backward compatibility:** The `historical` field is `optional` in the TypeScript
interface. v1.0 and v1.1 readers will simply not see this field — no breaking change.

---

## 5. Historical Trend Chart — historical-trend.png

**Dimensions:** 256×128 pixels, RGB, PNG format.  
**Encoder:** Same minimal PNG encoder used by ndvi.png, lst.png, lulc.png (zlib + CRC32).  
**No external dependencies.**

### Chart Layout

```
┌────────────────────────────────────────────────────────┐ y=0
│ 248,248,248 background                                 │
│  ┌──────────────────────────────────────────────────┐  │ y=8
│  │ white plot area (244×100 px)                     │  │
│  │  ·  ·  ·  ·  ·  ·  ·  ·  (grid 0.75)          │  │
│  │                                                  │  │
│  │  ·  ·  ·  ·  ·  ·  ·  ·  (grid 0.50)          │  │
│  │        ╱──────●──────●                           │  │
│  │  ●──●─╱                                          │  │
│  │  ·  ·  ·  ·  ·  ·  ·  ·  (grid 0.25)          │  │
│  └──────────────────────────────────────────────────┘  │ y=108
│    │    │    │    │    │    │    │   ← tick marks       │
│   20   21   22   23   24   25   26  ← year labels (3×5)│
└────────────────────────────────────────────────────────┘ y=128
```

### Color Specification

| Element | RGB |
|---|---|
| Background | 248, 248, 248 |
| Plot area | 255, 255, 255 |
| Border | 200, 200, 200 |
| Grid lines | 224, 224, 224 (dashed) |
| Trend line | 46, 139, 46 (2-px thick via parallel offset) |
| Data point markers | 26, 107, 26 (3×3 squares) |
| Tick marks | 160, 160, 160 |
| Year labels | 80, 80, 80 |

### Year Labels

Rendered in a 3×5 pixel bitmap font. Only the last two digits of the year are shown
(`"20"`, `"21"`, …) to fit the available space. Each label is centred on its tick mark.

### Null Handling

If `historicalResult` is `null` or `undefined`, the chart renders a neutral grey
rectangle in the centre of the canvas. Image export never throws.

---

## 6. Manifest Changes

`evidence-manifest.json` now includes:

- One additional `WorkflowRecord` (`workflow-05-historical`)
- One additional `AssetRecord` (`historical-trend.png`)

```json
{
  "workflows": [
    { "workflow_id": "workflow-01-multi-index", "status": "complete", ... },
    { "workflow_id": "workflow-02-lst",         "status": "complete", ... },
    { "workflow_id": "workflow-06-lulc",        "status": "complete", ... },
    { "workflow_id": "workflow-05-historical",  "status": "complete", ... }
  ],
  "assets": [
    { "filename": "metrics.json",          "size_bytes": 1800, "checksum_sha256": "..." },
    { "filename": "ndvi.png",              "size_bytes": 512,  "checksum_sha256": "..." },
    { "filename": "lst.png",               "size_bytes": 512,  "checksum_sha256": "..." },
    { "filename": "lulc.png",              "size_bytes": 980,  "checksum_sha256": "..." },
    { "filename": "historical-trend.png",  "size_bytes": 1200, "checksum_sha256": "..." }
  ]
}
```

---

## 7. Evidence Directory Structure (Updated)

```
evidence/{projectId}/{runId}/
  metrics.json              ← v1.2: boundary + vegetation + trust + monitoring + thermal + lulc + historical
  evidence-manifest.json    ← 4 workflows, 5 assets
  ndvi.png                  ← NDVI colour-scaled PNG (256×128)
  lst.png                   ← LST thermal-scaled PNG (256×128)
  lulc.png                  ← LULC proportional bar PNG (256×128)
  historical-trend.png      ← NDVI line chart PNG (256×128)  [NEW Phase 2B]
```

---

## 8. API — No New Endpoints

The existing `GET /api/evidence/:projectId/:runId` endpoint already returns the full
`metrics` object. Since `metrics.json` now contains the `historical` section when present,
callers receive historical data automatically — no endpoint changes required.

The existing `GET /api/evidence/:projectId/:runId/assets` endpoint filters for `.png`
files from the manifest, so `historical-trend.png` is automatically included there too.

---

## 9. Known Limitations

| # | Limitation | Mitigation |
|---|---|---|
| H-01 | Sentinel-2 data available from 2017; years before 2017 return null | Default start year is 2020 (full coverage guaranteed) |
| H-02 | Dense cloud cover in tropical monsoon seasons may reduce annual composite quality | Cloud filter at 30%; bestEffort=true for maxPixels; median composite suppresses remaining artefacts |
| H-03 | Each year is a separate sequential GEE evaluate() call | Acceptable in fire-and-forget context; ~1–3 s per year for typical polygon sizes |
| H-04 | Trend line chart has no Y-axis numeric labels (only grid lines at 0.25/0.5/0.75) | Exact values are in `metrics.json → historical.yearly_metrics` |
| H-05 | Chart year labels show 2-digit suffix only ("20", "21") | Ambiguous only if data spans year 2100+; safe for current use |
| H-06 | Linear regression assumes a monotonic trend; step changes (fire, restoration) show as averaged slope | Future: piecewise regression or changepoint detection |

---

## 10. Key Files

| File | Role |
|---|---|
| `server/gee/workflow-05-historical.ts` | Sentinel-2 annual NDVI workflow (real GEE + mock fallback) |
| `server/evidence/imageExportService.ts` | Added `buildHistoricalChartPixels` + `exportHistoricalTrendImage` |
| `server/evidence/evidenceTypes.ts` | Added `YearlyNdviMetric`, `HistoricalMetrics`; MetricsJson v1.2 |
| `server/evidence/evidenceService.ts` | `buildMetrics` / `buildManifest` / `buildAndSavePackage` extended |
| `server/mrv/monitoring-orchestrator.ts` | Step 4 (Historical) added to evidence block |
