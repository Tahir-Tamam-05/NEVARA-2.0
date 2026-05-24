/**
 * AI Narrative Contract Layer — Architecture Only
 *
 * Blueprint Rule: GEE computes all numbers. AI writes all words.
 * AI must NEVER invent, estimate, or paraphrase numeric values from the evidence package.
 * Every number cited in a narrative must have a traceable source_path in NarrativeInput.
 *
 * This module defines:
 *   1. NarrativeInput        — canonical evidence-backed data model for future AI consumption
 *   2. NarrativeSectionDef   — explicit per-section input/output contracts (Feature 2)
 *   3. NarrativeHubContract  — Intelligence Hub readiness contract (Feature 7)
 *   4. NarrativeVersionMeta  — versioned schema registry (Feature 8)
 *   5. buildNarrativeInput() — assembles NarrativeInput from evidence package artifacts
 *
 * No AI is called here. This is the contract surface, not the execution layer.
 */

import type {
  MetricsJson,
  EvidenceManifest,
  EvidenceValidationSummary,
} from "../evidence/evidenceTypes";
import type { ObservationsJson, EvidenceObservation } from "./observation-engine";
import type { ReportReviewRecord, ReportReviewStatus } from "../reports/report-review-service";

// ── Schema versioning ────────────────────────────────────────────────────────

export type NarrativeSchemaVersion = "1.0" | "2.0" | "3.0";

export interface NarrativeVersionMetadata {
  schema_version: NarrativeSchemaVersion;
  released_at: string;
  capabilities: string[];
  breaking_changes_from_previous: string[];
  deprecated_fields: string[];
}

export const NARRATIVE_VERSION_REGISTRY: Record<NarrativeSchemaVersion, NarrativeVersionMetadata> = {
  "1.0": {
    schema_version: "1.0",
    released_at: "2026-05-24",
    capabilities: [
      "vegetation_narrative",
      "thermal_narrative",
      "lulc_narrative",
      "historical_narrative",
      "risk_narrative",
      "hydrology_narrative",
      "restoration_narrative",
      "executive_summary",
      "recommendations",
      "monitoring_priorities",
    ],
    breaking_changes_from_previous: [],
    deprecated_fields: [],
  },
  "2.0": {
    schema_version: "2.0",
    released_at: "TBD",
    capabilities: [
      "all_v1_capabilities",
      "multi_run_comparison_narrative",
      "carbon_credit_narrative",
      "stakeholder_summary",
    ],
    breaking_changes_from_previous: [
      "NarrativeInput.observations becomes required (was optional in v1.0)",
      "NarrativeSectionInput.allowed_metrics becomes a strict allowlist",
    ],
    deprecated_fields: ["NarrativeProjectContext.legacy_id"],
  },
  "3.0": {
    schema_version: "3.0",
    released_at: "TBD",
    capabilities: [
      "all_v2_capabilities",
      "multi_language_narrative",
      "policy_compliance_narrative",
      "credit_verification_narrative",
    ],
    breaking_changes_from_previous: [
      "ClaimRegistry becomes required on every NarrativeOutput",
      "ExecutiveSummary word count capped at 250",
    ],
    deprecated_fields: [
      "NarrativeReviewContext.review_notes (replaced by structured review_findings)",
    ],
  },
};

// ── Context sub-types ─────────────────────────────────────────────────────────

export interface NarrativeProjectContext {
  project_id: string;
  project_name: string | null;
  location: string | null;
  area_ha: number | null;
  organization: string | null;
  monitoring_frequency: string | null;
  baseline_completed_at: string | null;
  next_monitoring_due: string | null;
}

export interface NarrativeRunContext {
  run_id: string;
  schema_version: string;
  generated_at: string;
  cycle_type: string;
  triggered_by: string;
  start_date: string;
  end_date: string;
  satellite_source: string;
  cloud_cover_pct: number | null;
  fallback_used: boolean;
  observation_count: number;
}

export interface NarrativeEcosystemContext {
  trust_score: number | null;
  confidence: string | null;
  ecosystem_health_index: number | null;
  ndvi_delta_pct: number | null;
  baseline_ndvi: number | null;
}

export interface NarrativeMetricsContext {
  vegetation: MetricsJson["vegetation"];
  thermal: MetricsJson["thermal"] | null;
  lulc: MetricsJson["lulc"] | null;
  historical: MetricsJson["historical"] | null;
  hydrology: MetricsJson["hydrology"] | null;
  restoration: MetricsJson["restoration"] | null;
  risk: MetricsJson["risk"] | null;
  boundary: MetricsJson["boundary"];
}

