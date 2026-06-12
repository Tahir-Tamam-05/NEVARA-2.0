import { useQuery } from '@tanstack/react-query';
import { useParams } from 'wouter';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Activity, Shield, CheckCircle2, AlertTriangle, Download, Leaf,
  ImageIcon, TrendingUp, TrendingDown, Minus, Droplets, Flame,
  Layers, Wind, BarChart3, MapPin,
} from 'lucide-react';
import { ResponsiveContainer, XAxis, YAxis, CartesianGrid, Tooltip, Area, AreaChart, ReferenceLine } from 'recharts';
import { format } from 'date-fns';
import { Button } from '@/components/ui/button';
import { SubtleOceanBackground } from '@/components/ocean-background';
import { MRVWorkflow } from '@/components/mrv-workflow';
import { useState, useMemo } from 'react';

// ─── Evidence section definitions ──────────────────────────────────────────────

const REPORT_SECTIONS = [
  { id: 'boundary',   filename: 'boundary-overview.png', title: 'Boundary Overview',          icon: MapPin,    color: 'text-blue-600' },
  { id: 'truecolor',  filename: 'true-color.png',         title: 'True Colour Composite',      icon: Layers,    color: 'text-sky-600' },
  { id: 'ndvi',       filename: 'ndvi.png',               title: 'Vegetation Analysis',         icon: Leaf,      color: 'text-emerald-600' },
  { id: 'ndwi',       filename: 'ndwi.png',               title: 'Water & Moisture Analysis',   icon: Droplets,  color: 'text-cyan-600' },
  { id: 'lulc',       filename: 'lulc.png',               title: 'Land Cover Classification',   icon: BarChart3, color: 'text-violet-600' },
  { id: 'lst',        filename: 'lst.png',                title: 'Thermal Analysis',            icon: Flame,     color: 'text-orange-600' },
  { id: 'historical', filename: 'historical-trend.png',   title: 'Historical Change Analysis',  icon: TrendingUp, color: 'text-indigo-600' },
  { id: 'hydrology',  filename: 'hydrology.png',          title: 'Hydrology Assessment',        icon: Wind,      color: 'text-teal-600' },
  { id: 'restoration',filename: 'restoration.png',        title: 'Restoration Suitability',     icon: CheckCircle2, color: 'text-green-600' },
  { id: 'risk',       filename: 'risk.png',               title: 'Ecological Risk Assessment',  icon: AlertTriangle, color: 'text-red-600' },
] as const;

const SECTION_META: Record<string, { dataset: string; purpose: string; colorScale?: string }> = {
  boundary:    { dataset: 'Project GeoJSON boundary',                    purpose: 'Site delineation and area verification', colorScale: 'Blue boundary polygon on satellite base layer' },
  truecolor:   { dataset: 'Sentinel-2 SR Harmonized (B4/B3/B2)',         purpose: 'Visual land-cover and canopy inspection', colorScale: 'Natural colour: green = vegetation, blue = water, grey/brown = bare soil or built-up' },
  ndvi:        { dataset: 'Sentinel-2 SR (B8/B4 ratio)',                 purpose: 'Vegetation health and density assessment', colorScale: 'Colour scale: dark green = high NDVI (dense healthy vegetation) → yellow → red = low NDVI (sparse or degraded cover)' },
  ndwi:        { dataset: 'Sentinel-2 SR (B3/B8 ratio)',                 purpose: 'Surface water and moisture stress detection', colorScale: 'Colour scale: blue = high moisture / open water (NDWI > 0) → white → brown = dry stress (NDWI < −0.3)' },
  lulc:        { dataset: 'Google Dynamic World v1',                     purpose: 'Land-use and land-cover classification', colorScale: 'Class colours: dark green = trees/vegetation, cyan = water, yellow = crops, grey = built-up, tan = bare ground' },
  lst:         { dataset: 'Landsat 8/9 Collection 2 (ST_B10)',           purpose: 'Land surface temperature and thermal stress', colorScale: 'Colour scale: blue = cool (< 25 °C) → green → yellow → red = hot (> 40 °C)' },
  historical:  { dataset: 'Sentinel-2 SR annual composites (2020–present)', purpose: 'Multi-year vegetation trajectory analysis', colorScale: 'Line chart: x-axis = year (2020–2026), y-axis = NDVI mean. Upward slope indicates vegetation recovery.' },
  hydrology:   { dataset: 'SRTM 30m DEM + Sentinel-2',                  purpose: 'Terrain hydrology and runoff risk assessment', colorScale: 'Colour scale: blue = low-lying / high-flow accumulation → green → brown = elevated / low water retention' },
  restoration: { dataset: 'Multi-index composite (NDVI + NDWI + slope)', purpose: 'Restoration suitability scoring', colorScale: 'Colour scale: dark green = high suitability (score > 70) → yellow → red = low suitability (score < 30)' },
  risk:        { dataset: 'Aggregated multi-domain indicators',          purpose: 'Ecological risk and intervention priority', colorScale: 'Colour scale: green = low risk (score < 30) → amber = moderate risk → red = high risk (score > 70)' },
};

