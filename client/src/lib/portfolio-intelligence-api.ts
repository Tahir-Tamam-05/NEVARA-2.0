/**
 * Portfolio Intelligence API client — PHASE AI-2
 */
function getAuthHeaders(): Record<string, string> {
  const token = localStorage.getItem("bluecarbon_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}
async function safeJson<T>(res: Response): Promise<T> {
  const ct = res.headers.get("content-type") || "";
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  if (!ct.includes("application/json")) throw new Error("Unexpected non-JSON response");
  return res.json() as Promise<T>;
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
export interface PortfolioInsight {
  id: string;
  category: string;
  signal: "positive" | "neutral" | "risk" | "opportunity";
  severity: "positive" | "info" | "watch" | "warning" | "critical";
  title: string;
  summary: string;
  project_sources: string[];
  evidence: Array<{ label: string; value: number | string }>;
  generated_at: string;
}
export interface ComparisonEntry { projectId: string; projectName: string; metric: string; value: number | string | null; }
export interface PortfolioComparison {
  best_performing: ComparisonEntry | null;
  fastest_improving: ComparisonEntry | null;
  highest_risk: ComparisonEntry | null;
  largest_restoration_opportunity: ComparisonEntry | null;
}
export interface MonitoringCoverage {
  total_projects: number; monitored_projects: number; coverage_pct: number;
  overdue: number; due_soon: number; running: number; upcoming_load_30d: number; bottlenecks: string[];
}
export interface EcosystemHealthDistribution { healthy: number; fair: number; poor: number; unknown: number; }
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
export interface PortfolioProjectRow {
  projectId: string; projectName: string; ecosystemType: string | null;
  health: number | null; risk: number | null; restoration: number | null;
  trendDirection: string | null; ndviDeltaPct: number | null;
  signals: { positive: number; risk: number; opportunity: number };
  topRisk: string | null;
  schedule: { state: string; daysUntilDue: number; monitoringEnabled: boolean; nextDate: string };
  hasInsights: boolean;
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
  projects: PortfolioProjectRow[];
}
export interface PortfolioTimelineEntry {
  id: string; type: string; title: string;
  projectId: string; projectName: string | null; actor: string | null; timestamp: string;
}

export const portfolioIntelApi = {
  get: async () => safeJson<PortfolioIntelligence>(await fetch("/api/portfolio-intelligence", { headers: getAuthHeaders() })),
  timeline: async () => safeJson<{ timeline: PortfolioTimelineEntry[] }>(await fetch("/api/portfolio-intelligence/timeline", { headers: getAuthHeaders() })),
  reportDownloadUrl: "/api/portfolio-intelligence/report/download",
};

export function downloadPortfolioReport() {
  const token = localStorage.getItem("bluecarbon_token");
  fetch(portfolioIntelApi.reportDownloadUrl, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
    .then(async (res) => {
      if (!res.ok) throw new Error("download failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "nevara-portfolio-report.docx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    })
    .catch(() => { /* surfaced by caller via toast if needed */ });
}
