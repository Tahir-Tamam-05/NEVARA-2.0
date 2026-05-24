/**
 * Narrative Claim Registry — AI Narrative Contract Layer
 *
 * A NarrativeClaim is a specific assertion a narrative makes about the evidence.
 * Every numeric value, risk classification, or observation reference in a
 * generated narrative must be registered as a Claim with a verifiable source.
 *
 * Future AI generations must:
 *   1. Create a ClaimRegistry alongside each NarrativeOutput.
 *   2. Attach a claim ID to each assertion in the narrative text.
 *   3. Submit the registry for validation before the narrative is accepted.
 *
 * No AI is called here. This module defines the data model and operations only.
 */

import { randomUUID } from "crypto";
import type { AllowedEvidenceSourceType } from "./narrative-grounding";
import type { NarrativeSectionId } from "./narrative-contract";
import type { NarrativeInput } from "./narrative-contract";

// ── Claim types ───────────────────────────────────────────────────────────────

export type ClaimValidationStatus = "pending" | "verified" | "rejected";

export type ClaimValueType = "number" | "classification" | "observation_ref" | "asset_ref" | "text";

export interface NarrativeClaim {
  /** Unique claim identifier within a registry (e.g., "claim-001"). */
  id: string;
  /** Which NarrativeOutput this claim belongs to. */
  narrative_id: string;
  /** Which report section this claim appears in. */
  section_id: NarrativeSectionId;
  /** The type of value being claimed. */
  value_type: ClaimValueType;
  /** The allowed evidence source type for this claim. */
  source_type: AllowedEvidenceSourceType;
  /**
   * Dot-separated path into NarrativeInput (e.g., "metrics.vegetation.ndvi_mean").
   * For observation refs: "observations.by_category.vegetation[0].id"
   * For asset refs: "available_assets[ndvi.png]"
   */
  source_path: string;
  /** Observation ID if source_type === "observation". */
  source_observation_id: string | null;
  /** Asset filename if source_type === "asset". */
  source_asset_filename: string | null;
  /** The value the narrative asserted (as the AI wrote it). */
  claimed_value: number | string | null;
  /** The value found in NarrativeInput at source_path. Must equal claimed_value after validation. */
  evidence_value: number | string | null;
  /** Confidence that this claim is correctly grounded (0–100). */
  confidence: number;
  /** Lifecycle status of this claim. "pending" until validated. */
  validation_status: ClaimValidationStatus;
  /** Reason for rejection if validation_status === "rejected". */
  rejection_reason: string | null;
  /** ISO8601 timestamp when this claim was created. */
  created_at: string;
  /** ISO8601 timestamp when validation last ran on this claim. */
  validated_at: string | null;
}

// ── Registry ─────────────────────────────────────────────────────────────────

export interface ClaimRegistrySummary {
  total: number;
  verified: number;
  rejected: number;
  pending: number;
  grounding_score: number;
}

export interface ClaimRegistry {
  schema_version: "1.0";
  /** Client-assigned ID for the narrative that produced these claims. */
  narrative_id: string;
  run_id: string;
  project_id: string;
  /** Schema version of the NarrativeInput that was used to generate this registry. */
  narrative_schema_version: string;
  generated_at: string;
  claims: NarrativeClaim[];
  summary: ClaimRegistrySummary;
}

// ── Factory functions ─────────────────────────────────────────────────────────

function computeSummary(claims: NarrativeClaim[]): ClaimRegistrySummary {
  const total = claims.length;
  const verified = claims.filter((c) => c.validation_status === "verified").length;
  const rejected = claims.filter((c) => c.validation_status === "rejected").length;
  const pending = claims.filter((c) => c.validation_status === "pending").length;
  const grounding_score = total === 0 ? 100 : Math.round((verified / total) * 100);
  return { total, verified, rejected, pending, grounding_score };
}

/** Create an empty ClaimRegistry for a given narrative. */
export function createClaimRegistry(params: {
  narrative_id: string;
  run_id: string;
  project_id: string;
  narrative_schema_version: string;
}): ClaimRegistry {
  return {
    schema_version: "1.0",
    narrative_id: params.narrative_id,
    run_id: params.run_id,
    project_id: params.project_id,
    narrative_schema_version: params.narrative_schema_version,
    generated_at: new Date().toISOString(),
    claims: [],
    summary: computeSummary([]),
  };
}

/** Register a new claim. Returns the updated registry. */
export function registerClaim(
  registry: ClaimRegistry,
  claim: Omit<NarrativeClaim, "id" | "narrative_id" | "created_at" | "validated_at" | "validation_status" | "rejection_reason">,
): ClaimRegistry {
  const newClaim: NarrativeClaim = {
    ...claim,
    id: `claim-${String(registry.claims.length + 1).padStart(3, "0")}`,
    narrative_id: registry.narrative_id,
    validation_status: "pending",
    rejection_reason: null,
    created_at: new Date().toISOString(),
    validated_at: null,
  };
  const claims = [...registry.claims, newClaim];
  return { ...registry, claims, summary: computeSummary(claims) };
}

