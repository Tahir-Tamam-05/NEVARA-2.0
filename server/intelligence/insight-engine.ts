/**
 * Grounded Ecological Insight Engine — PHASE AI-1
 * ─────────────────────────────────────────────────────────────────────────────
 * Transforms an evidence-backed NarrativeInput (assembled from metrics.json,
 * observations.json, risk/hydrology/restoration/historical sections) into
 * human-readable ecological insights.
 *
 * HARD RULES (do not relax):
 *   - NO chatbot, NO free-form generation, NO LLM. Every sentence is produced by
 *     a deterministic rule from a fixed template + grounded numeric values.
 *   - Every insight carries `evidence_sources` (NarrativeInput paths + values)
 *     and a `why` block (metrics used, observations used, thresholds triggered).
 *   - Reproducible: same NarrativeInput → same insights. Versioned for audit.
 */

import type { NarrativeInput } from "./narrative-contract";

// ── Versioning (Phase 9 — auditability) ──────────────────────────────────────

export const INSIGHT_SCHEMA_VERSION = "1.0";
export const INSIGHT_RULE_VERSION = "insight-rules-v1.0";
/** No LLM is used; this documents the generation method for reproducibility. */
export const INSIGHT_GENERATION_METHOD = "deterministic-rules-no-llm";

// ── Contract (Phase 1) ───────────────────────────────────────────────────────

export type InsightCategory =
  | "vegetation"
  | "water"
  | "thermal"
  | "restoration"
  | "hydrology"
  | "risk"
  | "monitoring"
  | "overall";

/** Direction of the signal, used to group insights in the UI. */
export type InsightSignal = "positive" | "neutral" | "risk" | "opportunity";

/** Severity drives colour/urgency. */
export type InsightSeverity = "positive" | "info" | "watch" | "warning" | "critical";

export interface EvidenceSource {
  /** NarrativeInput path, e.g. "metrics.vegetation.ndvi_mean". */
  path: string;
  label: string;
  value: number | string | null;
  unit?: string | null;
}

export interface ThresholdCheck {
  name: string;
  operator: ">" | ">=" | "<" | "<=" | "==" | "between" | "trend";
  threshold: number | string;
  actual: number | string | null;
  triggered: boolean;
}

/** Phase 7 — full transparency: "Why am I seeing this?" */
export interface InsightWhy {
  rule_id: string;
  metrics_used: EvidenceSource[];
  observations_used: string[];
  thresholds: ThresholdCheck[];
}

export interface Insight {
  id: string;
  category: InsightCategory;
  signal: InsightSignal;
  severity: InsightSeverity;
  title: string;
  summary: string;
  recommendation: string | null;
  evidence_sources: EvidenceSource[];
  confidence: number; // 0..1
  generated_at: string;
  why: InsightWhy;
}

export interface ExecutiveSummary {
  current_condition: string;
  key_improvements: string[];
  key_risks: string[];
  recommended_attention: string[];
  monitoring_outlook: string;
  /** Full prose assembled from the structured parts (300–500 words target). */
  narrative: string;
  word_count: number;
}

export interface InsightsJson {
  schema_version: string;
  rule_version: string;
  generation_method: string;
  run_id: string;
  project_id: string;
  generated_at: string;
  insight_count: number;
  insights: Insight[];
  executive_summary: ExecutiveSummary;
  /** Key grounded values used, captured for reproducibility/audit. */
  source_digest: Record<string, number | string | null>;
}

// ── Formatting helpers ───────────────────────────────────────────────────────

function n(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "n/a";
  return v.toFixed(digits);
}

function pct(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "n/a";
  return `${v.toFixed(digits)}%`;
}

function src(path: string, label: string, value: number | string | null, unit?: string): EvidenceSource {
  return { path, label, value, unit: unit ?? null };
}

/**
 * Confidence is reduced when satellite fallback was used or inputs are missing.
 * Deterministic & reproducible: depends only on stable evidence properties
 * (fallback flag, input presence) — NOT on volatile validation/materialisation
 * state, so regenerating from the same metrics yields identical confidence.
 */
