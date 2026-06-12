import { useQuery } from "@tanstack/react-query";
import { useParams, Link } from "wouter";
import { Leaf, MapPin, Globe, TrendingUp, TrendingDown, Minus,
  ShieldCheck, BarChart3, Flame, Droplets, AlertTriangle, ExternalLink } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

interface PublicProjectData {
  id: string;
  name: string;
  description: string;
  location: string;
  ecosystemType: string;
  areaHa: number;
  status: string;
  verifiedAt: string | null;
  annualCO2: number;
  lifetimeCO2: number;
  registryId: string | null;
  latestRunId: string | null;
  metrics: {
    ndvi_mean?: number;
    ecosystem_health_index?: number;
    risk_score?: number;
    restoration_suitability?: number;
    trend_direction?: string;
    monitoring_date?: string;
    satellite_source?: string;
  } | null;
}

function KpiCard({ label, value, sub, color = "green" }: {
  label: string; value: string; sub?: string; color?: "green" | "amber" | "red" | "blue";
}) {
  const colours = {
    green: "bg-emerald-50 border-emerald-200 text-emerald-800",
    amber: "bg-amber-50 border-amber-200 text-amber-800",
    red: "bg-red-50 border-red-200 text-red-800",
    blue: "bg-blue-50 border-blue-200 text-blue-800",
  };
  return (
    <div className={`rounded-lg border p-4 ${colours[color]}`}>
      <div className="text-2xl font-bold">{value}</div>
      <div className="text-xs font-semibold uppercase tracking-wide mt-0.5">{label}</div>
      {sub && <div className="text-xs mt-1 opacity-70">{sub}</div>}
    </div>
  );
}

function TrendBadge({ direction }: { direction?: string }) {
  if (!direction) return null;
  if (direction.toLowerCase().includes("improv") || direction.toLowerCase() === "increasing") {
    return <span className="inline-flex items-center gap-1 text-emerald-700 text-sm font-medium"><TrendingUp className="w-4 h-4" /> Improving</span>;
  }
  if (direction.toLowerCase().includes("declin") || direction.toLowerCase() === "decreasing") {
    return <span className="inline-flex items-center gap-1 text-red-600 text-sm font-medium"><TrendingDown className="w-4 h-4" /> Declining</span>;
  }
  return <span className="inline-flex items-center gap-1 text-slate-600 text-sm font-medium"><Minus className="w-4 h-4" /> Stable</span>;
}

function ndviCondition(ndvi?: number): { label: string; color: "green" | "amber" | "red" } {
  if (ndvi == null) return { label: "No data", color: "amber" };
  if (ndvi >= 0.6) return { label: "Dense", color: "green" };
  if (ndvi >= 0.4) return { label: "Moderate", color: "green" };
  if (ndvi >= 0.2) return { label: "Sparse", color: "amber" };
  return { label: "Stressed", color: "red" };
}

function riskColor(score?: number): "green" | "amber" | "red" {
  if (score == null) return "amber";
  if (score < 35) return "green";
  if (score < 65) return "amber";
  return "red";
}

