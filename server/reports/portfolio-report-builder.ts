/**
 * Executive Portfolio Report (DOCX) — PHASE AI-2 (Phase 5)
 * Builds an organisation-level DOCX from grounded PortfolioIntelligence using
 * the existing docx-exporter architecture. No new DOCX engine.
 */
import fs from "fs";
import path from "path";
import { exportEvidenceReportDocx, type DocxReportModel, type DocxReportSection } from "./docx-exporter";
import { oplog, newCorrelationId } from "../observability/operational-logger";
import { portfolioIntelligenceService, type PortfolioIntelligence } from "../intelligence/portfolio-intelligence-service";

export const PORTFOLIO_REPORTS_DIR = path.resolve(process.cwd(), "reports", "portfolio");

function kpiRow(label: string, kpi: { value: number | null; unit: string; previous: number | null; delta: number | null; direction: string }): string[] {
  const val = kpi.value === null ? "n/a" : `${kpi.value}${kpi.unit}`;
  const trend = kpi.delta === null ? "—" : `${kpi.delta >= 0 ? "+" : ""}${kpi.delta}${kpi.unit} (${kpi.direction})`;
  return [label, val, trend];
}

export function buildPortfolioReportModel(intel: PortfolioIntelligence): DocxReportModel {
  const k = intel.kpis;
  const sections: DocxReportSection[] = [];

  // 1. Executive Summary
  sections.push({
    title: "1. Executive Summary",
    paragraphs: [intel.executive_summary.narrative],
  });

  // 2. Portfolio Overview (KPIs)
  sections.push({
    title: "2. Portfolio Overview",
    paragraphs: [`Portfolio of ${intel.project_count} project(s); ${intel.project_sources.length} with completed monitoring cycles. All KPIs are aggregated from project-level evidence insights.`],
    tables: [{
      title: "Executive KPIs (with trend vs previous cycle)",
      rows: [
        ["Indicator", "Value", "Trend"],
        kpiRow("Average Ecosystem Health", k.avg_ecosystem_health),
        kpiRow("Average Ecological Risk", k.avg_risk),
        kpiRow("Average Restoration Score", k.avg_restoration),
        kpiRow("Active Monitoring Coverage", k.monitoring_coverage_pct),
        kpiRow("Projects Requiring Attention", k.projects_requiring_attention),
        kpiRow("Improvement Rate", k.improvement_rate_pct),
      ],
    }],
  });

  // 3. Ecosystem Distribution
  sections.push({
    title: "3. Ecosystem Distribution",
    tables: [{
      title: "Ecosystem health distribution",
      rows: [
        ["Band", "Projects"],
        ["Healthy (≥65)", String(intel.distribution.healthy)],
        ["Fair (40–65)", String(intel.distribution.fair)],
        ["Poor (<40)", String(intel.distribution.poor)],
        ["Unknown / no cycle", String(intel.distribution.unknown)],
      ],
    }],
  });

  // 4. Monitoring Coverage
  const c = intel.coverage;
  sections.push({
    title: "4. Monitoring Coverage",
    paragraphs: [intel.executive_summary.monitoring_coverage],
    tables: [{
      title: "Monitoring coverage",
      rows: [
        ["Metric", "Value"],
        ["Total projects", String(c.total_projects)],
        ["Monitored projects", String(c.monitored_projects)],
        ["Coverage", `${c.coverage_pct}%`],
        ["Overdue", String(c.overdue)],
        ["Due soon (7d)", String(c.due_soon)],
        ["Upcoming load (30d)", String(c.upcoming_load_30d)],
      ],
    }],
  });

  // 5. Risk Analysis
  const riskRows = intel.projects
    .filter((p) => p.risk !== null)
    .sort((a, b) => (b.risk ?? 0) - (a.risk ?? 0))
    .slice(0, 10)
    .map((p) => [p.projectName, `${p.risk}/100`, p.topRisk ?? "—"]);
  sections.push({
    title: "5. Risk Analysis",
    paragraphs: [intel.insights.find((i) => i.category === "risk_concentration")?.summary ?? "No risk concentration data available."],
    tables: [{ title: "Projects by ecological risk", rows: [["Project", "Risk", "Top risk finding"], ...(riskRows.length ? riskRows : [["—", "—", "—"]])] }],
  });

  // 6. Restoration Progress
  const restRows = intel.projects
    .filter((p) => p.restoration !== null)
    .sort((a, b) => (b.restoration ?? 0) - (a.restoration ?? 0))
    .slice(0, 10)
    .map((p) => [p.projectName, `${p.restoration}/100`]);
  sections.push({
    title: "6. Restoration Progress",
    paragraphs: [intel.executive_summary.restoration_progress],
    tables: [{ title: "Projects by restoration suitability", rows: [["Project", "Suitability"], ...(restRows.length ? restRows : [["—", "—"]])] }],
  });

  // 7. High Priority Projects
  const attention = intel.projects
    .filter((p) => (p.risk ?? 0) >= 70 || p.schedule.state === "overdue" || (p.health ?? 100) < 40)
    .map((p) => [p.projectName, p.health !== null ? `${p.health}/100` : "n/a", p.risk !== null ? `${p.risk}/100` : "n/a", p.schedule.state]);
  sections.push({
    title: "7. High Priority Projects",
    paragraphs: [intel.executive_summary.projects_requiring_attention.length ? `The following projects require attention: ${intel.executive_summary.projects_requiring_attention.join(", ")}.` : "No projects are flagged for priority attention this cycle."],
    tables: [{ title: "Priority projects", rows: [["Project", "Health", "Risk", "Monitoring"], ...(attention.length ? attention : [["—", "—", "—", "—"]])] }],
  });

  // 8. Recommendations
  const recs: string[] = [];
  const alerts = intel.insights.find((i) => i.category === "operational_alerts");
  if (alerts) recs.push(alerts.summary);
  if (intel.coverage.overdue > 0) recs.push(`Schedule the ${intel.coverage.overdue} overdue monitoring run(s) at the earliest opportunity.`);
  if (intel.comparison.highest_risk?.value && Number(intel.comparison.highest_risk.value) >= 70) recs.push(`Prioritise an intervention review for ${intel.comparison.highest_risk.projectName} (highest portfolio risk).`);
  if (intel.comparison.largest_restoration_opportunity) recs.push(`Advance restoration planning for ${intel.comparison.largest_restoration_opportunity.projectName} (largest restoration opportunity).`);
  if (!recs.length) recs.push("Maintain the current monitoring programme; no portfolio-level interventions are indicated this cycle.");
  sections.push({ title: "8. Recommendations", paragraphs: recs });

  return {
    title: "Executive Portfolio Intelligence Report",
    subtitle: `NEVARA — ${intel.project_count} projects · rules ${intel.rule_version}`,
    generatedAt: intel.generated_at,
    sections,
  };
}

export class PortfolioReportBuilder {
  async build(): Promise<{ path: string; sizeBytes: number; generatedAt: string; project_count: number }> {
    const log = oplog({ operationName: "report_build", correlationId: newCorrelationId("rpt") });
    log.info("portfolio_report.started");
    await fs.promises.mkdir(PORTFOLIO_REPORTS_DIR, { recursive: true });
    const intel = await portfolioIntelligenceService.build();
    const model = buildPortfolioReportModel(intel);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const outputPath = path.join(PORTFOLIO_REPORTS_DIR, `portfolio-report-${stamp}.docx`);
    const result = await exportEvidenceReportDocx(model, outputPath);
    log.done("portfolio_report.complete", { sizeBytes: result.sizeBytes, project_count: intel.project_count });
    return { ...result, project_count: intel.project_count };
  }
}

export const portfolioReportBuilder = new PortfolioReportBuilder();