function baseConfidence(input: NarrativeInput, missing: boolean): number {
  let c = 0.92;
  if (input.run.fallback_used) c -= 0.22;
  if (missing) c -= 0.15;
  return Math.max(0.4, Math.min(0.98, Number(c.toFixed(2))));
}

// ── Rule context ─────────────────────────────────────────────────────────────

interface RuleContext {
  input: NarrativeInput;
  now: string;
  push: (i: Omit<Insight, "generated_at">) => void;
}

function observationsForCategory(input: NarrativeInput, category: string): string[] {
  const list = input.observations?.by_category?.[category] ?? [];
  return list.map((o) => o.id);
}

// ── Rules: VEGETATION ────────────────────────────────────────────────────────

function ruleVegetationHealth(ctx: RuleContext) {
  const v = ctx.input.metrics.vegetation;
  const ndvi = v?.ndvi_mean ?? null;
  if (ndvi === null) return;

  const sources = [
    src("metrics.vegetation.ndvi_mean", "Mean NDVI", Number(ndvi.toFixed(3))),
    src("metrics.vegetation.evi_mean", "Mean EVI", v.evi_mean !== null ? Number(v.evi_mean.toFixed(3)) : null),
  ];
  const thresholds: ThresholdCheck[] = [
    { name: "Dense canopy", operator: ">=", threshold: 0.5, actual: Number(ndvi.toFixed(3)), triggered: ndvi >= 0.5 },
    { name: "Sparse vegetation", operator: "<", threshold: 0.3, actual: Number(ndvi.toFixed(3)), triggered: ndvi < 0.3 },
  ];

  let signal: InsightSignal, severity: InsightSeverity, title: string, summary: string, rec: string | null;
  if (ndvi >= 0.5) {
    signal = "positive"; severity = "positive";
    title = "Vegetation cover is dense and healthy";
    summary = `Mean NDVI of ${n(ndvi, 3)} indicates dense, healthy vegetation across the monitored area, consistent with a well-established canopy.`;
    rec = null;
  } else if (ndvi >= 0.3) {
    signal = "neutral"; severity = "info";
    title = "Vegetation cover is moderate";
    summary = `Mean NDVI of ${n(ndvi, 3)} indicates moderate vegetation density. Canopy is present but not yet at a mature, fully closed state.`;
    rec = "Continue routine monitoring to confirm canopy development over subsequent cycles.";
  } else {
    signal = "risk"; severity = ndvi < 0.2 ? "warning" : "watch";
    title = "Vegetation cover is sparse";
    summary = `Mean NDVI of ${n(ndvi, 3)} indicates sparse vegetation. The area shows limited live canopy relative to a healthy ecosystem baseline.`;
    rec = "Investigate causes of low canopy density and consider targeted planting or protective interventions.";
  }

  ctx.push({
    id: "veg-ndvi-level",
    category: "vegetation",
    signal, severity, title, summary, recommendation: rec,
    evidence_sources: sources,
    confidence: baseConfidence(ctx.input, false),
    why: { rule_id: "VEG-01", metrics_used: sources, observations_used: observationsForCategory(ctx.input, "vegetation"), thresholds },
  });
}