export default function PublicProjectPage() {
  const { id } = useParams<{ id: string }>();

  const { data: project, isLoading, isError } = useQuery<PublicProjectData>({
    queryKey: ["public-project", id],
    queryFn: async () => {
      const res = await fetch(`/api/public/projects/${id}`);
      if (!res.ok) throw new Error("Project not found");
      return res.json();
    },
    enabled: Boolean(id),
  });

  if (isLoading) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-emerald-950 to-slate-950">
        <div className="max-w-4xl mx-auto px-4 py-12 space-y-6">
          <Skeleton className="h-10 w-64 bg-white/10" />
          <Skeleton className="h-40 w-full bg-white/10" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-24 bg-white/10" />)}
          </div>
        </div>
      </div>
    );
  }

  if (isError || !project) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-emerald-950 to-slate-950 flex items-center justify-center">
        <div className="text-center text-white space-y-4">
          <AlertTriangle className="w-12 h-12 text-amber-400 mx-auto" />
          <h1 className="text-2xl font-bold">Project not found</h1>
          <p className="text-slate-300">This project may not be publicly verified or the link is incorrect.</p>
          <Link href="/" className="inline-block mt-2 text-emerald-400 underline text-sm">Return to NEVARA</Link>
        </div>
      </div>
    );
  }

  const { metrics } = project;
  const cond = ndviCondition(metrics?.ndvi_mean);
  const verifiedDate = project.verifiedAt
    ? new Date(project.verifiedAt).toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric" })
    : null;
  const monitoringDate = metrics?.monitoring_date
    ? new Date(metrics.monitoring_date).toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric" })
    : null;

  return (
    <div className="min-h-screen bg-gradient-to-b from-emerald-950 to-slate-950 text-white">
      {/* Header bar */}
      <div className="border-b border-white/10 bg-emerald-950/80 backdrop-blur sticky top-0 z-10">
        <div className="max-w-4xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Leaf className="w-5 h-5 text-emerald-400" />
            <span className="font-semibold text-sm">NEVARA MRV</span>
            <span className="text-white/30 text-sm mx-1">/</span>
            <span className="text-white/60 text-sm">Transparency Record</span>
          </div>
          <a href="/" className="text-emerald-400 text-xs hover:underline flex items-center gap-1">
            Platform <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 py-10 space-y-8">
        {/* Project identity */}
        <div>
          <div className="flex flex-wrap items-start gap-3 mb-3">
            <Badge className="bg-emerald-600 text-white border-none text-xs px-3 py-1">
              <ShieldCheck className="w-3 h-3 mr-1" /> Verified
            </Badge>
            <Badge variant="outline" className="text-white/70 border-white/20 text-xs">
              {project.ecosystemType}
            </Badge>
          </div>
          <h1 className="text-3xl font-bold">{project.name}</h1>
          <div className="flex flex-wrap items-center gap-4 mt-2 text-slate-300 text-sm">
            <span className="flex items-center gap-1.5"><MapPin className="w-4 h-4 text-slate-400" />{project.location}</span>
            <span className="flex items-center gap-1.5"><Globe className="w-4 h-4 text-slate-400" />{project.areaHa.toFixed(1)} ha</span>
            {verifiedDate && <span className="text-slate-400">Verified {verifiedDate}</span>}
            {project.registryId && <span className="text-slate-400 font-mono text-xs">Registry: {project.registryId}</span>}
          </div>
          {project.description && (
            <p className="mt-4 text-slate-300 leading-relaxed max-w-2xl">{project.description}</p>
          )}
        </div>

        {/* Carbon KPIs */}
        <div>
          <h2 className="text-xs uppercase tracking-widest text-slate-400 mb-3">Carbon Sequestration</h2>
          <div className="grid grid-cols-2 gap-4">
            <KpiCard
              label="Annual CO₂ Sequestration"
              value={`${project.annualCO2.toLocaleString("en-GB", { maximumFractionDigits: 0 })} t`}
              sub="tonnes CO₂ per year"
              color="green"
            />
            <KpiCard
              label="20-Year Lifetime Sequestration"
              value={`${project.lifetimeCO2.toLocaleString("en-GB", { maximumFractionDigits: 0 })} t`}
              sub="projected total over 20 years"
              color="blue"
            />
          </div>
        </div>

        {/* Ecological metrics */}
        {metrics && (
          <div>
            <h2 className="text-xs uppercase tracking-widest text-slate-400 mb-3">
              Latest Satellite Monitoring
              {monitoringDate && <span className="ml-2 normal-case text-slate-500 font-normal">— {monitoringDate}</span>}
            </h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {metrics.ecosystem_health_index != null && (
                <KpiCard
                  label="Ecosystem Health"
                  value={`${metrics.ecosystem_health_index.toFixed(0)} / 100`}
                  color={metrics.ecosystem_health_index >= 60 ? "green" : metrics.ecosystem_health_index >= 40 ? "amber" : "red"}
                />
              )}
              {metrics.ndvi_mean != null && (
                <KpiCard
                  label="Vegetation Density (NDVI)"
                  value={metrics.ndvi_mean.toFixed(3)}
                  sub={cond.label}
                  color={cond.color}
                />
              )}
              {metrics.risk_score != null && (
                <KpiCard
                  label="Ecological Risk"
                  value={`${metrics.risk_score.toFixed(0)} / 100`}
                  color={riskColor(metrics.risk_score)}
                />
              )}
              {metrics.restoration_suitability != null && (
                <KpiCard
                  label="Restoration Suitability"
                  value={`${metrics.restoration_suitability.toFixed(0)} / 100`}
                  color={metrics.restoration_suitability >= 60 ? "green" : "amber"}
                />
              )}
            </div>
            {metrics.trend_direction && (
              <div className="mt-4 flex items-center gap-2 text-slate-300 text-sm">
                <span className="text-slate-400">Multi-year vegetation trend:</span>
                <TrendBadge direction={metrics.trend_direction} />
              </div>
            )}
            {metrics.satellite_source && (
              <p className="mt-2 text-xs text-slate-500">
                Data source: {metrics.satellite_source} · Powered by NEVARA Ecological Intelligence
              </p>
            )}
          </div>
        )}

        {/* What is this */}
        <Card className="bg-white/5 border-white/10 text-white">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold text-slate-300">About this transparency record</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-slate-400 space-y-2">
            <p>
              This page is a public transparency record for a verified blue carbon project registered on the NEVARA MRV Platform.
              Ecological metrics are derived from satellite remote sensing data (Sentinel-2, Landsat 8/9) and validated through
              NEVARA's automated monitoring workflow.
            </p>
            <p>
              This record is provided for informational purposes. For full audit trails, evidence reports, and verification
              certificates, contact the project operator.
            </p>
          </CardContent>
        </Card>

        <div className="text-center text-xs text-slate-600 pb-6">
          NEVARA MRV Platform · Ecological Intelligence for Blue Carbon Markets ·{" "}
          <a href="/" className="text-emerald-700 hover:underline">nevara.earth</a>
        </div>
      </div>
    </div>
  );
}