// ── Claim validator ───────────────────────────────────────────────────────────

export interface ClaimValidationReport {
  registry_valid: boolean;
  grounding_score: number;
  verified_count: number;
  rejected_count: number;
  violations: ClaimValidationViolation[];
  validated_at: string;
}

export interface ClaimValidationViolation {
  claim_id: string;
  section_id: NarrativeSectionId;
  violation_type:
    | "value_mismatch"
    | "path_not_found"
    | "observation_not_found"
    | "asset_not_found"
    | "invalid_source_type";
  description: string;
  claimed_value: number | string | null;
  evidence_value: number | string | null;
}

/**
 * Validate all claims in a registry against a NarrativeInput.
 * Returns a ClaimValidationReport and a mutated registry with updated claim statuses.
 */
export function validateClaimRegistry(
  registry: ClaimRegistry,
  input: NarrativeInput,
): { report: ClaimValidationReport; updatedRegistry: ClaimRegistry } {
  const violations: ClaimValidationViolation[] = [];
  const validatedAt = new Date().toISOString();

  const updatedClaims: NarrativeClaim[] = registry.claims.map((claim) => {
    let status: ClaimValidationStatus = "verified";
    let rejection: string | null = null;
    let violation: ClaimValidationViolation | null = null;

    if (claim.source_type === "asset") {
      const assetExists = claim.source_asset_filename
        ? input.available_assets.includes(claim.source_asset_filename)
        : false;
      if (!assetExists) {
        status = "rejected";
        rejection = `Asset '${claim.source_asset_filename}' not found in available_assets.`;
        violation = {
          claim_id: claim.id,
          section_id: claim.section_id,
          violation_type: "asset_not_found",
          description: rejection,
          claimed_value: claim.claimed_value,
          evidence_value: null,
        };
      }
    } else if (claim.source_type === "observation") {
      const obsExists = claim.source_observation_id
        ? input.observations?.by_category &&
          Object.values(input.observations.by_category)
            .flat()
            .some((o) => o.id === claim.source_observation_id)
        : false;
      if (!obsExists) {
        status = "rejected";
        rejection = `Observation '${claim.source_observation_id}' not found in observations for this run.`;
        violation = {
          claim_id: claim.id,
          section_id: claim.section_id,
          violation_type: "observation_not_found",
          description: rejection,
          claimed_value: claim.claimed_value,
          evidence_value: null,
        };
      }
    } else {
      const evidenceValue = resolveInputPath(input, claim.source_path);
      if (evidenceValue === null || evidenceValue === undefined) {
        status = "rejected";
        rejection = `Source path '${claim.source_path}' resolved to null in NarrativeInput.`;
        violation = {
          claim_id: claim.id,
          section_id: claim.section_id,
          violation_type: "path_not_found",
          description: rejection,
          claimed_value: claim.claimed_value,
          evidence_value: null,
        };
      } else if (claim.value_type === "number" && typeof evidenceValue === "number") {
        const roundedEvidence = parseFloat(Number(evidenceValue).toFixed(4));
        const roundedClaimed =
          typeof claim.claimed_value === "number"
            ? parseFloat(Number(claim.claimed_value).toFixed(4))
            : null;
        if (roundedClaimed !== null && Math.abs(roundedClaimed - roundedEvidence) > 0.001) {
          status = "rejected";
          rejection = `Claimed value ${roundedClaimed} does not match evidence value ${roundedEvidence} at path '${claim.source_path}'.`;
          violation = {
            claim_id: claim.id,
            section_id: claim.section_id,
            violation_type: "value_mismatch",
            description: rejection,
            claimed_value: claim.claimed_value,
            evidence_value: roundedEvidence,
          };
        }
      }
    }

    if (violation) violations.push(violation);

    return {
      ...claim,
      evidence_value:
        claim.source_type !== "asset" && claim.source_type !== "observation"
          ? (resolveInputPath(input, claim.source_path) as number | string | null)
          : claim.evidence_value,
      validation_status: status,
      rejection_reason: rejection,
      validated_at: validatedAt,
    };
  });

  const updatedRegistry: ClaimRegistry = {
    ...registry,
    claims: updatedClaims,
    summary: computeSummary(updatedClaims),
  };

  return {
    report: {
      registry_valid: violations.length === 0,
      grounding_score: updatedRegistry.summary.grounding_score,
      verified_count: updatedRegistry.summary.verified,
      rejected_count: updatedRegistry.summary.rejected,
      violations,
      validated_at: validatedAt,
    },
    updatedRegistry,
  };
}

function resolveInputPath(input: NarrativeInput, path: string): unknown {
  const parts = path.split(".");
  let current: unknown = input;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== "object") return null;
    current = (current as Record<string, unknown>)[part] ?? null;
  }
  return current;
}

/** Generate a unique narrative ID for use when creating a claim registry. */
export function generateNarrativeId(): string {
  return `narr-${randomUUID().replace(/-/g, "").slice(0, 12)}`;
}