function ruleVegetationTrend(ctx: RuleContext) {
  const hist = ctx.input.historical;
  const delta = ctx.input.ecosystem.ndvi_delta_pct;
  if (!hist.trend_direction && (delta === null || delta === undefined)) return;

  const sources: EvidenceSource[] = [];
  if (hist.trend_direction) {
    sources.push(src("historical.trend_direction", "NDVI trend direction", hist.trend_direction));
    sources.push(src("historical.trend_strength", "Trend strength (NDVI/yr)", hist.trend_strength !== null ? Number(hist.trend_strength.toFixed(4)) : null));
  }
  if (delta !== null && delta !== undefined) {
    sources.push(src("ecosystem.ndvi_delta_pct", "NDVI change vs baseline", Number(delta.toFixed(1)), "%"));
  }

  const improving = hist.trend_direction === "improving" || (delta ?? 0) > 2;
  const declining = hist.trend_direction === "declining" || (delta ?? 0) < -2;
  const thresholds: ThresholdCheck[] = [
    { name: "Improving trajectory", operator: "trend", threshold: "improving", actual: hist.trend_direction ?? (delta !== null ? `${n(delta, 1)}%` : null), triggered: improving },
    { name: "Declining trajectory", operator: "trend", threshold: "declining", actual: hist.trend_direction ?? (delta !== null ? `${n(delta, 1)}%` : null), triggered: declining },
  ];

  let signal: InsightSignal, severity: InsightSeverity, title: string, summary: string, rec: string | null;
  const span = hist.year_count > 1 ? ` over ${hist.year_count} monitored years (${hist.baseline_year}–${hist.current_year})` : "";
  if (improving) {
    signal = "positive"; severity = "positive";
    title = "Vegetation health is improving";
    summary = `Vegetation health has improved compared to previous monitoring cycles${span}. ${hist.trend_direction ? `The multi-year NDVI trajectory is ${hist.trend_direction}` : `NDVI is ${n(delta, 1)}% above baseline`}.`;
    rec = null;
  } else if (declining) {
    signal = "risk"; severity = "warning";
    title = "Vegetation health is declining";
    summary = `Vegetation indicators have declined relative to earlier cycles${span}. ${hist.trend_direction ? `The NDVI trajectory is ${hist.trend_direction}` : `NDVI is ${n(delta, 1)}% below baseline`}, which warrants closer attention.`;
    rec = "Prioritise a field check to identify drivers of vegetation loss (drought, clearing, salinity, or grazing pressure).";
  } else {
    signal = "neutral"; severity = "info";
    title = "Vegetation health is stable";
    summary = `Vegetation indicators are broadly stable compared with previous cycles${span}, showing no material improvement or decline.`;
    rec = null;
  }

  ctx.push({
    id: "veg-trend",
    category: "vegetation",
    signal, severity, title, summary, recommendation: rec,
    evidence_sources: sources,
    confidence: baseConfidence(ctx.input, false),
    why: { rule_id: "VEG-02", metrics_used: sources, observations_used: observationsForCategory(ctx.input, "historical_change"), thresholds },
  });
}

// ── Rules: WATER / MOISTURE ──────────────────────────────────────────────────

function ruleMoisture(ctx: RuleContext) {
  const v = ctx.input.metrics.vegetation;
  const ndmi = v?.ndmi_mean ?? null;
  const ndwi = v?.ndwi_mean ?? null;
  if (ndmi === null && ndwi === null) return;

  const sources = [
    src("metrics.vegetation.ndmi_mean", "Mean NDMI (canopy moisture)", ndmi !== null ? Number(ndmi.toFixed(3)) : null),
    src("metrics.vegetation.ndwi_mean", "Mean NDWI (surface water)", ndwi !== null ? Number(ndwi.toFixed(3)) : null),
  ];
  const stress = ndmi !== null && ndmi < -0.15;
  const thresholds: ThresholdCheck[] = [
    { name: "Moisture stress", operator: "<", threshold: -0.15, actual: ndmi !== null ? Number(ndmi.toFixed(3)) : null, triggered: stress },
  ];

  let signal: InsightSignal, severity: InsightSeverity, title: string, summary: string, rec: string | null;
  if (stress) {
    signal = "risk"; severity = "watch";
    title = "Water availability shows signs of stress";
    summary = `Water availability indicators show signs of stress in the monitored area. Mean canopy moisture (NDMI) of ${n(ndmi, 3)} is below the stress threshold of −0.15.`;
    rec = "Assess hydrological inputs and consider whether supplementary watering or tidal/flow restoration is needed.";
  } else {
    signal = "neutral"; severity = "info";
    title = "Water and moisture levels are adequate";
    summary = `Canopy moisture (NDMI ${n(ndmi, 3)}) and surface water signal (NDWI ${n(ndwi, 3)}) are within an adequate range, indicating no acute moisture stress.`;
    rec = null;
  }

  ctx.push({
    id: "water-moisture",
    category: "water",
    signal, severity, title, summary, recommendation: rec,
    evidence_sources: sources,
    confidence: baseConfidence(ctx.input, ndmi === null),
    why: { rule_id: "WAT-01", metrics_used: sources, observations_used: observationsForCategory(ctx.input, "vegetation"), thresholds },
  });
}

