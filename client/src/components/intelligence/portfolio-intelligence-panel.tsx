/**
 * Portfolio Intelligence Panel — PHASE AI-2 (Phases 3, 4, 6, 7, 8)
 * Executive org-level intelligence: KPIs with trends, ecosystem distribution,
 * cross-project comparison, monitoring coverage, activity timeline, and an
 * Executive Portfolio DOCX export. All values derive from AI-1 project insights.
 */
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import {
  Building2, Heart, ShieldAlert, Sprout, CalendarCheck, AlertTriangle, TrendingUp, TrendingDown,
  Minus, Trophy, Rocket, Flame, Target, FileDown, History, Download, ChevronRight, Activity, FilePlus2, Satellite, CheckCircle2, MessageSquare,
} from "lucide-react";
import {
  portfolioIntelApi, downloadPortfolioReport,
  type KpiWithTrend, type PortfolioIntelligence, type PortfolioTimelineEntry,
} from "@/lib/portfolio-intelligence-api";

function TrendArrow({ kpi, lowerIsBetter = false }: { kpi: KpiWithTrend; lowerIsBetter?: boolean }) {
  if (kpi.direction === "na" || kpi.delta === null) return <span className="text-muted-foreground text-[10px]">—</span>;
  if (kpi.direction === "flat") return <span className="inline-flex items-center text-muted-foreground text-[10px]"><Minus className="w-3 h-3" /> flat</span>;
  const good = lowerIsBetter ? kpi.direction === "down" : kpi.direction === "up";
  const Icon = kpi.direction === "up" ? TrendingUp : TrendingDown;
  return (
    <span className={`inline-flex items-center gap-0.5 text-[10px] ${good ? "text-emerald-400" : "text-amber-400"}`}>
      <Icon className="w-3 h-3" />{kpi.delta >= 0 ? "+" : ""}{kpi.delta}{kpi.unit}
    </span>
  );
}

function KpiCard({ icon: Icon, label, kpi, tone, lowerIsBetter }: { icon: React.ElementType; label: string; kpi: KpiWithTrend; tone: string; lowerIsBetter?: boolean }) {
  return (
    <div className="rounded-xl border border-border/60 bg-card/60 backdrop-blur p-3">
      <div className="flex items-center gap-2 mb-1.5">
        <div className={`w-7 h-7 rounded-lg flex items-center justify-center ${tone}`}><Icon className="w-3.5 h-3.5" /></div>
        <span className="text-[11px] text-muted-foreground">{label}</span>
      </div>
      <div className="flex items-end justify-between">
        <span className="text-xl font-bold tabular-nums">{kpi.value === null ? "—" : `${kpi.value}${kpi.unit}`}</span>
        <TrendArrow kpi={kpi} lowerIsBetter={lowerIsBetter} />
      </div>
    </div>
  );
}

function DistributionBar({ d }: { d: PortfolioIntelligence["distribution"] }) {
  const total = d.healthy + d.fair + d.poor + d.unknown || 1;
  const seg = (n: number, color: string, label: string) =>
    n > 0 ? <div className={color} style={{ width: `${(n / total) * 100}%` }} title={`${label}: ${n}`} /> : null;
  return (
    <div>
      <div className="flex h-3 rounded-full overflow-hidden border border-border/40">
        {seg(d.healthy, "bg-emerald-500", "Healthy")}
        {seg(d.fair, "bg-amber-500", "Fair")}
        {seg(d.poor, "bg-red-500", "Poor")}
        {seg(d.unknown, "bg-muted-foreground/30", "Unknown")}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2 text-[10px] text-muted-foreground">
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" /> Healthy {d.healthy}</span>
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-500" /> Fair {d.fair}</span>
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-500" /> Poor {d.poor}</span>
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-muted-foreground/30" /> Unknown {d.unknown}</span>
      </div>
    </div>
  );
}

function ComparisonCard({ icon: Icon, label, name, value, tone, onClick }: { icon: React.ElementType; label: string; name: string | undefined; value: string | number | null | undefined; tone: string; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} disabled={!name} className="text-left rounded-lg border border-border/50 p-2.5 hover:bg-muted/30 transition-colors disabled:opacity-60 disabled:cursor-default">
      <div className={`inline-flex items-center gap-1 text-[10px] font-semibold ${tone} mb-1`}><Icon className="w-3 h-3" />{label}</div>
      <div className="text-xs font-medium truncate">{name ?? "—"}</div>
      {value !== null && value !== undefined && <div className="text-[10px] text-muted-foreground">{value}</div>}
    </button>
  );
}

const TIMELINE_ICON: Record<string, { icon: React.ElementType; tone: string }> = {
  project_added: { icon: FilePlus2, tone: "text-sky-400 bg-sky-500/12" },
  monitoring_run: { icon: Satellite, tone: "text-teal-400 bg-teal-500/12" },
  review: { icon: MessageSquare, tone: "text-violet-400 bg-violet-500/12" },
  approval: { icon: CheckCircle2, tone: "text-emerald-400 bg-emerald-500/12" },
  release: { icon: Download, tone: "text-amber-400 bg-amber-500/12" },
};

