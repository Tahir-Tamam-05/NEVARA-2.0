/**
 * Insight Service — PHASE AI-1
 * Assembles the grounded NarrativeInput for a run, generates insights.json,
 * persists it, and provides current-vs-previous diffing (Phase 6) and a
 * portfolio rollup (Phase 8). No AI; deterministic and reproducible.
 */
import { evidenceService } from "../evidence/evidenceService";
import { oplog, newCorrelationId } from "../observability/operational-logger";
import { getEvidenceRunDir, readJsonFile, writeJsonFile } from "../evidence/evidenceStorage";
import { ensureObservationsArtifact } from "./observation-engine";
import { validateEvidencePackage } from "../evidence/evidence-validator";
import { reportReviewService } from "../reports/report-review-service";
import { buildNarrativeInput } from "./narrative-contract";
import { buildInsightsJson, type InsightsJson, type Insight } from "./insight-engine";
import { storage } from "../storage";

const INSIGHTS_FILENAME = "insights.json";

export class InsightService {
  /** Generate insights.json for a run from its evidence package and persist it. */
  async generateAndSave(projectId: string, runId: string): Promise<InsightsJson> {
    const log = oplog({ operationName: "insight_generation", correlationId: newCorrelationId("ins"), projectId, runId });
    log.info("insights.generating");
    const metrics = await evidenceService.getMetrics(projectId, runId);
    if (!metrics) throw new Error("metrics.json not found for run");

    // Ensure observations exist (grounded source), then load.
    let observations = null;
    try {
      const { observations: obs } = await ensureObservationsArtifact(projectId, runId);
      observations = obs;
    } catch {
      observations = null;
    }

    const [manifest, validationReport, review, project] = await Promise.all([
      evidenceService.getManifest(projectId, runId),
      validateEvidencePackage(projectId, runId).catch(() => null),
      reportReviewService.getReview(projectId, runId).catch(() => null),
      storage.getProject(projectId).catch(() => undefined),
    ]);

    const narrativeInput = buildNarrativeInput({
      metrics,
      observations,
      manifest,
      validation: validationReport?.validation ?? null,
      review: review ?? null,
      project: project
        ? {
            project_name: project.name,
            location: project.location,
            area: project.area,
            area_ha: (project as any).areaHectares ?? project.area,
            monitoringFrequency: project.monitoringFrequency,
            baselineCompletedAt: project.baselineCompletedAt ?? null,
            nextMonitoringDue: project.nextMonitoringDue ?? null,
          }
        : null,
    });

    const insights = buildInsightsJson(narrativeInput);
    const evidenceDir = getEvidenceRunDir(projectId, runId);
    await writeJsonFile(evidenceDir, INSIGHTS_FILENAME, insights);
    log.done("insights.saved", { insight_count: insights.insight_count, rule_version: insights.rule_version });
    return insights;
  }

  /** Read persisted insights.json, generating it on first access if absent. */
  async getInsights(projectId: string, runId: string, opts: { regenerate?: boolean } = {}): Promise<InsightsJson | null> {
    if (!opts.regenerate) {
      const existing = await readJsonFile<InsightsJson>(getEvidenceRunDir(projectId, runId), INSIGHTS_FILENAME);
      if (existing) return existing;
    }
    try {
      return await this.generateAndSave(projectId, runId);
    } catch {
      return null;
    }
  }

  /** The most recent run id strictly before `runId` (chronological by run id). */
  async previousRunId(projectId: string, runId: string): Promise<string | null> {
    const runs = await storage.getAnalysisRunsByProject(projectId).catch(() => []);
    const completed = runs
      .filter((r) => r.status === "complete")
      .map((r) => r.runId)
      .sort(); // run ids are timestamp-prefixed → lexicographic = chronological
    const idx = completed.indexOf(runId);
    if (idx > 0) return completed[idx - 1] ?? null;
    // Fall back to "any run before this one" if the current run isn't marked complete yet.
    const before = completed.filter((id) => id < runId);
    return before.length ? before[before.length - 1]! : null;
  }

  /** Diff insights between the current and previous run (Phase 6). */
  async diff(projectId: string, runId: string): Promise<InsightDiff> {
    const current = await this.getInsights(projectId, runId);
    const prevId = await this.previousRunId(projectId, runId);
    const previous = prevId ? await this.getInsights(projectId, prevId) : null;
    return diffInsights(current, previous, prevId);
  }