// ── Rules: THERMAL ───────────────────────────────────────────────────────────

function ruleThermal(ctx: RuleContext) {
  const t = ctx.input.metrics.thermal;
  const lst = t?.lst_mean ?? null;
  if (lst === null) return;

  const sources = [
    src("metrics.thermal.lst_mean", "Mean land surface temperature", Number(lst.toFixed(1)), "°C"),
    src("metrics.thermal.lst_max", "Max land surface temperature", t?.lst_max !== null && t?.lst_max !== undefined ? Number(t.lst_max.toFixed(1)) : null, "°C"),
  ];
  const hot = lst > 40;
  const warm = lst > 35;
  const thresholds: ThresholdCheck[] = [
    { name: "Heat stress", operator: ">", threshold: 40, actual: Number(lst.toFixed(1)), triggered: hot },
    { name: "Elevated temperature", operator: ">", threshold: 35, actual: Number(lst.toFixed(1)), triggered: warm },
  ];

  let signal: InsightSignal, severity: InsightSeverity, title: string, summary: string, rec: string | null;
  if (hot) {
    signal = "risk"; severity = "warning";
    title = "Surface temperatures indicate heat stress";
    summary = `Mean land surface temperature of ${n(lst, 1)}°C exceeds the 40°C heat-stress threshold, which can compound vegetation and moisture stress.`;
    rec = "Correlate heat hotspots with sparse-canopy zones; shade-providing vegetation can reduce surface temperature.";
  } else if (warm) {
    signal = "neutral"; severity = "watch";
    title = "Surface temperatures are elevated";
    summary = `Mean land surface temperature of ${n(lst, 1)}°C is elevated (above 35°C). Monitor for compounding stress during dry periods.`;
    rec = null;
  } else {
    signal = "neutral"; severity = "info";
    title = "Surface temperatures are within normal range";
    summary = `Mean land surface temperature of ${n(lst, 1)}°C is within a normal range and does not indicate thermal stress.`;
    rec = null;
  }

  ctx.push({
    id: "thermal-lst",
    category: "thermal",
    signal, severity, title, summary, recommendation: rec,
    evidence_sources: sources,
    confidence: baseConfidence(ctx.input, false),
    why: { rule_id: "THM-01", metrics_used: sources, observations_used: observationsForCategory(ctx.input, "thermal"), thresholds },
  });
}

// ── Rules: HYDROLOGY ─────────────────────────────────────────────────────────

function ruleHydrology(ctx: RuleContext) {
  const h = ctx.input.metrics.hydrology;
  if (!h) return;
  const runoff = h.runoff_risk;
  const stress = h.hydro_stress_score ?? null;
  const sources = [
    src("metrics.hydrology.runoff_risk", "Runoff risk", runoff),
    src("metrics.hydrology.hydro_stress_score", "Hydrological stress score", stress !== null ? Number(stress.toFixed(0)) : null, "/100"),
    src("metrics.hydrology.mean_slope", "Mean slope", h.mean_slope !== null && h.mean_slope !== undefined ? Number(h.mean_slope.toFixed(1)) : null, "°"),
  ];
  const high = runoff === "high" || (stress ?? 0) >= 60;
  const thresholds: ThresholdCheck[] = [
    { name: "High runoff risk", operator: "==", threshold: "high", actual: runoff, triggered: runoff === "high" },
    { name: "High hydrological stress", operator: ">=", threshold: 60, actual: stress !== null ? Number(stress.toFixed(0)) : null, triggered: (stress ?? 0) >= 60 },
  ];

  let signal: InsightSignal, severity: InsightSeverity, title: string, summary: string, rec: string | null;
  if (high) {
    signal = "risk"; severity = "watch";
    title = "Hydrological conditions require review";
    summary = `Runoff risk is rated ${runoff}${stress !== null ? ` with a hydrological stress score of ${n(stress, 0)}/100` : ""}, indicating water-related pressure on the site.`;
    rec = "Review drainage and water-retention; erosion-control or tidal-flow measures may stabilise hydrology.";
  } else {
    signal = "neutral"; severity = "info";
    title = "Hydrological conditions are stable";
    summary = `Runoff risk is rated ${runoff}${stress !== null ? ` (stress score ${n(stress, 0)}/100)` : ""}, indicating stable hydrological conditions.`;
    rec = null;
  }

  ctx.push({
    id: "hydro-status",
    category: "hydrology",
    signal, severity, title, summary, recommendation: rec,
    evidence_sources: sources,
    confidence: baseConfidence(ctx.input, false),
    why: { rule_id: "HYD-01", metrics_used: sources, observations_used: observationsForCategory(ctx.input, "hydrology"), thresholds },
  });
}