export interface NarrativeObservationContext {
  total_count: number;
  by_severity: {
    critical: EvidenceObservation[];
    high: EvidenceObservation[];
    moderate: EvidenceObservation[];
    low: EvidenceObservation[];
  };
  by_category: Record<string, EvidenceObservation[]>;
  highest_priority: EvidenceObservation | null;
}

export interface NarrativeRiskContext {
  overall_risk_score: number | null;
  intervention_urgency: string | null;
  monitoring_priority: string | null;
  restoration_priority: string | null;
  risk_level: "low" | "moderate" | "high" | null;
}

export interface NarrativeRestorationContext {
  suitability_score: number | null;
  priority_level: string | null;
  recommended_actions: string[];
}

export interface NarrativeHydrologyContext {
  mean_elevation: number | null;
  mean_slope: number | null;
  runoff_risk: string | null;
  hydro_stress_score: number | null;
}

export interface NarrativeHistoricalContext {
  baseline_year: number | null;
  current_year: number | null;
  trend_direction: "improving" | "declining" | "stable" | null;
  trend_strength: number | null;
  year_count: number;
  ndvi_range: { min: number | null; max: number | null };
}

export interface NarrativeValidationContext {
  status: EvidenceValidationSummary["status"] | null;
  score: number | null;
  warnings: string[];
  errors: string[];
  missing_assets: string[];
  generated_assets: string[];
  is_report_eligible: boolean;
}

export interface NarrativeReviewContext {
  status: ReportReviewStatus | null;
  review_notes: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  published_at: string | null;
  is_published: boolean;
  is_approved: boolean;
}

// ── Canonical NarrativeInput ──────────────────────────────────────────────────

export interface NarrativeInput {
  /** Schema version of this NarrativeInput contract. Must match an entry in NARRATIVE_VERSION_REGISTRY. */
  schema_version: NarrativeSchemaVersion;
  /** ISO8601 timestamp when this NarrativeInput was assembled. */
  assembled_at: string;
  /** Evidence package identifiers. */
  project: NarrativeProjectContext;
  run: NarrativeRunContext;
  ecosystem: NarrativeEcosystemContext;
  /** All metrics from metrics.json, structured by domain. */
  metrics: NarrativeMetricsContext;
  /** Structured observations from observations.json. Null if not yet generated. */
  observations: NarrativeObservationContext | null;
  risk: NarrativeRiskContext;
  restoration: NarrativeRestorationContext;
  hydrology: NarrativeHydrologyContext;
  historical: NarrativeHistoricalContext;
  validation: NarrativeValidationContext;
  review: NarrativeReviewContext;
  /** Names of evidence asset files present in the evidence package (e.g. "ndvi.png"). */
  available_assets: string[];
}

// ── Section definitions (Feature 2) ──────────────────────────────────────────

export type NarrativeSectionId =
  | "executive_summary"
  | "project_overview"
  | "vegetation_analysis"
  | "thermal_analysis"
  | "land_use_analysis"
  | "historical_change"
  | "hydrology_assessment"
  | "restoration_suitability"
  | "risk_assessment"
  | "recommendations"
  | "monitoring_priorities";

export interface NarrativeSectionDefinition {
  id: NarrativeSectionId;
  title: string;
  /** Paths within NarrativeInput that must be non-null for this section to be generated. */
  required_inputs: string[];
  /** Paths within NarrativeInput that enrich the section but are not blocking. */
  optional_inputs: string[];
  /** Evidence assets that this section is allowed to reference by filename. */
  allowed_assets: string[];
  /** Maximum character count for the generated narrative text. */
  max_chars: number;
  /** Minimum number of grounded metric citations required. */
  min_claims: number;
  /** When true, this section MUST have a corresponding NarrativeClaim for every numeric value. */
  claims_required: boolean;
  /** A plain-language description of what this section should convey. */
  intent: string;
}

