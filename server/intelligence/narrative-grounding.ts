/**
 * Evidence Grounding Rules — AI Narrative Contract Layer
 *
 * Defines what a future AI narrative is ALLOWED to reference and what is FORBIDDEN.
 * Every rule is deterministic — no AI is involved in rule evaluation.
 *
 * Blueprint Rule: GEE computes all numbers. AI writes all words.
 * A grounding violation means a narrative cited a value that was not present in
 * the evidence package, or cited a path that does not exist in NarrativeInput.
 */

import type { NarrativeInput, NarrativeSectionId } from "./narrative-contract";

// ── Allowed source types ─────────────────────────────────────────────────────

export type AllowedEvidenceSourceType =
  | "metrics"      // field in NarrativeInput.metrics
  | "observation"  // EvidenceObservation from NarrativeInput.observations
  | "asset"        // filename in NarrativeInput.available_assets
  | "validation"   // field in NarrativeInput.validation
  | "ecosystem"    // field in NarrativeInput.ecosystem
  | "risk"         // field in NarrativeInput.risk
  | "restoration"  // field in NarrativeInput.restoration
  | "hydrology"    // field in NarrativeInput.hydrology
  | "historical"   // field in NarrativeInput.historical
  | "project"      // field in NarrativeInput.project
  | "run";         // field in NarrativeInput.run

export const FORBIDDEN_SOURCE_TYPES = ["inference", "estimation", "external_data", "model_output"] as const;
export type ForbiddenSourceType = typeof FORBIDDEN_SOURCE_TYPES[number];

// ── Grounding rule types ─────────────────────────────────────────────────────

export interface GroundingRule {
  /** Unique rule identifier (e.g., "GR-001"). */
  id: string;
  /** Human-readable description of what this rule enforces. */
  description: string;
  /** Which section(s) this rule applies to. "all" means all sections. */
  applies_to: NarrativeSectionId[] | "all";
  /** The allowed source types for any claim in this rule's scope. */
  allowed_source_types: AllowedEvidenceSourceType[];
  /** Source types explicitly forbidden by this rule. */
  forbidden_source_types: ForbiddenSourceType[];
  /** Specific NarrativeInput paths that are required to exist (non-null) before the section may be generated. */
  required_paths: string[];
  /** When true, a missing required_path must cause a FAIL, not WARN. */
  hard_fail_on_missing: boolean;
  /** Additional invariant checked at runtime. Null means no extra check. */
  invariant_description: string | null;
  /** RFC-style severity of violations: error causes fail, warning causes warn. */
  violation_severity: "error" | "warning";
}

export interface GroundingViolation {
  rule_id: string;
  section_id: NarrativeSectionId | "global";
  severity: "error" | "warning";
  description: string;
  /** The NarrativeInput path that was violated or missing. */
  source_path: string | null;
  /** The actual value found (or null if path was missing). */
  found_value: unknown;
}

export interface GroundingRuleSet {
  version: string;
  description: string;
  rules: GroundingRule[];
}

// ── Grounding rules v1 ───────────────────────────────────────────────────────

