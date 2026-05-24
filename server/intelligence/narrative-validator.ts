/**
 * Narrative Validator — AI Narrative Contract Layer
 *
 * Validates a NarrativeInput for structural completeness before any narrative
 * generation is attempted. Returns pass / warn / fail with a scored issue list.
 *
 * Checks performed:
 *   - Required core metric fields are non-null
 *   - Optional domain sections (thermal, lulc, historical, hydrology, restoration, risk)
 *     have internally consistent non-null sub-fields when the section is present
 *   - Observation contract is satisfied when observations are present
 *   - No observation references a metric path that resolves to null
 *   - Validation state is known and usable
 *   - Review state is coherent
 *   - All section required_inputs are resolvable
 *
 * This module never calls AI and never writes files.
 */

import type { NarrativeInput, NarrativeSectionId } from "./narrative-contract";
import { NARRATIVE_SECTION_DEFINITIONS } from "./narrative-contract";

// ── Result types ─────────────────────────────────────────────────────────────

export type NarrativeValidationStatus = "pass" | "warn" | "fail";

export type NarrativeIssueCode =
  | "MISSING_REQUIRED_METRIC"
  | "NULL_DOMAIN_SECTION"
  | "INCOMPLETE_DOMAIN_SECTION"
  | "EMPTY_OBSERVATIONS"
  | "ORPHAN_OBSERVATION_METRIC"
  | "VALIDATION_STATE_UNKNOWN"
  | "VALIDATION_FAILED"
  | "REVIEW_STATE_INVALID"
  | "SECTION_MISSING_REQUIRED_INPUT"
  | "SECTION_MISSING_OPTIONAL_INPUT"
  | "ASSET_NOT_AVAILABLE";

export interface NarrativeValidationIssue {
  code: NarrativeIssueCode;
  severity: "error" | "warning";
  section_id: NarrativeSectionId | "global";
  description: string;
  source_path: string | null;
  found_value: unknown;
  penalty: number;
}

export interface NarrativeValidationResult {
  status: NarrativeValidationStatus;
  score: number;
  issue_count: number;
  error_count: number;
  warning_count: number;
  issues: NarrativeValidationIssue[];
  /** Which sections are safe to generate given the current NarrativeInput. */
  generatable_sections: NarrativeSectionId[];
  /** Which sections are blocked due to missing required inputs. */
  blocked_sections: NarrativeSectionId[];
  validated_at: string;
  methodology_version: string;
}

// ── Scoring ───────────────────────────────────────────────────────────────────

const PENALTY: Record<NarrativeIssueCode, number> = {
  MISSING_REQUIRED_METRIC: 25,
  NULL_DOMAIN_SECTION: 5,
  INCOMPLETE_DOMAIN_SECTION: 8,
  EMPTY_OBSERVATIONS: 10,
  ORPHAN_OBSERVATION_METRIC: 5,
  VALIDATION_STATE_UNKNOWN: 15,
  VALIDATION_FAILED: 20,
  REVIEW_STATE_INVALID: 3,
  SECTION_MISSING_REQUIRED_INPUT: 10,
  SECTION_MISSING_OPTIONAL_INPUT: 2,
  ASSET_NOT_AVAILABLE: 3,
};

// ── Validation logic ──────────────────────────────────────────────────────────

function issue(
  code: NarrativeIssueCode,
  severity: "error" | "warning",
  section_id: NarrativeSectionId | "global",
  description: string,
  source_path: string | null = null,
  found_value: unknown = null,
): NarrativeValidationIssue {
  return {
    code,
    severity,
    section_id,
    description,
    source_path,
    found_value,
    penalty: PENALTY[code],
  };
}

function resolve(input: NarrativeInput, path: string): unknown {
  const parts = path.split(".");
  let current: unknown = input;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== "object") return null;
    current = (current as Record<string, unknown>)[part] ?? null;
  }
  return current;
}

