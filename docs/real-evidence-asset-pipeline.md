# Real Evidence Asset Pipeline

## Purpose

Phase 4B introduces a report-consumable asset directory for evidence imagery:

```text
evidence/{projectId}/{runId}/assets/
```

The pipeline prefers real GEE thumbnail/export metadata when available and preserves the existing deterministic local PNG fallback. It does not change MRV execution, dashboards, authentication, workflow packs, AI systems, or the report section structure.

## Export Architecture

```text
evidence-manifest.json
  export_assets[]             ← Phase 3A GEE/local export metadata
        ↓
server/gee/evidence-export-service.ts
        ↓
evidence/{projectId}/{runId}/assets/*.png
        ↓
evidence-manifest.json
  asset_exports[]             ← Phase 4B materialized asset status
        ↓
validator + report builder
```

`server/gee/evidence-export-service.ts` owns asset materialization. It can:

- Download a GEE thumbnail URL when one exists.
- Retry failed thumbnail downloads.
- Copy legacy root-level PNGs into `assets/` as fallback.
- Record export status, source, dataset, method, timestamp, and generation duration.
- Preserve missing/failed records without failing MRV.

## Required Assets

The Phase 4B required materialized asset set is:

| Asset | Source Preference |
|---|---|
| `true-color.png` | GEE thumbnail, then legacy deterministic PNG |
| `ndvi.png` | GEE thumbnail, then legacy deterministic PNG |
| `ndwi.png` | GEE thumbnail, then legacy deterministic PNG |
| `lst.png` | GEE thumbnail, then legacy deterministic PNG |
| `lulc.png` | GEE thumbnail, then legacy deterministic PNG |
| `boundary-overview.png` | Legacy boundary renderer until a real boundary basemap export exists |

Report compatibility also keeps `historical-trend.png` as a validation-required image.

Optional materialized assets:

- `hydrology.png`
- `restoration.png`
- `risk.png`

## Asset Lifecycle

1. Evidence package exists with root-level PNGs and `evidence-manifest.json`.
2. `GET /api/evidence/:projectId/:runId/assets` materializes assets into `assets/`.
3. If `?refresh=true` is provided, the service attempts remote GEE thumbnail download first.
4. If remote export fails or is unavailable, the service copies the legacy root PNG.
5. The manifest receives optional `asset_exports[]`.
6. The validator checks file existence, PNG readability, dimensions, size, and manifest consistency.
7. The report builder uses `assets/` first and falls back to legacy root PNGs only when needed.

## Manifest Extension

`evidence-manifest.json` remains backward compatible and may include:

```json
{
  "asset_exports": [
    {
      "filename": "ndvi.png",
      "assetType": "ndvi",
      "status": "exported",
      "assetSource": "gee",
      "geeDataset": "COPERNICUS/S2_SR_HARMONIZED",
      "exportMethod": "gee-thumbnail",
      "generatedAt": "2026-05-24T00:00:00.000Z",
      "localPath": "evidence/project/run/assets/ndvi.png",
      "sourcePath": "https://earthengine.googleapis.com/...",
      "generationDurationMs": 842
    }
  ]
}
```

Status values:

| Status | Meaning |
|---|---|
| `exported` | Real GEE thumbnail/export was materialized |
| `fallback` | Legacy local deterministic PNG was copied into `assets/` |
| `missing` | No real export or fallback was available |
| `failed` | Real export failed and no fallback was available |

## Fallback Strategy

The fallback path is intentional:

```text
GEE thumbnail URL available?
  yes → download with retry
    success → status exported
    failure → copy root PNG if available
  no → copy root PNG if available
```

This keeps report generation usable while real GEE thumbnail coverage expands asset by asset.

## Validation Flow

The Phase 4B validator checks:

- Image exists.
- Image size is greater than zero.
- PNG header is readable.
- PNG dimensions are positive.
- Manifest asset paths resolve.
- `asset_exports[]` local paths exist when present.

It does not validate scientific correctness, pixel classes, or ecological interpretations.

## API

```http
GET /api/evidence/:projectId/:runId/assets
GET /api/evidence/:projectId/:runId/assets?refresh=true
```

Returns:

- legacy image list for backward compatibility
- asset directory
- required asset list
- optional asset list
- materialized asset records with type, source, status, timestamp, dataset, method, and duration
- Phase 3A export metadata

## Report Builder Integration

The report builder preserves the existing 10-section structure. Image resolution order is:

1. `manifest.asset_exports[].localPath`
2. `evidence/{projectId}/{runId}/assets/{filename}`
3. `manifest.assets[].path`
4. `evidence/{projectId}/{runId}/{filename}`

## Remaining Limitations

- Real exports depend on available GEE thumbnail URLs in manifest metadata.
- LST, LULC, hydrology, restoration, and risk still need deeper pixel-level GEE export wiring for full real-raster coverage.
- Boundary overview still uses the local renderer until a basemap export path is added.
- No GCS persistence is included in Phase 4B.
- No AI interpretation is included.