// ── Rules: RESTORATION ───────────────────────────────────────────────────────

function ruleRestoration(ctx: RuleContext) {
  const r = ctx.input.metrics.restoration;
  if (!r) return;
  const score = r.suitability_score ?? null;
  const sources = [
    src("metrics.restoration.suitability_score", "Restoration suitability", score !== null ? Number(score.toFixed(0)) : null, "/100"),
    src("metrics.restoration.priority_level", "Restoration priority", r.priority_level),
  ];
  const highOpportunity = (score ?? 0) >= 70;
  const lowSuitability = (score ?? 100) < 40;
  const thresholds: ThresholdCheck[] = [
    { name: "High suitability", operator: ">=", threshold: 70, actual: score !== null ? Number(score.toFixed(0)) : null, triggered: highOpportunity },
    { name: "Low suitability", operator: "<", threshold: 40, actual: score !== null ? Number(score.toFixed(0)) : null, triggered: lowSuitability },
  ];

  let signal: InsightSignal, severity: InsightSeverity, title: string, summary: string, rec: string | null;
  if (highOpportunity) {
    signal = "opportunity"; severity = "positive";
    title = "Strong restoration opportunity";
    summary = `Restoration suitability scores ${n(score, 0)}/100 (${r.priority_level} priority), indicating favourable conditions for active restoration investment.`;
    rec = "Prioritise this site for restoration planning; conditions favour a high probability of intervention success.";
  } else if (lowSuitability) {
    signal = "neutral"; severity = "watch";
    title = "Limited restoration suitability";
    summary = `Restoration suitability scores ${n(score, 0)}/100 (${r.priority_level} priority). Site conditions currently constrain restoration potential.`;
    rec = "Address limiting factors (moisture, soil, slope) before committing major restoration resources.";
  } else {
    signal = "opportunity"; severity = "info";
    title = "Moderate restoration suitability";
    summary = `Restoration suitability scores ${n(score, 0)}/100 (${r.priority_level} priority), indicating moderate potential for restoration activity.`;
    rec = null;
  }

  ctx.push({
    id: "restoration-suitability",
    category: "restoration",
    signal, severity, title, summary, recommendation: rec,
    evidence_sources: sources,
    confidence: baseConfidence(ctx.input, false),
    why: { rule_id: "RES-01", metrics_used: sources, observations_used: observationsForCategory(ctx.input, "restoration"), thresholds },
  });
}

// ── Rules: RISK ──────────────────────────────────────────────────────────────

