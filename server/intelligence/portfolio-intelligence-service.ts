/**
 * Portfolio Intelligence Service — PHASE AI-2
 * ─────────────────────────────────────────────────────────────────────────────
 * Elevates AI-1 project insights to organisation/portfolio level. Fully
 * deterministic and auditable: every portfolio insight is computed from
 * persisted per-project insights.json (AI-1), monitoring schedules (OPS-1), and
 * evidence-derived scores. NO LLM, NO free-form generation.
 *
 * Reuses AI-1 outputs via insightService.getInsights(); never re-reads raw
 * evidence directly for interpretation.
 */
import { evidenceService } from "../evidence/evidenceService";
import { insightService } from "./insight-service";
import type { Insight, InsightsJson } from "./insight-engine";
import { deriveScheduleSnapshot, type ScheduleSnapshot } from "../scheduler/monitoring-schedule-service";
import { storage } from "../storage";
import { memAuditLog } from "../auditLog";
import { oplog, newCorrelationId } from "../observability/operational-logger";
import type { Project } from "@shared/schema";

export const PORTFOLIO_RULE_VERSION = "portfolio-rules-v1.0";
export const PORTFOLIO_SCHEMA_VERSION = "1.0";
export const PORTFOLIO_GENERATION_METHOD = "deterministic-rules-no-llm";

// ── Per-project reduced view (grounded in AI-1 + OPS-1) ──────────────────────