export const GROUNDING_RULES_V1: GroundingRuleSet = {
  version: "grounding-rules-v1.0",
  description: "Base grounding rule set for NEVARA AI Narrative Contract v1.0. All numeric values cited in any narrative must be traceable to a NarrativeInput path. No invented, estimated, or inferred values are permitted.",
  rules: [
    {
      id: "GR-001",
      description: "Every numeric value cited in a narrative must have a corresponding NarrativeClaim with a verifiable source_path in NarrativeInput. No numeric value may be invented, estimated, or derived outside the evidence package.",
      applies_to: "all",
      allowed_source_types: ["metrics", "observation", "ecosystem", "risk", "restoration", "hydrology", "historical", "validation"],
      forbidden_source_types: ["inference", "estimation", "external_data", "model_output"],
      required_paths: [],
      hard_fail_on_missing: true,
      invariant_description: "For every number N in a narrative text, there must exist a NarrativeClaim where claimed_value === N and evidence_value === N and source_path is a valid NarrativeInput path.",
      violation_severity: "error",
    },
    {
      id: "GR-002",
      description: "Image asset references in a narrative must only use filenames that exist in NarrativeInput.available_assets. A narrative must not reference an asset that was not generated for this run.",
      applies_to: "all",
      allowed_source_types: ["asset"],
      forbidden_source_types: ["external_data"],
      required_paths: ["available_assets"],
      hard_fail_on_missing: true,
      invariant_description: "Every asset filename referenced in a narrative must appear in NarrativeInput.available_assets.",
      violation_severity: "error",
    },
    {
      id: "GR-003",
      description: "Observation references must use valid observation IDs from NarrativeInput.observations. An orphan observation ID (referencing an obs not in the current run) is forbidden.",
      applies_to: "all",
      allowed_source_types: ["observation"],
      forbidden_source_types: ["inference", "external_data"],
      required_paths: ["observations"],
      hard_fail_on_missing: false,
      invariant_description: "Every obs-ID cited in a narrative must appear in ObservationsJson.observations for this run.",
      violation_severity: "error",
    },
    {
      id: "GR-004",
      description: "The executive_summary section requires trust_score or overall_risk_score and ndvi_mean to be non-null. Generation is blocked if both are null.",
      applies_to: ["executive_summary"],
      allowed_source_types: ["ecosystem", "risk", "metrics"],
      forbidden_source_types: ["inference", "estimation"],
      required_paths: ["metrics.vegetation.ndvi_mean"],
      hard_fail_on_missing: true,
      invariant_description: "ecosystem.trust_score !== null OR risk.overall_risk_score !== null",
      violation_severity: "error",
    },
    {
      id: "GR-005",
      description: "Thermal section narrative must not be generated if metrics.thermal is null (workflow was skipped or returned null). A skipped section must be noted as 'data unavailable for this run'.",
      applies_to: ["thermal_analysis"],
      allowed_source_types: ["metrics"],
      forbidden_source_types: ["inference", "estimation", "model_output"],
      required_paths: ["metrics.thermal"],
      hard_fail_on_missing: false,
      invariant_description: "If metrics.thermal is null, thermal_analysis section must either be omitted or state 'LST data unavailable for this run'.",
      violation_severity: "warning",
    },
    {
      id: "GR-006",
      description: "Historical section narrative must not be generated if historical.trend_direction is null. A null trend means no multi-year data was available.",
      applies_to: ["historical_change"],
      allowed_source_types: ["historical", "metrics"],
      forbidden_source_types: ["inference", "estimation"],
      required_paths: ["historical.trend_direction", "historical.baseline_year", "historical.current_year"],
      hard_fail_on_missing: false,
      invariant_description: "historical.trend_direction must be one of 'improving', 'declining', 'stable' — never inferred from NDVI alone.",
      violation_severity: "warning",
    },
    {
      id: "GR-007",
      description: "Hydrology section narrative requires at least mean_elevation and runoff_risk. Narratives must not describe slope or hydro stress unless those values are non-null in NarrativeInput.",
      applies_to: ["hydrology_assessment"],
      allowed_source_types: ["hydrology", "metrics", "observation"],
      forbidden_source_types: ["inference", "estimation"],
      required_paths: ["hydrology.runoff_risk"],
      hard_fail_on_missing: false,
      invariant_description: "hydrology.mean_elevation !== null AND hydrology.runoff_risk !== null",
      violation_severity: "warning",
    },
    {
      id: "GR-008",
      description: "Recommendations must be grounded in at least one observation from observations.json. A recommendation without an observation anchor is a GR-008 violation.",
      applies_to: ["recommendations"],
      allowed_source_types: ["observation", "risk", "restoration"],
      forbidden_source_types: ["inference", "estimation", "model_output"],
      required_paths: ["observations"],
      hard_fail_on_missing: true,
      invariant_description: "Every recommendation must reference at least one EvidenceObservation.id.",
      violation_severity: "error",
    },
    {
      id: "GR-009",
      description: "Risk scores cited in narratives must match NarrativeInput.risk.overall_risk_score exactly. Rounded or paraphrased risk values are violations.",
      applies_to: ["risk_assessment", "executive_summary"],
      allowed_source_types: ["risk", "metrics"],
      forbidden_source_types: ["inference", "estimation"],
      required_paths: ["risk.overall_risk_score"],
      hard_fail_on_missing: false,
      invariant_description: "Cited risk score === risk.overall_risk_score (not rounded independently).",
      violation_severity: "error",
    },
    {
      id: "GR-010",
      description: "Narratives must not reference future monitoring dates unless project.next_monitoring_due is non-null. 'The next monitoring cycle is due [date]' requires a verified date source.",
      applies_to: ["monitoring_priorities"],
      allowed_source_types: ["project", "run", "risk"],
      forbidden_source_types: ["inference", "estimation"],
      required_paths: [],
      hard_fail_on_missing: false,
      invariant_description: "If a specific future date is cited, project.next_monitoring_due must be non-null.",
      violation_severity: "warning",
    },
  ],
};

// ── Grounding compliance evaluator ───────────────────────────────────────────

export interface GroundingComplianceResult {
  compliant: boolean;
  violations: GroundingViolation[];
  rules_checked: number;
  methodology_version: string;
}

/**
 * Evaluate a NarrativeInput against the grounding rule set.
 * This is a structural/completeness check — it validates the INPUT contract,
 * not the narrative text itself (text-level grounding requires a claim registry check).
 */
export function evaluateGroundingCompliance(
  input: NarrativeInput,
  sectionId: NarrativeSectionId | "global",
  ruleSet: GroundingRuleSet = GROUNDING_RULES_V1,
): GroundingComplianceResult {
  const violations: GroundingViolation[] = [];

  const applicableRules = ruleSet.rules.filter(
    (r) => r.applies_to === "all" || (Array.isArray(r.applies_to) && (r.applies_to as string[]).includes(sectionId)),
  );

  for (const rule of applicableRules) {
    for (const requiredPath of rule.required_paths) {
      const value = resolveInputPath(input, requiredPath);
      const isMissing = value === null || value === undefined;
      if (isMissing) {
        violations.push({
          rule_id: rule.id,
          section_id: sectionId,
          severity: rule.hard_fail_on_missing ? "error" : "warning",
          description: `Required path '${requiredPath}' is null or missing. Rule: ${rule.description}`,
          source_path: requiredPath,
          found_value: value,
        });
      }
    }
  }

  return {
    compliant: violations.filter((v) => v.severity === "error").length === 0,
    violations,
    rules_checked: applicableRules.length,
    methodology_version: ruleSet.version,
  };
}

/** Resolve a dot-separated path within a NarrativeInput object. */
function resolveInputPath(input: NarrativeInput, path: string): unknown {
  const parts = path.split(".");
  let current: unknown = input;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== "object") return null;
    current = (current as Record<string, unknown>)[part] ?? null;
  }
  return current;
}