export const NARRATIVE_SECTION_DEFINITIONS: Record<NarrativeSectionId, NarrativeSectionDefinition> = {
  executive_summary: {
    id: "executive_summary",
    title: "Executive Summary",
    required_inputs: [
      "ecosystem.trust_score",
      "metrics.vegetation.ndvi_mean",
      "risk.overall_risk_score",
      "risk.intervention_urgency",
      "validation.status",
    ],
    optional_inputs: [
      "historical.trend_direction",
      "historical.trend_strength",
      "restoration.suitability_score",
      "hydrology.runoff_risk",
    ],
    allowed_assets: ["ndvi.png", "risk.png"],
    max_chars: 800,
    min_claims: 3,
    claims_required: true,
    intent: "Provide a concise overview of ecological health, key risk findings, and recommended urgency of intervention. Reference trust score, NDVI, and risk score.",
  },
  project_overview: {
    id: "project_overview",
    title: "Project Overview",
    required_inputs: [
      "project.project_name",
      "project.area_ha",
      "run.cycle_type",
      "run.satellite_source",
      "metrics.boundary",
    ],
    optional_inputs: [
      "project.organization",
      "project.location",
      "project.monitoring_frequency",
      "run.cloud_cover_pct",
    ],
    allowed_assets: ["boundary-overview.png"],
    max_chars: 600,
    min_claims: 1,
    claims_required: true,
    intent: "Describe the project location, monitoring methodology, satellite data source, and boundary metrics.",
  },
  vegetation_analysis: {
    id: "vegetation_analysis",
    title: "Vegetation Analysis",
    required_inputs: [
      "metrics.vegetation.ndvi_mean",
      "metrics.vegetation.evi_mean",
      "metrics.vegetation.ndmi_mean",
      "metrics.vegetation.bsi_mean",
    ],
    optional_inputs: [
      "metrics.vegetation.ndvi_min",
      "metrics.vegetation.ndvi_max",
      "metrics.vegetation.savi_mean",
      "metrics.vegetation.ndwi_mean",
      "metrics.vegetation.nbr_mean",
      "observations.by_category.vegetation",
    ],
    allowed_assets: ["ndvi.png", "ndwi.png"],
    max_chars: 700,
    min_claims: 4,
    claims_required: true,
    intent: "Interpret NDVI, EVI, SAVI, NDWI, NDMI, NBR, and BSI values. Describe canopy density, vegetation health, moisture stress, and burn risk.",
  },
  thermal_analysis: {
    id: "thermal_analysis",
    title: "Thermal Analysis",
    required_inputs: ["metrics.thermal.lst_mean"],
    optional_inputs: [
      "metrics.thermal.lst_min",
      "metrics.thermal.lst_max",
      "metrics.thermal.acquisition_date",
      "observations.by_category.thermal",
    ],
    allowed_assets: ["lst.png"],
    max_chars: 500,
    min_claims: 1,
    claims_required: true,
    intent: "Describe surface temperature conditions, heat stress risk, and relationship to vegetation stress.",
  },
  land_use_analysis: {
    id: "land_use_analysis",
    title: "Land Use Analysis",
    required_inputs: ["metrics.lulc.vegetation_pct"],
    optional_inputs: [
      "metrics.lulc.water_pct",
      "metrics.lulc.barren_pct",
      "metrics.lulc.builtup_pct",
      "metrics.lulc.other_pct",
      "observations.by_category.land_use",
    ],
    allowed_assets: ["lulc.png"],
    max_chars: 500,
    min_claims: 2,
    claims_required: true,
    intent: "Describe the land cover composition: vegetation, water, barren, and built-up fractions. Identify land-use pressure signals.",
  },
  historical_change: {
    id: "historical_change",
    title: "Historical Change Analysis",
    required_inputs: [
      "historical.trend_direction",
      "historical.trend_strength",
      "historical.baseline_year",
      "historical.current_year",
    ],
    optional_inputs: [
      "historical.year_count",
      "historical.ndvi_range",
      "observations.by_category.historical_change",
      "metrics.historical.yearly_metrics",
    ],
    allowed_assets: ["historical-trend.png"],
    max_chars: 700,
    min_claims: 2,
    claims_required: true,
    intent: "Interpret the multi-year NDVI trajectory. Describe whether the ecosystem is recovering, degrading, or stable. Cite trend direction, strength, and year span.",
  },
  hydrology_assessment: {
    id: "hydrology_assessment",
    title: "Hydrology Assessment",
    required_inputs: [
      "hydrology.runoff_risk",
      "hydrology.mean_elevation",
    ],
    optional_inputs: [
      "hydrology.mean_slope",
      "hydrology.hydro_stress_score",
      "observations.by_category.hydrology",
    ],
    allowed_assets: ["hydrology.png"],
    max_chars: 500,
    min_claims: 1,
    claims_required: true,
    intent: "Describe terrain, slope, runoff risk, and hydrological stress. Identify water-related ecological pressure.",
  },
  restoration_suitability: {
    id: "restoration_suitability",
    title: "Restoration Suitability",
    required_inputs: ["restoration.suitability_score"],
    optional_inputs: [
      "restoration.priority_level",
      "restoration.recommended_actions",
      "observations.by_category.restoration",
    ],
    allowed_assets: ["restoration.png"],
    max_chars: 600,
    min_claims: 1,
    claims_required: true,
    intent: "Describe the restoration suitability score, priority classification, and recommended intervention actions.",
  },
  risk_assessment: {
    id: "risk_assessment",
    title: "Ecological Risk Assessment",
    required_inputs: [
      "risk.overall_risk_score",
      "risk.intervention_urgency",
      "risk.monitoring_priority",
    ],
    optional_inputs: [
      "risk.restoration_priority",
      "risk.risk_level",
      "observations.by_category.risk",
      "metrics.risk",
    ],
    allowed_assets: ["risk.png"],
    max_chars: 600,
    min_claims: 2,
    claims_required: true,
    intent: "Provide a unified ecological risk assessment. Cite the overall risk score, intervention urgency, and monitoring priority recommendation.",
  },
  recommendations: {
    id: "recommendations",
    title: "Recommendations",
    required_inputs: [
      "risk.intervention_urgency",
      "risk.monitoring_priority",
      "observations",
    ],
    optional_inputs: [
      "restoration.recommended_actions",
      "observations.highest_priority",
      "historical.trend_direction",
      "hydrology.runoff_risk",
    ],
    allowed_assets: [],
    max_chars: 700,
    min_claims: 2,
    claims_required: true,
    intent: "Provide prioritised, actionable recommendations grounded in observation findings and risk scores. Reference specific observations by ID.",
  },
  monitoring_priorities: {
    id: "monitoring_priorities",
    title: "Monitoring Priorities",
    required_inputs: [
      "risk.monitoring_priority",
      "run.cycle_type",
      "project.monitoring_frequency",
    ],
    optional_inputs: [
      "project.next_monitoring_due",
      "historical.trend_direction",
      "validation.is_report_eligible",
    ],
    allowed_assets: [],
    max_chars: 500,
    min_claims: 1,
    claims_required: false,
    intent: "Specify monitoring cycle recommendations, next monitoring due date, and any critical indicators that need increased frequency.",
  },
};