// ─── Helpers ───────────────────────────────────────────────────────────────────

function fmt(v: any, fallback = '—'): string {
  if (v === null || v === undefined || v === '') return fallback;
  if (typeof v === 'number') return Number.isFinite(v) ? Number(v.toFixed(3)).toString() : fallback;
  return String(v);
}

function fmtDate(v: any): string {
  if (!v) return '—';
  const d = new Date(v);
  return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function severityColor(s?: string) {
  const v = (s ?? '').toLowerCase();
  if (v === 'critical') return 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300';
  if (v === 'high') return 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300';
  if (v === 'medium' || v === 'moderate') return 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300';
  return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300';
}

function humanize(v: any): string {
  return fmt(v).replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

// ─── Sub-components ─────────────────────────────────────────────────────────────

function MetricRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between py-1.5 border-b border-muted/40 last:border-0">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-xs font-semibold font-mono">{value}</span>
    </div>
  );
}

function ObsBadge({ obs }: { obs: any }) {
  return (
    <div className="rounded-lg border bg-muted/20 p-2.5 space-y-1">
      <div className="flex items-center gap-2">
        <Badge className={`${severityColor(obs.severity)} text-[10px] shrink-0`}>{humanize(obs.severity)}</Badge>
        <span className="text-xs font-medium leading-tight">{humanize(obs.finding)}</span>
      </div>
      {obs.recommendation && (
        <p className="text-[11px] text-muted-foreground pl-1">{humanize(obs.recommendation)}</p>
      )}
    </div>
  );
}