export interface ProjectIntel {
  projectId: string;
  projectName: string;
  ecosystemType: string | null;
  location: string | null;
  latestRunId: string | null;
  previousRunId: string | null;
  health: number | null;
  risk: number | null;
  restoration: number | null;
  ndviDeltaPct: number | null;
  trendDirection: string | null;
  fallbackUsed: boolean;
  prevHealth: number | null;
  prevRisk: number | null;
  prevRestoration: number | null;
  signals: { positive: number; risk: number; opportunity: number };
  topRisk: string | null;
  schedule: {
    state: ScheduleSnapshot["state"];
    daysUntilDue: number;
    monitoringEnabled: boolean;
    nextDate: string;
  };
  hasInsights: boolean;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

async function reduceProject(project: Project): Promise<ProjectIntel> {
  const schedule = deriveScheduleSnapshot(project);
  const base: ProjectIntel = {
    projectId: project.id,
    projectName: project.name,
    ecosystemType: project.ecosystemType ?? null,
    location: project.location ?? null,
    latestRunId: null,
    previousRunId: null,
    health: null, risk: null, restoration: null,
    ndviDeltaPct: null, trendDirection: null, fallbackUsed: false,
    prevHealth: null, prevRisk: null, prevRestoration: null,
    signals: { positive: 0, risk: 0, opportunity: 0 },
    topRisk: null,
    schedule: {
      state: schedule.state,
      daysUntilDue: schedule.daysUntilDue,
      monitoringEnabled: schedule.monitoringEnabled,
      nextDate: schedule.nextMonitoringDate,
    },
    hasInsights: false,
  };

  const runIds = await evidenceService.listRunIds(project.id).catch(() => []);
  if (!runIds.length) return base;
  const sorted = [...runIds].sort();
  const latest = sorted[sorted.length - 1]!;
  const prev = sorted.length > 1 ? sorted[sorted.length - 2]! : null;

  const insights = await insightService.getInsights(project.id, latest).catch(() => null);
  if (!insights) return { ...base, latestRunId: latest, previousRunId: prev };

  const d = insights.source_digest;
  const prevInsights = prev ? await insightService.getInsights(project.id, prev).catch(() => null) : null;
  const pd = prevInsights?.source_digest ?? null;

  return {
    ...base,
    latestRunId: latest,
    previousRunId: prev,
    health: num(d.ecosystem_health_index),
    risk: num(d.overall_risk_score),
    restoration: num(d.suitability_score),
    ndviDeltaPct: num(d.ndvi_delta_pct),
    trendDirection: typeof d.trend_direction === "string" ? d.trend_direction : null,
    fallbackUsed: d.fallback_used === "true",
    prevHealth: pd ? num(pd.ecosystem_health_index) : null,
    prevRisk: pd ? num(pd.overall_risk_score) : null,
    prevRestoration: pd ? num(pd.suitability_score) : null,
    signals: {
      positive: insights.insights.filter((i) => i.signal === "positive").length,
      risk: insights.insights.filter((i) => i.signal === "risk").length,
      opportunity: insights.insights.filter((i) => i.signal === "opportunity").length,
    },
    topRisk: insights.insights.find((i) => i.severity === "critical" || i.severity === "warning")?.title ?? null,
    hasInsights: true,
  };
}

// ── Aggregation helpers ──────────────────────────────────────────────────────

function avg(values: Array<number | null>): number | null {
  const nums = values.filter((v): v is number => v !== null);
  if (!nums.length) return null;
  return Number((nums.reduce((s, v) => s + v, 0) / nums.length).toFixed(1));
}

function round1(v: number | null): number | null {
  return v === null ? null : Number(v.toFixed(1));
}

// ── Contract types (Phase 1, 4, 6, 7) ────────────────────────────────────────

export type PortfolioInsightCategory =
  | "portfolio_health"
  | "ecosystem_trends"
  | "risk_concentration"
  | "restoration_progress"
  | "monitoring_status"
  | "operational_alerts";

export type PortfolioSignal = "positive" | "neutral" | "risk" | "opportunity";
export type PortfolioSeverity = "positive" | "info" | "watch" | "warning" | "critical";

export interface PortfolioInsight {
  id: string;
  category: PortfolioInsightCategory;
  signal: PortfolioSignal;
  severity: PortfolioSeverity;
  title: string;
  summary: string;
  /** Project ids this insight is computed from (traceability). */
  project_sources: string[];
  /** Grounded evidence references (label + value). */
  evidence: Array<{ label: string; value: number | string }>;
  generated_at: string;
}

export interface KpiWithTrend {
  value: number | null;
  unit: string;
  previous: number | null;
  delta: number | null;
  direction: "up" | "down" | "flat" | "na";
}

export interface PortfolioKpis {
  avg_ecosystem_health: KpiWithTrend;
  avg_risk: KpiWithTrend;
  avg_restoration: KpiWithTrend;
  monitoring_coverage_pct: KpiWithTrend;
  projects_requiring_attention: KpiWithTrend;
  improvement_rate_pct: KpiWithTrend;
}

export interface ComparisonEntry {
  projectId: string;
  projectName: string;
  metric: string;
  value: number | string | null;
}

export interface PortfolioComparison {
  best_performing: ComparisonEntry | null;
  fastest_improving: ComparisonEntry | null;
  highest_risk: ComparisonEntry | null;
  largest_restoration_opportunity: ComparisonEntry | null;
}

export interface MonitoringCoverage {
  total_projects: number;
  monitored_projects: number;
  coverage_pct: number;
  overdue: number;
  due_soon: number;
  running: number;
  upcoming_load_30d: number;
  bottlenecks: string[];
}

export interface EcosystemHealthDistribution {
  healthy: number; // >=65
  fair: number; // 40-65
  poor: number; // <40
  unknown: number;
}

export interface PortfolioExecutiveSummary {
  current_condition: string;
  positive_signals: string[];
  emerging_risks: string[];
  projects_requiring_attention: string[];
  restoration_progress: string;
  monitoring_coverage: string;
  narrative: string;
  word_count: number;
}

export interface PortfolioIntelligence {
  schema_version: string;
  rule_version: string;
  generation_method: string;
  generated_at: string;
  project_count: number;
  project_sources: string[];
  kpis: PortfolioKpis;
  insights: PortfolioInsight[];
  executive_summary: PortfolioExecutiveSummary;
  distribution: EcosystemHealthDistribution;
  comparison: PortfolioComparison;
  coverage: MonitoringCoverage;
  /** Lightweight per-project rows for dashboard tables. */
  projects: Array<Omit<ProjectIntel, "signals"> & { signals: ProjectIntel["signals"] }>;
}

// ── KPI builder ───────────────────────────────────────────────────────────────

function buildKpi(value: number | null, previous: number | null, unit: string, lowerIsBetter = false): KpiWithTrend {
  let direction: KpiWithTrend["direction"] = "na";
  let delta: number | null = null;
  if (value !== null && previous !== null) {
    delta = Number((value - previous).toFixed(1));
    if (Math.abs(delta) < 0.05) direction = "flat";
    else direction = delta > 0 ? "up" : "down";
  }
  return { value, unit, previous, delta, direction, ...(lowerIsBetter ? {} : {}) };
}

// ── Insight rules (Phase 1) ──────────────────────────────────────────────────

function buildPortfolioInsights(rows: ProjectIntel[], kpis: PortfolioKpis, coverage: MonitoringCoverage, now: string): PortfolioInsight[] {
  const out: PortfolioInsight[] = [];
  const withInsights = rows.filter((r) => r.hasInsights);

  // portfolio_health
  if (kpis.avg_ecosystem_health.value !== null) {
    const v = kpis.avg_ecosystem_health.value;
    const healthy = v >= 65;
    out.push({
      id: "pf-health",
      category: "portfolio_health",
      signal: healthy ? "positive" : v < 40 ? "risk" : "neutral",
      severity: healthy ? "positive" : v < 40 ? "warning" : "info",
      title: healthy ? "Portfolio ecological health is strong" : v < 40 ? "Portfolio ecological health is weak" : "Portfolio ecological health is fair",
      summary: `Average ecosystem health across ${withInsights.length} monitored project(s) is ${v}/100${kpis.avg_ecosystem_health.delta !== null ? ` (${kpis.avg_ecosystem_health.delta >= 0 ? "+" : ""}${kpis.avg_ecosystem_health.delta} vs previous cycle)` : ""}.`,
      project_sources: withInsights.map((r) => r.projectId),
      evidence: [{ label: "Avg ecosystem health", value: v }],
      generated_at: now,
    });
  }

  // ecosystem_trends
  const improving = withInsights.filter((r) => r.trendDirection === "improving" || (r.ndviDeltaPct ?? 0) > 2);
  const declining = withInsights.filter((r) => r.trendDirection === "declining" || (r.ndviDeltaPct ?? 0) < -2);
  if (withInsights.length) {
    out.push({
      id: "pf-trends",
      category: "ecosystem_trends",
      signal: improving.length >= declining.length ? "positive" : "risk",
      severity: declining.length > improving.length ? "watch" : "info",
      title: `${improving.length} improving, ${declining.length} declining`,
      summary: `${improving.length} project(s) show improving vegetation trajectories and ${declining.length} show declining trajectories across the portfolio.`,
      project_sources: [...improving, ...declining].map((r) => r.projectId),
      evidence: [{ label: "Improving", value: improving.length }, { label: "Declining", value: declining.length }],
      generated_at: now,
    });
  }

  // risk_concentration
  const highRisk = withInsights.filter((r) => (r.risk ?? 0) >= 70);
  const moderateRisk = withInsights.filter((r) => (r.risk ?? 0) >= 40 && (r.risk ?? 0) < 70);
  if (withInsights.length) {
    out.push({
      id: "pf-risk",
      category: "risk_concentration",
      signal: highRisk.length > 0 ? "risk" : "neutral",
      severity: highRisk.length > 0 ? "critical" : moderateRisk.length > 0 ? "watch" : "positive",
      title: highRisk.length > 0 ? `${highRisk.length} project(s) at high ecological risk` : "No projects at high ecological risk",
      summary: `${highRisk.length} project(s) exceed the high-risk threshold (≥70) and ${moderateRisk.length} are at moderate risk (40–70). Average portfolio risk is ${kpis.avg_risk.value ?? "n/a"}/100.`,
      project_sources: [...highRisk, ...moderateRisk].map((r) => r.projectId),
      evidence: [{ label: "High risk", value: highRisk.length }, { label: "Moderate risk", value: moderateRisk.length }, { label: "Avg risk", value: kpis.avg_risk.value ?? "n/a" }],
      generated_at: now,
    });
  }

  // restoration_progress
  const opps = withInsights.filter((r) => (r.restoration ?? 0) >= 70);
  if (kpis.avg_restoration.value !== null) {
    out.push({
      id: "pf-restoration",
      category: "restoration_progress",
      signal: opps.length > 0 ? "opportunity" : "neutral",
      severity: "info",
      title: opps.length > 0 ? `${opps.length} strong restoration opportunit${opps.length === 1 ? "y" : "ies"}` : "Restoration suitability is moderate",
      summary: `Average restoration suitability is ${kpis.avg_restoration.value}/100. ${opps.length} project(s) score in the high-suitability band (≥70).`,
      project_sources: opps.map((r) => r.projectId),
      evidence: [{ label: "Avg restoration", value: kpis.avg_restoration.value }, { label: "High-suitability projects", value: opps.length }],
      generated_at: now,
    });
  }

  // monitoring_status
  out.push({
    id: "pf-monitoring",
    category: "monitoring_status",
    signal: coverage.overdue > 0 ? "risk" : "positive",
    severity: coverage.overdue > 0 ? "warning" : "positive",
    title: `Monitoring coverage at ${coverage.coverage_pct}%`,
    summary: `${coverage.monitored_projects} of ${coverage.total_projects} projects have an active monitoring schedule (${coverage.coverage_pct}%). ${coverage.overdue} overdue, ${coverage.due_soon} due soon.`,
    project_sources: rows.map((r) => r.projectId),
    evidence: [{ label: "Coverage", value: `${coverage.coverage_pct}%` }, { label: "Overdue", value: coverage.overdue }, { label: "Due soon", value: coverage.due_soon }],
    generated_at: now,
  });

  // operational_alerts
  const alerts: string[] = [];
  if (coverage.overdue > 0) alerts.push(`${coverage.overdue} overdue monitoring run(s)`);
  if (highRisk.length > 0) alerts.push(`${highRisk.length} high-risk project(s)`);
  if (declining.length > 0) alerts.push(`${declining.length} declining project(s)`);
  if (alerts.length) {
    out.push({
      id: "pf-alerts",
      category: "operational_alerts",
      signal: "risk",
      severity: coverage.overdue > 0 || highRisk.length > 0 ? "warning" : "watch",
      title: `${alerts.length} operational alert(s) require attention`,
      summary: `Items needing operational attention: ${alerts.join("; ")}.`,
      project_sources: [...highRisk, ...declining].map((r) => r.projectId),
      evidence: alerts.map((a, i) => ({ label: `Alert ${i + 1}`, value: a })),
      generated_at: now,
    });
  }

  return out;
}

// ── Executive summary (Phase 2, ≤500 words) ──────────────────────────────────

function buildExecutiveSummary(rows: ProjectIntel[], kpis: PortfolioKpis, coverage: MonitoringCoverage, comparison: PortfolioComparison, now: string): PortfolioExecutiveSummary {
  const withInsights = rows.filter((r) => r.hasInsights);
  const improving = withInsights.filter((r) => r.trendDirection === "improving" || (r.ndviDeltaPct ?? 0) > 2);
  const declining = withInsights.filter((r) => r.trendDirection === "declining" || (r.ndviDeltaPct ?? 0) < -2);
  const highRisk = withInsights.filter((r) => (r.risk ?? 0) >= 70);
  const attention = withInsights
    .filter((r) => (r.risk ?? 0) >= 70 || r.schedule.state === "overdue" || (r.health ?? 100) < 40)
    .map((r) => r.projectName);

  const current_condition = `The portfolio comprises ${rows.length} project(s), of which ${withInsights.length} have completed at least one monitoring cycle. Average ecosystem health is ${kpis.avg_ecosystem_health.value ?? "n/a"}/100, average ecological risk is ${kpis.avg_risk.value ?? "n/a"}/100, and average restoration suitability is ${kpis.avg_restoration.value ?? "n/a"}/100.`;

  const positive_signals: string[] = [];
  if (improving.length) positive_signals.push(`${improving.length} project(s) show improving vegetation health.`);
  if (comparison.best_performing) positive_signals.push(`${comparison.best_performing.projectName} leads on ecosystem health (${comparison.best_performing.value}/100).`);
  if (kpis.improvement_rate_pct.value !== null) positive_signals.push(`${kpis.improvement_rate_pct.value}% of monitored projects improved health since the previous cycle.`);

  const emerging_risks: string[] = [];
  if (highRisk.length) emerging_risks.push(`${highRisk.length} project(s) are at high ecological risk (≥70).`);
  if (declining.length) emerging_risks.push(`${declining.length} project(s) show declining vegetation trajectories.`);
  if (coverage.overdue) emerging_risks.push(`${coverage.overdue} project(s) have overdue monitoring.`);

  const restoration_progress = `Average restoration suitability across the portfolio is ${kpis.avg_restoration.value ?? "n/a"}/100${comparison.largest_restoration_opportunity ? `, with ${comparison.largest_restoration_opportunity.projectName} presenting the largest opportunity (${comparison.largest_restoration_opportunity.value}/100)` : ""}.`;
  const monitoring_coverage = `${coverage.monitored_projects} of ${coverage.total_projects} projects (${coverage.coverage_pct}%) have an active monitoring schedule; ${coverage.overdue} overdue, ${coverage.due_soon} due within 7 days, and ${coverage.upcoming_load_30d} scheduled in the next 30 days.`;

  const parts: string[] = [];
  parts.push(`Executive portfolio intelligence as of ${new Date(now).toLocaleDateString()}.`);
  parts.push(`Current portfolio condition: ${current_condition}`);
  parts.push(`Positive signals: ${positive_signals.length ? positive_signals.join(" ") : "no portfolio-wide positive shifts were detected this cycle."}`);
  parts.push(`Emerging risks: ${emerging_risks.length ? emerging_risks.join(" ") : "no elevated portfolio-wide risks were detected this cycle."}`);
  parts.push(`Projects requiring attention: ${attention.length ? attention.join(", ") + "." : "none flagged this cycle."}`);
  parts.push(`Restoration progress: ${restoration_progress}`);
  parts.push(`Monitoring coverage: ${monitoring_coverage}`);
  parts.push("All figures are aggregated from project-level evidence insights and carry traceable project sources.");

  let narrative = parts.join(" ");
  const words = narrative.trim().split(/\s+/);
  if (words.length > 500) {
    const truncated = words.slice(0, 500).join(" ");
    const stop = truncated.lastIndexOf(".");
    narrative = stop > 0 ? truncated.slice(0, stop + 1) : truncated + ".";
  }

  return {
    current_condition,
    positive_signals,
    emerging_risks,
    projects_requiring_attention: attention,
    restoration_progress,
    monitoring_coverage,
    narrative,
    word_count: narrative.trim().split(/\s+/).filter(Boolean).length,
  };
}

// ── Service ───────────────────────────────────────────────────────────────────

export class PortfolioIntelligenceService {
  async build(now = new Date().toISOString()): Promise<PortfolioIntelligence> {
    const log = oplog({ operationName: "portfolio_intelligence", correlationId: newCorrelationId("pf") });
    log.info("portfolio.building");
    const all = await storage.getAllProjects();
    const active = all.filter((p) => !(p as any).deletedAt && !(p as any).archivedAt);
    const rows = await Promise.all(active.map((p) => reduceProject(p)));
    const withInsights = rows.filter((r) => r.hasInsights);

    // KPIs (Phase 4)
    const avgHealth = avg(withInsights.map((r) => r.health));
    const prevAvgHealth = avg(withInsights.map((r) => r.prevHealth));
    const avgRisk = avg(withInsights.map((r) => r.risk));
    const prevAvgRisk = avg(withInsights.map((r) => r.prevRisk));
    const avgRest = avg(withInsights.map((r) => r.restoration));
    const prevAvgRest = avg(withInsights.map((r) => r.prevRestoration));

    const monitored = rows.filter((r) => r.schedule.monitoringEnabled).length;
    const coveragePct = rows.length ? Number(((monitored / rows.length) * 100).toFixed(0)) : 0;
    const attentionCount = withInsights.filter((r) => (r.risk ?? 0) >= 70 || r.schedule.state === "overdue" || (r.health ?? 100) < 40).length;

    // Improvement rate: % of projects (with a previous cycle) whose health rose.
    const comparable = withInsights.filter((r) => r.health !== null && r.prevHealth !== null);
    const improved = comparable.filter((r) => (r.health ?? 0) > (r.prevHealth ?? 0)).length;
    const improvementRate = comparable.length ? Number(((improved / comparable.length) * 100).toFixed(0)) : null;

    const kpis: PortfolioKpis = {
      avg_ecosystem_health: buildKpi(avgHealth, prevAvgHealth, "/100"),
      avg_risk: buildKpi(avgRisk, prevAvgRisk, "/100", true),
      avg_restoration: buildKpi(avgRest, prevAvgRest, "/100"),
      monitoring_coverage_pct: buildKpi(coveragePct, null, "%"),
      projects_requiring_attention: buildKpi(attentionCount, null, ""),
      improvement_rate_pct: buildKpi(improvementRate, null, "%"),
    };

    // Coverage (Phase 7)
    const overdue = rows.filter((r) => r.schedule.state === "overdue").length;
    const dueSoon = rows.filter((r) => r.schedule.state === "due_soon").length;
    const running = rows.filter((r) => r.schedule.state === "running").length;
    const upcoming30 = rows.filter((r) => r.schedule.daysUntilDue >= 0 && r.schedule.daysUntilDue <= 30).length;
    const bottlenecks: string[] = [];
    if (overdue > 0) bottlenecks.push(`${overdue} overdue monitoring run(s) await execution`);
    if (running >= 3) bottlenecks.push(`${running} monitoring jobs running concurrently`);
    if (dueSoon + overdue > Math.max(3, rows.length * 0.5)) bottlenecks.push("monitoring demand exceeds typical cycle capacity");
    const coverage: MonitoringCoverage = {
      total_projects: rows.length,
      monitored_projects: monitored,
      coverage_pct: coveragePct,
      overdue, due_soon: dueSoon, running,
      upcoming_load_30d: upcoming30,
      bottlenecks,
    };

    // Distribution (Phase 3)
    const distribution: EcosystemHealthDistribution = {
      healthy: withInsights.filter((r) => (r.health ?? -1) >= 65).length,
      fair: withInsights.filter((r) => (r.health ?? -1) >= 40 && (r.health ?? -1) < 65).length,
      poor: withInsights.filter((r) => r.health !== null && r.health < 40).length,
      unknown: rows.length - withInsights.filter((r) => r.health !== null).length,
    };

    // Comparison (Phase 6)
    const byHealth = [...withInsights].filter((r) => r.health !== null).sort((a, b) => (b.health ?? 0) - (a.health ?? 0));
    const byImprovement = [...withInsights]
      .filter((r) => r.health !== null && r.prevHealth !== null)
      .sort((a, b) => ((b.health ?? 0) - (b.prevHealth ?? 0)) - ((a.health ?? 0) - (a.prevHealth ?? 0)));
    const byRisk = [...withInsights].filter((r) => r.risk !== null).sort((a, b) => (b.risk ?? 0) - (a.risk ?? 0));
    const byRestoration = [...withInsights].filter((r) => r.restoration !== null).sort((a, b) => (b.restoration ?? 0) - (a.restoration ?? 0));
    const comparison: PortfolioComparison = {
      best_performing: byHealth[0] ? { projectId: byHealth[0].projectId, projectName: byHealth[0].projectName, metric: "ecosystem_health", value: byHealth[0].health } : null,
      fastest_improving: byImprovement[0] && ((byImprovement[0].health ?? 0) - (byImprovement[0].prevHealth ?? 0)) > 0
        ? { projectId: byImprovement[0].projectId, projectName: byImprovement[0].projectName, metric: "health_delta", value: round1((byImprovement[0].health ?? 0) - (byImprovement[0].prevHealth ?? 0)) }
        : null,
      highest_risk: byRisk[0] ? { projectId: byRisk[0].projectId, projectName: byRisk[0].projectName, metric: "overall_risk", value: byRisk[0].risk } : null,
      largest_restoration_opportunity: byRestoration[0] ? { projectId: byRestoration[0].projectId, projectName: byRestoration[0].projectName, metric: "restoration_suitability", value: byRestoration[0].restoration } : null,
    };

    const insights = buildPortfolioInsights(rows, kpis, coverage, now);
    const executive_summary = buildExecutiveSummary(rows, kpis, coverage, comparison, now);

    log.done("portfolio.built", { project_count: rows.length, insight_count: insights.length });
    return {
      schema_version: PORTFOLIO_SCHEMA_VERSION,
      rule_version: PORTFOLIO_RULE_VERSION,
      generation_method: PORTFOLIO_GENERATION_METHOD,
      generated_at: now,
      project_count: rows.length,
      project_sources: withInsights.map((r) => r.projectId),
      kpis,
      insights,
      executive_summary,
      distribution,
      comparison,
      coverage,
      projects: rows,
    };
  }

