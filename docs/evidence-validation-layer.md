# Evidence Validation Layer

## Purpose

Phase 3B adds a read-only evidence inspection layer for operators to verify an MRV evidence package before any future report builder consumes it. The validator checks package structure, required files, manifest consistency, metrics identity, asset presence, and empty output files.

This phase does not generate reports, call AI, use GCS, or change MRV scoring behavior.

## Validation Process

The validation service reads the local evidence package at:

```text
evidence/{projectId}/{runId}/
```

It validates:

- `metrics.json` can be read and has the expected identity fields.
- `evidence-manifest.json` can be read and has workflow and asset arrays.
- Required evidence files exist.
- Required evidence files are non-empty.
- Manifest asset records align with files on disk.
- Workflow records expose complete, skipped, or failed status.
- Phase 3A export metadata is present when available.

The package creation path runs validation after writing `metrics.json` and `evidence-manifest.json`, then stores the compact validation summary back into `evidence-manifest.json`.

## Completeness Rules

The Phase 3B required file set is:

| File | Purpose |
|---|---|
| `metrics.json` | Canonical quantitative evidence metrics |
| `evidence-manifest.json` | Package manifest, workflows, assets, export metadata |
| `ndvi.png` | Vegetation condition evidence |
| `lst.png` | Surface temperature evidence |
| `lulc.png` | Land cover evidence |
| `hydrology.png` | DEM / hydrology evidence |
| `restoration.png` | Restoration suitability evidence |
| `risk.png` | Ecological risk evidence |
| `historical-trend.png` | Historical trend evidence |

Future assets are supported gracefully. Files found on disk or in the manifest are included in the asset inventory even when they are not part of the required set. Missing future assets do not fail validation unless they are added to the required completeness list in a later phase.

## Scoring Methodology

Validation starts at 100 and applies deterministic penalties:

| Finding | Penalty |
|---|---:|
| Structural error | 20 |
| Missing required asset | 10 |
| Empty output file | 8 |
| Warning | 3 |

The final score is clamped to `0..100`.

Status classification:

| Status | Condition |
|---|---|
| `pass` | No errors, no missing assets, no warnings |
| `warning` | No errors or missing assets, but one or more warnings |
| `fail` | One or more errors or missing required assets |

## API Surface

### Validation Endpoint

```http
GET /api/evidence/:projectId/:runId/validation
```

Returns:

- `validation`
- `asset_inventory`
- `workflow_inventory`
- `metrics_inventory`

This endpoint is read-only and does not modify the evidence package.

### Summary Endpoint

```http
GET /api/evidence/:projectId/:runId/summary
```

Returns:

- metrics version
- workflows executed
- assets generated
- export metadata
- timestamps
- validation state
- evidence viewer inventory

This endpoint is intended as the metadata layer for a future operator evidence viewer.

## Stored Manifest Summary

`evidence-manifest.json` may include:

```json
{
  "validation": {
    "status": "pass",
    "score": 100,
    "warnings": [],
    "errors": [],
    "missing_assets": [],
    "generated_assets": ["metrics.json", "ndvi.png"],
    "validated_at": "2026-05-24T00:00:00.000Z"
  }
}
```

The field is optional for backward compatibility with older manifests.

## Future Extension Points

- Add report-builder preflight checks that require `validation.status !== "fail"`.
- Add MIME / image dimension checks when evidence viewer renders thumbnails.
- Add GCS object existence checks after the storage phase is implemented.
- Add workflow-specific validation rules, such as hydrology requiring DEM dataset metadata.
- Add asset freshness checks for recurring monitoring cycles.
- Add operator acknowledgement records without mutating core MRV results.

## Limitations

- Validation checks local file presence and size, not scientific correctness.
- Current image validation does not decode PNG dimensions or inspect pixels.
- Missing static Phase 2F assets are inventoried but not yet required by Phase 3B completeness rules.
- Export URLs from GEE are treated as metadata and are not fetched during validation.
