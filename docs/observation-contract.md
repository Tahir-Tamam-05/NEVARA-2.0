# Observation Contract

## Purpose

Phase 5A adds a deterministic interpretation layer that converts `metrics.json` into structured observations. It does not call AI, does not generate prose narratives, and does not contact external LLMs.

Pipeline:

```text
metrics.json
  ↓
server/intelligence/observation-engine.ts
  ↓
observations.json
  ↓
report builder structured findings
  ↓
future AI narrative generation
```

## Output Location

```text
evidence/{projectId}/{runId}/observations.json
```

`observations.json` is a first-class evidence artifact and is listed in `evidence-manifest.json`.

## Schema

```json
{
  "schema_version": "1.0",
  "methodology_version": "observation-rules-v1.0",
  "run_id": "run-id",
  "project_id": "project-id",
  "generated_at": "2026-05-24T00:00:00.000Z",
  "observations": [
    {
      "id": "obs-001",
      "category": "vegetation",
      "severity": "moderate",
      "metric": "vegetation.ndvi_mean",
      "value": 0.27,
      "threshold": "< 0.30",
      "status": "vegetation_degradation",
      "finding": "NDVI_BELOW_VEGETATION_HEALTH_THRESHOLD",
      "recommendation": "PRIORITIZE_FIELD_VERIFICATION_AND_REVEGETATION_PLANNING",
      "confidence": 90
    }
  ]
}
```

## Categories

| Category | Source Metrics |
|---|---|
| `vegetation` | NDVI, NDMI, BSI |
| `thermal` | LST |
| `land_use` | LULC vegetation, built-up, barren percentages |
| `historical_change` | Historical NDVI trend direction and strength |
| `hydrology` | Runoff risk, hydrological stress score |
| `restoration` | Restoration suitability score and priority |
| `risk` | Overall risk score, intervention urgency |

## Severity

Allowed values:

```text
low
moderate
high
critical
```

Severity is assigned by deterministic thresholds per rule.

## Rule Set

| Rule | Trigger | Category | Finding |
|---|---|---|---|
| NDVI degradation | `vegetation.ndvi_mean < 0.30` | `vegetation` | `NDVI_BELOW_VEGETATION_HEALTH_THRESHOLD` |
| Vegetation moisture stress | `vegetation.ndmi_mean < 0.00` | `vegetation` | `NDMI_INDICATES_VEGETATION_MOISTURE_STRESS` |
| Bare soil signal | `vegetation.bsi_mean > 0.20` | `vegetation` | `BSI_INDICATES_ELEVATED_BARE_SOIL_CONDITION` |
| Heat stress | `thermal.lst_mean > 35 C` | `thermal` | `LST_EXCEEDS_HEAT_STRESS_THRESHOLD` |
| Low vegetation cover | `lulc.vegetation_pct < 30` | `land_use` | `LULC_INDICATES_LOW_VEGETATION_COVER` |
| Land-use pressure | `lulc.builtup_pct > 15 OR lulc.barren_pct > 35` | `land_use` | `LULC_INDICATES_LAND_USE_OR_EXPOSED_SURFACE_PRESSURE` |
| Historical degradation | `historical.trend_direction === declining` | `historical_change` | `HISTORICAL_NDVI_TREND_INDICATES_DECLINE` |
| High runoff risk | `hydrology.runoff_risk === high` | `hydrology` | `HYDROLOGY_INDICATES_HIGH_RUNOFF_RISK` |
| Hydrological stress | `hydrology.hydro_stress_score >= 70` | `hydrology` | `HYDROLOGICAL_STRESS_SCORE_IS_HIGH` |
| Low restoration suitability | `restoration.suitability_score < 40` | `restoration` | `RESTORATION_SUITABILITY_SCORE_IS_LOW` |
| High ecological risk | `risk.overall_risk_score >= 70` | `risk` | `OVERALL_ECOLOGICAL_RISK_IS_HIGH` |
| Urgent intervention | `risk.intervention_urgency === urgent` | `risk` | `RISK_ENGINE_CLASSIFIES_INTERVENTION_AS_URGENT` |

## Validation

The evidence validator checks:

- `observations.json` exists.
- JSON parses successfully.
- `schema_version === "1.0"`.
- `run_id` and `project_id` match the requested run.
- `observations` is a non-empty array.
- Every observation has:
  - `id`
  - `category`
  - `severity`
  - `metric`
  - `value`
  - `threshold`
  - `status`
  - `finding`
  - `recommendation`
  - `confidence`

Validation errors appear in the evidence validation and summary APIs.

## Report Builder Integration

The DOCX report builder loads `observations.json` and adds:

```text
Key Ecological Findings
```

Observations are grouped by category and displayed as structured tables. No AI narrative is generated.

## Future AI Integration Path

Future AI phases may use `observations.json` as controlled input for narrative generation. The AI layer must:

- Use observation IDs as source anchors.
- Preserve numeric values from `metrics.json`.
- Avoid inventing metrics, thresholds, or confidence values.
- Write explanatory prose only after deterministic observations are available.
- Keep `observations.json` as a machine-readable evidence artifact.

## Limitations

- Observations are deterministic rule outputs, not expert-authored prose.
- Thresholds are fixed in `observation-rules-v1.0`.
- Scientific validation of the underlying metrics is outside this layer.
- AI narrative generation is intentionally not implemented in Phase 5A.