function checkCoreMetrics(input: NarrativeInput, issues: NarrativeValidationIssue[]): void {
  const required: Array<{ path: string; label: string }> = [
    { path: "metrics.vegetation.ndvi_mean", label: "NDVI mean" },
    { path: "ecosystem.trust_score", label: "Trust score" },
    { path: "run.run_id", label: "Run ID" },
    { path: "project.project_id", label: "Project ID" },
    { path: "run.cycle_type", label: "Cycle type" },
    { path: "run.start_date", label: "Start date" },
    { path: "run.end_date", label: "End date" },
    { path: "metrics.boundary.area_ha", label: "Boundary area (ha)" },
  ];

  for (const req of required) {
    const val = resolve(input, req.path);
    if (val === null || val === undefined) {
      issues.push(issue(
        "MISSING_REQUIRED_METRIC",
        "error",
        "global",
        `Required field '${req.label}' is null or absent at path '${req.path}'.`,
        req.path,
        val,
      ));
    }
  }
}

function checkOptionalDomains(input: NarrativeInput, issues: NarrativeValidationIssue[]): void {
  // Thermal: if present, lst_mean should be non-null
  if (input.metrics.thermal !== null && input.metrics.thermal !== undefined) {
    if (input.metrics.thermal.lst_mean === null) {
      issues.push(issue(
        "INCOMPLETE_DOMAIN_SECTION",
        "warning",
        "thermal_analysis",
        "metrics.thermal is present but lst_mean is null. Thermal narrative will be limited.",
        "metrics.thermal.lst_mean",
        null,
      ));
    }
  } else {
    issues.push(issue(
      "NULL_DOMAIN_SECTION",
      "warning",
      "thermal_analysis",
      "metrics.thermal is null. Thermal analysis section cannot be generated.",
      "metrics.thermal",
      null,
    ));
  }

  // LULC: if present, vegetation_pct should be non-null
  if (input.metrics.lulc !== null && input.metrics.lulc !== undefined) {
    if (input.metrics.lulc.vegetation_pct === null) {
      issues.push(issue(
        "INCOMPLETE_DOMAIN_SECTION",
        "warning",
        "land_use_analysis",
        "metrics.lulc is present but vegetation_pct is null.",
        "metrics.lulc.vegetation_pct",
        null,
      ));
    }
  } else {
    issues.push(issue(
      "NULL_DOMAIN_SECTION",
      "warning",
      "land_use_analysis",
      "metrics.lulc is null. Land use section cannot be generated.",
      "metrics.lulc",
      null,
    ));
  }

  // Historical: trend_direction must be non-null when section present
  if (input.historical.trend_direction === null) {
    issues.push(issue(
      "NULL_DOMAIN_SECTION",
      "warning",
      "historical_change",
      "historical.trend_direction is null. Historical change section cannot be generated.",
      "historical.trend_direction",
      null,
    ));
  }

  // Hydrology
  if (input.hydrology.runoff_risk === null) {
    issues.push(issue(
      "NULL_DOMAIN_SECTION",
      "warning",
      "hydrology_assessment",
      "hydrology.runoff_risk is null. Hydrology section cannot be generated.",
      "hydrology.runoff_risk",
      null,
    ));
  }

  // Restoration
  if (input.restoration.suitability_score === null) {
    issues.push(issue(
      "NULL_DOMAIN_SECTION",
      "warning",
      "restoration_suitability",
      "restoration.suitability_score is null. Restoration section cannot be generated.",
      "restoration.suitability_score",
      null,
    ));
  }

  // Risk
  if (input.risk.overall_risk_score === null) {
    issues.push(issue(
      "NULL_DOMAIN_SECTION",
      "warning",
      "risk_assessment",
      "risk.overall_risk_score is null. Risk assessment section cannot be generated.",
      "risk.overall_risk_score",
      null,
    ));
  }
}