function Timeline({ linkBase }: { linkBase: string }) {
  const [, navigate] = useLocation();
  const { data } = useQuery({ queryKey: ["/api/portfolio-intelligence/timeline"], queryFn: () => portfolioIntelApi.timeline(), throwOnError: false });
  const entries: PortfolioTimelineEntry[] = data?.timeline ?? [];
  return (
    <div className="rounded-xl border border-border/60 bg-card/60 backdrop-blur p-4">
      <h3 className="text-sm font-semibold flex items-center gap-2 mb-3"><History className="w-4 h-4 text-teal-400" /> Portfolio Activity Timeline</h3>
      {entries.length === 0 ? (
        <p className="text-xs text-muted-foreground">No portfolio activity recorded yet.</p>
      ) : (
        <div className="space-y-2 max-h-[320px] overflow-y-auto">
          {entries.map((e) => {
            const meta = TIMELINE_ICON[e.type] ?? { icon: Activity, tone: "text-muted-foreground bg-muted/40" };
            const Icon = meta.icon;
            return (
              <button key={e.id} type="button" onClick={() => navigate(`${linkBase}/${e.projectId}`)} className="w-full flex items-center gap-2.5 text-left rounded-lg px-2 py-1.5 hover:bg-muted/30 transition-colors group">
                <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${meta.tone}`}><Icon className="w-3.5 h-3.5" /></div>
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-medium truncate group-hover:text-teal-400 transition-colors">{e.title}{e.projectName ? ` · ${e.projectName}` : ""}</div>
                  <div className="text-[10px] text-muted-foreground">{new Date(e.timestamp).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function PortfolioIntelligencePanel({ linkBase = "/operations/project" }: { linkBase?: string }) {
  const [, navigate] = useLocation();
  const { data, isLoading } = useQuery({ queryKey: ["/api/portfolio-intelligence"], queryFn: () => portfolioIntelApi.get(), throwOnError: false, staleTime: 60_000 });

  if (isLoading) return <div className="rounded-xl border border-border/60 bg-card/60 p-6 text-center text-xs text-muted-foreground animate-pulse">Computing portfolio intelligence…</div>;
  if (!data) return <div className="rounded-xl border border-border/60 bg-card/60 p-6 text-center text-xs text-muted-foreground">Portfolio intelligence unavailable.</div>;

  const k = data.kpis;
  const c = data.comparison;

  return (
    <div className="space-y-4">
      {/* Header + report export */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-teal-500/12 flex items-center justify-center"><Building2 className="w-4 h-4 text-teal-400" /></div>
          <div>
            <h3 className="text-sm font-semibold leading-tight">Portfolio Intelligence</h3>
            <p className="text-[11px] text-muted-foreground leading-tight">{data.project_count} projects · {data.project_sources.length} with insights · rules {data.rule_version}</p>
          </div>
        </div>
        <button type="button" onClick={() => downloadPortfolioReport()} className="inline-flex items-center gap-1.5 rounded-lg border border-teal-500/30 bg-teal-500/10 text-teal-400 text-xs font-semibold px-3 py-1.5 hover:bg-teal-500/20 transition-colors">
          <FileDown className="w-3.5 h-3.5" /> Executive Report (DOCX)
        </button>
      </div>

      {/* KPI cards (Phase 4) */}
      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2.5">
        <KpiCard icon={Heart} label="Avg Ecosystem Health" kpi={k.avg_ecosystem_health} tone="bg-emerald-500/12 text-emerald-400" />
        <KpiCard icon={ShieldAlert} label="Avg Risk" kpi={k.avg_risk} tone="bg-red-500/12 text-red-400" lowerIsBetter />
        <KpiCard icon={Sprout} label="Avg Restoration" kpi={k.avg_restoration} tone="bg-teal-500/12 text-teal-400" />
        <KpiCard icon={CalendarCheck} label="Monitoring Coverage" kpi={k.monitoring_coverage_pct} tone="bg-sky-500/12 text-sky-400" />
        <KpiCard icon={AlertTriangle} label="Need Attention" kpi={k.projects_requiring_attention} tone="bg-amber-500/12 text-amber-400" lowerIsBetter />
        <KpiCard icon={TrendingUp} label="Improvement Rate" kpi={k.improvement_rate_pct} tone="bg-emerald-500/12 text-emerald-400" />
      </div>

      {/* Executive summary */}
      <div className="rounded-xl border border-border/60 bg-card/60 backdrop-blur p-4">
        <h3 className="text-sm font-semibold mb-2 flex items-center gap-2"><Building2 className="w-4 h-4 text-teal-400" /> Portfolio Executive Summary <span className="text-[10px] font-normal text-muted-foreground">({data.executive_summary.word_count} words)</span></h3>
        <p className="text-xs leading-relaxed text-foreground/90">{data.executive_summary.narrative}</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Distribution + coverage */}
        <div className="rounded-xl border border-border/60 bg-card/60 backdrop-blur p-4 space-y-4">
          <div>
            <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">Ecosystem Health Distribution</h4>
            <DistributionBar d={data.distribution} />
          </div>
          <div>
            <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">Monitoring Coverage</h4>
            <div className="grid grid-cols-3 gap-2 text-center">
              {[
                { l: "Coverage", v: `${data.coverage.coverage_pct}%` },
                { l: "Overdue", v: data.coverage.overdue },
                { l: "Due 7d", v: data.coverage.due_soon },
                { l: "Running", v: data.coverage.running },
                { l: "Next 30d", v: data.coverage.upcoming_load_30d },
                { l: "Monitored", v: `${data.coverage.monitored_projects}/${data.coverage.total_projects}` },
              ].map((x) => (
                <div key={x.l} className="rounded-lg border border-border/40 p-2">
                  <div className="text-sm font-bold tabular-nums">{x.v}</div>
                  <div className="text-[10px] text-muted-foreground">{x.l}</div>
                </div>
              ))}
            </div>
            {data.coverage.bottlenecks.length > 0 && (
              <div className="mt-2 text-[11px] text-amber-400">
                {data.coverage.bottlenecks.map((b, i) => <div key={i} className="flex items-start gap-1"><AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />{b}</div>)}
              </div>
            )}
          </div>
        </div>

        {/* Cross-project comparison (Phase 6) */}
        <div className="rounded-xl border border-border/60 bg-card/60 backdrop-blur p-4">
          <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">Cross-Project Comparison</h4>
          <div className="grid grid-cols-2 gap-2">
            <ComparisonCard icon={Trophy} label="Best Performing" name={c.best_performing?.projectName} value={c.best_performing ? `${c.best_performing.value}/100 health` : null} tone="text-emerald-400" onClick={() => c.best_performing && navigate(`${linkBase}/${c.best_performing.projectId}`)} />
            <ComparisonCard icon={Rocket} label="Fastest Improving" name={c.fastest_improving?.projectName} value={c.fastest_improving ? `+${c.fastest_improving.value} health` : null} tone="text-teal-400" onClick={() => c.fastest_improving && navigate(`${linkBase}/${c.fastest_improving.projectId}`)} />
            <ComparisonCard icon={Flame} label="Highest Risk" name={c.highest_risk?.projectName} value={c.highest_risk ? `${c.highest_risk.value}/100 risk` : null} tone="text-red-400" onClick={() => c.highest_risk && navigate(`${linkBase}/${c.highest_risk.projectId}`)} />
            <ComparisonCard icon={Target} label="Largest Restoration Opp." name={c.largest_restoration_opportunity?.projectName} value={c.largest_restoration_opportunity ? `${c.largest_restoration_opportunity.value}/100` : null} tone="text-amber-400" onClick={() => c.largest_restoration_opportunity && navigate(`${linkBase}/${c.largest_restoration_opportunity.projectId}`)} />
          </div>
        </div>
      </div>

      {/* High-risk / project table */}
      <div className="rounded-xl border border-border/60 bg-card/60 backdrop-blur">
        <div className="px-4 py-2.5 border-b border-border/40 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-amber-400" />
          <h4 className="text-sm font-semibold">Projects</h4>
        </div>
        <div className="divide-y divide-border/30 max-h-[320px] overflow-y-auto">
          {data.projects.filter((p) => p.hasInsights).sort((a, b) => (b.risk ?? 0) - (a.risk ?? 0)).map((p) => (
            <button key={p.projectId} type="button" onClick={() => navigate(`${linkBase}/${p.projectId}`)} className="w-full flex items-center gap-3 px-4 py-2 hover:bg-muted/30 transition-colors group text-left">
              <span className="text-xs font-medium flex-1 truncate group-hover:text-teal-400 transition-colors">{p.projectName}</span>
              <span className="text-[10px] text-muted-foreground hidden sm:inline">{p.ecosystemType ?? "—"}</span>
              <span className="text-[11px] tabular-nums text-emerald-400 w-14 text-right">H {p.health ?? "—"}</span>
              <span className={`text-[11px] tabular-nums w-14 text-right ${(p.risk ?? 0) >= 70 ? "text-red-400" : "text-muted-foreground"}`}>R {p.risk ?? "—"}</span>
              <span className="text-[11px] tabular-nums text-teal-400 w-14 text-right hidden md:inline">Rst {p.restoration ?? "—"}</span>
              <ChevronRight className="w-4 h-4 text-muted-foreground/50 group-hover:text-foreground transition-colors shrink-0" />
            </button>
          ))}
          {data.projects.filter((p) => p.hasInsights).length === 0 && (
            <div className="p-6 text-center text-xs text-muted-foreground">No project insights yet. Run monitoring to populate portfolio intelligence.</div>
          )}
        </div>
      </div>

      {/* Activity timeline (Phase 8) */}
      <Timeline linkBase={linkBase} />
    </div>
  );
}