function ruleRisk(ctx: RuleContext) {
  const risk = ctx.input.metrics.risk;
  if (!risk) return;
  const score = risk.overall_risk_score ?? null;
  const sources = [
    src("metrics.risk.overall_risk_score", "Overall ecological risk", score !== null ? Number(score.toFixed(0)) : null, "/100"),
    src("metrics.risk.intervention_urgency", "Intervention urgency", risk.intervention_urgency),
    src("metrics.risk.monitoring_priority", "Monitoring priority", risk.monitoring_priority),
  ];
  const high = (score ?? 0) >= 70;
  const moderate = (score ?? 0) >= 40 && (score ?? 0) < 70;
  const thresholds: ThresholdCheck[] = [
    { name: "High risk", operator: ">=", threshold: 70, actual: score !== null ? Number(score.toFixed(0)) : null, triggered: high },
    { name: "Moderate risk", operator: "between", threshold: "40–70", actual: score !== null ? Number(score.toFixed(0)) : null, triggered: moderate },
  ];

  let signal: InsightSignal, severity: InsightSeverity, title: string, summary: string, rec: string | null;
  if (high) {
    signal = "risk"; severity = "critical";
    title = "Ecological risk is elevated";
    summary = `Ecological risk indicators have reached ${n(score, 0)}/100 with ${risk.intervention_urgency} intervention urgency, requiring closer monitoring and action.`;
    rec = "Escalate to intensive monitoring and prepare an intervention plan addressing the highest-weighted risk drivers.";
  } else if (moderate) {
    signal = "risk"; severity = "watch";
    title = "Ecological risk is moderate";
    summary = `Ecological risk is rated ${n(score, 0)}/100 (${risk.intervention_urgency} urgency). The site is stable but shows risk factors that warrant attention.`;
    rec = "Maintain standard monitoring and track whether risk drivers trend upward in the next cycle.";
  } else {
    signal = "positive"; severity = "positive";
    title = "Ecological risk is low";
    summary = `Ecological risk is low at ${n(score, 0)}/100 (${risk.intervention_urgency} urgency), indicating a stable ecological state.`;
    rec = null;
  }

  ctx.push({
    id: "risk-overall",
    category: "risk",
    signal, severity, title, summary, recommendation: rec,
    evidence_sources: sources,
    confidence: baseConfidence(ctx.input, false),
    why: { rule_id: "RSK-01", metrics_used: sources, observations_used: observationsForCategory(ctx.input, "risk"), thresholds },
  });
}

// ── Rules: MONITORING ────────────────────────────────────────────────────────

function ruleMonitoring(ctx: RuleContext) {
  const priority = ctx.input.metrics.risk?.monitoring_priority ?? null;
  const freq = ctx.input.project.monitoring_frequency;
  const nextDue = ctx.input.project.next_monitoring_due;
  if (!priority && !freq) return;

  const sources = [
    src("metrics.risk.monitoring_priority", "Recommended monitoring priority", priority),
    src("project.monitoring_frequency", "Current monitoring frequency", freq),
    src("project.next_monitoring_due", "Next monitoring due", nextDue),
  ];
  const intensify = priority === "intensive" || priority === "increased";
  const thresholds: ThresholdCheck[] = [
    { name: "Intensified monitoring recommended", operator: "==", threshold: "increased/intensive", actual: priority, triggered: intensify },
  ];

  ctx.push({
    id: "monitoring-cadence",
    category: "monitoring",
    signal: intensify ? "risk" : "neutral",
    severity: intensify ? "watch" : "info",
    title: intensify ? "Increased monitoring frequency recommended" : "Standard monitoring cadence is appropriate",
    summary: intensify
      ? `Risk indicators recommend a ${priority} monitoring cadence, above the current ${freq ?? "unset"} schedule.`
      : `A standard monitoring cadence is appropriate given current indicators${freq ? ` (currently ${freq})` : ""}.`,
    recommendation: intensify ? "Increase the monitoring frequency for this project until risk indicators stabilise." : null,
    evidence_sources: sources,
    confidence: baseConfidence(ctx.input, false),
    why: { rule_id: "MON-01", metrics_used: sources, observations_used: [], thresholds },
  });
}

// ── Rules: OVERALL ───────────────────────────────────────────────────────────