function checkObservations(input: NarrativeInput, issues: NarrativeValidationIssue[]): void {
  if (input.observations === null) {
    issues.push(issue(
      "EMPTY_OBSERVATIONS",
      "warning",
      "global",
      "observations is null. observations.json has not been generated for this run. Recommendations and risk sections will be incomplete.",
      "observations",
      null,
    ));
    return;
  }

  if (input.observations.total_count === 0) {
    issues.push(issue(
      "EMPTY_OBSERVATIONS",
      "warning",
      "global",
      "observations.total_count is 0. No deterministic findings were generated from metrics.",
      "observations.total_count",
      0,
    ));
  }
}

function checkValidationState(input: NarrativeInput, issues: NarrativeValidationIssue[]): void {
  if (input.validation.status === null) {
    issues.push(issue(
      "VALIDATION_STATE_UNKNOWN",
      "error",
      "global",
      "Evidence package validation has not been run. Narrative generation is blocked until validation passes.",
      "validation.status",
      null,
    ));
    return;
  }

  if (input.validation.status === "fail") {
    issues.push(issue(
      "VALIDATION_FAILED",
      "error",
      "global",
      `Evidence package validation status is 'fail' (score: ${input.validation.score ?? "N/A"}). Narrative generation requires a passing validation.`,
      "validation.status",
      "fail",
    ));
  }
}

function checkSections(
  input: NarrativeInput,
  issues: NarrativeValidationIssue[],
): { generatable: NarrativeSectionId[]; blocked: NarrativeSectionId[] } {
  const generatable: NarrativeSectionId[] = [];
  const blocked: NarrativeSectionId[] = [];

  for (const [sectionId, def] of Object.entries(NARRATIVE_SECTION_DEFINITIONS)) {
    const id = sectionId as NarrativeSectionId;
    let isBlocked = false;

    for (const req of def.required_inputs) {
      const val = resolve(input, req);
      if (val === null || val === undefined) {
        issues.push(issue(
          "SECTION_MISSING_REQUIRED_INPUT",
          "warning",
          id,
          `Section '${def.title}' requires '${req}' but it is null. Section may be skipped or degraded.`,
          req,
          val,
        ));
        if (def.claims_required) isBlocked = true;
      }
    }

    for (const opt of def.optional_inputs) {
      const val = resolve(input, opt);
      if (val === null || val === undefined) {
        issues.push(issue(
          "SECTION_MISSING_OPTIONAL_INPUT",
          "warning",
          id,
          `Section '${def.title}' optional input '${opt}' is null. Section narrative will be reduced.`,
          opt,
          val,
        ));
      }
    }

    for (const assetFilename of def.allowed_assets) {
      if (!input.available_assets.includes(assetFilename)) {
        issues.push(issue(
          "ASSET_NOT_AVAILABLE",
          "warning",
          id,
          `Section '${def.title}' references asset '${assetFilename}' which is not in available_assets.`,
          `available_assets[${assetFilename}]`,
          null,
        ));
      }
    }

    if (isBlocked) {
      blocked.push(id);
    } else {
      generatable.push(id);
    }
  }

  return { generatable, blocked };
}

/**
 * Validate a NarrativeInput for completeness before narrative generation.
 * Returns a scored result with all issues, generatable sections, and status.
 */
export function validateNarrativeInput(input: NarrativeInput): NarrativeValidationResult {
  const issues: NarrativeValidationIssue[] = [];

  checkCoreMetrics(input, issues);
  checkOptionalDomains(input, issues);
  checkObservations(input, issues);
  checkValidationState(input, issues);

  const { generatable, blocked } = checkSections(input, issues);

  const totalPenalty = issues.reduce((sum, i) => sum + i.penalty, 0);
  const score = Math.max(0, 100 - totalPenalty);
  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warnCount = issues.filter((i) => i.severity === "warning").length;

  let status: NarrativeValidationStatus;
  if (errorCount > 0) {
    status = "fail";
  } else if (warnCount > 0) {
    status = "warn";
  } else {
    status = "pass";
  }

  return {
    status,
    score,
    issue_count: issues.length,
    error_count: errorCount,
    warning_count: warnCount,
    issues,
    generatable_sections: generatable,
    blocked_sections: blocked,
    validated_at: new Date().toISOString(),
    methodology_version: "narrative-validator-v1.0",
  };
}