  /** Portfolio rollup across the latest run of each project (Phase 8). */
  async portfolio(projects: Array<{ id: string; name: string }>): Promise<PortfolioInsights> {
    const projectSummaries: PortfolioProjectInsight[] = [];

    for (const p of projects) {
      const runIds = await evidenceService.listRunIds(p.id).catch(() => []);
      if (!runIds.length) continue;
      const latest = [...runIds].sort().pop()!;
      const insights = await this.getInsights(p.id, latest).catch(() => null);
      if (!insights) continue;
      projectSummaries.push({
        projectId: p.id,
        projectName: p.name,
        runId: latest,
        signals: {
          positive: insights.insights.filter((i) => i.signal === "positive").length,
          risk: insights.insights.filter((i) => i.signal === "risk").length,
          opportunity: insights.insights.filter((i) => i.signal === "opportunity").length,
        },
        topRisk: insights.insights.find((i) => i.severity === "critical" || i.severity === "warning")?.title ?? null,
        insights: insights.insights,
      });
    }

    // Aggregate headline statements computed from real project data.
    const improvingVeg = projectSummaries.filter((p) =>
      p.insights.some((i) => i.id === "veg-trend" && i.signal === "positive"),
    ).length;
    const hydrologyReview = projectSummaries.filter((p) =>
      p.insights.some((i) => i.category === "hydrology" && i.signal === "risk"),
    ).length;
    const elevatedRisk = projectSummaries.filter((p) =>
      p.insights.some((i) => i.id === "risk-overall" && (i.severity === "critical" || i.severity === "warning")),
    ).length;
    const restorationOpps = projectSummaries.filter((p) =>
      p.insights.some((i) => i.category === "restoration" && i.signal === "opportunity" && i.severity === "positive"),
    ).length;

    const headlines: PortfolioHeadline[] = [];
    if (improvingVeg > 0) headlines.push({ kind: "positive", text: `${improvingVeg} project${improvingVeg === 1 ? "" : "s"} show${improvingVeg === 1 ? "s" : ""} improving vegetation health.`, count: improvingVeg });
    if (hydrologyReview > 0) headlines.push({ kind: "watch", text: `${hydrologyReview} project${hydrologyReview === 1 ? "" : "s"} require${hydrologyReview === 1 ? "s" : ""} hydrology review.`, count: hydrologyReview });
    if (elevatedRisk > 0) headlines.push({ kind: "risk", text: `${elevatedRisk} project${elevatedRisk === 1 ? "" : "s"} ha${elevatedRisk === 1 ? "s" : "ve"} elevated ecological risk.`, count: elevatedRisk });
    if (restorationOpps > 0) headlines.push({ kind: "opportunity", text: `${restorationOpps} project${restorationOpps === 1 ? "" : "s"} present strong restoration opportunities.`, count: restorationOpps });

    return {
      generated_at: new Date().toISOString(),
      project_count: projectSummaries.length,
      headlines,
      projects: projectSummaries.map(({ insights: _omit, ...rest }) => rest),
    };
  }
}

// ── Diff (Phase 6) ────────────────────────────────────────────────────────────

export interface InsightDiffEntry {
  id: string;
  category: string;
  title: string;
  severity: string;
}

export interface InsightDiff {
  hasPrevious: boolean;
  previousRunId: string | null;
  newRisks: InsightDiffEntry[];
  resolvedRisks: InsightDiffEntry[];
  improvedIndicators: InsightDiffEntry[];
  emergingTrends: InsightDiffEntry[];
}

function toEntry(i: Insight): InsightDiffEntry {
  return { id: i.id, category: i.category, title: i.title, severity: i.severity };
}

export function diffInsights(
  current: InsightsJson | null,
  previous: InsightsJson | null,
  previousRunId: string | null,
): InsightDiff {
  const curr = current?.insights ?? [];
  const prev = previous?.insights ?? [];
  const prevById = new Map(prev.map((i) => [i.id, i]));
  const currById = new Map(curr.map((i) => [i.id, i]));

  const currRisks = curr.filter((i) => i.signal === "risk");
  const prevRisks = prev.filter((i) => i.signal === "risk");

  // New risks: risk insight present now whose same id was not a risk before.
  const newRisks = currRisks.filter((i) => prevById.get(i.id)?.signal !== "risk").map(toEntry);
  // Resolved risks: a risk last time that is no longer a risk now.
  const resolvedRisks = prevRisks.filter((i) => currById.get(i.id)?.signal !== "risk").map(toEntry);
  // Improved indicators: now positive where previously not positive.
  const improvedIndicators = curr
    .filter((i) => i.signal === "positive" && prevById.has(i.id) && prevById.get(i.id)!.signal !== "positive")
    .map(toEntry);
  // Emerging trends: severity escalated (watch→warning→critical) for the same insight.
  const order: Record<string, number> = { positive: 0, info: 1, watch: 2, warning: 3, critical: 4 };
  const emergingTrends = curr
    .filter((i) => prevById.has(i.id) && order[i.severity]! > order[prevById.get(i.id)!.severity]!)
    .map(toEntry);

  return {
    hasPrevious: !!previous,
    previousRunId,
    newRisks,
    resolvedRisks,
    improvedIndicators,
    emergingTrends,
  };
}

// ── Portfolio types (Phase 8) ─────────────────────────────────────────────────

export interface PortfolioHeadline {
  kind: "positive" | "watch" | "risk" | "opportunity";
  text: string;
  count: number;
}

interface PortfolioProjectInsight {
  projectId: string;
  projectName: string;
  runId: string;
  signals: { positive: number; risk: number; opportunity: number };
  topRisk: string | null;
  insights: Insight[];
}

export interface PortfolioInsights {
  generated_at: string;
  project_count: number;
  headlines: PortfolioHeadline[];
  projects: Array<Omit<PortfolioProjectInsight, "insights">>;
}

export const insightService = new InsightService();