function ruleOverall(ctx: RuleContext) {
  const ehi = ctx.input.ecosystem.ecosystem_health_index;
  const trust = ctx.input.ecosystem.trust_score;
  const value = ehi ?? trust;
  if (value === null || value === undefined) return;

  const sources = [
    src("ecosystem.ecosystem_health_index", "Ecosystem health index", ehi !== null ? Number(ehi.toFixed(0)) : null, "/100"),
    src("ecosystem.trust_score", "Evidence trust score", trust !== null ? Number(trust.toFixed(0)) : null, "/100"),
  ];
  const healthy = value >= 65;
  const poor = value < 40;
  const thresholds: ThresholdCheck[] = [
    { name: "Healthy ecosystem", operator: ">=", threshold: 65, actual: Number(value.toFixed(0)), triggered: healthy },
    { name: "Poor ecosystem state", operator: "<", threshold: 40, actual: Number(value.toFixed(0)), triggered: poor },
  ];

  let signal: InsightSignal, severity: InsightSeverity, title: string, summary: string;
  if (healthy) {
    signal = "positive"; severity = "positive";
    title = "Overall ecosystem condition is healthy";
    summary = `The composite ecosystem health index of ${n(value, 0)}/100 reflects a healthy overall ecological condition for this monitoring cycle.`;
  } else if (poor) {
    signal = "risk"; severity = "warning";
    title = "Overall ecosystem condition is poor";
    summary = `The composite ecosystem health index of ${n(value, 0)}/100 reflects a degraded overall condition requiring attention.`;
  } else {
    signal = "neutral"; severity = "info";
    title = "Overall ecosystem condition is fair";
    summary = `The composite ecosystem health index of ${n(value, 0)}/100 reflects a fair overall ecological condition.`;
  }

  ctx.push({
    id: "overall-condition",
    category: "overall",
    signal, severity, title, summary, recommendation: null,
    evidence_sources: sources,
    confidence: baseConfidence(ctx.input, false),
    why: { rule_id: "OVR-01", metrics_used: sources, observations_used: [], thresholds },
  });
}

const RULES: ((ctx: RuleContext) => void)[] = [
  ruleOverall,
  ruleVegetationHealth,
  ruleVegetationTrend,
  ruleMoisture,
  ruleThermal,
  ruleHydrology,
  ruleRestoration,
  ruleRisk,
  ruleMonitoring,
];

// ── Public: generate insights ─────────────────────────────────────────────────

export function generateInsights(input: NarrativeInput, now = new Date().toISOString()): Insight[] {
  const insights: Insight[] = [];
  const ctx: RuleContext = {
    input,
    now,
    push: (i) => insights.push({ ...i, generated_at: now }),
  };
  for (const rule of RULES) {
    try {
      rule(ctx);
    } catch {
      // A single rule failure must never break the engine.
    }
  }
  return insights;
}

// ── Executive summary (Phase 3) ───────────────────────────────────────────────

