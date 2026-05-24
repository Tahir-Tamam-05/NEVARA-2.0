# AI Narrative Contract Layer — Architecture Reference

**Status:** Architecture-only. No LLM is integrated. All types, validators, and grounding rules are deterministic.

---

## Overview

The AI Narrative Contract Layer is a set of TypeScript interfaces, validators, and grounding rules that define the exact contract any future AI narrative generator must satisfy before its output can be accepted into an NEVARA evidence report.

**Blueprint Rule:** GEE computes all numbers. AI writes all words. AI must never invent, estimate, or infer numeric values — every number in a narrative must trace to a path in `NarrativeInput`.

---

## Files

| File | Role |
|---|---|
| `server/intelligence/narrative-contract.ts` | Canonical `NarrativeInput` model, section definitions, hub readiness, schema versioning |
| `server/intelligence/narrative-grounding.ts` | Grounding rules GR-001–GR-010, `evaluateGroundingCompliance()` |
| `server/intelligence/narrative-claim-registry.ts` | `NarrativeClaim`, `ClaimRegistry`, `validateClaimRegistry()` |
| `server/intelligence/narrative-validator.ts` | `validateNarrativeInput()` → pass/warn/fail with scored issues |
| `server/reports/evidence-report-builder.ts` | `NarrativePlaceholder`, `NarrativeInjectionMap`, injection points in `buildReportModel()` |

---

## Feature 1 — NarrativeInput Model

`NarrativeInput` is the single canonical data object assembled from an evidence package before any narrative is generated. It contains no narrative text — only structured facts.

```typescript
interface NarrativeInput {
  schema_version: NarrativeSchemaVersion;   // "1.0" | "2.0" | "3.0"
  assembled_at: string;
  project: NarrativeProjectContext;
  run: NarrativeRunContext;
  ecosystem: NarrativeEcosystemContext;
  metrics: NarrativeMetricsContext;
  observations: NarrativeObservationContext | null;
  risk: NarrativeRiskContext;
  restoration: NarrativeRestorationContext;
  hydrology: NarrativeHydrologyContext;
  historical: NarrativeHistoricalContext;
  validation: NarrativeValidationContext;
  review: NarrativeReviewContext;
  available_assets: string[];
}
```

Assembly entry point: `buildNarrativeInput(params: NarrativeInputBuildParams)`. Accepts `MetricsJson`, `ObservationsJson`, `EvidenceManifest`, validation summary, review record, and a loose project shape. Returns a fully typed `NarrativeInput`.

---

## Feature 2 — Section Definitions

11 report sections are defined in `NARRATIVE_SECTION_DEFINITIONS`. Each section has an explicit contract:

```typescript
interface NarrativeSectionDefinition {
  id: NarrativeSectionId;
  title: string;
  intent: string;
  required_inputs: string[];    // NarrativeInput paths that must be non-null
  optional_inputs: string[];    // NarrativeInput paths that enrich the section
  allowed_assets: string[];     // asset filenames the section may reference
  max_chars: number;            // character budget for AI narrative text
  min_claims: number;           // minimum NarrativeClaims required
  claims_required: boolean;     // if true, section is blocked without claims
}
```

**Sections:**

| ID | Title | Max Chars | Claims Required |
|---|---|---|---|
| `executive_summary` | Executive Summary | 800 | Yes |
| `project_overview` | Project Overview | 600 | No |
| `vegetation_analysis` | Vegetation & Spectral Analysis | 700 | Yes |
| `thermal_analysis` | Thermal Analysis | 500 | No |
| `land_use_analysis` | Land Use & Cover Analysis | 500 | No |
| `historical_change` | Historical Change Analysis | 700 | Yes |
| `hydrology_assessment` | Hydrology Assessment | 500 | No |
| `restoration_suitability` | Restoration Suitability | 600 | No |
| `risk_assessment` | Ecological Risk Assessment | 600 | Yes |
| `recommendations` | Recommendations | 700 | Yes |
| `monitoring_priorities` | Monitoring Priorities | 500 | No |

---

## Feature 3 — Evidence Grounding Rules

10 deterministic rules (GR-001–GR-010) in `GROUNDING_RULES_V1` define what a narrative is and is not allowed to reference.

| Rule | Applies To | Enforcement |
|---|---|---|
| GR-001 | All sections | Every number must have a `NarrativeClaim` with a verifiable `source_path` |
| GR-002 | All sections | Asset filenames must exist in `available_assets` |
| GR-003 | All sections | Observation IDs must exist in `ObservationsJson` for this run |
| GR-004 | `executive_summary` | `ndvi_mean` must be non-null; trust or risk score must be present |
| GR-005 | `thermal_analysis` | Section must not be generated if `metrics.thermal` is null |
| GR-006 | `historical_change` | Section requires `historical.trend_direction` — cannot be inferred from NDVI alone |
| GR-007 | `hydrology_assessment` | Requires `hydrology.runoff_risk`; slope/stress only if non-null |
| GR-008 | `recommendations` | Every recommendation must anchor to at least one `EvidenceObservation.id` |
| GR-009 | `risk_assessment`, `executive_summary` | Risk score must match `risk.overall_risk_score` exactly (not rounded independently) |
| GR-010 | `monitoring_priorities` | Future dates require `project.next_monitoring_due` to be non-null |

**Forbidden source types for all sections:** `inference`, `estimation`, `external_data`, `model_output`

Evaluation: `evaluateGroundingCompliance(input, sectionId, ruleSet?)` → `GroundingComplianceResult`

---

## Feature 4 — Claim Registry

Every numeric value, risk classification, or observation reference in a narrative must be registered as a `NarrativeClaim` before the narrative is accepted.