// ── Intelligence Hub readiness contract (Feature 7) ──────────────────────────

export interface ExecutiveSummaryCardSlot {
  /** Slot identifier shown in the hub UI. */
  slot_id: "executive_summary_card";
  /** Which NarrativeInput path backs this KPI value. */
  ecosystem_health_source: "metrics.trust.ecosystem_health_index | risk.overall_risk_score";
  quality_grade_source: "validation.score | validation.status";
  trajectory_source: "historical.trend_direction | historical.trend_strength";
  monitoring_source: "project.next_monitoring_due | run.run_id";
  /** True when the NarrativeInput has sufficient data to populate this card. */
  is_ready: boolean;
  /** Missing sources that prevent the card from being complete. */
  missing_sources: string[];
}

export interface RecommendationsPanelSlot {
  slot_id: "recommendations_panel";
  /** Source observations ordered by severity for display. */
  observation_source: "observations.by_severity.critical | observations.by_severity.high";
  /** Source for action text. */
  action_source: "restoration.recommended_actions | observations.by_category.risk";
  is_ready: boolean;
  missing_sources: string[];
}

export interface MonitoringPrioritiesPanelSlot {
  slot_id: "monitoring_priorities_panel";
  frequency_source: "project.monitoring_frequency | risk.monitoring_priority";
  next_due_source: "project.next_monitoring_due";
  priority_source: "risk.monitoring_priority | risk.intervention_urgency";
  is_ready: boolean;
  missing_sources: string[];
}

export interface NarrativeHubReadinessContract {
  schema_version: NarrativeSchemaVersion;
  run_id: string;
  project_id: string;
  evaluated_at: string;
  executive_summary_card: ExecutiveSummaryCardSlot;
  recommendations_panel: RecommendationsPanelSlot;
  monitoring_priorities_panel: MonitoringPrioritiesPanelSlot;
  /** True when all three hub slots are ready. */
  hub_ready: boolean;
}

// ── Builder function ──────────────────────────────────────────────────────────

export interface NarrativeInputBuildParams {
  metrics: MetricsJson;
  observations: ObservationsJson | null;
  manifest: EvidenceManifest | null;
  validation: EvidenceValidationSummary | null;
  review: ReportReviewRecord | null;
  project: {
    project_name?: string | null;
    location?: string | null;
    area_ha?: number | null;
    area?: number | null;
    organization?: string | null;
    monitoringFrequency?: string | null;
    baselineCompletedAt?: Date | null;
    nextMonitoringDue?: Date | null;
  } | null;
  schema_version?: NarrativeSchemaVersion;
}

