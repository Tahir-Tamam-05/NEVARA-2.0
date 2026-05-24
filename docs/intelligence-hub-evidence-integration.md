# Intelligence Hub Evidence Integration

## Purpose

This integration makes the existing Intelligence Hub the single project-review screen for ecological monitoring evidence. It consumes the evidence package artifacts already produced by the backend:

- `metrics.json`
- `observations.json`
- `evidence-manifest.json`
- validation summaries
- exported evidence assets
- report review workflow state

No new dashboard or duplicate evidence page was created.

## Data Sources

| Source | Endpoint / Artifact |
|---|---|
| Project details | `GET /api/projects/:projectId` |
| Evidence run list | `GET /api/evidence/:projectId` |
| Evidence package | `GET /api/evidence/:projectId/:runId` |
| Validation state | `GET /api/evidence/:projectId/:runId/validation` |
| Evidence assets | `GET /api/evidence/:projectId/:runId/assets` |
| Evidence asset image | `GET /api/evidence/:projectId/:runId/asset/:filename` |
| Report review state | `GET /api/reports/:projectId/:runId/review` |
| DOCX report actions | `GET /api/reports/:projectId/:runId/build`, `download` |

## Intelligence Hub Sections

### KPI Cards

The top KPI cards now use evidence-backed values:

| KPI | Source |
|---|---|
| Ecosystem Health | Risk score, NDVI, historical trajectory |
| Quality Grade | Validation score and validation status |
| Trajectory | Historical workflow trend direction |
| Monitoring | Completed evidence runs and next monitoring due date |

### Overview Tab

Displays compact project and evidence metadata:

- Project name
- Organisation / registered contributor fallback
- Location
- Area
- Submission date
- Monitoring frequency
- Baseline completion date
- Next monitoring due
- Current status
- Risk rating
- Restoration priority
- Evidence package version
- Validation status
- Run ID
- Review state

### GIS & Evidence Tab

Displays the GIS boundary overlay and a responsive evidence asset gallery:

- `boundary-overview.png`
- `true-color.png`
- `ndvi.png`
- `ndwi.png`
- `lst.png`
- `lulc.png`
- `hydrology.png`
- `restoration.png`
- `risk.png`
- `historical-trend.png`

Each asset card includes:

- status
- generation timestamp
- source dataset
- workflow source
- click-to-expand modal
- missing-state fallback

### Trend Analysis Tab

Uses the historical workflow section in `metrics.json`:

- Annual NDVI chart
- Trend direction
- Trend strength
- Vegetation trajectory
- Monitoring cycle comparison
- Historical observations from `observations.json`

### History Tab

Displays MRV run history:

- run ID
- execution date
- run status
- validation result
- generated assets count
- report version
- review state

### Reports Tab

Connects to the evidence DOCX report builder and review workflow:

- draft report row
- review status
- validation status
- creation date
- version
- download action

Existing legacy report preview remains below the evidence report table for continuity.

### Observations Panel

Displays grouped structured observations:

- Vegetation
- Thermal
- Land Use
- Historical Change
- Hydrology
- Restoration
- Risk

Each observation shows:

- severity
- finding
- recommendation
- confidence
- metric / value / threshold

Sort order:

```text
critical -> high -> moderate -> low
```

### Validation Panel

Displays:

- validation score
- pass/warn/fail badge
- warnings
- errors
- missing assets
- generated assets
- evidence completeness counts

## Routing

The existing Intelligence Hub route is preserved:

```text
/operations/project/:id
```

No duplicate Intelligence Hub page was added.

## Backend Addition

Added a read-only asset image endpoint:

```http
GET /api/evidence/:projectId/:runId/asset/:filename
```

This serves PNG evidence assets through authenticated verifier/admin access so the browser can render images without exposing raw filesystem paths.

## Limitations

- The UI uses the latest evidence run by default.
- Organisation name falls back to registered contributor context when no organisation field exists on the project record.
- Historical year-specific map assets remain deferred.
- No AI narrative is displayed.
- No GCS-backed image delivery is implemented.