function countWords(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

export function buildExecutiveSummary(input: NarrativeInput, insights: Insight[], now = new Date().toISOString()): ExecutiveSummary {
  const positives = insights.filter((i) => i.signal === "positive");
  const risks = insights.filter((i) => i.signal === "risk");
  const opportunities = insights.filter((i) => i.signal === "opportunity");

  const overall = insights.find((i) => i.id === "overall-condition");
  const veg = insights.find((i) => i.id === "veg-ndvi-level");

  const projectName = input.project.project_name ?? "This project";
  const ehi = input.ecosystem.ecosystem_health_index ?? input.ecosystem.trust_score;

  const current_condition =
    (overall?.summary ??
      (veg?.summary ?? `${projectName} was assessed using satellite-derived ecological indicators for this monitoring cycle.`)) +
    (input.run.fallback_used
      ? " Note: some indices used fallback imagery this cycle, which slightly reduces confidence."
      : "");

  const key_improvements = positives.map((p) => p.title);
  const key_risks = risks.map((r) => r.title);
  const recommended_attention = insights
    .filter((i) => i.recommendation)
    .sort((a, b) => severityRank(b.severity) - severityRank(a.severity))
    .slice(0, 4)
    .map((i) => i.recommendation as string);

  const monitoringInsight = insights.find((i) => i.id === "monitoring-cadence");
  const monitoring_outlook =
    (monitoringInsight?.summary ?? "A standard monitoring cadence is appropriate for the current ecological state.") +
    (input.project.next_monitoring_due
      ? ` The next monitoring cycle is scheduled for ${new Date(input.project.next_monitoring_due).toLocaleDateString()}.`
      : "");

  // Assemble grounded prose (target 300–500 words).
  const parts: string[] = [];
  parts.push(`Ecological assessment for ${projectName}${input.project.location ? `, ${input.project.location}` : ""}, based on ${input.run.satellite_source} imagery for the ${input.run.start_date} to ${input.run.end_date} window.`);
  parts.push(`Current condition: ${current_condition}`);
  if (ehi !== null && ehi !== undefined) {
    parts.push(`The composite ecosystem health index stands at ${n(ehi, 0)} out of 100${input.ecosystem.ndvi_delta_pct !== null ? `, with NDVI ${input.ecosystem.ndvi_delta_pct >= 0 ? "up" : "down"} ${n(Math.abs(input.ecosystem.ndvi_delta_pct), 1)}% versus baseline` : ""}.`);
  }

  if (key_improvements.length) {
    parts.push(`Key improvements: ${joinSentences(positives.map((p) => lowerFirst(p.summary)))}`);
  } else {
    parts.push("Key improvements: no statistically notable positive shifts were detected this cycle relative to the available baseline.");
  }

  if (key_risks.length) {
    parts.push(`Key risks: ${joinSentences(risks.map((r) => lowerFirst(r.summary)))}`);
  } else {
    parts.push("Key risks: no elevated ecological risk signals were detected this cycle.");
  }

  if (opportunities.length) {
    parts.push(`Restoration outlook: ${joinSentences(opportunities.map((o) => lowerFirst(o.summary)))}`);
  }

  if (recommended_attention.length) {
    parts.push(`Recommended attention areas: ${recommended_attention.join(" ")}`);
  } else {
    parts.push("Recommended attention areas: maintain the current monitoring programme; no urgent interventions are indicated by this cycle's evidence.");
  }

  parts.push(`Monitoring outlook: ${monitoring_outlook}`);
  parts.push("All statements above are derived solely from the evidence metrics for this monitoring run and carry traceable source references.");

  let narrative = parts.join(" ");
  // Trim to a hard ceiling (~500 words) without cutting mid-sentence.
  narrative = clampWords(narrative, 500);

  return {
    current_condition,
    key_improvements,
    key_risks,
    recommended_attention,
    monitoring_outlook,
    narrative,
    word_count: countWords(narrative),
  };
}

function severityRank(s: InsightSeverity): number {
  return { critical: 5, warning: 4, watch: 3, info: 2, positive: 1 }[s];
}
function lowerFirst(s: string): string {
  return s.length ? s[0]!.toLowerCase() + s.slice(1) : s;
}
function joinSentences(items: string[]): string {
  return items.join(" ");
}
function clampWords(s: string, max: number): string {
  const words = s.trim().split(/\s+/);
  if (words.length <= max) return s;
  // cut at max words, then back off to the last sentence end
  const truncated = words.slice(0, max).join(" ");
  const lastStop = Math.max(truncated.lastIndexOf("."), truncated.lastIndexOf("!"), truncated.lastIndexOf("?"));
  return lastStop > 0 ? truncated.slice(0, lastStop + 1) : truncated + ".";
}

// ── Public: assemble InsightsJson ─────────────────────────────────────────────

export function buildInsightsJson(input: NarrativeInput, now = new Date().toISOString()): InsightsJson {
  const insights = generateInsights(input, now);
  const executive_summary = buildExecutiveSummary(input, insights, now);

  const source_digest: Record<string, number | string | null> = {
    ndvi_mean: input.metrics.vegetation?.ndvi_mean ?? null,
    ndvi_delta_pct: input.ecosystem.ndvi_delta_pct,
    ecosystem_health_index: input.ecosystem.ecosystem_health_index,
    overall_risk_score: input.metrics.risk?.overall_risk_score ?? null,
    intervention_urgency: input.metrics.risk?.intervention_urgency ?? null,
    suitability_score: input.metrics.restoration?.suitability_score ?? null,
    trend_direction: input.historical.trend_direction,
    lst_mean: input.metrics.thermal?.lst_mean ?? null,
    runoff_risk: input.metrics.hydrology?.runoff_risk ?? null,
    fallback_used: input.run.fallback_used ? "true" : "false",
  };

  return {
    schema_version: INSIGHT_SCHEMA_VERSION,
    rule_version: INSIGHT_RULE_VERSION,
    generation_method: INSIGHT_GENERATION_METHOD,
    run_id: input.run.run_id,
    project_id: input.project.project_id,
    generated_at: now,
    insight_count: insights.length,
    insights,
    executive_summary,
    source_digest,
  };
}
