# Evidence Report Builder

## Purpose

Phase 4A generates an editable DOCX draft directly from a validated evidence package. It reads local evidence artifacts, assembles a deterministic report model, and writes:

```text
reports/{projectId}/{runId}/draft-report.docx
```

This phase does not change MRV execution, does not use AI, does not implement workflow packs, does not upload to GCS, and does not replace existing report APIs.

## Architecture

```text
evidence/{projectId}/{runId}/
  metrics.json
  evidence-manifest.json
  *.png
        ↓
server/reports/evidence-report-builder.ts
        ↓
structured report model
        ↓
server/reports/docx-exporter.ts
        ↓
reports/{projectId}/{runId}/draft-report.docx
```

The builder is isolated from the MRV pipeline. Reports are generated only on explicit operator request through the Phase 4A endpoints.

## Validation Gate

Report generation is allowed only when:

```text
validation.status === "pass"
```

The builder runs the Phase 3B evidence validator before every build. If validation fails or returns warnings, the build endpoint returns the validation details with `status: "blocked"` and does not write a DOCX file.

## Report Structure

| Section | Content |
|---|---|
| 1. Project Information | Project name, organization, location, area hectares, monitoring cycle, generation date |
| 2. Boundary Overview | Boundary metrics and `boundary-overview.png` |
| 3. Vegetation Indicators | NDVI, EVI, SAVI, NDWI, NDMI, NBR, BSI metrics plus vegetation imagery |
| 4. Thermal Analysis | LST metrics and `lst.png` |
| 5. Land Use Analysis | LULC metrics and `lulc.png` |
| 6. Historical Change Analysis | Historical trend metrics, yearly NDVI table, and `historical-trend.png` |
| 7. Hydrology Assessment | Hydrology metrics and `hydrology.png` |
| 8. Restoration Suitability | Restoration metrics and `restoration.png` |
| 9. Ecological Risk Assessment | Risk metrics and `risk.png` |
| 10. Key Ecological Findings | Structured deterministic observations grouped by category |
| 11. Evidence Validation Summary | Validation score, warnings, errors, missing assets, generated assets |

## Image Mapping

| Report Section | Evidence Asset |
|---|---|
| Boundary Overview | `boundary-overview.png` |
| Vegetation Indicators | `ndvi.png`, `ndwi.png` |
| Thermal Analysis | `lst.png` |
| Land Use Analysis | `lulc.png` |
| Historical Change Analysis | `historical-trend.png` |
| Hydrology Assessment | `hydrology.png` |
| Restoration Suitability | `restoration.png` |
| Ecological Risk Assessment | `risk.png` |

Images are embedded directly into the DOCX package under `word/media/`.

## DOCX Exporter

`server/reports/docx-exporter.ts` writes a minimal editable OpenXML document:

- Word document XML
- Styles XML
- Image relationship XML
- PNG media files
- Tables for metrics and validation details

No PDF generation is performed in Phase 4A.

## API Surface

### Build Draft Report

```http
GET /api/reports/:projectId/:runId/build
```

Builds the DOCX on demand and returns metadata:

```json
{
  "projectId": "...",
  "runId": "...",
  "status": "generated",
  "reportPath": "reports/.../draft-report.docx",
  "filename": "draft-report.docx",
  "sizeBytes": 12345,
  "generatedAt": "2026-05-24T00:00:00.000Z",
  "sectionCount": 10,
  "imageCount": 8
}
```

If validation fails:

```json
{
  "status": "blocked",
  "reason": "validation_failed",
  "validation": { "...": "..." }
}
```

### Download Draft Report

```http
GET /api/reports/:projectId/:runId/download
```

Returns `draft-report.docx`. If the file does not exist, the endpoint builds it on demand after passing the validation gate.

## Future AI Insertion Points

Phase 4A intentionally produces a facts-only draft. Future AI can be inserted without changing the evidence model by adding:

- `observations.json` as structured observation input.
- Executive summary text blocks.
- Section-level interpretation paragraphs.
- Recommendation language grounded in `metrics.json`.
- Reviewer notes or editable comments.

The invariant remains: AI may write words, but numeric values must come from evidence metrics.

## Limitations

- The DOCX exporter is intentionally minimal and avoids a runtime dependency.
- The report is a draft structure, not a branded final template.
- AI narrative sections are not generated.
- Validation must be a clean pass; warning-state packages are blocked.
- Existing legacy HTML/PDF report APIs remain separate and unchanged.
