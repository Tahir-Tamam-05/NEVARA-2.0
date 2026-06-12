/**
 * Portfolio Ecological Insights — PHASE AI-1 (Phase 8)
 * Computed from real per-project insight rollups. Headline statements only;
 * every count is derived from grounded project insights.
 */
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Sparkles, TrendingUp, Waves, ShieldAlert, Sprout, ChevronRight } from "lucide-react";
import { insightsApi, type PortfolioHeadline } from "@/lib/insights-api";

const KIND_META: Record<PortfolioHeadline["kind"], { icon: React.ElementType; text: string; bg: string }> = {
  positive: { icon: TrendingUp, text: "text-emerald-400", bg: "bg-emerald-500/12" },
  watch: { icon: Waves, text: "text-amber-400", bg: "bg-amber-500/12" },
  risk: { icon: ShieldAlert, text: "text-red-400", bg: "bg-red-500/12" },
  opportunity: { icon: Sprout, text: "text-teal-400", bg: "bg-teal-500/12" },
};

export function PortfolioInsights({ linkBase = "/operations/project" }: { linkBase?: string }) {
  const [, navigate] = useLocation();
  const { data, isLoading } = useQuery({
    queryKey: ["/api/insights/portfolio"],
    queryFn: () => insightsApi.portfolio(),
    throwOnError: false,
    staleTime: 60_000,
  });

  return (
    <div className="rounded-xl border border-border/60 bg-card/60 backdrop-blur">
      <div className="flex items-center gap-2 p-4 border-b border-border/40">
        <div className="w-8 h-8 rounded-lg bg-teal-500/12 flex items-center justify-center">
          <Sparkles className="w-4 h-4 text-teal-400" />
        </div>
        <div>
          <h3 className="text-sm font-semibold leading-tight">Portfolio Ecological Insights</h3>
          <p className="text-[11px] text-muted-foreground leading-tight">Grounded rollup across {data?.project_count ?? 0} monitored project(s)</p>
        </div>
      </div>

      {isLoading ? (
        <div className="p-6 text-center text-xs text-muted-foreground animate-pulse">Computing portfolio insights…</div>
      ) : (
        <div className="p-4 space-y-4">
          {/* Headlines */}
          {(data?.headlines?.length ?? 0) === 0 ? (
            <p className="text-xs text-muted-foreground">No portfolio-level signals yet. Run monitoring on projects to populate insights.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {data!.headlines.map((h, i) => {
                const meta = KIND_META[h.kind];
                const Icon = meta.icon;
                return (
                  <div key={i} className="flex items-center gap-2.5 rounded-lg border border-border/50 p-2.5">
                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${meta.bg}`}>
                      <Icon className={`w-4 h-4 ${meta.text}`} />
                    </div>
                    <span className="text-xs">{h.text}</span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Per-project chips */}
          {(data?.projects?.length ?? 0) > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Projects</div>
              {data!.projects.map((p) => (
                <button
                  key={p.projectId}
                  type="button"
                  onClick={() => navigate(`${linkBase}/${p.projectId}`)}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg hover:bg-muted/30 transition-colors group text-left"
                >
                  <span className="text-xs font-medium flex-1 truncate group-hover:text-teal-400 transition-colors">{p.projectName}</span>
                  <span className="inline-flex items-center gap-1.5 text-[10px]">
                    <span className="text-emerald-400">{p.signals.positive}↑</span>
                    <span className="text-amber-400">{p.signals.risk}⚠</span>
                    <span className="text-teal-400">{p.signals.opportunity}✦</span>
                  </span>
                  {p.topRisk && <span className="text-[10px] text-red-400 truncate max-w-[40%] hidden md:inline">{p.topRisk}</span>}
                  <ChevronRight className="w-4 h-4 text-muted-foreground/50 group-hover:text-foreground transition-colors shrink-0" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