function buildObservationContext(obs: ObservationsJson | null): NarrativeObservationContext | null {
  if (!obs || obs.observations.length === 0) return null;
  const all = obs.observations;
  const bySeverity = {
    critical: all.filter((o) => o.severity === "critical"),
    high: all.filter((o) => o.severity === "high"),
    moderate: all.filter((o) => o.severity === "moderate"),
    low: all.filter((o) => o.severity === "low"),
  };
  const byCategory: Record<string, EvidenceObservation[]> = {};
  for (const o of all) {
    if (!byCategory[o.category]) byCategory[o.category] = [];
    byCategory[o.category]!.push(o);
  }
  const highestPriority =
    bySeverity.critical[0] ?? bySeverity.high[0] ?? bySeverity.moderate[0] ?? bySeverity.low[0] ?? null;

  return { total_count: all.length, by_severity: bySeverity, by_category: byCategory, highest_priority: highestPriority };
}

function buildAvailableAssets(manifest: EvidenceManifest | null): string[] {
  if (!manifest) return [];
  return manifest.assets.map((a) => a.filename);
}

function buildValidationContext(
  validation: EvidenceValidationSummary | null,
): NarrativeValidationContext {
  if (!validation) {
    return {
      status: null,
      score: null,
      warnings: [],
      errors: [],
      missing_assets: [],
      generated_assets: [],
      is_report_eligible: false,
    };
  }
  return {
    status: validation.status,
    score: validation.score,
    warnings: validation.warnings,
    errors: validation.errors,
    missing_assets: validation.missing_assets,
    generated_assets: validation.generated_assets,
    is_report_eligible: validation.status === "pass",
  };
}

function buildReviewContext(review: ReportReviewRecord | null): NarrativeReviewContext {
  if (!review) {
    return {
      status: null,
      review_notes: null,
      reviewed_by: null,
      reviewed_at: null,
      published_at: null,
      is_published: false,
      is_approved: false,
    };
  }
  return {
    status: review.status,
    review_notes: review.reviewNotes ?? null,
    reviewed_by: review.reviewedBy ?? null,
    reviewed_at: review.reviewedAt ?? null,
    published_at: review.publishedAt ?? null,
    is_published: review.status === "published",
    is_approved: review.status === "approved" || review.status === "published",
  };
}

