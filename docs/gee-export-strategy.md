# NEVARA 2.0 — Real GEE Evidence Export Strategy

**Phase:** 3A  
**Date:** 2026-05-24  
**Status:** Implemented

---

## 1. Scope

Phase 3A introduces an isolated export engine for standardizing Google Earth Engine evidence
asset metadata. It does not replace the existing local PNG generation path, does not upload
to GCS, and does not change MRV completion behavior.

Implemented file:

```
server/gee/export-engine.ts
```

Manifest integration:

```
evidence-manifest.json → export_assets[]
```

---

## 2. Workflow Audit Findings

| Workflow | Current imagery layer | Visualization params | Thumbnail capable | Export capable | Notes |
|---|---|---|---|---|---|
| Multi-index / Script 1 | Sentinel/Landsat composite with NDVI, EVI, SAVI, NDWI, NDMI, NBR, BSI bands | Existing palettes in `gee-multi-index-pipeline.ts`; NDVI tile map already uses `getMap()` | Yes | Yes | Best candidate for immediate real `true-color`, `ndvi`, `ndwi` thumbnails |
| LST / Script 2 | Landsat 8/9 `ST_B10` converted to Celsius | `20–45°C`, blue → yellow → orange → red | Yes | Yes | Requires exposing the median LST image or rebuilding it in export engine |
| LULC / Script 6 | Dynamic World `label` mode composite | DW class palette, `0–8` | Yes | Yes | Good thumbnail/export candidate |
| Historical / Script 5 | Annual Sentinel-2 NDVI median composites | NDVI palette, `-0.1–0.8` | Yes | Yes | Current package has `historical-trend.png`; year-specific map PNGs still deferred |
| DEM/Hydrology / Script 4 | SRTM elevation + `ee.Terrain.slope()` | Slope/stress palette | Yes | Yes | Can export elevation or slope rasters; current local `hydrology.png` is a summary visualization |
| Restoration / Script 3 | Derived NDVI/NDMI/BSI plus hydrology slope condition | Red → yellow → green, `0–100` | Partially | Partially | Current code computes project-level score; spatial suitability raster should be added before true spatial export |
| Risk Engine | Derived metrics only, no GEE image | Green → yellow → red, `0–100` | No real GEE image yet | No real GEE image yet | Current risk is project-level; pixel-level raster is future work |

---

## 3. Export Engine Responsibilities

`server/gee/export-engine.ts` provides:

- `generateThumbnailUrl()` — wraps `ee.Image.getThumbURL()`
- `requestExportUrl()` — wraps `ee.Image.getDownloadURL()`
- `createExportAsset()` — creates a standardized `ExportAsset`
- `buildManifestExportAssets()` — maps existing local evidence images into manifest export metadata
- `buildSpectralThumbnailExport()` — real GEE thumbnail path for `true-color`, `ndvi`, and `ndwi`

The engine is isolated. Callers can adopt real GEE thumbnails incrementally without changing
the evidence API contract.

---

## 4. ExportAsset Model

```ts
interface ExportAsset {
  assetId: string;
  runId: string;
  assetType:
    | "true-color"
    | "ndvi"
    | "ndwi"
    | "lulc"
    | "lst"
    | "hydrology"
    | "restoration"
    | "risk";
  sourceDataset: string;
  exportMethod:
    | "gee-thumbnail"
    | "gee-download-url"
    | "local-deterministic"
    | "unsupported";
  generatedAt: string;
  localPath: string | null;
  thumbnailUrl: string | null;
  geeMetadata: Record<string, unknown>;
}
```

`assetId` is deterministic:

```
{runId}:{assetType}
```

---

## 5. Thumbnail Approach

GEE thumbnails are intended for report-ready PNG previews:

```ts
image.getThumbURL({
  region,
  dimensions: 1024,
  format: "png",
  min,
  max,
  palette
})
```

Phase 3A includes visualization presets for:

| Asset type | Dataset | Visualization |
|---|---|---|
| `true-color` | `COPERNICUS/S2_SR_HARMONIZED` | RGB B4/B3/B2, `0–0.3` |
| `ndvi` | `COPERNICUS/S2_SR_HARMONIZED` | `-0.1–0.8`, red → green |
| `ndwi` | `COPERNICUS/S2_SR_HARMONIZED` | `-0.5–0.5`, brown → blue |
| `lulc` | `GOOGLE/DYNAMICWORLD/V1` | DW class palette |
| `lst` | `LANDSAT/LC08+LC09/C02/T1_L2` | `20–45°C`, blue → red |
| `hydrology` | `USGS/SRTMGL1_003` | slope/stress palette |
| `restoration` | derived | red → yellow → green |
| `risk` | derived metrics | green → yellow → red |

---

## 6. Export Approach

`requestExportUrl()` uses `ee.Image.getDownloadURL()` for direct download metadata:

```ts
image.getDownloadURL({
  region,
  scale,
  format: "GeoTIFF"
})
```

This is not GCS. It produces a temporary GEE download URL. Future GCS export can add an
`Export.image.toCloudStorage()` path without changing `ExportAsset`.

---

## 7. Asset Lifecycle

Current Phase 3A lifecycle:

1. Existing evidence pipeline generates local PNGs.
2. `evidenceService.buildAndSavePackage()` calls `buildManifestExportAssets()`.
3. Manifest receives `export_assets[]`.
4. Each `ExportAsset` records:
   - local PNG path
   - asset type
   - source dataset
   - export method
   - visualization metadata
   - any available GEE tile/thumbnail URL

Future lifecycle:

1. Workflow returns or rebuilds an `ee.Image`.
2. Export engine requests thumbnail/download URL.
3. Local PNG can be replaced by downloaded GEE imagery.
4. GCS can replace local storage without changing evidence APIs.

---

## 8. Evidence Manifest Integration

`evidence-manifest.json` keeps existing fields unchanged and adds optional metadata:

```json
{
  "assets": [{ "filename": "ndvi.png" }],
  "export_assets": [
    {
      "assetId": "20260524T123456-a1b2c3d4:ndvi",
      "runId": "20260524T123456-a1b2c3d4",
      "assetType": "ndvi",
      "sourceDataset": "COPERNICUS/S2_SR_HARMONIZED",
      "exportMethod": "gee-thumbnail",
      "generatedAt": "2026-05-24T12:35:01.000Z",
      "localPath": "/app/evidence/.../ndvi.png",
      "thumbnailUrl": "https://earthengine.googleapis.com/...",
      "geeMetadata": {
        "visualization": { "min": -0.1, "max": 0.8 },
        "geeInitialized": true
      }
    }
  ]
}
```

Backward compatibility: `export_assets` is optional. Older readers can ignore it.

---

## 9. Scaling Considerations

| Concern | Strategy |
|---|---|
| Thumbnail URL expiry | Treat URLs as transient metadata; download to local/GCS in a later phase |
| GEE quota pressure | Generate thumbnails only for report-critical assets first |
| Large polygons | Use simplified geometry and bounded dimensions |
| Long-running exports | Keep `getDownloadURL()` separate from MRV completion; use async task tracking later |
| Derived risk/restoration rasters | Add pixel-level raster formulas before requesting real spatial exports |
| Storage backend | Keep `ExportAsset.localPath` and future `gs://` paths behind the same manifest model |

---

## 10. Phase 3A Boundary

Implemented:

- Export engine module
- ExportAsset model
- Manifest `export_assets[]`
- Visualization presets
- Thumbnail/download URL helper methods
- Workflow audit and export strategy documentation

Not implemented:

- AI
- Report generation changes
- Workflow packs
- GCS
- Dashboard changes
- Auth changes
- Replacement of local PNG files with downloaded GEE files