  /** Organization-wide activity timeline (Phase 8). */
  async timeline(limit = 60): Promise<PortfolioTimelineEntry[]> {
    const all = await storage.getAllProjects();
    const active = all.filter((p) => !(p as any).deletedAt);
    const nameById = new Map(active.map((p) => [p.id, p.name]));
    const entries: PortfolioTimelineEntry[] = [];

    // 1. Audit events (additions, reviews, approvals, clarifications).
    const AUDIT_TYPE_MAP: Record<string, { type: PortfolioTimelineType; title: string }> = {
      PROJECT_SUBMITTED: { type: "project_added", title: "Project submitted" },
      PROJECT_APPROVED: { type: "approval", title: "Project approved" },
      PROJECT_REJECTED: { type: "review", title: "Project rejected" },
      PROJECT_CLARIFICATION_REQUESTED: { type: "review", title: "Clarification requested" },
      VERIFIER_ASSIGNED: { type: "review", title: "Verifier assigned" },
      REVIEW_CLARIFICATION_REQUESTED: { type: "review", title: "Clarification requested" },
      REVIEW_CLARIFICATION_RESOLVED: { type: "review", title: "Clarification resolved" },
      REVIEW_COMMENT_ADDED: { type: "review", title: "Review comment added" },
    };
    for (const log of memAuditLog.getAll()) {
      const mapped = log.actionType ? AUDIT_TYPE_MAP[log.actionType] : undefined;
      if (!mapped || !log.entityId) continue;
      if (!nameById.has(log.entityId)) continue;
      entries.push({
        id: log.id ?? `${log.actionType}-${log.entityId}-${log.timestamp}`,
        type: mapped.type,
        title: mapped.title,
        projectId: log.entityId,
        projectName: nameById.get(log.entityId) ?? null,
        actor: log.userId ?? null,
        timestamp: (log.timestamp instanceof Date ? log.timestamp : new Date(log.timestamp as any)).toISOString(),
      });
    }

    // 2. Monitoring runs (completed analysis runs).
    for (const project of active) {
      const runs = await storage.getAnalysisRunsByProject(project.id).catch(() => []);
      for (const run of runs) {
        if (run.status !== "complete") continue;
        entries.push({
          id: `run-${run.runId}`,
          type: "monitoring_run",
          title: "Monitoring run completed",
          projectId: project.id,
          projectName: project.name,
          actor: null,
          timestamp: (run.completedAt ?? run.startedAt ?? new Date()).toISOString(),
        });
      }
    }

    return entries
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);
  }
}

export type PortfolioTimelineType = "project_added" | "monitoring_run" | "review" | "approval" | "release";

export interface PortfolioTimelineEntry {
  id: string;
  type: PortfolioTimelineType;
  title: string;
  projectId: string;
  projectName: string | null;
  actor: string | null;
  timestamp: string;
}

export const portfolioIntelligenceService = new PortfolioIntelligenceService();
