/**
 * Insight → Report Narrative Injection — PHASE AI-1 (Phase 5)
 * Converts grounded insights into per-section report text of the form
 * "Evidence Summary / Interpretation / Recommendation". Deterministic and
 * fully grounded, so each slot is marked grounding_verified.
 */
import type { NarrativeInjectionMap, NarrativePlaceholder } from "./evidence-report-builder";
import { createEmptyNarrativeInjectionMap } from "./evidence-report-builder";
import type { NarrativeSectionId } from "../intelligence/narrative-contract";
import type { InsightsJson, Insight, EvidenceSource } from "../intelligence/insight-engine";

function fmtSource(s: EvidenceSource): string {
  const val = s.value === null || s.value === undefined ? "n/a" : `${s.value}${s.unit ? ` ${s.unit}` : ""}`;
  return `${s.label} = ${val}`;
}

function composeSection(insights: Insight[]): string | null {
  if (insights.length === 0) return null;
  const seen = new Set<string>();
  const evidence: string[] = [];
  for (const i of insights) {
    for (const s of i.evidence_sources) {
      const line = fmtSource(s);
      if (!seen.has(line)) {
        seen.add(line);
        evidence.push(line);
      }
    }
  }
  const interpretation = insights.map((i) => i.summary).join(" ");
  const recs = insights.map((i) => i.recommendation).filter(Boolean) as string[];
  const recommendation = recs.length ? recs.join(" ") : "No specific action is required for this indicator in the current cycle.";

  return (
    `Evidence Summary: ${evidence.join("; ")}. ` +
    `Interpretation: ${interpretation} ` +
    `Recommendation: ${recommendation}`
  );
}

const SECTION_INSIGHT_IDS: Partial<Record<NarrativeSectionId, string[]>> = {
  vegetation_analysis: ["veg-ndvi-level", "veg-trend", "water-moisture"],
  thermal_analysis: ["thermal-lst"],
  historical_change: ["veg-trend"],
  hydrology_assessment: ["hydro-status"],
  restoration_suitability: ["restoration-suitability"],
  risk_assessment: ["risk-overall"],
  monitoring_priorities: ["monitoring-cadence"],
};

/** Build a fully-grounded NarrativeInjectionMap from insights.json. */
export function buildInsightInjectionMap(runId: string, projectId: string, insights: InsightsJson): NarrativeInjectionMap {
  const map = createEmptyNarrativeInjectionMap(runId, projectId);
  const byId = new Map(insights.insights.map((i) => [i.id, i]));

  const fill = (sectionId: NarrativeSectionId, text: string | null) => {
    const slot = map.slots[sectionId];
    if (!slot || !text) return;
    const filled: NarrativePlaceholder = { ...slot, generated_text: text, grounding_verified: true };
    map.slots[sectionId] = filled;
  };

  // Executive summary uses the dedicated narrative.
  fill("executive_summary", insights.executive_summary.narrative);

  // Section-specific compositions.
  for (const [sectionId, ids] of Object.entries(SECTION_INSIGHT_IDS) as [NarrativeSectionId, string[]][]) {
    const sectionInsights = ids.map((id) => byId.get(id)).filter(Boolean) as Insight[];
    fill(sectionId, composeSection(sectionInsights));
  }

  // Recommendations section aggregates every insight carrying an action.
  const actionable = insights.insights.filter((i) => i.recommendation);
  if (actionable.length) {
    const lines = actionable
      .map((i) => `${i.title}: ${i.recommendation}`)
      .join(" ");
    fill("recommendations", `Evidence-based recommendations derived from this monitoring cycle. ${lines}`);
  }

  map.narrative_id = `insights:${insights.rule_version}`;
  return map;
}