```typescript
interface NarrativeClaim {
  id: string;                    // "claim-001", "claim-002", ...
  narrative_id: string;
  section_id: NarrativeSectionId;
  value_type: ClaimValueType;    // "number" | "classification" | "observation_ref" | "asset_ref" | "text"
  source_type: AllowedEvidenceSourceType;
  source_path: string;           // dot-path into NarrativeInput
  claimed_value: number | string | null;
  evidence_value: number | string | null;
  confidence: number;            // 0–100
  validation_status: "pending" | "verified" | "rejected";
  rejection_reason: string | null;
}
```

**`validateClaimRegistry(registry, input)`** cross-checks all claims:
- `asset_not_found` — asset filename not in `available_assets`
- `observation_not_found` — observation ID not in `ObservationsJson`
- `path_not_found` — source_path resolves to null
- `value_mismatch` — claimed number differs from evidence by more than 0.001

Returns `{ report: ClaimValidationReport; updatedRegistry: ClaimRegistry }`.

---

## Feature 5 — Narrative Validator

`validateNarrativeInput(input)` runs before any narrative generation attempt. Returns a scored `NarrativeValidationResult`.

**Score:** starts at 100, each issue subtracts its `penalty`.

| Issue Code | Severity | Penalty |
|---|---|---|
| `MISSING_REQUIRED_METRIC` | error | 25 |
| `VALIDATION_FAILED` | error | 20 |
| `VALIDATION_STATE_UNKNOWN` | error | 15 |
| `SECTION_MISSING_REQUIRED_INPUT` | warning | 10 |
| `EMPTY_OBSERVATIONS` | warning | 10 |
| `INCOMPLETE_DOMAIN_SECTION` | warning | 8 |
| `NULL_DOMAIN_SECTION` | warning | 5 |
| `ORPHAN_OBSERVATION_METRIC` | warning | 5 |
| `ASSET_NOT_AVAILABLE` | warning | 3 |
| `REVIEW_STATE_INVALID` | warning | 3 |
| `SECTION_MISSING_OPTIONAL_INPUT` | warning | 2 |

**Status:** `fail` if any errors, `warn` if any warnings, `pass` if clean.

Output includes `generatable_sections` (safe to generate) and `blocked_sections` (missing required inputs with `claims_required: true`).

---

## Feature 6 — Report Injection Contract

`NarrativeInjectionMap` is the insertion surface for future AI text inside `evidence-report-builder.ts`. All 11 sections have a corresponding `NarrativePlaceholder` slot.

```typescript
interface NarrativePlaceholder {
  section_id: NarrativeSectionId;
  label: string;
  max_chars: number;
  required: boolean;
  generated_text: string | null;  // null until AI phase populates it
  claim_ids: string[];
  grounding_verified: boolean;
}
```

`createEmptyNarrativeInjectionMap(runId, projectId)` creates all 11 slots with `generated_text: null`.

`buildReportModel(params)` accepts an optional `narrativeInjection?: NarrativeInjectionMap | null`. Each report section calls `narrativePlaceholderText(sectionId, injection)`:
- If `generated_text` is present and `grounding_verified` is true → returns the AI text.
- Otherwise → returns a standardized `[NARRATIVE_PLACEHOLDER — {sectionId}]` string.

**Invariant:** `NarrativePlaceholder` is never populated by the report builder itself.

---

## Feature 7 — Intelligence Hub Readiness

Three slots define the readiness state for the Intelligence Hub UI:

```typescript
interface NarrativeHubReadinessContract {
  executive_summary_card: ExecutiveSummaryCardSlot;
  recommendations_panel: RecommendationsPanelSlot;
  monitoring_priorities_panel: MonitoringPrioritiesPanelSlot;
}
```

`buildNarrativeHubReadiness(input)` derives hub state purely from `NarrativeInput` — no AI required. Returns `ready: true` for each slot when its required inputs are non-null.

---

## Feature 8 — Schema Versioning

```typescript
type NarrativeSchemaVersion = "1.0" | "2.0" | "3.0";
```

`NARRATIVE_VERSION_REGISTRY` documents each version:

| Version | Key Capabilities |
|---|---|
| `1.0` | Base contract. All 11 sections. Grounding rules GR-001–GR-010. Claim registry v1. |
| `2.0` | Breaking: biodiversity indices, carbon sequestration context, multi-polygon runs. |
| `3.0` | Breaking: multi-language narratives, VCS/Gold Standard methodology tags, external verifier API surface. |

---

## Future AI Integration Points

When an LLM is integrated, the correct entry sequence is:

1. **Assemble** `NarrativeInput` via `buildNarrativeInput()`.
2. **Validate** input via `validateNarrativeInput()` — abort if `status === "fail"`.
3. **Check grounding** for each generatable section via `evaluateGroundingCompliance()`.
4. **Generate** narrative text for each non-blocked section (using a compliant LLM call).
5. **Register claims** via `registerClaim()` for every number and observation reference in the output.
6. **Validate claims** via `validateClaimRegistry()` — reject sections with violations.
7. **Inject** verified text into `NarrativeInjectionMap` with `grounding_verified: true`.
8. **Pass** the injection map to `buildReportModel({ ..., narrativeInjection })`.

No AI may be called before step 1 is complete and step 2 returns `pass` or `warn`.

---

## Remaining Gaps (Not Yet Implemented)

- No LLM prompt templates exist — deferred to a future phase.
- `NarrativeRestorationContext.recommended_actions` is always `[]` — `RestorationMetrics` does not expose this field yet.
- Hub readiness API endpoints not yet wired to the Intelligence Hub UI.
- No persistence layer for `ClaimRegistry` or `NarrativeInjectionMap` — currently in-memory only.
- Schema version `"2.0"` and `"3.0"` fields are placeholders with no corresponding evidence pipeline changes.