/** Assemble a canonical NarrativeInput from an evidence package. Pure data mapping — no AI. */
export function buildNarrativeInput(params: NarrativeInputBuildParams): NarrativeInput {
  const { metrics, observations, manifest, validation, review, project, schema_version = "1.0" } = params;
  const m = metrics;
  const hist = m.historical ?? null;
  const hydro = m.hydrology ?? null;
  const rest = m.restoration ?? null;
  const risk = m.risk ?? null;

  return {
    schema_version,
    assembled_at: new Date().toISOString(),

    project: {
      project_id: m.project_id,
      project_name: project?.project_name ?? null,
      location: project?.location ?? null,
      area_ha: project?.area_ha ?? project?.area ?? m.boundary.area_ha,
      organization: project?.organization ?? null,
      monitoring_frequency: project?.monitoringFrequency ?? null,
      baseline_completed_at: project?.baselineCompletedAt?.toISOString() ?? null,
      next_monitoring_due: project?.nextMonitoringDue?.toISOString() ?? null,
    },

    run: {
      run_id: m.run_id,
      schema_version: m.schema_version,
      generated_at: m.generated_at,
      cycle_type: m.monitoring.cycle_type,
      triggered_by: m.monitoring.triggered_by,
      start_date: m.monitoring.start_date,
      end_date: m.monitoring.end_date,
      satellite_source: m.monitoring.satellite_source,
      cloud_cover_pct: m.monitoring.cloud_cover_pct,
      fallback_used: m.monitoring.fallback_used,
      observation_count: m.monitoring.observation_count,
    },

    ecosystem: {
      trust_score: m.trust.trust_score,
      confidence: m.trust.confidence,
      ecosystem_health_index: m.trust.ecosystem_health_index,
      ndvi_delta_pct: m.trust.ndvi_delta_pct,
      baseline_ndvi: m.trust.baseline_ndvi,
    },

    metrics: {
      vegetation: m.vegetation,
      thermal: m.thermal ?? null,
      lulc: m.lulc ?? null,
      historical: hist,
      hydrology: hydro,
      restoration: rest,
      risk,
      boundary: m.boundary,
    },

    observations: buildObservationContext(observations),

    risk: {
      overall_risk_score: risk?.overall_risk_score ?? null,
      intervention_urgency: risk?.intervention_urgency ?? null,
      monitoring_priority: risk?.monitoring_priority ?? null,
      restoration_priority: risk?.restoration_priority ?? null,
      risk_level: risk
        ? (risk.overall_risk_score >= 70 ? "high" : risk.overall_risk_score >= 40 ? "moderate" : "low")
        : null,
    },

    restoration: {
      suitability_score: rest?.suitability_score ?? null,
      priority_level: rest?.priority_level ?? null,
      recommended_actions: [],
    },

    hydrology: {
      mean_elevation: hydro?.mean_elevation ?? null,
      mean_slope: hydro?.mean_slope ?? null,
      runoff_risk: hydro?.runoff_risk ?? null,
      hydro_stress_score: hydro?.hydro_stress_score ?? null,
    },

    historical: {
      baseline_year: hist?.baseline_year ?? null,
      current_year: hist?.current_year ?? null,
      trend_direction: hist?.trend_direction ?? null,
      trend_strength: hist?.trend_strength ?? null,
      year_count: hist?.yearly_metrics?.length ?? 0,
      ndvi_range: hist
        ? {
            min: hist.yearly_metrics.reduce<number | null>((acc, y) =>
              y.ndvi_mean !== null ? (acc === null ? y.ndvi_mean : Math.min(acc, y.ndvi_mean)) : acc, null),
            max: hist.yearly_metrics.reduce<number | null>((acc, y) =>
              y.ndvi_mean !== null ? (acc === null ? y.ndvi_mean : Math.max(acc, y.ndvi_mean)) : acc, null),
          }
        : { min: null, max: null },
    },

    validation: buildValidationContext(validation),
    review: buildReviewContext(review),
    available_assets: buildAvailableAssets(manifest),
  };
}

/** Build the Intelligence Hub readiness contract from a NarrativeInput. */
export function buildNarrativeHubReadiness(input: NarrativeInput): NarrativeHubReadinessContract {
  const exMissing: string[] = [];
  if (input.ecosystem.trust_score === null && input.risk.overall_risk_score === null)
    exMissing.push("ecosystem.trust_score or risk.overall_risk_score");
  if (input.metrics.vegetation.ndvi_mean === null) exMissing.push("metrics.vegetation.ndvi_mean");
  if (input.validation.status === null) exMissing.push("validation.status");

  const recMissing: string[] = [];
  if (!input.observations || input.observations.total_count === 0)
    recMissing.push("observations (non-empty)");
  if (input.risk.intervention_urgency === null) recMissing.push("risk.intervention_urgency");

  const monMissing: string[] = [];
  if (!input.project.monitoring_frequency && input.risk.monitoring_priority === null)
    monMissing.push("project.monitoring_frequency or risk.monitoring_priority");

  const execReady = exMissing.length === 0;
  const recReady = recMissing.length === 0;
  const monReady = monMissing.length === 0;

  return {
    schema_version: input.schema_version,
    run_id: input.run.run_id,
    project_id: input.project.project_id,
    evaluated_at: new Date().toISOString(),
    executive_summary_card: {
      slot_id: "executive_summary_card",
      ecosystem_health_source: "metrics.trust.ecosystem_health_index | risk.overall_risk_score",
      quality_grade_source: "validation.score | validation.status",
      trajectory_source: "historical.trend_direction | historical.trend_strength",
      monitoring_source: "project.next_monitoring_due | run.run_id",
      is_ready: execReady,
      missing_sources: exMissing,
    },
    recommendations_panel: {
      slot_id: "recommendations_panel",
      observation_source: "observations.by_severity.critical | observations.by_severity.high",
      action_source: "restoration.recommended_actions | observations.by_category.risk",
      is_ready: recReady,
      missing_sources: recMissing,
    },
    monitoring_priorities_panel: {
      slot_id: "monitoring_priorities_panel",
      frequency_source: "project.monitoring_frequency | risk.monitoring_priority",
      next_due_source: "project.next_monitoring_due",
      priority_source: "risk.monitoring_priority | risk.intervention_urgency",
      is_ready: monReady,
      missing_sources: monMissing,
    },
    hub_ready: execReady && recReady && monReady,
  };
}