function EvidenceSection({
  section,
  runId,
  projectId,
  sectionMetrics,
  observations,
  interpretation,
  failedImgs,
  onImgError,
  flip,
  captureDate,
}: {
  section: typeof REPORT_SECTIONS[number];
  runId: string;
  projectId: string;
  sectionMetrics: Array<{ label: string; value: string }>;
  observations: any[];
  interpretation: string;
  failedImgs: Set<string>;
  onImgError: (f: string) => void;
  flip?: boolean;
  captureDate?: string;
}) {
  const Icon = section.icon;
  const token = localStorage.getItem('bluecarbon_token');
  const src = `/api/evidence/${projectId}/${runId}/asset/${section.filename}${token ? `?token=${token}` : ''}`;
  const failed = failedImgs.has(section.filename);
  const meta = SECTION_META[section.id];

  return (
    <Card className="overflow-hidden border-muted/60">
      <div className={`flex flex-col ${flip ? 'lg:flex-row-reverse' : 'lg:flex-row'}`}>
        {/* Image pane */}
        <div className="lg:w-2/5 shrink-0 bg-muted/10 flex flex-col min-h-[220px]">
          {failed ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2 text-muted-foreground p-8">
              <ImageIcon className="w-10 h-10 opacity-30" />
              <span className="text-xs">Image not available</span>
            </div>
          ) : (
            <>
              <img
                src={src}
                alt={section.title}
                loading="lazy"
                className="w-full flex-1 object-cover"
                onError={() => {
                  onImgError(section.filename);
                }}
              />
              {/* Image caption */}
              <div className="px-3 py-2 bg-muted/30 border-t space-y-0.5">
                <p className="text-[11px] font-semibold text-foreground/80">{section.title}</p>
                <p className="text-[10px] text-muted-foreground">{meta?.dataset}</p>
                {captureDate && <p className="text-[10px] text-muted-foreground">Captured {captureDate}</p>}
                {meta?.purpose && <p className="text-[10px] text-muted-foreground/70 italic">{meta.purpose}</p>}
                {meta?.colorScale && <p className="text-[10px] text-primary/60 font-medium border-t border-muted/50 pt-0.5 mt-0.5">↗ {meta.colorScale}</p>}
              </div>
            </>
          )}
        </div>

        {/* Content pane */}
        <div className="flex-1 p-5 space-y-4">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Icon className={`w-4 h-4 ${section.color}`} />
              <h3 className="font-semibold text-base">{section.title}</h3>
            </div>
            {interpretation && (
              <p className="text-sm text-muted-foreground leading-relaxed">{interpretation}</p>
            )}
          </div>

          {sectionMetrics.length > 0 && (
            <div className="rounded-lg border bg-muted/10 p-3 space-y-0">
              {sectionMetrics.map(m => <MetricRow key={m.label} label={m.label} value={m.value} />)}
            </div>
          )}

          {observations.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Findings</p>
              {observations.slice(0, 2).map((o, i) => <ObsBadge key={i} obs={o} />)}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

// ─── Main component ────────────────────────────────────────────────────────────

export default function MRVReport() {
  const params = useParams();
  const projectId = params.id;
  const [failedImgs, setFailedImgs] = useState<Set<string>>(new Set());

  const onImgError = (f: string) => setFailedImgs(prev => new Set(prev).add(f));

  const { data: projectData, isLoading: projectLoading } = useQuery({
    queryKey: ['/api/projects', projectId],
    queryFn: async () => {
      const token = localStorage.getItem('bluecarbon_token');
      const res = await fetch(`/api/projects/${projectId}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Failed to fetch project');
      return res.json();
    },
    enabled: !!projectId,
  });

  const { data: mrvData, isLoading: mrvLoading, error: mrvError } = useQuery({
    queryKey: ['/api/mrv', projectId],
    queryFn: async () => {
      const token = localStorage.getItem('bluecarbon_token');
      const res = await fetch(`/api/mrv/${projectId}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Failed to fetch MRV data');
      return res.json();
    },
    enabled: !!projectId,
    refetchInterval: (query) => {
      const data = query.state.data as any;
      if (data?.status === 'COMPLETED' || data?.status === 'FAILED') return false;
      return 2000;
    },
  });

  // Evidence — silently unavailable for contributors (403)
  const { data: evidenceRuns } = useQuery({
    queryKey: ['evidence-runs-report', projectId],
    queryFn: async () => {
      const token = localStorage.getItem('bluecarbon_token');
      const res = await fetch(`/api/evidence/${projectId}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('No evidence access');
      return res.json();
    },
    enabled: !!projectId,
    retry: false,
    staleTime: 60_000,
  });

  const latestRunId: string | undefined = evidenceRuns?.runs?.[0]?.runId;

  const { data: evidencePackage } = useQuery({
    queryKey: ['evidence-package-report', projectId, latestRunId],
    queryFn: async () => {
      const token = localStorage.getItem('bluecarbon_token');
      const res = await fetch(`/api/evidence/${projectId}/${latestRunId}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('No evidence access');
      return res.json();
    },
    enabled: !!projectId && !!latestRunId,
    retry: false,
    staleTime: 60_000,
  });

  const { data: evidenceValidation } = useQuery({
    queryKey: ['evidence-validation-report', projectId, latestRunId],
    queryFn: async () => {
      const token = localStorage.getItem('bluecarbon_token');
      const res = await fetch(`/api/evidence/${projectId}/${latestRunId}/validation`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('No evidence access');
      return res.json();
    },
    enabled: !!projectId && !!latestRunId,
    retry: false,
    staleTime: 60_000,
  });

  // ── Data extraction (before guards so hooks stay unconditional) ──────────────

  const score = mrvData?.data || {};
  const measurements: any[] = mrvData?.measurements || [];
  const evMetrics = evidencePackage?.metrics;
  const allObs: any[] = evidencePackage?.observations?.observations ?? [];
  const validation = evidenceValidation?.validation ?? evidencePackage?.manifest?.validation;

  const obsBy = (cat: string) => allObs.filter((o: any) => o.category === cat);

  // Chart data — prefer historical yearly metrics, fall back to measurements
  const chartData = useMemo(() => {
    if (evMetrics?.historical?.yearly_metrics?.length) {
      return evMetrics.historical.yearly_metrics.map((y: any) => ({
        date: String(y.year),
        ndvi: typeof y.ndvi_mean === 'number' ? Number(y.ndvi_mean.toFixed(4)) : null,
        delta: typeof y.delta === 'number' ? Number(y.delta.toFixed(4)) : null,
      }));
    }
    return measurements.map((m: any) => ({
      date: m.measuredAt ? format(new Date(m.measuredAt), 'MMM yyyy') : '—',
      ndvi: m.ndviMean || null,
      delta: null,
    }));
  }, [evMetrics?.historical?.yearly_metrics, measurements]);

  // ── Loading / unavailable states ──────────────────────────────────────────────

  if (projectLoading || mrvLoading) {
    return (
      <div className="min-h-screen pt-24 px-6">
        <SubtleOceanBackground />
        <div className="max-w-5xl mx-auto space-y-6">
          <Skeleton className="h-12 w-64" />
          <Skeleton className="h-24 w-full" />
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            {[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-20 w-full" />)}
          </div>
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    );
  }

  if (mrvError || !mrvData?.data || !projectData || ['PENDING', 'RUNNING', 'IDLE'].includes(mrvData?.status)) {
    return (
      <div className="min-h-screen pt-24 px-6 flex flex-col items-center justify-center text-center">
        <SubtleOceanBackground />
        <Activity className="h-16 w-16 text-primary mb-4 animate-pulse" />
        <h1 className="text-2xl font-bold mb-2">
          {['PENDING', 'RUNNING'].includes(mrvData?.status) ? 'Analysis in Progress' : 'Report Unavailable'}
        </h1>
        <p className="text-muted-foreground max-w-md">
          {['PENDING', 'RUNNING'].includes(mrvData?.status)
            ? 'The satellite analysis pipeline is processing data for this project. Please check back shortly.'
            : 'MRV analysis has not been completed for this project yet.'}
        </p>
        {['PENDING', 'RUNNING'].includes(mrvData?.status) && (
          <div className="mt-6 w-full max-w-xs">
            <MRVWorkflow project={projectData} compact />
          </div>
        )}
      </div>
    );
  }

  const ndviMin = chartData.length ? Math.min(...chartData.map((d: any) => d.ndvi ?? 1)) : 0;
  const ndviMax = chartData.length ? Math.max(...chartData.map((d: any) => d.ndvi ?? 0)) : 1;
  const ndviMean = chartData.length
    ? chartData.reduce((s: number, d: any) => s + (d.ndvi ?? 0), 0) / chartData.filter((d: any) => d.ndvi != null).length
    : null;

  const trendDir = evMetrics?.historical?.trend_direction ?? null;
  const trendStrength = evMetrics?.historical?.trend_strength ?? null;

  // ── Validated KPIs ────────────────────────────────────────────────────────────

  const area = evMetrics?.boundary?.area_ha ?? score.areaHa ?? projectData?.area ?? projectData?.areaHectares;
  const ndviMeanVal = evMetrics?.vegetation?.ndvi_mean ?? null;
  const validationScore = validation?.score ?? null;
  const riskScore = evMetrics?.risk?.overall_risk_score ?? null;
  const riskUrgency = evMetrics?.risk?.intervention_urgency ?? null;

  // ── Section builders ──────────────────────────────────────────────────────────

  const sectionData: Record<string, { metrics: Array<{ label: string; value: string }>; observations: any[]; interpretation: string }> = {
    boundary: {
      metrics: [
        { label: 'Area (ha)', value: fmt(evMetrics?.boundary?.area_ha ?? area) },
        { label: 'Perimeter (km)', value: fmt(evMetrics?.boundary?.perimeter_km) },
        { label: 'Ecosystem Type', value: humanize(projectData?.ecosystemType) },
        { label: 'Location', value: projectData?.location ?? '—' },
      ],
      observations: [],
      interpretation: `Project boundary verified and registered for ecological monitoring. The site covers ${fmt(evMetrics?.boundary?.area_ha ?? area)} hectares${projectData?.location ? ` in ${projectData.location}` : ''}.`,
    },
    truecolor: {
      metrics: [
        { label: 'Dataset', value: 'Sentinel-2 SR Harmonized' },
        { label: 'Composite Method', value: 'Median' },
        { label: 'Cloud Filter', value: '< 30%' },
        { label: 'Observation Date', value: fmtDate(evidenceRuns?.runs?.[0]?.completedAt) },
      ],
      observations: [],
      interpretation: 'True-colour composite generated from Sentinel-2 red, green, and blue bands. Provides visual context for boundary and surface cover interpretation.',
    },
    ndvi: {
      metrics: [
        { label: 'NDVI Mean', value: fmt(evMetrics?.vegetation?.ndvi_mean) },
        { label: 'EVI Mean', value: fmt(evMetrics?.vegetation?.evi_mean) },
        { label: 'SAVI Mean', value: fmt(evMetrics?.vegetation?.savi_mean) },
        { label: 'BSI Mean', value: fmt(evMetrics?.vegetation?.bsi_mean) },
      ],
      observations: obsBy('vegetation'),
      interpretation: ndviMeanVal != null
        ? `Vegetation index (NDVI) measured at ${ndviMeanVal.toFixed(3)}. ${ndviMeanVal >= 0.5 ? 'Dense, healthy canopy indicated.' : ndviMeanVal >= 0.3 ? 'Moderate vegetation density.' : 'Sparse or degraded vegetation cover.'}`
        : 'Vegetation health derived from Sentinel-2 near-infrared and red band ratio.',
    },
    ndwi: {
      metrics: [
        { label: 'NDWI Mean', value: fmt(evMetrics?.vegetation?.ndwi_mean) },
        { label: 'NDMI Mean', value: fmt(evMetrics?.vegetation?.ndmi_mean) },
        { label: 'NBR Mean', value: fmt(evMetrics?.vegetation?.nbr_mean) },
        { label: 'Water Body Coverage', value: fmt(evMetrics?.lulc?.water_pct) + (evMetrics?.lulc?.water_pct != null ? '%' : '') },
      ],
      observations: obsBy('hydrology'),
      interpretation: 'Water content and moisture stress indices derived from Sentinel-2 shortwave-infrared bands. NDWI values > 0 indicate surface water or high moisture.',
    },
    lulc: {
      metrics: [
        { label: 'Vegetation Cover', value: fmt(evMetrics?.lulc?.vegetation_pct) + (evMetrics?.lulc?.vegetation_pct != null ? '%' : '') },
        { label: 'Built-up Cover', value: fmt(evMetrics?.lulc?.builtup_pct) + (evMetrics?.lulc?.builtup_pct != null ? '%' : '') },
        { label: 'Barren Cover', value: fmt(evMetrics?.lulc?.barren_pct) + (evMetrics?.lulc?.barren_pct != null ? '%' : '') },
        { label: 'Water Cover', value: fmt(evMetrics?.lulc?.water_pct) + (evMetrics?.lulc?.water_pct != null ? '%' : '') },
      ],
      observations: obsBy('land_use'),
      interpretation: 'Dynamic World land-cover classification derived from Sentinel-2. Shows proportional distribution of surface cover types across the project boundary.',
    },
    lst: {
      metrics: [
        { label: 'LST Mean (°C)', value: fmt(evMetrics?.thermal?.lst_mean) },
        { label: 'LST Min (°C)', value: fmt(evMetrics?.thermal?.lst_min) },
        { label: 'LST Max (°C)', value: fmt(evMetrics?.thermal?.lst_max) },
        { label: 'LST Std Dev', value: fmt(evMetrics?.thermal?.lst_std) },
      ],
      observations: obsBy('thermal'),
      interpretation: evMetrics?.thermal?.lst_mean != null
        ? `Mean land surface temperature recorded at ${evMetrics.thermal.lst_mean.toFixed(1)} °C. ${evMetrics.thermal.lst_mean > 35 ? 'Elevated thermal stress detected.' : 'Temperature within normal range.'}`
        : 'Land surface temperature derived from Landsat 8/9 thermal band (ST_B10).',
    },
    historical: {
      metrics: [
        { label: 'Trend Direction', value: humanize(evMetrics?.historical?.trend_direction) },
        { label: 'Trend Strength', value: fmt(evMetrics?.historical?.trend_strength) },
        { label: 'Baseline Year', value: fmt(evMetrics?.historical?.baseline_year) },
        { label: 'Current Year', value: fmt(evMetrics?.historical?.current_year) },
      ],
      observations: obsBy('historical_change'),
      interpretation: trendDir
        ? `Annual NDVI trend is ${trendDir}${trendStrength != null ? ` with a slope of ${Number(trendStrength).toFixed(4)} NDVI/year` : ''}. ${trendDir === 'improving' ? 'Positive trajectory indicates vegetation recovery.' : trendDir === 'declining' ? 'Declining trend requires intervention.' : 'Ecosystem trajectory is stable.'}`
        : 'Annual NDVI composite analysis from Sentinel-2 tracking vegetation change over time.',
    },
    hydrology: {
      metrics: [
        { label: 'Mean Elevation (m)', value: fmt(evMetrics?.hydrology?.mean_elevation) },
        { label: 'Mean Slope (°)', value: fmt(evMetrics?.hydrology?.mean_slope) },
        { label: 'Slope Class', value: humanize(evMetrics?.hydrology?.slope_class) },
        { label: 'Runoff Risk', value: humanize(evMetrics?.hydrology?.runoff_risk) },
        { label: 'Water Retention', value: fmt(evMetrics?.hydrology?.water_retention_score) + (evMetrics?.hydrology?.water_retention_score != null ? '/100' : '') },
      ],
      observations: obsBy('hydrology'),
      interpretation: 'Terrain hydrology assessment derived from SRTM 30m DEM. Slope and elevation determine runoff risk and water-retention potential.',
    },
    restoration: {
      metrics: [
        { label: 'Suitability Score', value: fmt(evMetrics?.restoration?.suitability_score) + (evMetrics?.restoration?.suitability_score != null ? '/100' : '') },
        { label: 'Priority Level', value: humanize(evMetrics?.restoration?.priority_level) },
        { label: 'Vegetation Condition', value: fmt(evMetrics?.restoration?.vegetation_condition) },
        { label: 'Moisture Condition', value: fmt(evMetrics?.restoration?.moisture_condition) },
        { label: 'Slope Condition', value: fmt(evMetrics?.restoration?.slope_condition) },
      ],
      observations: obsBy('restoration'),
      interpretation: evMetrics?.restoration?.suitability_score != null
        ? `Restoration suitability score of ${evMetrics.restoration.suitability_score.toFixed(1)}/100 indicates ${evMetrics.restoration.priority_level} priority for restoration intervention. Scored from vegetation health, moisture availability, soil condition, and terrain suitability.`
        : 'Multi-factor restoration suitability assessment combining spectral and terrain indicators.',
    },
    risk: {
      metrics: [
        { label: 'Overall Risk Score', value: fmt(evMetrics?.risk?.overall_risk_score) + (evMetrics?.risk?.overall_risk_score != null ? '/100' : '') },
        { label: 'Restoration Priority', value: humanize(evMetrics?.risk?.restoration_priority) },
        { label: 'Intervention Urgency', value: humanize(evMetrics?.risk?.intervention_urgency) },
        { label: 'Monitoring Priority', value: humanize(evMetrics?.risk?.monitoring_priority) },
        { label: 'Confidence Score', value: fmt(evMetrics?.risk?.confidence_score) + (evMetrics?.risk?.confidence_score != null ? '/100' : '') },
      ],
      observations: obsBy('risk'),
      interpretation: riskScore != null
        ? `Aggregate ecological risk score: ${riskScore.toFixed(1)}/100. Urgency level: ${humanize(riskUrgency)}. Risk is computed from vegetation, thermal, land-use, hydrology, and historical trend indicators.`
        : 'Weighted ecological risk score aggregated from multi-domain evidence indicators.',
    },
  };

  // ─── Render ────────────────────────────────────────────────────────────────────

  return (
    <div className="min-h-screen pb-16 pt-20 px-4 sm:px-6">
      <SubtleOceanBackground />
      <div className="max-w-5xl mx-auto space-y-8 relative z-10">

        {/* ── Report Header ── */}
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <Shield className="w-4 h-4 text-primary" />
              <span className="text-[10px] font-black uppercase tracking-[0.2em] text-primary">NEVARA Ecological Intelligence Report</span>
            </div>
            <h1 className="text-3xl font-heading font-bold tracking-tight mb-1">{projectData.name}</h1>
            <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
              {projectData.location && <span className="flex items-center gap-1"><MapPin className="w-3.5 h-3.5" />{projectData.location}</span>}
              {projectData.ecosystemType && <span className="capitalize">{projectData.ecosystemType}</span>}
              <span className="font-mono text-xs">{latestRunId ? `Run ${latestRunId.slice(-8).toUpperCase()}` : `ID: ${projectId}`}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {score.reportPdfUrl && (
              <Button asChild variant="outline" size="sm" className="gap-2">
                <a href={score.reportPdfUrl} target="_blank" rel="noopener noreferrer">
                  <Download className="w-4 h-4" /> PDF
                </a>
              </Button>
            )}
            {validationScore != null ? (
              <div className={`px-3 py-2 rounded-lg border font-bold text-sm flex items-center gap-2 ${validationScore >= 80 ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/30 dark:border-emerald-800 dark:text-emerald-300' : validationScore >= 60 ? 'bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950/30 dark:border-amber-800 dark:text-amber-300' : 'bg-red-50 border-red-200 text-red-700 dark:bg-red-950/30 dark:border-red-800 dark:text-red-300'}`}>
                <CheckCircle2 className="w-4 h-4" />
                Validated {validationScore.toFixed(0)}/100
              </div>
            ) : score.trustScore != null ? (
              <div className={`px-3 py-2 rounded-lg border font-bold text-sm flex items-center gap-2 ${score.trustScore >= 70 ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-amber-50 border-amber-200 text-amber-700'}`}>
                {score.trustScore >= 70 ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
                Trust: {score.trustScore}/100
              </div>
            ) : null}
          </div>
        </div>

        {/* ── Ecological KPI Summary ── */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            {
              label: 'Monitored Area',
              value: area != null ? `${Number(area).toFixed(1)} ha` : '—',
              sub: 'Verified project boundary',
              color: 'text-blue-600',
            },
            {
              label: 'Vegetation Health',
              value: ndviMeanVal != null ? ndviMeanVal.toFixed(3) : '—',
              sub: ndviMeanVal != null ? (ndviMeanVal >= 0.5 ? 'Dense canopy' : ndviMeanVal >= 0.3 ? 'Moderate cover' : 'Sparse cover') : 'NDVI index',
              color: ndviMeanVal != null ? (ndviMeanVal >= 0.5 ? 'text-emerald-600' : ndviMeanVal >= 0.3 ? 'text-amber-600' : 'text-red-600') : 'text-muted-foreground',
            },
            {
              label: 'Ecological Risk',
              value: riskScore != null ? `${riskScore.toFixed(0)}/100` : '—',
              sub: riskScore != null ? humanize(riskUrgency ?? (riskScore >= 70 ? 'urgent' : riskScore >= 40 ? 'elevated' : 'routine')) : 'Not assessed',
              color: riskScore != null ? (riskScore >= 70 ? 'text-red-600' : riskScore >= 40 ? 'text-amber-600' : 'text-emerald-600') : 'text-muted-foreground',
            },
            {
              label: 'Vegetation Trend',
              value: humanize(trendDir ?? '—'),
              sub: trendStrength != null ? `${Number(trendStrength) > 0 ? '+' : ''}${Number(trendStrength).toFixed(4)} NDVI/yr` : 'Historical trajectory',
              color: trendDir === 'improving' ? 'text-emerald-600' : trendDir === 'declining' ? 'text-red-600' : 'text-amber-600',
            },
          ].map(({ label, value, sub, color }) => (
            <Card key={label} className="bg-card/60 backdrop-blur-sm">
              <CardContent className="p-4">
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1">{label}</p>
                <p className={`text-xl font-bold ${color}`}>{value}</p>
                <p className="text-[11px] text-muted-foreground mt-0.5">{sub}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* ── Evidence-backed report sections (operators/verifiers only) ── */}
        {latestRunId ? (
          <div className="space-y-6">
            <div className="flex items-center gap-3">
              <div className="h-px flex-1 bg-border" />
              <span className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground px-2">Evidence Report Sections</span>
              <div className="h-px flex-1 bg-border" />
            </div>

            {REPORT_SECTIONS.map((section, idx) => {
              const data = sectionData[section.id];
              if (!data) return null;
              return (
                <EvidenceSection
                  key={section.id}
                  section={section}
                  runId={latestRunId}
                  projectId={projectId!}
                  sectionMetrics={data.metrics.filter(m => m.value !== '—')}
                  observations={data.observations}
                  interpretation={data.interpretation}
                  failedImgs={failedImgs}
                  onImgError={onImgError}
                  flip={idx % 2 === 1}
                  captureDate={fmtDate(evidenceRuns?.runs?.[0]?.completedAt)}
                />
              );
            })}
          </div>
        ) : (
          /* ── Legacy view (contributors without evidence access) ── */
          <div className="space-y-6">
            {/* NDVI Time-Series */}
            {chartData.length > 0 && (
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div>
                      <CardTitle className="flex items-center gap-2 text-base">
                        <Activity className="w-4 h-4 text-primary" />
                        NDVI Time-Series
                      </CardTitle>
                      <CardDescription>Sentinel-2 vegetation index trajectory</CardDescription>
                    </div>
                    <Badge variant="outline" className="font-mono text-xs">{chartData.length} data points</Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="h-[280px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                        <defs>
                          <linearGradient id="colorNdvi" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                            <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                        <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} tickMargin={8} axisLine={false} tickLine={false} />
                        <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} dx={-8} />
                        <Tooltip contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }} />
                        {ndviMean != null && <ReferenceLine y={ndviMean} stroke="#10b981" strokeDasharray="4 4" label={{ value: `Mean ${ndviMean.toFixed(3)}`, position: 'insideTopRight', fontSize: 10, fill: '#10b981' }} />}
                        <Area type="monotone" dataKey="ndvi" stroke="#10b981" strokeWidth={2.5} fillOpacity={1} fill="url(#colorNdvi)" activeDot={{ r: 5 }} name="NDVI" />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                  {trendDir && (
                    <div className={`mt-3 rounded-lg px-4 py-2 text-sm flex items-center gap-2 ${trendDir === 'improving' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/20' : trendDir === 'declining' ? 'bg-red-50 text-red-700 dark:bg-red-950/20' : 'bg-muted text-muted-foreground'}`}>
                      {trendDir === 'improving' ? <TrendingUp className="w-4 h-4" /> : trendDir === 'declining' ? <TrendingDown className="w-4 h-4" /> : <Minus className="w-4 h-4" />}
                      Trend: <strong>{humanize(trendDir)}</strong>
                      {trendStrength != null && <span className="text-xs ml-1">({Number(trendStrength).toFixed(4)} NDVI/yr)</span>}
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Environmental Insights */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Leaf className="w-4 h-4 text-emerald-500" /> Environmental Indicators
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {[
                    ['Baseline NDVI', score.baselineNdvi != null ? score.baselineNdvi.toFixed(4) : '—'],
                    ['Current NDVI', score.currentNdvi != null ? score.currentNdvi.toFixed(4) : '—'],
                    ['NDVI Delta', score.ndviDeltaPct != null ? `${score.ndviDeltaPct > 0 ? '+' : ''}${score.ndviDeltaPct.toFixed(1)}%` : '—'],
                    ['Area (ha)', fmt(area)],
                    ['Ecosystem Factor', score.ecosystemFactor != null ? `${score.ecosystemFactor.toFixed(2)}×` : '—'],
                    ['Status', score.redFlag ? 'Flagged for Review' : 'Within normal range'],
                  ].map(([label, value]) => (
                    <div key={label} className="flex justify-between items-center py-2 border-b border-muted/40 last:border-0">
                      <span className="text-sm text-muted-foreground">{label}</span>
                      <span className="text-sm font-semibold font-mono">{value}</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* ── Trend chart when evidence IS available ── */}
        {latestRunId && chartData.length > 0 && (
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Activity className="w-4 h-4 text-primary" />
                    Annual NDVI Trajectory
                  </CardTitle>
                  <CardDescription>
                    {evMetrics?.historical?.yearly_metrics?.length
                      ? `${evMetrics.historical.baseline_year} — ${evMetrics.historical.current_year} · Sentinel-2 annual composites`
                      : 'Sentinel-2 vegetation index over time'}
                  </CardDescription>
                </div>
                {trendDir && (
                  <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold ${trendDir === 'improving' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30' : trendDir === 'declining' ? 'bg-red-100 text-red-700 dark:bg-red-900/30' : 'bg-muted text-muted-foreground'}`}>
                    {trendDir === 'improving' ? <TrendingUp className="w-3.5 h-3.5" /> : trendDir === 'declining' ? <TrendingDown className="w-3.5 h-3.5" /> : <Minus className="w-3.5 h-3.5" />}
                    {humanize(trendDir)} · {trendStrength != null ? `${Number(trendStrength).toFixed(4)}/yr` : ''}
                  </div>
                )}
              </div>
            </CardHeader>
            <CardContent>
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="colorNdviEvid" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#059669" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#059669" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} tickMargin={8} axisLine={false} tickLine={false} />
                    <YAxis
                      domain={[Math.max(0, ndviMin - 0.05), Math.min(1, ndviMax + 0.05)]}
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      axisLine={false}
                      tickLine={false}
                      dx={-8}
                    />
                    <Tooltip
                      contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                      formatter={(val: any) => [Number(val).toFixed(4), 'NDVI']}
                    />
                    {ndviMean != null && (
                      <ReferenceLine
                        y={ndviMean}
                        stroke="#059669"
                        strokeDasharray="5 3"
                        label={{ value: `Mean ${ndviMean.toFixed(3)}`, position: 'insideTopRight', fontSize: 10, fill: '#059669' }}
                      />
                    )}
                    <Area
                      type="monotone"
                      dataKey="ndvi"
                      stroke="#059669"
                      strokeWidth={2.5}
                      fillOpacity={1}
                      fill="url(#colorNdviEvid)"
                      activeDot={{ r: 5, fill: '#059669', stroke: '#fff', strokeWidth: 2 }}
                      name="NDVI Mean"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <div className="grid grid-cols-3 gap-3 mt-4 pt-4 border-t text-center">
                <div>
                  <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Min NDVI</p>
                  <p className="font-bold text-sm text-red-600">{ndviMin.toFixed(3)}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Mean NDVI</p>
                  <p className="font-bold text-sm text-emerald-600">{ndviMean != null ? ndviMean.toFixed(3) : '—'}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Max NDVI</p>
                  <p className="font-bold text-sm text-emerald-700">{ndviMax.toFixed(3)}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* ── Observations Summary (when evidence available) ── */}
        {allObs.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Key Ecological Findings</CardTitle>
              <CardDescription>{allObs.length} structured observations from evidence analysis</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {allObs
                  .sort((a, b) => {
                    const rank: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
                    return (rank[a.severity] ?? 9) - (rank[b.severity] ?? 9);
                  })
                  .slice(0, 6)
                  .map((o, i) => <ObsBadge key={i} obs={o} />)}
                {allObs.length > 6 && (
                  <p className="text-xs text-muted-foreground text-center pt-1">
                    +{allObs.length - 6} additional observations available in the Intelligence Hub
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        )}

      </div>
    </div>
  );
}
