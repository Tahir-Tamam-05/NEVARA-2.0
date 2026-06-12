import { useParams, useLocation } from 'wouter';
import { useAuth } from '@/lib/auth-context';
import {
  useQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  ArrowLeft, Loader2, FileDown, Layers, Map as MapIcon, Activity, Clock,
  AlertTriangle, BellRing, BarChart3, Satellite, RefreshCw,
  CheckCircle2, FileText, Image as ImageIcon, ShieldCheck, TrendingDown, TrendingUp,
  ChevronDown, GitCompare, Search, Filter, ArrowUpDown, Play, Check, XCircle,
  Send, Star, Package, Eye, AlertCircle, CircleDot, Minus,
  ZapOff, Zap, CalendarClock, ClipboardList, Download,
  MapPin, Leaf, Droplets, Flame, Wind, MessageSquare, Sparkles, ExternalLink,
} from 'lucide-react';
import { ReviewDiscussion } from '@/components/review/review-discussion';
import { ReviewTimeline } from '@/components/review/review-timeline';
import { AiInsightsPanel } from '@/components/intelligence/ai-insights-panel';
import {
  intelligenceApi,
  computeKpiDeltas,
  computeChangeSummary,
  type KpiDelta,
  type ChangeSummaryItem,
  type EvidencePackageDetail,
  type ReleaseRecord,
  type AuditEvent,
  type ReleaseHistoryResponse,
  type AuditHistoryResponse,
} from '@/lib/intelligence-api';
import { safeErrorMsg } from '@/lib/safe-error';
import { SubtleOceanBackground } from '@/components/ocean-background';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { useState, useEffect, useRef, useMemo } from 'react';
import { useToast } from '@/hooks/use-toast';
import { ReportPreviewPanel } from '@/components/intelligence/report-preview-panel';
import { MRVWorkflow } from '@/components/mrv-workflow';
import { MRVLiveProgress } from '@/components/intelligence/mrv-live-progress';
import { Badge } from '@/components/ui/badge';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  ResponsiveContainer, LineChart, AreaChart, Area, Line, CartesianGrid, XAxis, YAxis, Tooltip, Legend,
} from 'recharts';

// ─── Constants ───────────────────────────────────────────────────────────────

const REPORT_SECTIONS = [
  { id: 'boundary',    filename: 'boundary-overview.png', title: 'Boundary Overview',         icon: MapPin,        color: 'text-blue-600' },
  { id: 'truecolor',   filename: 'true-color.png',        title: 'True Colour Composite',     icon: Layers,        color: 'text-sky-600' },
  { id: 'ndvi',        filename: 'ndvi.png',              title: 'Vegetation Analysis',        icon: Leaf,          color: 'text-emerald-600' },
  { id: 'ndwi',        filename: 'ndwi.png',              title: 'Water & Moisture Analysis',  icon: Droplets,      color: 'text-cyan-600' },
  { id: 'lulc',        filename: 'lulc.png',              title: 'Land Cover Classification',  icon: BarChart3,     color: 'text-violet-600' },
  { id: 'lst',         filename: 'lst.png',               title: 'Thermal Analysis',           icon: Flame,         color: 'text-orange-600' },
  { id: 'historical',  filename: 'historical-trend.png',  title: 'Historical Change Analysis', icon: TrendingUp,    color: 'text-indigo-600' },
  { id: 'hydrology',   filename: 'hydrology.png',         title: 'Hydrology Assessment',       icon: Wind,          color: 'text-teal-600' },
  { id: 'restoration', filename: 'restoration.png',       title: 'Restoration Suitability',    icon: CheckCircle2,  color: 'text-green-600' },
  { id: 'risk',        filename: 'risk.png',              title: 'Ecological Risk Assessment', icon: AlertTriangle, color: 'text-red-600' },
] as const;

const OBSERVATION_LABELS: Record<string, string> = {
  vegetation: 'Vegetation',
  thermal: 'Thermal',
  land_use: 'Land Use',
  historical_change: 'Historical Change',
  hydrology: 'Hydrology',
  restoration: 'Restoration',
  risk: 'Risk',
};

const OBS_CATEGORIES = Object.keys(OBSERVATION_LABELS);
const OBS_SEVERITIES = ['critical', 'high', 'moderate', 'low'];

const severityRank: Record<string, number> = { critical: 0, high: 1, moderate: 2, medium: 2, low: 3 };

const SECTION_DATASET: Record<string, string> = {
  boundary:    'Project GeoJSON boundary',
  truecolor:   'Sentinel-2 SR Harmonized (B4/B3/B2)',
  ndvi:        'Sentinel-2 SR (B8/B4 ratio)',
  ndwi:        'Sentinel-2 SR (B3/B8 ratio)',
  lulc:        'Google Dynamic World v1',
  lst:         'Landsat 8/9 Collection 2 (ST_B10)',
  historical:  'Sentinel-2 SR annual composites',
  hydrology:   'SRTM 30m DEM + Sentinel-2',
  restoration: 'Multi-index composite (NDVI + NDWI + slope)',
  risk:        'Aggregated multi-domain indicators',
};

const SECTION_WORKFLOW: Record<string, string> = {
  boundary:    'boundary-extraction',
  truecolor:   'true-color-composite',
  ndvi:        'vegetation-indices',
  ndwi:        'water-moisture-indices',
  lulc:        'lulc-classification',
  lst:         'thermal-analysis',
  historical:  'historical-trend-analysis',
  hydrology:   'hydrology-assessment',
  restoration: 'restoration-suitability',
  risk:        'risk-assessment',
};

const REVIEW_STATES = ['draft', 'under_review', 'changes_requested', 'approved', 'published'] as const;

const TEMPORAL_COMPARE_OPTIONS = [
  { value: 'none', label: 'No Comparison' },
  { value: '1yr', label: '1 Year Ago' },
  { value: '2yr', label: '2 Years Ago' },
  { value: '3yr', label: '3 Years Ago' },
  { value: 'baseline', label: 'Baseline Year' },
  { value: 'prev-run', label: 'Previous Run' },
] as const;

// ─── Helpers ─────────────────────────────────────────────────────────────────

function fmt(value: any, fallback = '—') {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'number') return Number.isFinite(value) ? Number(value.toFixed(3)).toString() : fallback;
  return String(value);
}

function fmtDate(value: any) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function fmtDateTime(value: any) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function gradeFromValidation(score?: number | null, status?: string) {
  if (status === 'fail') return 'F';
  if (score == null) return '—';
  if (score >= 95) return 'A+';
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  return 'D';
}

function badgeClass(status?: string) {
  const s = String(status ?? '').toLowerCase();
  if (['pass', 'complete', 'completed', 'approved', 'published', 'low', 'improving', 'improved', 'stable'].includes(s))
    return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300';
  if (['warning', 'under_review', 'moderate', 'elevated', 'draft', 'unknown'].includes(s))
    return 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300';
  if (['fail', 'failed', 'critical', 'high', 'declining', 'declined', 'urgent', 'changes_requested'].includes(s))
    return 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300';
  return 'bg-muted text-muted-foreground';
}

function humanize(value: any) {
  return fmt(value).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function runShortId(runId: string) {
  return runId.slice(-8).toUpperCase();
}

function authedDownload(url: string) {
  const token = localStorage.getItem('bluecarbon_token');
  const sep = url.includes('?') ? '&' : '?';
  window.open(token ? `${url}${sep}token=${encodeURIComponent(token)}` : url, '_blank');
}

function packageAge(createdAt?: string | null): string {
  if (!createdAt) return '—';
  const ms = Date.now() - new Date(createdAt).getTime();
  const days = Math.floor(ms / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return '1 day ago';
  return `${days} days ago`;
}

// ─── Eco KPI Card ─────────────────────────────────────────────────────────────

function EcoKpiCard({
  label,
  value,
  unit = '',
  subtitle,
  trend,
  trendLabel,
  accentColor,
  icon: Icon,
  iconBg,
  iconColor,
}: {
  label: string;
  value: string | number | null;
  unit?: string;
  subtitle?: string;
  trend?: 'up' | 'down' | 'stable' | null;
  trendLabel?: string;
  accentColor: string;
  icon: React.ElementType;
  iconBg: string;
  iconColor: string;
}) {
  const displayVal = value === null || value === undefined || value === '—' ? '—' : `${value}${unit}`;
  return (
    <Card className="relative overflow-hidden">
      <div className={`absolute inset-x-0 top-0 h-1 rounded-t-xl ${accentColor}`} />
      <CardContent className="pt-4 pb-3">
        <div className="flex items-start justify-between mb-2">
          <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${iconBg}`}>
            <Icon className={`w-4 h-4 ${iconColor}`} />
          </div>
          {trend && trend !== 'stable' && trendLabel && (
            <div className={`flex items-center gap-0.5 text-[11px] font-semibold ${
              trend === 'up' ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500 dark:text-red-400'
            }`}>
              {trend === 'up' ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
              <span>{trendLabel}</span>
            </div>
          )}
          {trend === 'stable' && trendLabel && (
            <div className="flex items-center gap-0.5 text-[11px] font-medium text-muted-foreground">
              <Minus className="w-3 h-3" />
              <span>{trendLabel}</span>
            </div>
          )}
        </div>
        <p className="text-2xl font-bold tabular-nums leading-tight tracking-tight">
          {displayVal}
        </p>
        <p className="text-[11px] uppercase tracking-wider text-muted-foreground mt-0.5 font-medium">{label}</p>
        {subtitle && <p className="text-[10px] text-muted-foreground/60 mt-0.5 truncate">{subtitle}</p>}
      </CardContent>
    </Card>
  );
}

// ─── Change Detection Panel ───────────────────────────────────────────────────

function ChangeDetectionPanel({ items }: { items: ChangeSummaryItem[] }) {
  const iconFor = (dir: ChangeSummaryItem['direction']) => {
    if (dir === 'improved') return <TrendingUp className="w-4 h-4 text-emerald-500" />;
    if (dir === 'declined') return <TrendingDown className="w-4 h-4 text-red-500" />;
    if (dir === 'stable') return <Minus className="w-4 h-4 text-amber-500" />;
    return <CircleDot className="w-4 h-4 text-muted-foreground" />;
  };
  const colorFor = (dir: ChangeSummaryItem['direction']) => {
    if (dir === 'improved') return 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20';
    if (dir === 'declined') return 'border-red-200 dark:border-red-800 bg-red-50/50 dark:bg-red-950/20';
    if (dir === 'stable') return 'border-amber-200 dark:border-amber-800 bg-amber-50/30 dark:bg-amber-950/10';
    return 'border-border bg-muted/20';
  };

  if (!items.length) {
    return (
      <div className="py-10 text-center border border-dashed rounded-xl space-y-2">
        <GitCompare className="w-8 h-8 mx-auto text-muted-foreground/40" />
        <p className="text-sm font-medium text-muted-foreground">No comparison data available</p>
        <p className="text-xs text-muted-foreground max-w-sm mx-auto">
          Change detection compares indicators between monitoring periods. Select a comparison period above using the Compare selector, or trigger a second MRV analysis run to unlock full multi-indicator comparison.
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
      {items.map((item) => (
        <div
          key={item.category}
          className={`rounded-xl border p-4 flex items-start gap-3 ${colorFor(item.direction)}`}
        >
          <div className="mt-0.5 shrink-0">{iconFor(item.direction)}</div>
          <div className="min-w-0">
            <p className="font-semibold text-sm leading-tight">{item.label}</p>
            <p className="text-xs text-muted-foreground mt-1 truncate">{item.detail}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Evidence Section Sub-components ─────────────────────────────────────────

function HubMetricRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between py-1.5 border-b last:border-0 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium tabular-nums">{value}</span>
    </div>
  );
}

function HubObsBadge({ obs }: { obs: any }) {
  const sev = String(obs.severity ?? '').toLowerCase();
  const dot = sev === 'critical' || sev === 'high' ? 'bg-red-500' : sev === 'moderate' || sev === 'medium' ? 'bg-amber-400' : 'bg-emerald-400';
  return (
    <div className="rounded-md border bg-background/60 p-2">
      <div className="flex items-start gap-2">
        <span className={`mt-1 w-2 h-2 rounded-full shrink-0 ${dot}`} />
        <span className="text-xs font-medium leading-tight">{humanize(obs.finding)}</span>
      </div>
      {obs.recommendation && (
        <p className="text-[11px] text-muted-foreground pl-4">{humanize(obs.recommendation)}</p>
      )}
    </div>
  );
}

function HubEvidenceSection({
  section,
  runId,
  projectId,
  sectionMetrics,
  observations,
  interpretation,
  failedImgs,
  onImgError,
  flip,
  generatedAt,
  datasetSource,
  workflowOrigin,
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
  generatedAt?: string;
  datasetSource?: string;
  workflowOrigin?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const Icon = section.icon;
  const token = localStorage.getItem('bluecarbon_token');
  const src = `/api/evidence/${projectId}/${runId}/asset/${section.filename}${token ? `?token=${token}` : ''}`;
  const failed = failedImgs.has(section.filename);

  return (
    <>
      <Card className="overflow-hidden border-muted/60">
        <div className={`flex flex-col ${flip ? 'lg:flex-row-reverse' : 'lg:flex-row'}`}>
          <div
            className={`lg:w-2/5 shrink-0 bg-muted/10 flex items-center justify-center min-h-[220px] relative group${!failed ? ' cursor-zoom-in' : ''}`}
            onClick={() => { if (!failed) setExpanded(true); }}
          >
            {failed ? (
              <div className="flex flex-col items-center gap-2 text-muted-foreground p-8">
                <ImageIcon className="w-10 h-10 opacity-30" />
                <span className="text-xs">Image not available</span>
              </div>
            ) : (
              <>
                <img
                  src={src}
                  alt={section.title}
                  loading="lazy"
                  className="w-full h-full object-cover"
                  onError={() => {
                    onImgError(section.filename);
                  }}
                />
                <div className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors flex items-center justify-center">
                  <Eye className="w-8 h-8 text-white opacity-0 group-hover:opacity-100 transition-opacity drop-shadow-lg" />
                </div>
              </>
            )}
          </div>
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
                {sectionMetrics.map(m => <HubMetricRow key={m.label} label={m.label} value={m.value} />)}
              </div>
            )}
            {observations.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Findings</p>
                {observations.slice(0, 2).map((o, i) => <HubObsBadge key={i} obs={o} />)}
              </div>
            )}
            {(generatedAt || datasetSource || workflowOrigin) && (
              <div className="pt-2 border-t space-y-1">
                {datasetSource && (
                  <p className="text-[11px] text-muted-foreground"><span className="font-semibold">Source:</span> {datasetSource}</p>
                )}
                {workflowOrigin && (
                  <p className="text-[11px] text-muted-foreground"><span className="font-semibold">Workflow:</span> {workflowOrigin}</p>
                )}
                {generatedAt && (
                  <p className="text-[11px] text-muted-foreground"><span className="font-semibold">Generated:</span> {fmtDateTime(generatedAt)}</p>
                )}
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* Lightbox modal */}
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className="max-w-5xl p-0 overflow-hidden">
          <DialogHeader className="px-5 pt-4 pb-2">
            <DialogTitle className="flex items-center gap-2">
              <Icon className={`w-4 h-4 ${section.color}`} />
              {section.title}
            </DialogTitle>
            {generatedAt && (
              <DialogDescription>Generated {fmtDateTime(generatedAt)}{datasetSource ? ` · ${datasetSource}` : ''}</DialogDescription>
            )}
          </DialogHeader>
          <div className="bg-black flex items-center justify-center" style={{ minHeight: 480 }}>
            <img src={src} alt={section.title} className="max-h-[70vh] max-w-full object-contain" />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ─── Evidence Health Panel ────────────────────────────────────────────────────

function EvidenceHealthPanel({
  validation,
  manifest,
  runId,
}: {
  validation: any;
  manifest: any;
  runId: string | undefined;
}) {
  const status = validation?.status;
  const score = validation?.score;
  const generated = validation?.generated_assets?.length ?? 0;
  const missing = validation?.missing_assets?.length ?? 0;
  const warnings = validation?.warnings?.length ?? 0;
  const errors = validation?.errors?.length ?? 0;
  const workflows = manifest?.workflows?.length ?? 0;
  const version = manifest?.schema_version ?? '—';
  const createdAt = manifest?.created_at;
  const age = packageAge(createdAt);
  const total = generated + missing;
  const completion = total > 0 ? Math.round((generated / total) * 100) : 0;

  const badgeLabel = status === 'pass' ? 'Pass' : status === 'fail' ? 'Fail' : status === 'warning' ? 'Warn' : 'Pending';
  const badgeCls =
    status === 'pass'
      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 border-emerald-300'
      : status === 'fail'
      ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300 border-red-300'
      : status === 'warning'
      ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300 border-amber-300'
      : 'bg-muted text-muted-foreground border-border';

  if (!runId) {
    return (
      <div className="py-8 text-center text-muted-foreground border border-dashed rounded-xl text-sm">
        No monitoring cycle available. Trigger a monitoring analysis to generate an evidence package.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Score + badge row */}
      <div className="flex items-center gap-4 p-4 rounded-xl border bg-muted/20">
        <div className="text-4xl font-bold tabular-nums">{score ?? '—'}</div>
        <div>
          <span className={`inline-flex items-center gap-1.5 border text-xs font-bold px-2.5 py-1 rounded-full ${badgeCls}`}>
            {status === 'pass' && <CheckCircle2 className="w-3.5 h-3.5" />}
            {status === 'fail' && <XCircle className="w-3.5 h-3.5" />}
            {status === 'warning' && <AlertCircle className="w-3.5 h-3.5" />}
            {badgeLabel}
          </span>
          <p className="text-xs text-muted-foreground mt-1">Monitoring confidence / 100</p>
        </div>
        {/* Completion bar */}
        <div className="flex-1 hidden md:block">
          <div className="flex justify-between text-xs text-muted-foreground mb-1">
            <span>Completeness</span>
            <span>{completion}%</span>
          </div>
          <div className="h-2 bg-muted rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${completion >= 80 ? 'bg-emerald-500' : completion >= 50 ? 'bg-amber-400' : 'bg-red-500'}`}
              style={{ width: `${completion}%` }}
            />
          </div>
        </div>
      </div>

      {/* Grid metrics */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: 'Confirmed Evidence Files', value: generated, icon: <Package className="w-4 h-4 text-emerald-500" /> },
          { label: 'Missing Files', value: missing, icon: <ZapOff className="w-4 h-4 text-red-500" /> },
          { label: 'Alerts', value: warnings, icon: <AlertTriangle className="w-4 h-4 text-amber-500" /> },
          { label: 'Issues', value: errors, icon: <XCircle className="w-4 h-4 text-red-500" /> },
          { label: 'Workflows Completed', value: workflows, icon: <Zap className="w-4 h-4 text-blue-500" /> },
          { label: 'Package Version', value: version, icon: <FileText className="w-4 h-4 text-muted-foreground" /> },
          { label: 'Package Age', value: age, icon: <CalendarClock className="w-4 h-4 text-muted-foreground" /> },
          { label: 'Completion', value: `${completion}%`, icon: <ClipboardList className="w-4 h-4 text-muted-foreground" /> },
        ].map(({ label, value, icon }) => (
          <div key={label} className="rounded-lg border bg-background p-3">
            <div className="flex items-center gap-2 mb-1">{icon}<span className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</span></div>
            <p className="font-semibold text-sm tabular-nums">{value}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Review Actions ───────────────────────────────────────────────────────────

function ReviewActions({
  projectId,
  runId,
  review,
  onSuccess,
}: {
  projectId: string;
  runId: string;
  review: any | null;
  onSuccess: () => void;
}) {
  const { toast } = useToast();
  const [notes, setNotes] = useState('');
  const status = review?.status ?? null;

  const TRANSITIONS: Array<{
    label: string;
    from: string[];
    action: () => Promise<any>;
    icon: React.ReactNode;
    variant: 'default' | 'outline' | 'destructive';
    color?: string;
  }> = [
    {
      label: 'Start Review',
      from: ['draft'],
      action: () => intelligenceApi.startReview(projectId, runId, notes || undefined),
      icon: <Play className="w-3.5 h-3.5" />,
      variant: 'default',
      color: 'bg-blue-600 hover:bg-blue-700 text-white border-0',
    },
    {
      label: 'Resume Review',
      from: ['changes_requested'],
      action: () => intelligenceApi.startReview(projectId, runId, notes || undefined),
      icon: <Play className="w-3.5 h-3.5" />,
      variant: 'default',
      color: 'bg-blue-600 hover:bg-blue-700 text-white border-0',
    },
    {
      label: 'Request Changes',
      from: ['under_review'],
      action: () => intelligenceApi.requestChanges(projectId, runId, notes || undefined),
      icon: <XCircle className="w-3.5 h-3.5" />,
      variant: 'outline',
      color: 'border-amber-400 text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-950/30',
    },
    {
      label: 'Approve',
      from: ['under_review'],
      action: () => intelligenceApi.approveReport(projectId, runId, notes || undefined),
      icon: <Check className="w-3.5 h-3.5" />,
      variant: 'default',
      color: 'bg-emerald-600 hover:bg-emerald-700 text-white border-0',
    },
    {
      label: 'Publish',
      from: ['approved'],
      action: () => intelligenceApi.publishReport(projectId, runId, notes || undefined),
      icon: <Send className="w-3.5 h-3.5" />,
      variant: 'default',
      color: 'bg-violet-600 hover:bg-violet-700 text-white border-0',
    },
  ];

  const available = TRANSITIONS.filter((t) => t.from.includes(status ?? 'draft') || (!status && t.label === 'Start Review'));

  async function handle(action: () => Promise<any>, label: string) {
    try {
      await action();
      toast({ title: `${label} successful`, description: `Review state updated.` });
      setNotes('');
      onSuccess();
    } catch (err: any) {
      toast({ title: `${label} failed`, description: safeErrorMsg(err), variant: 'destructive' });
    }
  }

  // State progress bar
  const stateIndex = REVIEW_STATES.indexOf(status as any);

  return (
    <div className="space-y-4">
      {/* State machine progress */}
      <div className="rounded-xl border bg-muted/20 p-4">
        <p className="text-xs uppercase tracking-wide text-muted-foreground mb-3">Review Lifecycle</p>
        <div className="flex items-center gap-1 overflow-x-auto pb-1">
          {REVIEW_STATES.map((state, i) => {
            const isActive = state === status;
            const isPast = stateIndex > i;
            return (
              <div key={state} className="flex items-center gap-1 shrink-0">
                <div
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-all ${
                    isActive
                      ? 'bg-primary text-primary-foreground border-primary shadow-sm'
                      : isPast
                      ? 'bg-emerald-100 text-emerald-700 border-emerald-300 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-700'
                      : 'bg-muted text-muted-foreground border-border'
                  }`}
                >
                  {isPast && <CheckCircle2 className="w-3 h-3" />}
                  {humanize(state)}
                </div>
                {i < REVIEW_STATES.length - 1 && (
                  <div className={`h-px w-4 ${isPast ? 'bg-emerald-400' : 'bg-border'}`} />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Action buttons */}
      {available.length > 0 ? (
        <div className="space-y-3">
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">Review Notes (optional)</label>
            <Input
              id="review-notes-input"
              placeholder="Add review notes or change requests…"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="text-sm"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {available.map((t) => (
              <button
                key={t.label}
                id={`review-action-${t.label.toLowerCase().replace(/\s+/g, '-')}`}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition-all ${t.color ?? ''}`}
                onClick={() => handle(t.action, t.label)}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
          </div>
        </div>
      ) : status === 'published' ? (
        <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 p-3 flex items-center gap-2 text-emerald-700 dark:text-emerald-300 text-sm">
          <Star className="w-4 h-4" />
          Report is published. No further review actions available.
        </div>
      ) : (
        <div className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
          No review actions available for the current state.
        </div>
      )}
    </div>
  );
}

// ─── Project Timeline ─────────────────────────────────────────────────────────

function ProjectTimeline({
  project,
  evidenceRuns,
  runDetails,
}: {
  project: any;
  evidenceRuns: any;
  runDetails: any[];
}) {
  const events: Array<{ date: string | null; label: string; sub?: string; icon: React.ReactNode; color: string }> = [];

  if (project?.submittedAt) {
    events.push({ date: project.submittedAt, label: 'Project Submitted', sub: project.name, icon: <FileText className="w-3.5 h-3.5" />, color: 'border-blue-400 bg-blue-50 dark:bg-blue-950/30 text-blue-600 dark:text-blue-400' });
  }

  if (project?.baselineCompletedAt ?? project?.baselineCompletedAt) {
    events.push({ date: (project as any).baselineCompletedAt, label: 'Baseline Completed', icon: <CheckCircle2 className="w-3.5 h-3.5" />, color: 'border-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-600 dark:text-emerald-400' });
  }

  for (const item of runDetails) {
    const r = item.run;
    const isComplete = r.status === 'complete' || r.status === 'completed';

    // MRV analysis started
    if (r.startedAt) {
      events.push({
        date: r.startedAt,
        label: 'MRV Analysis Started',
        sub: `Run ${runShortId(r.runId)} · satellite pipeline triggered`,
        icon: <Satellite className="w-3.5 h-3.5" />,
        color: 'border-cyan-400 bg-cyan-50 dark:bg-cyan-950/30 text-cyan-600 dark:text-cyan-400',
      });
    }

    // MRV analysis completed
    if (r.completedAt) {
      events.push({
        date: r.completedAt,
        label: isComplete ? 'MRV Analysis Completed' : `MRV Analysis ${humanize(r.status)}`,
        sub: `Run ${runShortId(r.runId)} · ${isComplete ? 'evidence package ready' : humanize(r.status)}`,
        icon: <CheckCircle2 className="w-3.5 h-3.5" />,
        color: isComplete
          ? 'border-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-600 dark:text-emerald-400'
          : 'border-amber-400 bg-amber-50 dark:bg-amber-950/30 text-amber-600 dark:text-amber-400',
      });
    }

    // Validation completed
    const val = item.validation?.validation;
    if (val?.validated_at) {
      events.push({
        date: val.validated_at,
        label: `Evidence Validation ${val.status === 'pass' ? 'Passed' : val.status === 'fail' ? 'Failed' : 'Warning'}`,
        sub: `Run ${runShortId(r.runId)} · score ${val.score ?? '—'}/100`,
        icon: <ShieldCheck className="w-3.5 h-3.5" />,
        color: val.status === 'pass'
          ? 'border-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-600 dark:text-emerald-400'
          : val.status === 'fail'
          ? 'border-red-400 bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400'
          : 'border-amber-400 bg-amber-50 dark:bg-amber-950/30 text-amber-600 dark:text-amber-400',
      });
    }

    if (item.review?.review) {
      const rev = item.review.review;

      // Report draft created
      if (rev.createdAt) {
        events.push({
          date: rev.createdAt,
          label: 'Report Draft Generated',
          sub: `Run ${runShortId(r.runId)} · draft-report.docx`,
          icon: <FileText className="w-3.5 h-3.5" />,
          color: 'border-blue-400 bg-blue-50 dark:bg-blue-950/30 text-blue-600 dark:text-blue-400',
        });
      }

      // Review started
      if (rev.reviewedAt && rev.status !== 'draft') {
        events.push({
          date: rev.reviewedAt,
          label: rev.status === 'changes_requested' ? 'Changes Requested' : 'Review Started',
          sub: `Run ${runShortId(r.runId)}${rev.reviewedBy ? ` · by ${String(rev.reviewedBy).slice(0, 8).toUpperCase()}` : ''}`,
          icon: <Eye className="w-3.5 h-3.5" />,
          color: rev.status === 'changes_requested'
            ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/30 text-amber-600 dark:text-amber-400'
            : 'border-blue-400 bg-blue-50 dark:bg-blue-950/30 text-blue-600 dark:text-blue-400',
        });
      }

      // Approved
      if (rev.status === 'approved' || rev.status === 'published') {
        events.push({
          date: rev.reviewedAt ?? rev.updatedAt,
          label: 'Report Approved',
          sub: `Run ${runShortId(r.runId)}${rev.reviewNotes ? ` · "${rev.reviewNotes}"` : ''}`,
          icon: <CheckCircle2 className="w-3.5 h-3.5" />,
          color: 'border-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-600 dark:text-emerald-400',
        });
      }

      // Published
      if (rev.status === 'published' && rev.publishedAt) {
        events.push({
          date: rev.publishedAt,
          label: 'Report Published',
          sub: `Run ${runShortId(r.runId)} · publicly available`,
          icon: <Send className="w-3.5 h-3.5" />,
          color: 'border-violet-400 bg-violet-50 dark:bg-violet-950/30 text-violet-600 dark:text-violet-400',
        });
      }
    }

    // Releases
    const releases: any[] = item.releases ?? [];
    for (const rel of releases) {
      if (rel.releasedAt) {
        events.push({
          date: rel.releasedAt,
          label: `Report Released v${rel.reportVersion}`,
          sub: `Run ${runShortId(r.runId)} · ${rel.isLatest ? 'latest release' : 'superseded'}${rel.releaseNotes ? ` · "${rel.releaseNotes}"` : ''}`,
          icon: <Star className="w-3.5 h-3.5" />,
          color: rel.isLatest
            ? 'border-violet-400 bg-violet-50 dark:bg-violet-950/30 text-violet-600 dark:text-violet-400'
            : 'border-muted-foreground/30 bg-muted/20 text-muted-foreground',
        });
      }
    }
  }

  if ((project as any).nextMonitoringDue) {
    events.push({ date: (project as any).nextMonitoringDue, label: 'Next Monitoring Due', icon: <CalendarClock className="w-3.5 h-3.5" />, color: 'border-blue-300 bg-blue-50/50 dark:bg-blue-950/20 text-blue-500 dark:text-blue-400' });
  }

  // Sort chronological
  const sorted = [...events]
    .filter((e) => !!e.date)
    .sort((a, b) => new Date(a.date!).getTime() - new Date(b.date!).getTime());

  if (!sorted.length) {
    return <div className="py-8 text-center text-muted-foreground text-sm border border-dashed rounded-xl">No timeline events available.</div>;
  }

  return (
    <div className="relative pl-6 space-y-1">
      {/* vertical line */}
      <div className="absolute left-[11px] top-3 bottom-3 w-px bg-border" />
      {sorted.map((ev, i) => (
        <div key={i} className="relative flex items-start gap-4 py-2">
          <div className={`relative z-10 w-5.5 h-5.5 shrink-0 flex items-center justify-center rounded-full border-2 ${ev.color}`}>
            {ev.icon}
          </div>
          <div className="min-w-0 pb-1">
            <p className="font-medium text-sm leading-tight">{ev.label}</p>
            {ev.sub && <p className="text-xs text-muted-foreground mt-0.5">{ev.sub}</p>}
            <p className="text-xs text-muted-foreground/70 mt-0.5">{fmtDateTime(ev.date)}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Observation Workbench ────────────────────────────────────────────────────

function ObservationWorkbench({ observations }: { observations: any[] }) {
  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [filterSeverity, setFilterSeverity] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'severity' | 'confidence' | 'category'>('severity');

  const filtered = useMemo(() => {
    return observations
      .filter((obs) => {
        if (filterCategory !== 'all' && obs.category !== filterCategory) return false;
        if (filterSeverity !== 'all' && obs.severity !== filterSeverity) return false;
        if (search) {
          const q = search.toLowerCase();
          return (
            String(obs.finding ?? '').toLowerCase().includes(q) ||
            String(obs.recommendation ?? '').toLowerCase().includes(q) ||
            String(obs.category ?? '').toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'severity') return (severityRank[a.severity] ?? 9) - (severityRank[b.severity] ?? 9);
        if (sortBy === 'confidence') return (b.confidence ?? 0) - (a.confidence ?? 0);
        return String(a.category).localeCompare(String(b.category));
      });
  }, [observations, filterCategory, filterSeverity, search, sortBy]);

  const critical = filtered.filter((o) => o.severity === 'critical');
  const rest = filtered.filter((o) => o.severity !== 'critical');

  if (!observations.length) {
    return (
      <div className="py-12 text-center text-muted-foreground border border-dashed rounded-xl text-sm">
        No observations available. Run MRV analysis to generate evidence observations.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Filter toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
          <Input
            id="obs-search"
            placeholder="Search findings…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8 h-8 text-sm"
          />
        </div>
        <Select value={filterCategory} onValueChange={setFilterCategory}>
          <SelectTrigger id="obs-category-filter" className="h-8 w-36 text-xs">
            <Filter className="w-3 h-3 mr-1" /><SelectValue placeholder="Category" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Categories</SelectItem>
            {OBS_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{OBSERVATION_LABELS[c]}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={filterSeverity} onValueChange={setFilterSeverity}>
          <SelectTrigger id="obs-severity-filter" className="h-8 w-32 text-xs">
            <AlertTriangle className="w-3 h-3 mr-1" /><SelectValue placeholder="Severity" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Severities</SelectItem>
            {OBS_SEVERITIES.map((s) => <SelectItem key={s} value={s}>{humanize(s)}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={sortBy} onValueChange={(v) => setSortBy(v as any)}>
          <SelectTrigger id="obs-sort" className="h-8 w-36 text-xs">
            <ArrowUpDown className="w-3 h-3 mr-1" /><SelectValue placeholder="Sort" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="severity">Sort: Severity</SelectItem>
            <SelectItem value="confidence">Sort: Confidence</SelectItem>
            <SelectItem value="category">Sort: Category</SelectItem>
          </SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground whitespace-nowrap">{filtered.length} result{filtered.length !== 1 ? 's' : ''}</span>
      </div>

      {/* Critical pinned */}
      {critical.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-red-600 dark:text-red-400 flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5" /> Critical — Pinned
          </p>
          {critical.map((obs) => <ObsRow key={obs.id} obs={obs} />)}
        </div>
      )}

      {/* Rest */}
      <div className="space-y-2">
        {rest.map((obs) => <ObsRow key={obs.id} obs={obs} />)}
      </div>

      {filtered.length === 0 && (
        <div className="py-8 text-center text-muted-foreground text-sm border border-dashed rounded-xl">No observations match the current filter.</div>
      )}
    </div>
  );
}

function ObsRow({ obs }: { obs: any }) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className={`rounded-xl border bg-background p-4 cursor-pointer transition-colors hover:border-primary/40 ${obs.severity === 'critical' ? 'border-red-300 dark:border-red-800 bg-red-50/40 dark:bg-red-950/10' : ''}`}
      onClick={() => setOpen(!open)}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <Badge className={badgeClass(obs.severity)}>{humanize(obs.severity)}</Badge>
          <Badge className="bg-muted text-muted-foreground">{humanize(obs.category)}</Badge>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs text-muted-foreground">Conf: {fmt(obs.confidence)}%</span>
          <ChevronDown className={`w-4 h-4 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`} />
        </div>
      </div>
      <p className="font-semibold text-sm mt-2 leading-tight">{humanize(obs.finding)}</p>
      {open && (
        <div className="mt-3 space-y-2 border-t pt-3">
          <p className="text-sm text-muted-foreground">{humanize(obs.recommendation)}</p>
          <p className="text-xs font-mono text-muted-foreground/70">{obs.metric}: {fmt(obs.value)} / threshold {fmt(obs.threshold)}</p>
        </div>
      )}
    </div>
  );
}

// ─── Release Panel ────────────────────────────────────────────────────────────

function ReleasePanelInline({
  projectId,
  runId,
  review,
  releases,
  latestRelease,
  onSuccess,
}: {
  projectId: string;
  runId: string;
  review: any | null;
  releases: any[];
  latestRelease: any | null;
  onSuccess: () => void;
}) {
  const { toast } = useToast();
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);

  const reviewStatus = review?.status ?? null;
  const canRelease = reviewStatus === 'published';
  const isReleased = latestRelease?.status === 'released';

  // Status pill
  const releaseStatusPill = () => {
    if (!latestRelease) return <Badge className="bg-muted text-muted-foreground">No release</Badge>;
    if (latestRelease.status === 'released') return <Badge className="bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300">Released v{latestRelease.reportVersion}</Badge>;
    if (latestRelease.status === 'superseded') return <Badge className="bg-muted text-muted-foreground">Superseded v{latestRelease.reportVersion}</Badge>;
    return <Badge className={badgeClass(latestRelease.status)}>{humanize(latestRelease.status)}</Badge>;
  };

  async function handleRelease() {
    setLoading(true);
    try {
      await intelligenceApi.createRelease(projectId, runId, notes || undefined);
      toast({ title: 'Report released', description: `Version ${(latestRelease?.reportVersion ?? 0) + 1} has been released.` });
      setNotes('');
      onSuccess();
    } catch (err: any) {
      toast({ title: 'Release failed', description: safeErrorMsg(err), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }

  // Status pipeline steps
  const pipeline = [
    { key: 'approved',  label: 'Approved',  icon: <CheckCircle2 className="w-3 h-3" /> },
    { key: 'published', label: 'Published', icon: <Send className="w-3 h-3" /> },
    { key: 'released',  label: 'Released',  icon: <Star className="w-3 h-3" /> },
  ];
  const currentStep = latestRelease?.status === 'released' ? 2
    : reviewStatus === 'published' ? 1
    : reviewStatus === 'approved' ? 0
    : -1;

  // Generate a text-based audit summary for download
  function downloadAuditSummary() {
    const lines = [
      '═══════════════════════════════════════════════════════',
      '          NEVARA MRV PLATFORM — RELEASE AUDIT SUMMARY',
      '═══════════════════════════════════════════════════════',
      '',
      `Project ID   : ${projectId}`,
      `Run ID       : ${runId}`,
      `Review Status: ${humanize(reviewStatus ?? 'N/A')}`,
      '',
      latestRelease ? [
        '─── Latest Release ─────────────────────────────────────',
        `Version      : v${latestRelease.reportVersion}`,
        `Status       : ${humanize(latestRelease.status)}`,
        `Released At  : ${fmtDateTime(latestRelease.releasedAt)}`,
        `Released By  : ${latestRelease.releasedBy ?? 'N/A'}`,
        `Notes        : ${latestRelease.releaseNotes ?? 'None'}`,
      ].join('\n') : '─── No releases yet ────────────────────────────────────',
      '',
      '─── Release History ────────────────────────────────────',
      ...releases.map((r) =>
        `  v${r.reportVersion}  |  ${humanize(r.status).padEnd(12)}  |  ${fmtDateTime(r.releasedAt)}  |  ${r.releasedBy?.slice(0, 8).toUpperCase() ?? 'N/A'}`,
      ),
      '',
      `Generated    : ${new Date().toISOString()}`,
      '═══════════════════════════════════════════════════════',
    ].join('\n');
    const blob = new Blob([lines], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nevara-audit-summary-${projectId.slice(0, 8)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4">
      {/* Release status pipeline */}
      <div className="rounded-xl border bg-muted/10 p-4">
        <div className="flex items-center justify-between mb-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Release Pipeline</p>
          <button
            type="button"
            onClick={downloadAuditSummary}
            className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-muted-foreground hover:text-foreground transition-colors px-2 py-1 rounded border border-border/50 hover:border-border"
          >
            <Download className="w-3 h-3" />
            Audit Summary
          </button>
        </div>
        <div className="flex items-center gap-2">
          {pipeline.map((step, i) => (
            <div key={step.key} className="flex items-center gap-2">
              <div className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold border transition-all
                ${i <= currentStep
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                  : 'bg-muted/40 text-muted-foreground border-border'
                }
              `}>
                {step.icon}
                {step.label}
              </div>
              {i < pipeline.length - 1 && (
                <div className={`h-px w-6 ${i < currentStep ? 'bg-emerald-400/60' : 'bg-border'}`} />
              )}
            </div>
          ))}
          <div className="ml-auto flex-shrink-0">{releaseStatusPill()}</div>
        </div>
      </div>

      {/* Status summary */}
      <div className="rounded-xl border bg-muted/20 p-4 flex flex-wrap items-center gap-4">
        <div>
          <p className="text-xs uppercase tracking-wide text-muted-foreground mb-1">Release Status</p>
          {releaseStatusPill()}
        </div>
        {latestRelease && (
          <>
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground mb-1">Version</p>
              <p className="font-semibold text-sm">v{latestRelease.reportVersion}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground mb-1">Released</p>
              <p className="font-semibold text-sm">{fmtDateTime(latestRelease.releasedAt)}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground mb-1">Released By</p>
              <p className="font-semibold text-sm font-mono">{latestRelease.releasedBy ? latestRelease.releasedBy.slice(0, 8).toUpperCase() : '—'}</p>
            </div>
            {latestRelease.releaseNotes && (
              <div className="flex-1 min-w-[200px]">
                <p className="text-xs uppercase tracking-wide text-muted-foreground mb-1">Release Notes</p>
                <p className="text-sm italic">{latestRelease.releaseNotes}</p>
              </div>
            )}
          </>
        )}
      </div>

      {/* Verifier signature block — shown when approved or published or released */}
      {(reviewStatus === 'approved' || reviewStatus === 'published' || latestRelease?.status === 'released') && review && (
        <div className="rounded-xl border-2 border-emerald-500/25 bg-emerald-500/5 p-4">
          <div className="flex items-center gap-2 mb-3">
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
            <span className="text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
              Verification Signature
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground mb-1">Verifier ID</p>
              <p className="text-sm font-mono font-semibold">{review.reviewedBy ? String(review.reviewedBy).slice(0, 8).toUpperCase() : '—'}</p>
            </div>
            <div>
              <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground mb-1">Review Status</p>
              <p className="text-sm font-semibold capitalize">{humanize(review.status)}</p>
            </div>
            <div>
              <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground mb-1">Approved At</p>
              <p className="text-sm font-semibold">{review.reviewedAt ? fmtDateTime(review.reviewedAt) : '—'}</p>
            </div>
            <div>
              <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground mb-1">Published At</p>
              <p className="text-sm font-semibold">{review.publishedAt ? fmtDateTime(review.publishedAt) : '—'}</p>
            </div>
          </div>
          {review.reviewNotes && (
            <div className="mt-3 pt-3 border-t border-emerald-500/15">
              <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground mb-1">Verifier Notes</p>
              <p className="text-xs text-muted-foreground italic">{review.reviewNotes}</p>
            </div>
          )}
        </div>
      )}

      {/* Release action */}
      {canRelease ? (
        <div className="space-y-3">
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">Release Notes (optional)</label>
            <Input
              id="release-notes-input"
              placeholder="Add notes for this release…"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="text-sm"
            />
          </div>
          <div className="flex items-center gap-3">
            <button
              id="create-release-btn"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-violet-600 hover:bg-violet-700 text-white border-0 transition-all disabled:opacity-50"
              onClick={handleRelease}
              disabled={loading}
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {isReleased ? 'Create New Release (v' + ((latestRelease?.reportVersion ?? 0) + 1) + ')' : 'Release Report'}
            </button>
            {isReleased && (
              <p className="text-xs text-muted-foreground">Creating a new release supersedes the current v{latestRelease?.reportVersion}.</p>
            )}
          </div>
        </div>
      ) : (
        <div className={`rounded-lg p-3 text-sm flex items-start gap-2 ${
          reviewStatus === 'approved' ? 'bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
          : 'bg-muted border border-dashed text-muted-foreground'
        }`}>
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          {reviewStatus === 'approved'
            ? 'Report must be published before release. Use Review Actions above to publish.'
            : reviewStatus === null
            ? 'No review record. Build the evidence report and complete the review workflow first.'
            : `Release requires published status. Current review status: ${humanize(reviewStatus)}.`}
        </div>
      )}

      {/* Release history table */}
      {releases.length > 0 && (
        <div className="rounded-xl border overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Version</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Released At</TableHead>
                <TableHead>Released By</TableHead>
                <TableHead>Notes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...releases].sort((a, b) => b.reportVersion - a.reportVersion).map((r) => (
                <TableRow key={r.releaseId} className={r.isLatest ? 'bg-primary/5' : ''}>
                  <TableCell className="font-semibold">
                    v{r.reportVersion}
                    {r.isLatest && <Badge className="ml-2 text-[10px] bg-emerald-100 text-emerald-700">Latest</Badge>}
                  </TableCell>
                  <TableCell><Badge className={badgeClass(r.status)}>{humanize(r.status)}</Badge></TableCell>
                  <TableCell className="text-sm">{fmtDateTime(r.releasedAt)}</TableCell>
                  <TableCell className="text-sm font-mono">{r.releasedBy ? r.releasedBy.slice(0, 8).toUpperCase() : '—'}</TableCell>
                  <TableCell className="text-sm text-muted-foreground italic">{r.releaseNotes || '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

// ─── Audit Timeline Panel ─────────────────────────────────────────────────────

function AuditTimelinePanel({ events, review }: { events: any[]; review: any | null }) {
  const ACTION_META: Record<string, { label: string; icon: React.ReactNode; color: string }> = {
    review_started: {
      label: 'Review Started',
      icon: <Play className="w-3.5 h-3.5" />,
      color: 'border-blue-400 bg-blue-50 dark:bg-blue-950/30 text-blue-600 dark:text-blue-400',
    },
    changes_requested: {
      label: 'Changes Requested',
      icon: <XCircle className="w-3.5 h-3.5" />,
      color: 'border-amber-400 bg-amber-50 dark:bg-amber-950/30 text-amber-600 dark:text-amber-400',
    },
    approved: {
      label: 'Approved',
      icon: <CheckCircle2 className="w-3.5 h-3.5" />,
      color: 'border-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-600 dark:text-emerald-400',
    },
    published: {
      label: 'Published',
      icon: <Send className="w-3.5 h-3.5" />,
      color: 'border-cyan-400 bg-cyan-50 dark:bg-cyan-950/30 text-cyan-600 dark:text-cyan-400',
    },
    released: {
      label: 'Released',
      icon: <Star className="w-3.5 h-3.5" />,
      color: 'border-violet-400 bg-violet-50 dark:bg-violet-950/30 text-violet-600 dark:text-violet-400',
    },
    version_created: {
      label: 'Version Created',
      icon: <FileText className="w-3.5 h-3.5" />,
      color: 'border-muted-foreground/40 bg-muted/30 text-muted-foreground',
    },
    superseded: {
      label: 'Version Superseded',
      icon: <CircleDot className="w-3.5 h-3.5" />,
      color: 'border-muted-foreground/30 bg-muted/20 text-muted-foreground',
    },
  };

  // Augment with review record if events list is empty
  const displayEvents = events.length > 0 ? events : [];

  // Synthesise from review if no persisted events
  const synth: any[] = [];
  if (displayEvents.length === 0 && review) {
    if (review.reviewedAt && review.status !== 'draft') {
      synth.push({ id: 'synth-1', action: 'review_started', actor: review.reviewedBy, notes: null, timestamp: review.reviewedAt });
    }
    if (['approved', 'published'].includes(review.status)) {
      synth.push({ id: 'synth-2', action: 'approved', actor: review.reviewedBy, notes: review.reviewNotes, timestamp: review.reviewedAt ?? review.updatedAt });
    }
    if (review.status === 'published') {
      synth.push({ id: 'synth-3', action: 'published', actor: review.reviewedBy, notes: null, timestamp: review.publishedAt ?? review.updatedAt });
    }
    if (review.status === 'changes_requested') {
      synth.push({ id: 'synth-4', action: 'changes_requested', actor: review.reviewedBy, notes: review.reviewNotes, timestamp: review.reviewedAt ?? review.updatedAt });
    }
  }

  const allEvents = [...displayEvents, ...synth].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  if (!allEvents.length) {
    return (
      <div className="py-8 text-center text-muted-foreground border border-dashed rounded-xl text-sm">
        No audit events yet. Audit events are recorded when review actions are performed.
      </div>
    );
  }

  return (
    <div className="relative pl-6 space-y-1">
      <div className="absolute left-[11px] top-3 bottom-3 w-px bg-border" />
      {allEvents.map((ev, i) => {
        const meta = ACTION_META[ev.action] ?? {
          label: humanize(ev.action),
          icon: <CircleDot className="w-3.5 h-3.5" />,
          color: 'border-muted-foreground/30 bg-muted/20 text-muted-foreground',
        };
        return (
          <div key={ev.id ?? i} className="relative flex items-start gap-4 py-2">
            <div className={`relative z-10 w-6 h-6 shrink-0 flex items-center justify-center rounded-full border-2 ${meta.color}`}>
              {meta.icon}
            </div>
            <div className="min-w-0 pb-1">
              <p className="font-medium text-sm leading-tight">{meta.label}</p>
              {ev.actor && <p className="text-xs text-muted-foreground mt-0.5">By: <span className="font-mono">{String(ev.actor).slice(0, 12).toUpperCase()}</span></p>}
              {ev.notes && <p className="text-xs italic text-muted-foreground mt-0.5">"{ev.notes}"</p>}
              <p className="text-xs text-muted-foreground/70 mt-0.5">{fmtDateTime(ev.timestamp)}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ─── Report History Table ─────────────────────────────────────────────────────

function ReportHistoryTable({
  projectId,
  runDetails,
  releasesMap,
}: {
  projectId: string;
  runDetails: any[];
  releasesMap: Record<string, any[]>;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const handleBuild = async (runId: string) => {
    toast({ title: 'Building report…', description: 'Please wait.' });
    try {
      await intelligenceApi.buildEvidenceReport(projectId, runId);
      queryClient.invalidateQueries({ queryKey: ['report-review', projectId, runId] });
      queryClient.invalidateQueries({ queryKey: ['evidence-run-history-details', projectId] });
      authedDownload(`/api/reports/${projectId}/${runId}/download`);
    } catch (err: any) {
      toast({ title: 'Build failed', description: safeErrorMsg(err), variant: 'destructive' });
    }
  };

  if (runDetails.length === 0) {
    return (
      <div className="text-center text-muted-foreground py-8 text-sm">
        No monitoring runs found. Trigger an MRV analysis to generate evidence packages.
      </div>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Monitoring Period</TableHead>
          <TableHead>Cycle</TableHead>
          <TableHead>Validation</TableHead>
          <TableHead>Report</TableHead>
          <TableHead>Review</TableHead>
          <TableHead>Version</TableHead>
          <TableHead>Approved</TableHead>
          <TableHead>Published</TableHead>
          <TableHead>Released</TableHead>
          <TableHead className="text-right">Action</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {runDetails.map((item) => {
          const rev = item.review?.review;
          const val = item.validation?.validation;
          const runId = item.run.runId;
          const releases = releasesMap[runId] ?? [];
          const latestRel = releases.filter((r: any) => r.isLatest)[0] ?? releases[releases.length - 1] ?? null;
          const hasReport = !!rev;
          const canBuild = val?.status === 'pass';
          const period = fmtDate(item.run.completedAt ?? item.run.startedAt);
          return (
            <TableRow key={runId}>
              <TableCell className="font-medium text-sm">{period}</TableCell>
              <TableCell className="font-mono text-xs">{runShortId(runId)}</TableCell>
              <TableCell>
                <Badge className={badgeClass(val?.status)}>{humanize(val?.status ?? 'pending')}</Badge>
              </TableCell>
              <TableCell>
                {hasReport ? (
                  <div className="flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                    <span className="text-xs">draft-report.docx</span>
                    {latestRel?.status === 'released' && (
                      <Badge className="text-[10px] bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300">Released</Badge>
                    )}
                  </div>
                ) : (
                  <span className="text-xs text-muted-foreground">{canBuild ? 'Not built' : 'Validation required'}</span>
                )}
              </TableCell>
              <TableCell>
                <Badge className={badgeClass(rev?.status)}>{humanize(rev?.status ?? 'none')}</Badge>
              </TableCell>
              <TableCell className="text-sm">{latestRel ? `v${latestRel.reportVersion}` : '—'}</TableCell>
              <TableCell className="text-xs">
                {rev?.reviewedAt && (rev?.status === 'approved' || rev?.status === 'published') ? fmtDate(rev.reviewedAt) : '—'}
              </TableCell>
              <TableCell className="text-xs">{fmtDate(rev?.publishedAt)}</TableCell>
              <TableCell className="text-xs">{fmtDate(latestRel?.releasedAt)}</TableCell>
              <TableCell className="text-right">
                {hasReport ? (
                  <Button
                    id={`hist-download-${runId}`}
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs"
                    onClick={() => authedDownload(`/api/reports/${projectId}/${runId}/download`)}
                    title="Download report"
                  >
                    <FileDown className="w-3.5 h-3.5" />
                  </Button>
                ) : canBuild ? (
                  <Button
                    id={`hist-build-${runId}`}
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={() => handleBuild(runId)}
                  >
                    Build
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground/50">—</span>
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

// ─── Report Center ────────────────────────────────────────────────────────────

function ReportCenter({
  projectId,
  runId,
  runDetails,
  legacyReports,
  review,
  releases,
  latestRelease,
  auditEvents,
  releasesMap,
  onReleaseSuccess,
}: {
  projectId: string;
  runId: string | null;
  runDetails: any[];
  legacyReports: any[];
  review: any | null;
  releases: any[];
  latestRelease: any | null;
  auditEvents: any[];
  releasesMap: Record<string, any[]>;
  onReleaseSuccess: () => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const isOperator = user?.role === 'admin' || user?.role === 'verifier';

  return (
    <div className="space-y-6">
      {/* Evidence DOCX reports */}
      <Card>
        <CardHeader>
          <CardTitle>Monitoring Reports</CardTitle>
          <CardDescription>Generated monitoring reports — validation must pass before a report can be built and downloaded</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Report</TableHead>
                <TableHead>Monitoring Cycle</TableHead>
                <TableHead>Review</TableHead>
                <TableHead>Validation</TableHead>
                <TableHead>Created</TableHead>
                <TableHead>Published</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runDetails.filter((item) => item.review?.review || item.validation?.validation?.status === 'pass').map((item) => {
                const rev = item.review?.review;
                const val = item.validation?.validation;
                const itemRunId = item.run.runId;
                return (
                  <TableRow key={itemRunId} className={runId === itemRunId ? 'bg-muted/40 font-medium' : ''}>
                    <TableCell className="font-medium">
                      <div className="flex items-center gap-2">
                        <FileText className="w-4 h-4 text-muted-foreground shrink-0" />
                        <span>draft-report.docx</span>
                        {rev?.status === 'draft' && <Badge className="bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300 text-[10px]">Draft</Badge>}
                        {rev?.status === 'approved' && <Badge className="bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 text-[10px]">Approved</Badge>}
                        {rev?.status === 'published' && <Badge className="bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300 text-[10px]">Published</Badge>}
                      </div>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{runShortId(itemRunId)}</TableCell>
                    <TableCell><Badge className={badgeClass(rev?.status)}>{humanize(rev?.status ?? 'not started')}</Badge></TableCell>
                    <TableCell><Badge className={badgeClass(val?.status)}>{humanize(val?.status ?? 'pending')}</Badge></TableCell>
                    <TableCell className="text-sm">{fmtDate(rev?.createdAt)}</TableCell>
                    <TableCell className="text-sm">{fmtDate(rev?.publishedAt)}</TableCell>
                    <TableCell className="text-right">
                      <Button
                        id={`download-report-${itemRunId}`}
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          toast({ title: 'Building report…', description: 'Please wait.' });
                          try {
                            await intelligenceApi.buildEvidenceReport(projectId, itemRunId);
                            queryClient.invalidateQueries({ queryKey: ['report-review', projectId, itemRunId] });
                            authedDownload(`/api/reports/${projectId}/${itemRunId}/download`);
                          } catch (err: any) {
                            toast({ title: 'Download failed', description: safeErrorMsg(err, 'Could not download the report. Please try again.'), variant: 'destructive' });
                          }
                        }}
                      >
                        <FileDown className="w-3.5 h-3.5 mr-1.5" /> Download
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
              {runDetails.filter((item) => item.review?.review || item.validation?.validation?.status === 'pass').length === 0 && (
                <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground py-8 text-sm">No monitoring reports generated yet. Validation must pass before a report can be built. Once the monitoring pipeline completes successfully, a report will appear here for download and review.</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Release & Audit panels (Operator Only) */}
      {isOperator && runId && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card className="lg:col-span-2 animate-in fade-in slide-in-from-left-2 duration-300">
            <CardHeader>
              <CardTitle>Report Release Control</CardTitle>
              <CardDescription>Release and version management for the selected monitoring cycle</CardDescription>
            </CardHeader>
            <CardContent>
              <ReleasePanelInline
                projectId={projectId}
                runId={runId}
                review={review}
                releases={releases}
                latestRelease={latestRelease}
                onSuccess={onReleaseSuccess}
              />
            </CardContent>
          </Card>

          <Card className="animate-in fade-in slide-in-from-right-2 duration-300">
            <CardHeader>
              <CardTitle>Chronological Audit Trail</CardTitle>
              <CardDescription>Immutable record of review & release events</CardDescription>
            </CardHeader>
            <CardContent className="max-h-[400px] overflow-y-auto">
              <AuditTimelinePanel events={auditEvents} review={review} />
            </CardContent>
          </Card>
        </div>
      )}

      {/* Report Version History across all runs */}
      <Card>
        <CardHeader>
          <CardTitle>Report Version History</CardTitle>
          <CardDescription>Chronological overview of all draft, approved, published, and released report versions</CardDescription>
        </CardHeader>
        <CardContent>
          <ReportHistoryTable
            projectId={projectId}
            runDetails={runDetails}
            releasesMap={releasesMap}
          />
        </CardContent>
      </Card>

      {/* Legacy reports */}
      {legacyReports.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Legacy Reports</CardTitle>
            <CardDescription>Previously generated HTML/PDF reports</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Type</TableHead>
                  <TableHead>Version</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Generated</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {legacyReports.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium">{humanize(r.reportType)}</TableCell>
                    <TableCell>v{r.version}</TableCell>
                    <TableCell><Badge className={badgeClass(r.status)}>{humanize(r.status)}</Badge></TableCell>
                    <TableCell className="text-sm">{fmtDate(r.generatedAt)}</TableCell>
                    <TableCell className="text-right">
                      <Button
                        id={`download-legacy-${r.id}`}
                        size="sm"
                        variant="ghost"
                        onClick={() => authedDownload(`/api/projects/${projectId}/reports/${r.id}/download`)}
                      >
                        <FileDown className="w-3.5 h-3.5 mr-1.5" /> Download
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <ReportPreviewPanel projectId={projectId} />
    </div>
  );
}

// ─── Skeleton Loader ──────────────────────────────────────────────────────────

function CardSkeleton() {
  return (
    <Card>
      <CardHeader><Skeleton className="h-4 w-32" /><Skeleton className="h-8 w-16 mt-2" /></CardHeader>
      <CardContent><Skeleton className="h-3 w-48" /></CardContent>
    </Card>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function ProjectIntelligenceOverview() {
  const params = useParams<{ id: string }>();
  const projectId = params.id;
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { user } = useAuth();
  const backDest = (user?.role === 'admin' || user?.role === 'verifier') ? '/operations' : '/dashboard';
  const queryClient = useQueryClient();

  // ── UI state ───────────────────────────────────────────────────────────────
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [compareRunId, setCompareRunId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState('overview');
  const [failedAssets, setFailedAssets] = useState<Set<string>>(new Set());
  const [temporalMode, setTemporalMode] = useState<string>('1yr');

  // ── Project ────────────────────────────────────────────────────────────────
  const { data: project, isLoading: projectLoading } = useQuery({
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
    throwOnError: false,
  });

  // ── MRV status ─────────────────────────────────────────────────────────────
  const { data: mrvData } = useQuery({
    queryKey: ['/api/mrv', projectId],
    queryFn: () => intelligenceApi.getMRVStatus(projectId),
    enabled: !!projectId,
    throwOnError: false,
    refetchInterval: (query) => {
      const s = (query.state.data as any)?.status?.toUpperCase();
      if (s === 'COMPLETED' || s === 'FAILED' || s === 'CANCELLED') return false;
      return 3000;
    },
  });

  // ── Summary (non-blocking) ─────────────────────────────────────────────────
  const { data: summary, isLoading: summaryLoading, error: summaryError } = useQuery({
    queryKey: ['intelligence-summary', projectId],
    queryFn: () => intelligenceApi.getSummary(projectId),
    enabled: !!projectId,
    retry: false,
    throwOnError: false,
  });

  // ── Evidence runs ──────────────────────────────────────────────────────────
  const { data: evidenceRuns, isLoading: runsLoading } = useQuery({
    queryKey: ['evidence-runs', projectId],
    queryFn: () => intelligenceApi.getEvidenceRuns(projectId),
    enabled: !!projectId,
    retry: false,
    throwOnError: false,
    staleTime: 30_000,
  });

  // Set default selected run = latest on first load
  useEffect(() => {
    if (!selectedRunId && evidenceRuns?.runs?.length) {
      setSelectedRunId(evidenceRuns.runs[0].runId);
    }
  }, [evidenceRuns, selectedRunId]);

  const effectiveRunId = selectedRunId ?? evidenceRuns?.runs?.[0]?.runId;
  const prevRunId = compareRunId ?? (evidenceRuns?.runs?.[1]?.runId ?? null);

  // ── Evidence packages ──────────────────────────────────────────────────────
  const { data: evidencePackage, isLoading: pkgLoading } = useQuery({
    queryKey: ['evidence-package', projectId, effectiveRunId],
    queryFn: () => intelligenceApi.getEvidencePackage(projectId, effectiveRunId!),
    enabled: !!projectId && !!effectiveRunId,
    retry: false,
    throwOnError: false,
    staleTime: 60_000,
  });

  const { data: prevEvidencePackage } = useQuery({
    queryKey: ['evidence-package', projectId, prevRunId],
    queryFn: () => intelligenceApi.getEvidencePackage(projectId, prevRunId!),
    enabled: !!projectId && !!prevRunId && prevRunId !== effectiveRunId,
    retry: false,
    throwOnError: false,
    staleTime: 60_000,
  });

  // ── Validation ─────────────────────────────────────────────────────────────
  const { data: evidenceValidation } = useQuery({
    queryKey: ['evidence-validation', projectId, effectiveRunId],
    queryFn: () => intelligenceApi.getEvidenceValidation(projectId, effectiveRunId!),
    enabled: !!projectId && !!effectiveRunId,
    retry: false,
    throwOnError: false,
    staleTime: 60_000,
  });

  // ── Review ─────────────────────────────────────────────────────────────────
  const { data: reportReview, refetch: refetchReview } = useQuery({
    queryKey: ['report-review', projectId, effectiveRunId],
    queryFn: () => intelligenceApi.getReportReview(projectId, effectiveRunId!),
    enabled: !!projectId && !!effectiveRunId,
    retry: false,
    throwOnError: false,
    staleTime: 15_000,
  });

  // ── Releases ───────────────────────────────────────────────────────────────
  const { data: releasesHistory, refetch: refetchReleases } = useQuery({
    queryKey: ['report-releases', projectId, effectiveRunId],
    queryFn: () => intelligenceApi.getReleases(projectId, effectiveRunId!),
    enabled: !!projectId && !!effectiveRunId,
    retry: false,
    throwOnError: false,
    staleTime: 15_000,
  });

  // ── Audit History ──────────────────────────────────────────────────────────
  const { data: auditHistory, refetch: refetchAudit } = useQuery({
    queryKey: ['report-audit', projectId, effectiveRunId],
    queryFn: () => intelligenceApi.getAuditHistory(projectId, effectiveRunId!),
    enabled: !!projectId && !!effectiveRunId,
    retry: false,
    throwOnError: false,
    staleTime: 15_000,
  });

  // ── Run history details ────────────────────────────────────────────────────
  const { data: runDetails = [] } = useQuery({
    queryKey: ['evidence-run-history-details', projectId, evidenceRuns?.runs?.map((r) => r.runId).join(',')],
    queryFn: async () => {
      const runs = (evidenceRuns?.runs ?? []).slice(0, 12);
      return Promise.all(
        runs.map(async (run) => {
          const [validation, review, releasesResponse] = await Promise.all([
            intelligenceApi.getEvidenceValidation(projectId, run.runId).catch(() => null),
            intelligenceApi.getReportReview(projectId, run.runId).catch(() => null),
            intelligenceApi.getReleases(projectId, run.runId).catch(() => null),
          ]);
          return { run, validation, review, releases: releasesResponse?.releases ?? [] };
        }),
      );
    },
    enabled: !!projectId && !!evidenceRuns?.runs?.length,
    retry: false,
    throwOnError: false,
    staleTime: 60_000,
  });

  const releasesMap = useMemo(() => {
    const map: Record<string, any[]> = {};
    runDetails.forEach((item) => {
      map[item.run.runId] = item.releases ?? [];
    });
    return map;
  }, [runDetails]);

  // ── Legacy reports ─────────────────────────────────────────────────────────
  const { data: legacyReports = [] } = useQuery({
    queryKey: ['reports', projectId],
    queryFn: () => intelligenceApi.getReports(projectId),
    enabled: !!projectId,
    retry: false,
    throwOnError: false,
    staleTime: 60_000,
  });

  // ── MRV Trigger ────────────────────────────────────────────────────────────
  const triggerMrvMutation = useMutation({
    mutationFn: () => intelligenceApi.triggerMRV(projectId),
    onSuccess: () => {
      toast({ title: 'MRV Analysis Started', description: 'Satellite data is being fetched and processed…' });
      queryClient.invalidateQueries({ queryKey: ['/api/mrv', projectId] });
      queryClient.invalidateQueries({ queryKey: ['/api/projects', projectId] });
    },
    onError: (err: any) => {
      toast({ title: 'Failed to start MRV', description: safeErrorMsg(err), variant: 'destructive' });
    },
  });

  // ── Derived state ──────────────────────────────────────────────────────────
  const mrvStatus = (mrvData?.status || project?.mrvStatus || 'NONE').toUpperCase();
  const mrvIsIdle = mrvStatus === 'IDLE' || mrvStatus === 'NONE';
  const mrvIsRunning = mrvStatus === 'RUNNING';
  const mrvIsComplete = mrvStatus === 'COMPLETED';
  const hasBoundary = !!project?.landBoundary;

  const metrics = evidencePackage?.metrics;
  const manifest = evidencePackage?.manifest;
  const observations = evidencePackage?.observations?.observations ?? [];
  const validation = evidenceValidation?.validation ?? manifest?.validation;
  const historical = metrics?.historical;
  const risk = metrics?.risk;
  const restoration = metrics?.restoration;

  const ecosystemHealth = useMemo(() => {
    const riskHealth = typeof risk?.overall_risk_score === 'number' ? 100 - risk.overall_risk_score : null;
    const ndviHealth = typeof metrics?.vegetation?.ndvi_mean === 'number'
      ? Math.max(0, Math.min(100, metrics.vegetation.ndvi_mean * 100)) : null;
    const trendAdj = historical?.trend_direction === 'improving' ? 6 : historical?.trend_direction === 'declining' ? -8 : 0;
    const values = [riskHealth, ndviHealth].filter((v): v is number => typeof v === 'number');
    if (!values.length) return null;
    return Math.max(0, Math.min(100, Math.round(values.reduce((s, v) => s + v, 0) / values.length + trendAdj)));
  }, [risk?.overall_risk_score, metrics?.vegetation?.ndvi_mean, historical?.trend_direction]);

  const qualityGrade = gradeFromValidation(validation?.score, validation?.status);
  const completedCycles = evidenceRuns?.runs?.filter((r) => {
    const s = String(r.status).toLowerCase();
    return s === 'complete' || s === 'completed';
  }).length ?? 0;

  const sortedObservations = useMemo(
    () => [...observations].sort((a, b) => (severityRank[a.severity] ?? 9) - (severityRank[b.severity] ?? 9)),
    [observations],
  );

  // Synthetic prev package from historical yearly_metrics
  const syntheticPrevPackage = useMemo((): EvidencePackageDetail | undefined => {
    if (temporalMode === 'none' || temporalMode === 'prev-run') return undefined;
    const yearly = metrics?.historical?.yearly_metrics;
    if (!yearly?.length) return undefined;
    const currentYear = new Date().getFullYear();
    let targetYear = currentYear - 1;
    if (temporalMode === '2yr') targetYear = currentYear - 2;
    else if (temporalMode === '3yr') targetYear = currentYear - 3;
    else if (temporalMode === 'baseline') targetYear = yearly[0].year;
    const entry = [...yearly].sort((a: any, b: any) => b.year - a.year).find((y: any) => Number(y.year) <= targetYear);
    if (!entry) return undefined;
    return {
      run: null as any,
      manifest: null as any,
      metrics: { vegetation: { ndvi_mean: entry.ndvi_mean ?? null } },
      observations: undefined as any,
    };
  }, [metrics?.historical?.yearly_metrics, temporalMode]);

  const effectivePrevPackage = temporalMode === 'prev-run' ? prevEvidencePackage : syntheticPrevPackage;

  const temporalCompareLabel = useMemo(() => {
    if (temporalMode === 'none') return null;
    if (temporalMode === 'prev-run') {
      const prev = evidenceRuns?.runs?.find((r) => r.runId === prevRunId);
      return prev ? `vs ${fmtDate(prev.completedAt ?? prev.startedAt)}` : null;
    }
    const yearly = metrics?.historical?.yearly_metrics;
    if (!yearly?.length) return null;
    const currentYear = new Date().getFullYear();
    let targetYear = currentYear - 1;
    if (temporalMode === '2yr') targetYear = currentYear - 2;
    else if (temporalMode === '3yr') targetYear = currentYear - 3;
    else if (temporalMode === 'baseline') targetYear = yearly[0].year;
    const entry = [...yearly].sort((a: any, b: any) => b.year - a.year).find((y: any) => Number(y.year) <= targetYear);
    return entry ? `vs ${entry.year}` : null;
  }, [temporalMode, metrics?.historical?.yearly_metrics, evidenceRuns, prevRunId]);

  // KPI deltas (current vs effective comparison)
  const kpiDeltas = useMemo(
    () => computeKpiDeltas(evidencePackage, effectivePrevPackage),
    [evidencePackage, effectivePrevPackage],
  );

  // Change summaries
  const changeSummaries = useMemo(
    () => computeChangeSummary(evidencePackage, effectivePrevPackage),
    [evidencePackage, effectivePrevPackage],
  );

  // Eco KPI card data
  const ecoKpis = useMemo(() => {
    const curNdvi = metrics?.vegetation?.ndvi_mean ?? null;
    const prevNdvi = effectivePrevPackage?.metrics?.vegetation?.ndvi_mean ?? null;
    const ndviDeltaAbs = curNdvi != null && prevNdvi != null ? curNdvi - prevNdvi : null;
    const ndviTrend = ndviDeltaAbs != null ? (ndviDeltaAbs > 0.005 ? 'up' : ndviDeltaAbs < -0.005 ? 'down' : 'stable') : null;
    const ndviPct = ndviDeltaAbs != null && prevNdvi != null && prevNdvi !== 0
      ? `${ndviDeltaAbs > 0 ? '+' : ''}${((ndviDeltaAbs / Math.abs(prevNdvi)) * 100).toFixed(1)}%`
      : null;
    return {
      ecosystemHealth,
      risk: metrics?.risk?.overall_risk_score ?? null,
      restoration: metrics?.restoration?.suitability_score ?? null,
      ndvi: curNdvi,
      ndwi: metrics?.vegetation?.ndwi_mean ?? null,
      lst: metrics?.thermal?.lst_mean ?? null,
      confidence: validation?.score ?? null,
      ndviTrend,
      ndviPct,
    };
  }, [metrics, ecosystemHealth, validation, effectivePrevPackage]);

  // Section data for GIS evidence sections
  const obsBy = (cat: string) => observations.filter((o: any) => o.category === cat);
  const trendDir = metrics?.historical?.trend_direction ?? null;
  const trendStrength = metrics?.historical?.trend_strength ?? null;
  const ndviMeanVal = metrics?.vegetation?.ndvi_mean ?? null;
  const riskScore = metrics?.risk?.overall_risk_score ?? null;
  const riskUrgency = metrics?.risk?.intervention_urgency ?? null;
  const projectArea = metrics?.boundary?.area_ha ?? (project as any)?.area ?? (project as any)?.areaHectares;

  const sectionData = useMemo<Record<string, { sectionMetrics: Array<{ label: string; value: string }>; observations: any[]; interpretation: string }>>(() => ({
    boundary: {
      sectionMetrics: [
        { label: 'Area (ha)', value: fmt(projectArea) },
        { label: 'Perimeter (km)', value: fmt(metrics?.boundary?.perimeter_km) },
        { label: 'Ecosystem Type', value: humanize((project as any)?.ecosystemType) },
        { label: 'Location', value: (project as any)?.location ?? '—' },
      ],
      observations: [],
      interpretation: `Project boundary verified and registered for ecological monitoring. The site covers ${fmt(projectArea)} hectares${(project as any)?.location ? ` in ${(project as any).location}` : ''}.`,
    },
    truecolor: {
      sectionMetrics: [
        { label: 'Dataset', value: 'Sentinel-2 SR Harmonized' },
        { label: 'Composite Method', value: 'Median' },
        { label: 'Cloud Filter', value: '< 30%' },
        { label: 'Observation Date', value: fmtDate(evidenceRuns?.runs?.[0]?.completedAt) },
      ],
      observations: [],
      interpretation: 'True-colour composite generated from Sentinel-2 red, green, and blue bands. Provides visual context for boundary and surface cover interpretation.',
    },
    ndvi: {
      sectionMetrics: [
        { label: 'NDVI Mean', value: fmt(metrics?.vegetation?.ndvi_mean) },
        { label: 'EVI Mean', value: fmt(metrics?.vegetation?.evi_mean) },
        { label: 'SAVI Mean', value: fmt(metrics?.vegetation?.savi_mean) },
        { label: 'BSI Mean', value: fmt(metrics?.vegetation?.bsi_mean) },
      ],
      observations: obsBy('vegetation'),
      interpretation: ndviMeanVal != null
        ? `Vegetation index (NDVI) measured at ${ndviMeanVal.toFixed(3)}. ${ndviMeanVal >= 0.5 ? 'Dense, healthy canopy indicated.' : ndviMeanVal >= 0.3 ? 'Moderate vegetation density.' : 'Sparse or degraded vegetation cover.'}`
        : 'Vegetation health derived from Sentinel-2 near-infrared and red band ratio.',
    },
    ndwi: {
      sectionMetrics: [
        { label: 'NDWI Mean', value: fmt(metrics?.vegetation?.ndwi_mean) },
        { label: 'NDMI Mean', value: fmt(metrics?.vegetation?.ndmi_mean) },
        { label: 'NBR Mean', value: fmt(metrics?.vegetation?.nbr_mean) },
        { label: 'Water Body Coverage', value: fmt(metrics?.lulc?.water_pct) + (metrics?.lulc?.water_pct != null ? '%' : '') },
      ],
      observations: obsBy('hydrology'),
      interpretation: 'Water content and moisture stress indices derived from Sentinel-2 shortwave-infrared bands. NDWI values > 0 indicate surface water or high moisture.',
    },
    lulc: {
      sectionMetrics: [
        { label: 'Vegetation Cover', value: fmt(metrics?.lulc?.vegetation_pct) + (metrics?.lulc?.vegetation_pct != null ? '%' : '') },
        { label: 'Built-up Cover', value: fmt(metrics?.lulc?.builtup_pct) + (metrics?.lulc?.builtup_pct != null ? '%' : '') },
        { label: 'Barren Cover', value: fmt(metrics?.lulc?.barren_pct) + (metrics?.lulc?.barren_pct != null ? '%' : '') },
        { label: 'Water Cover', value: fmt(metrics?.lulc?.water_pct) + (metrics?.lulc?.water_pct != null ? '%' : '') },
      ],
      observations: obsBy('land_use'),
      interpretation: 'Dynamic World land-cover classification derived from Sentinel-2. Shows proportional distribution of surface cover types across the project boundary.',
    },
    lst: {
      sectionMetrics: [
        { label: 'LST Mean (°C)', value: fmt(metrics?.thermal?.lst_mean) },
        { label: 'LST Min (°C)', value: fmt(metrics?.thermal?.lst_min) },
        { label: 'LST Max (°C)', value: fmt(metrics?.thermal?.lst_max) },
        { label: 'LST Std Dev', value: fmt(metrics?.thermal?.lst_std) },
      ],
      observations: obsBy('thermal'),
      interpretation: metrics?.thermal?.lst_mean != null
        ? `Mean land surface temperature recorded at ${metrics.thermal.lst_mean.toFixed(1)} °C. ${metrics.thermal.lst_mean > 35 ? 'Elevated thermal stress detected.' : 'Temperature within normal range.'}`
        : 'Land surface temperature derived from Landsat 8/9 thermal band (ST_B10).',
    },
    historical: {
      sectionMetrics: [
        { label: 'Trend Direction', value: humanize(metrics?.historical?.trend_direction) },
        { label: 'Trend Strength', value: fmt(metrics?.historical?.trend_strength) },
        { label: 'Baseline Year', value: fmt(metrics?.historical?.baseline_year) },
        { label: 'Current Year', value: fmt(metrics?.historical?.current_year) },
      ],
      observations: obsBy('historical_change'),
      interpretation: trendDir
        ? `Annual NDVI trend is ${trendDir}${trendStrength != null ? ` with a slope of ${Number(trendStrength).toFixed(4)} NDVI/year` : ''}. ${trendDir === 'improving' ? 'Positive trajectory indicates vegetation recovery.' : trendDir === 'declining' ? 'Declining trend requires intervention.' : 'Ecosystem trajectory is stable.'}`
        : 'Annual NDVI composite analysis from Sentinel-2 tracking vegetation change over time.',
    },
    hydrology: {
      sectionMetrics: [
        { label: 'Mean Elevation (m)', value: fmt(metrics?.hydrology?.mean_elevation) },
        { label: 'Mean Slope (°)', value: fmt(metrics?.hydrology?.mean_slope) },
        { label: 'Slope Class', value: humanize(metrics?.hydrology?.slope_class) },
        { label: 'Runoff Risk', value: humanize(metrics?.hydrology?.runoff_risk) },
        { label: 'Water Retention', value: fmt(metrics?.hydrology?.water_retention_score) + (metrics?.hydrology?.water_retention_score != null ? '/100' : '') },
      ],
      observations: obsBy('hydrology'),
      interpretation: 'Terrain hydrology assessment derived from SRTM 30m DEM. Slope and elevation determine runoff risk and water-retention potential.',
    },
    restoration: {
      sectionMetrics: [
        { label: 'Suitability Score', value: fmt(metrics?.restoration?.suitability_score) + (metrics?.restoration?.suitability_score != null ? '/100' : '') },
        { label: 'Priority Level', value: humanize(metrics?.restoration?.priority_level) },
        { label: 'Vegetation Condition', value: fmt(metrics?.restoration?.vegetation_condition) },
        { label: 'Moisture Condition', value: fmt(metrics?.restoration?.moisture_condition) },
        { label: 'Slope Condition', value: fmt(metrics?.restoration?.slope_condition) },
      ],
      observations: obsBy('restoration'),
      interpretation: metrics?.restoration?.suitability_score != null
        ? `Restoration suitability score of ${metrics.restoration.suitability_score.toFixed(1)}/100 indicates ${metrics.restoration.priority_level} priority for restoration intervention.`
        : 'Multi-factor restoration suitability assessment combining spectral and terrain indicators.',
    },
    risk: {
      sectionMetrics: [
        { label: 'Overall Risk Score', value: fmt(metrics?.risk?.overall_risk_score) + (metrics?.risk?.overall_risk_score != null ? '/100' : '') },
        { label: 'Restoration Priority', value: humanize(metrics?.risk?.restoration_priority) },
        { label: 'Intervention Urgency', value: humanize(metrics?.risk?.intervention_urgency) },
        { label: 'Monitoring Priority', value: humanize(metrics?.risk?.monitoring_priority) },
        { label: 'Confidence Score', value: fmt(metrics?.risk?.confidence_score) + (metrics?.risk?.confidence_score != null ? '/100' : '') },
      ],
      observations: obsBy('risk'),
      interpretation: riskScore != null
        ? `Aggregate ecological risk score: ${riskScore.toFixed(1)}/100. Urgency level: ${humanize(riskUrgency)}. Risk is computed from vegetation, thermal, land-use, hydrology, and historical trend indicators.`
        : 'Weighted ecological risk score aggregated from multi-domain evidence indicators.',
    },
  }), [metrics, observations, project, evidenceRuns, projectArea, ndviMeanVal, trendDir, trendStrength, riskScore, riskUrgency]);

  // Reset failed asset cache when run changes
  const prevEffectiveRunIdRef = useRef<string | undefined>(effectiveRunId);
  useEffect(() => {
    if (prevEffectiveRunIdRef.current !== effectiveRunId) {
      setFailedAssets(new Set());
      prevEffectiveRunIdRef.current = effectiveRunId;
    }
  }, [effectiveRunId]);

  // Invalidate on MRV completion
  const prevMrvStatusRef = useRef<string>(mrvStatus);
  useEffect(() => {
    if (prevMrvStatusRef.current !== 'COMPLETED' && mrvStatus === 'COMPLETED') {
      queryClient.invalidateQueries({ queryKey: ['intelligence-summary', projectId] });
      queryClient.invalidateQueries({ queryKey: ['evidence-runs', projectId] });
    }
    prevMrvStatusRef.current = mrvStatus;
  }, [mrvStatus, projectId, queryClient]);

  // ── Handlers ───────────────────────────────────────────────────────────────
  const [exportLoading, setExportLoading] = useState(false);

  function handleRefresh() {
    queryClient.invalidateQueries({ queryKey: ['intelligence-summary', projectId] });
    queryClient.invalidateQueries({ queryKey: ['evidence-runs', projectId] });
    queryClient.invalidateQueries({ queryKey: ['evidence-package', projectId, effectiveRunId] });
    queryClient.invalidateQueries({ queryKey: ['evidence-validation', projectId, effectiveRunId] });
    queryClient.invalidateQueries({ queryKey: ['evidence-assets', projectId, effectiveRunId] });
    queryClient.invalidateQueries({ queryKey: ['report-review', projectId, effectiveRunId] });
    queryClient.invalidateQueries({ queryKey: ['evidence-run-history-details', projectId] });
  }

  const handleExportEvidenceDocx = async () => {
    if (!effectiveRunId || exportLoading) return;
    setExportLoading(true);
    toast({ title: 'Building monitoring report…', description: 'Generating report from current evidence package.' });
    try {
      await intelligenceApi.buildEvidenceReport(projectId!, effectiveRunId);
      authedDownload(`/api/reports/${projectId}/${effectiveRunId}/download`);
    } catch (err: any) {
      toast({ title: 'Export failed', description: safeErrorMsg(err, 'Could not build report. Please try again.'), variant: 'destructive' });
    } finally {
      setExportLoading(false);
    }
  };

  // ── Guards ─────────────────────────────────────────────────────────────────
  if (!projectId) {
    return (
      <div className="min-h-screen flex items-center justify-center flex-col gap-4">
        <AlertTriangle className="w-12 h-12 text-amber-500" />
        <p className="font-semibold">Route parameter missing</p>
        <Button variant="ghost" onClick={() => setLocation(backDest)}>
          <ArrowLeft className="w-4 h-4 mr-2" /> Back to Dashboard
        </Button>
      </div>
    );
  }

  if (projectLoading) {
    return <div className="min-h-screen flex items-center justify-center"><Loader2 className="w-12 h-12 animate-spin text-primary" /></div>;
  }

  if (!project) {
    return (
      <div className="min-h-screen flex items-center justify-center flex-col gap-4">
        <p className="text-muted-foreground">Project not found or access denied.</p>
        <Button variant="ghost" onClick={() => setLocation(backDest)}><ArrowLeft className="w-4 h-4 mr-2" /> Back to Dashboard</Button>
      </div>
    );
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen pb-24">
      <SubtleOceanBackground />

      {/* Sticky Header */}
      <div className="sticky top-0 z-10 bg-background/80 backdrop-blur-md border-b">
        <div className="container mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Button variant="ghost" size="sm" onClick={() => setLocation(backDest)}>
              <ArrowLeft className="w-4 h-4 mr-2" /> Back to Dashboard
            </Button>
            <div className="h-4 w-px bg-muted" />
            <div>
              <h1 className="font-bold">{project.name}</h1>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Intelligence Hub</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className={`text-[10px] font-bold uppercase px-2 py-1 rounded-full ${
              mrvIsComplete ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-400'
              : mrvIsRunning ? 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/40 dark:text-cyan-400'
              : 'bg-muted text-muted-foreground'
            }`}>
              {mrvIsComplete ? 'Monitoring Complete' : mrvIsRunning ? 'Monitoring In Progress' : `Monitoring: ${humanize(mrvStatus)}`}
            </span>
            <Button size="sm" variant="ghost" onClick={handleRefresh} title="Refresh">
              <RefreshCw className="w-4 h-4" />
            </Button>
            {project?.status === 'verified' && (
              <a
                href={`/projects/${projectId}/transparency`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Button size="sm" variant="ghost" className="text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50">
                  <ExternalLink className="w-4 h-4 mr-2" />
                  Public Page
                </Button>
              </a>
            )}
            {effectiveRunId && (
              <Button size="sm" variant="outline" onClick={handleExportEvidenceDocx} disabled={!effectiveRunId || exportLoading}>
                {exportLoading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <FileDown className="w-4 h-4 mr-2" />}
                {exportLoading ? 'Building…' : 'Export Report'}
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="container mx-auto px-6 py-8 space-y-6">

        {/* ── Monitoring Period & Temporal Comparison ── */}
        {effectiveRunId && (
          <div className="flex flex-wrap items-center gap-3 px-1">
            {/* Period selector */}
            <div className="flex items-center gap-2 min-w-0">
              <Satellite className="w-4 h-4 text-muted-foreground shrink-0" />
              <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide whitespace-nowrap">Monitoring Period</span>
              {evidenceRuns?.runs && evidenceRuns.runs.length > 1 ? (
                <Select
                  value={effectiveRunId ?? ''}
                  onValueChange={(v) => {
                    setSelectedRunId(v);
                    queryClient.invalidateQueries({ queryKey: ['evidence-package', projectId, v] });
                    queryClient.invalidateQueries({ queryKey: ['evidence-validation', projectId, v] });
                    queryClient.invalidateQueries({ queryKey: ['report-review', projectId, v] });
                    queryClient.invalidateQueries({ queryKey: ['report-releases', projectId, v] });
                    queryClient.invalidateQueries({ queryKey: ['report-audit', projectId, v] });
                  }}
                >
                  <SelectTrigger id="run-selector-primary" className="h-7 w-56 text-xs border-primary/30">
                    <SelectValue placeholder="Select period…" />
                  </SelectTrigger>
                  <SelectContent>
                    {evidenceRuns.runs.map((r, i) => (
                      <SelectItem key={r.runId} value={r.runId}>
                        {fmtDate(r.completedAt ?? r.startedAt)}
                        {i === 0 && <span className="text-emerald-600 ml-2 text-[10px]">latest</span>}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <span className="text-sm font-medium text-foreground">
                  {fmtDate(evidenceRuns?.runs?.[0]?.completedAt ?? evidenceRuns?.runs?.[0]?.startedAt)}
                </span>
              )}
              {validation?.status && <Badge className={`${badgeClass(validation.status)} text-[10px]`}>{humanize(validation.status)}</Badge>}
            </div>

            <div className="h-4 w-px bg-border hidden sm:block" />

            {/* Temporal comparison selector */}
            <div className="flex items-center gap-2">
              <GitCompare className="w-4 h-4 text-muted-foreground shrink-0" />
              <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide whitespace-nowrap">Compare</span>
              <Select value={temporalMode} onValueChange={setTemporalMode}>
                <SelectTrigger id="temporal-mode-selector" className="h-7 w-44 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TEMPORAL_COMPARE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {temporalCompareLabel && (
                <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium whitespace-nowrap">{temporalCompareLabel}</span>
              )}
              {temporalMode !== 'none' && !temporalCompareLabel && (
                <span className="text-[11px] text-muted-foreground/60 italic">No historical data</span>
              )}
            </div>
          </div>
        )}

        {/* ── MRV Control ── */}
        {(mrvIsIdle || !hasBoundary) && (
          <Card className="border-cyan-200 dark:border-cyan-800 bg-cyan-50/40 dark:bg-cyan-950/20">
            <CardHeader>
              <div className="flex items-center gap-3">
                <div className="p-2 bg-cyan-500/20 rounded-lg"><Satellite className="w-5 h-5 text-cyan-600 dark:text-cyan-400" /></div>
                <div>
                  <CardTitle className="text-base">Start MRV Analysis</CardTitle>
                  <CardDescription>
                    {hasBoundary ? 'Trigger the full satellite analysis pipeline' : 'No GIS boundary found. Contributor must submit a polygon first.'}
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            {hasBoundary && <CardContent><MRVWorkflow project={project} /></CardContent>}
          </Card>
        )}

        {/* ── Live Progress ── */}
        {mrvIsRunning && <MRVLiveProgress projectId={projectId} />}

        {/* ── Ecological Intelligence KPIs ── */}
        {pkgLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            {[0,1,2,3,4,5,6].map((i) => <CardSkeleton key={i} />)}
          </div>
        ) : effectiveRunId ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            <EcoKpiCard
              label="Ecosystem Health"
              value={ecoKpis.ecosystemHealth != null ? ecoKpis.ecosystemHealth : '—'}
              unit="/100"
              subtitle={ecoKpis.ecosystemHealth != null ? (ecoKpis.ecosystemHealth >= 70 ? 'Good' : ecoKpis.ecosystemHealth >= 50 ? 'Moderate' : 'At Risk') : 'No data'}
              accentColor={ecoKpis.ecosystemHealth != null ? (ecoKpis.ecosystemHealth >= 70 ? 'bg-emerald-500' : ecoKpis.ecosystemHealth >= 50 ? 'bg-amber-400' : 'bg-red-500') : 'bg-muted'}
              icon={Activity}
              iconBg="bg-emerald-100 dark:bg-emerald-900/30"
              iconColor="text-emerald-600 dark:text-emerald-400"
            />
            <EcoKpiCard
              label="Ecological Risk"
              value={ecoKpis.risk != null ? Number(ecoKpis.risk.toFixed(1)) : '—'}
              unit="/100"
              subtitle={ecoKpis.risk != null ? (ecoKpis.risk <= 30 ? 'Low' : ecoKpis.risk <= 60 ? 'Moderate' : 'High') : 'No data'}
              accentColor={ecoKpis.risk != null ? (ecoKpis.risk <= 30 ? 'bg-emerald-500' : ecoKpis.risk <= 60 ? 'bg-amber-400' : 'bg-red-500') : 'bg-muted'}
              icon={AlertTriangle}
              iconBg="bg-red-100 dark:bg-red-900/30"
              iconColor="text-red-600 dark:text-red-400"
            />
            <EcoKpiCard
              label="Restoration Potential"
              value={ecoKpis.restoration != null ? Number(ecoKpis.restoration.toFixed(1)) : '—'}
              unit="/100"
              subtitle={ecoKpis.restoration != null ? humanize(restoration?.priority_level ?? (ecoKpis.restoration >= 70 ? 'high' : ecoKpis.restoration >= 40 ? 'moderate' : 'low')) : 'No data'}
              accentColor={ecoKpis.restoration != null ? (ecoKpis.restoration >= 70 ? 'bg-green-500' : ecoKpis.restoration >= 40 ? 'bg-amber-400' : 'bg-slate-400') : 'bg-muted'}
              icon={CheckCircle2}
              iconBg="bg-green-100 dark:bg-green-900/30"
              iconColor="text-green-600 dark:text-green-400"
            />
            <EcoKpiCard
              label="Vegetation Health"
              value={ecoKpis.ndvi != null ? ecoKpis.ndvi.toFixed(3) : '—'}
              subtitle={ecoKpis.ndvi != null ? (ecoKpis.ndvi >= 0.5 ? 'Dense canopy' : ecoKpis.ndvi >= 0.3 ? 'Moderate' : 'Sparse') : 'No data'}
              trend={ecoKpis.ndviTrend as any}
              trendLabel={ecoKpis.ndviPct ?? (ecoKpis.ndviTrend && temporalCompareLabel ? temporalCompareLabel : undefined)}
              accentColor={ecoKpis.ndvi != null ? (ecoKpis.ndvi >= 0.5 ? 'bg-emerald-500' : ecoKpis.ndvi >= 0.3 ? 'bg-lime-400' : 'bg-amber-400') : 'bg-muted'}
              icon={Leaf}
              iconBg="bg-emerald-100 dark:bg-emerald-900/30"
              iconColor="text-emerald-600 dark:text-emerald-400"
            />
            <EcoKpiCard
              label="Water Availability"
              value={ecoKpis.ndwi != null ? ecoKpis.ndwi.toFixed(3) : '—'}
              subtitle={ecoKpis.ndwi != null ? (ecoKpis.ndwi > 0 ? 'Adequate moisture' : ecoKpis.ndwi > -0.2 ? 'Low moisture' : 'Dry stress') : 'No data'}
              accentColor={ecoKpis.ndwi != null ? (ecoKpis.ndwi > 0 ? 'bg-cyan-500' : ecoKpis.ndwi > -0.2 ? 'bg-amber-400' : 'bg-red-500') : 'bg-muted'}
              icon={Droplets}
              iconBg="bg-cyan-100 dark:bg-cyan-900/30"
              iconColor="text-cyan-600 dark:text-cyan-400"
            />
            <EcoKpiCard
              label="Surface Temperature"
              value={ecoKpis.lst != null ? Number(ecoKpis.lst.toFixed(1)) : '—'}
              unit=" °C"
              subtitle={ecoKpis.lst != null ? (ecoKpis.lst > 40 ? 'Thermal stress' : ecoKpis.lst > 30 ? 'Elevated' : 'Normal') : 'No data'}
              accentColor={ecoKpis.lst != null ? (ecoKpis.lst > 40 ? 'bg-red-500' : ecoKpis.lst > 30 ? 'bg-orange-400' : 'bg-blue-400') : 'bg-muted'}
              icon={Flame}
              iconBg="bg-orange-100 dark:bg-orange-900/30"
              iconColor="text-orange-600 dark:text-orange-400"
            />
            <EcoKpiCard
              label="Monitoring Confidence"
              value={ecoKpis.confidence != null ? ecoKpis.confidence : '—'}
              unit="%"
              subtitle={ecoKpis.confidence != null ? (ecoKpis.confidence >= 80 ? 'High quality' : ecoKpis.confidence >= 60 ? 'Acceptable' : 'Needs review') : 'No data'}
              accentColor={ecoKpis.confidence != null ? (ecoKpis.confidence >= 80 ? 'bg-emerald-500' : ecoKpis.confidence >= 60 ? 'bg-amber-400' : 'bg-red-500') : 'bg-muted'}
              icon={ShieldCheck}
              iconBg="bg-slate-100 dark:bg-slate-800"
              iconColor="text-slate-600 dark:text-slate-400"
            />
          </div>
        ) : summaryLoading ? (
          <div className="flex items-center gap-2 text-muted-foreground text-sm py-4">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading ecological intelligence…
          </div>
        ) : null}

        {/* ── Main Intelligence Tabs ── */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <div className="overflow-x-auto">
            <TabsList className="bg-muted/50 p-1 w-max">
              <TabsTrigger value="overview" id="tab-overview" className="data-[state=active]:bg-background">
                <Activity className="w-4 h-4 mr-2" /> Overview
              </TabsTrigger>
              <TabsTrigger value="gis" id="tab-gis" className="data-[state=active]:bg-background">
                <MapIcon className="w-4 h-4 mr-2" /> Satellite Evidence
              </TabsTrigger>
              <TabsTrigger value="analysis" id="tab-analysis" className="data-[state=active]:bg-background">
                <Layers className="w-4 h-4 mr-2" /> Trend Analysis
              </TabsTrigger>
              <TabsTrigger value="changes" id="tab-changes" className="data-[state=active]:bg-background">
                <GitCompare className="w-4 h-4 mr-2" /> Changes
              </TabsTrigger>
              <TabsTrigger value="timeline" id="tab-timeline" className="data-[state=active]:bg-background">
                <Clock className="w-4 h-4 mr-2" /> History
              </TabsTrigger>
              <TabsTrigger value="reports" id="tab-reports" className="data-[state=active]:bg-background">
                <BarChart3 className="w-4 h-4 mr-2" /> Reports
              </TabsTrigger>
              <TabsTrigger value="observations" id="tab-observations" className="data-[state=active]:bg-background">
                <BellRing className="w-4 h-4 mr-2" /> Observations
              </TabsTrigger>
              <TabsTrigger value="validation" id="tab-validation" className="data-[state=active]:bg-background">
                <ShieldCheck className="w-4 h-4 mr-2" /> Validation
              </TabsTrigger>
              <TabsTrigger value="insights" id="tab-insights" className="data-[state=active]:bg-background">
                <Sparkles className="w-4 h-4 mr-2" /> AI Insights
              </TabsTrigger>
              <TabsTrigger value="review" id="tab-review" className="data-[state=active]:bg-background">
                <MessageSquare className="w-4 h-4 mr-2" /> Review &amp; Discussion
              </TabsTrigger>
            </TabsList>
          </div>

          {/* ── Overview Tab ── */}
          <TabsContent value="overview" className="space-y-6">
            {/* Ecological Summary Banner */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* Health + key scores */}
              <Card className="lg:col-span-2 bg-gradient-to-br from-emerald-50/50 to-cyan-50/30 dark:from-emerald-950/20 dark:to-cyan-950/10 border-emerald-200/50 dark:border-emerald-800/30">
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="text-lg">Ecological Health Summary</CardTitle>
                      <CardDescription>{humanize((project as any)?.ecosystemType ?? 'Ecosystem')} · {(project as any)?.location ?? '—'}</CardDescription>
                    </div>
                    <div className="text-right">
                      <div className="text-4xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                        {ecosystemHealth ?? '—'}
                      </div>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Health Score</p>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
                    {[
                      { label: 'NDVI', value: fmt(metrics?.vegetation?.ndvi_mean), color: 'text-emerald-600 dark:text-emerald-400' },
                      { label: 'Ecological Risk', value: metrics?.risk?.overall_risk_score != null ? `${Number(metrics.risk.overall_risk_score).toFixed(1)}/100` : '—', color: 'text-red-600 dark:text-red-400' },
                      { label: 'Restoration Score', value: metrics?.restoration?.suitability_score != null ? `${Number(metrics.restoration.suitability_score).toFixed(1)}/100` : '—', color: 'text-green-600 dark:text-green-400' },
                      { label: 'LST Mean', value: metrics?.thermal?.lst_mean != null ? `${Number(metrics.thermal.lst_mean).toFixed(1)} °C` : '—', color: 'text-orange-600 dark:text-orange-400' },
                    ].map(({ label, value, color }) => (
                      <div key={label} className="rounded-lg bg-background/70 border p-3">
                        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
                        <p className={`text-lg font-bold tabular-nums mt-0.5 ${color}`}>{value}</p>
                      </div>
                    ))}
                  </div>
                  {/* Trend indicator strip */}
                  {trendDir && (
                    <div className={`rounded-lg px-3 py-2 text-sm flex items-center gap-2 ${
                      trendDir === 'improving' ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                      : trendDir === 'declining' ? 'bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                      : 'bg-muted text-muted-foreground'
                    }`}>
                      {trendDir === 'improving' ? <TrendingUp className="w-4 h-4 shrink-0" /> : trendDir === 'declining' ? <TrendingDown className="w-4 h-4 shrink-0" /> : <Minus className="w-4 h-4 shrink-0" />}
                      <span className="font-medium">
                        {trendDir === 'improving' ? 'Positive ecological trajectory — vegetation cover improving over monitored period.' :
                         trendDir === 'declining' ? 'Declining trajectory — vegetation loss detected. Restoration intervention recommended.' :
                         'Stable trajectory — no significant directional change detected.'}
                        {trendStrength != null && ` (slope: ${Number(trendStrength).toFixed(4)} NDVI/yr)`}
                      </span>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Monitoring status */}
              <div className="space-y-3">
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm">Monitoring Status</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {[
                      ['MRV Status', <Badge key="m" className={badgeClass(mrvStatus.toLowerCase())}>{humanize(mrvStatus)}</Badge>],
                      ['Completed Cycles', <span key="c" className="font-semibold">{completedCycles}</span>],
                      ['Next Due', <span key="n" className="text-sm font-medium">{fmtDate((project as any)?.nextMonitoringDue)}</span>],
                      ['Frequency', <span key="f" className="text-sm">{humanize(project?.monitoringFrequency ?? 'monthly')}</span>],
                    ].map(([label, el]) => (
                      <div key={String(label)} className="flex items-center justify-between py-1 border-b last:border-0">
                        <span className="text-xs text-muted-foreground">{label}</span>
                        {el}
                      </div>
                    ))}
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm">Evidence Package</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {[
                      ['Validation', <Badge key="v" className={badgeClass(validation?.status)}>{humanize(validation?.status ?? 'pending')}</Badge>],
                      ['Score', <span key="s" className="font-semibold">{validation?.score != null ? `${validation.score}/100` : '—'}</span>],
                      ['Review', <Badge key="rv" className={badgeClass(reportReview?.review?.status)}>{humanize(reportReview?.review?.status ?? 'not started')}</Badge>],
                      ['Release', <Badge key="rel" className={badgeClass(releasesHistory?.latest?.status ?? 'none')}>{humanize(releasesHistory?.latest?.status ?? 'none')}</Badge>],
                      ['Generated', <span key="g" className="text-xs">{fmtDate(manifest?.created_at)}</span>],
                    ].map(([label, el]) => (
                      <div key={String(label)} className="flex items-center justify-between py-1 border-b last:border-0">
                        <span className="text-xs text-muted-foreground">{label}</span>
                        {el}
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </div>
            </div>

            {/* Latest Critical Findings */}
            {sortedObservations.filter((o: any) => o.severity === 'critical' || o.severity === 'high').length > 0 && (
              <Card className="border-red-200/50 dark:border-red-800/30">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    Priority Ecological Findings
                  </CardTitle>
                  <CardDescription>Critical and high severity observations from latest evidence package</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {sortedObservations.filter((o: any) => o.severity === 'critical' || o.severity === 'high').slice(0, 4).map((obs: any) => (
                      <div key={obs.id} className={`rounded-xl border p-3 ${obs.severity === 'critical' ? 'border-red-300 dark:border-red-800 bg-red-50/40 dark:bg-red-950/10' : 'border-orange-200 dark:border-orange-800 bg-orange-50/30 dark:bg-orange-950/10'}`}>
                        <div className="flex items-center gap-2 mb-1.5">
                          <Badge className={badgeClass(obs.severity)}>{humanize(obs.severity)}</Badge>
                          <Badge className="bg-muted text-muted-foreground text-[10px]">{humanize(obs.category)}</Badge>
                        </div>
                        <p className="text-sm font-semibold leading-tight">{humanize(obs.finding)}</p>
                        <p className="text-xs text-muted-foreground mt-1">{humanize(obs.recommendation)}</p>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Risk Drivers + Restoration Summary */}
            {(metrics?.risk || metrics?.restoration) && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Risk Drivers Breakdown */}
                {metrics?.risk && (
                  <Card>
                    <CardHeader className="pb-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <CardTitle className="text-sm">Ecological Risk Drivers</CardTitle>
                          <CardDescription className="text-xs">Component breakdown of overall risk score</CardDescription>
                        </div>
                        <div className="text-right">
                          <p className={`text-2xl font-bold tabular-nums ${metrics.risk.overall_risk_score <= 30 ? 'text-emerald-600 dark:text-emerald-400' : metrics.risk.overall_risk_score <= 60 ? 'text-amber-600 dark:text-amber-400' : 'text-red-600 dark:text-red-400'}`}>
                            {Number(metrics.risk.overall_risk_score).toFixed(0)}
                          </p>
                          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Risk Score</p>
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-2.5">
                      {([
                        { label: 'Vegetation Risk', value: metrics.risk.vegetation_risk, color: 'bg-emerald-500' },
                        { label: 'Moisture Risk', value: metrics.risk.moisture_risk, color: 'bg-cyan-500' },
                        { label: 'Thermal Risk', value: metrics.risk.thermal_risk, color: 'bg-orange-500' },
                        { label: 'Hydrology Risk', value: (metrics.risk as any).hydrology_risk, color: 'bg-blue-500' },
                        { label: 'Historical Trend Risk', value: (metrics.risk as any).trend_risk, color: 'bg-indigo-500' },
                      ] as Array<{ label: string; value: any; color: string }>).filter(d => d.value != null).map(({ label, value, color }) => (
                        <div key={label}>
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-xs text-muted-foreground">{label}</span>
                            <span className={`text-xs font-semibold tabular-nums ${Number(value) <= 30 ? 'text-emerald-600 dark:text-emerald-400' : Number(value) <= 60 ? 'text-amber-600 dark:text-amber-400' : 'text-red-600 dark:text-red-400'}`}>{Number(value).toFixed(1)}</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                            <div className={`h-full rounded-full ${color} opacity-70`} style={{ width: `${Math.min(Number(value), 100)}%` }} />
                          </div>
                        </div>
                      ))}
                      <div className="pt-2 border-t text-xs text-muted-foreground flex items-center justify-between">
                        <span>Urgency: <span className="font-semibold">{humanize(metrics.risk.intervention_urgency ?? '—')}</span></span>
                        <span>Confidence: <span className="font-semibold">{fmt(metrics.risk.confidence_score)}/100</span></span>
                      </div>
                    </CardContent>
                  </Card>
                )}

                {/* Restoration Component Breakdown */}
                {metrics?.restoration && (
                  <Card>
                    <CardHeader className="pb-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <CardTitle className="text-sm">Restoration Indicators</CardTitle>
                          <CardDescription className="text-xs">Condition scores driving restoration suitability</CardDescription>
                        </div>
                        <div className="text-right">
                          <p className={`text-2xl font-bold tabular-nums ${metrics.restoration.suitability_score >= 70 ? 'text-emerald-600 dark:text-emerald-400' : metrics.restoration.suitability_score >= 40 ? 'text-amber-600 dark:text-amber-400' : 'text-red-600 dark:text-red-400'}`}>
                            {Number(metrics.restoration.suitability_score).toFixed(0)}
                          </p>
                          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Suitability</p>
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-2.5">
                      {([
                        { label: 'Vegetation Condition', value: metrics.restoration.vegetation_condition, color: 'bg-emerald-500' },
                        { label: 'Moisture Condition', value: metrics.restoration.moisture_condition, color: 'bg-cyan-500' },
                        { label: 'Soil Condition', value: (metrics.restoration as any).soil_condition, color: 'bg-amber-500' },
                        { label: 'Slope Condition', value: metrics.restoration.slope_condition, color: 'bg-slate-500' },
                      ] as Array<{ label: string; value: any; color: string }>).filter(d => d.value != null).map(({ label, value, color }) => (
                        <div key={label}>
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-xs text-muted-foreground">{label}</span>
                            <span className={`text-xs font-semibold tabular-nums ${Number(value) >= 70 ? 'text-emerald-600 dark:text-emerald-400' : Number(value) >= 40 ? 'text-amber-600 dark:text-amber-400' : 'text-red-600 dark:text-red-400'}`}>{Number(value).toFixed(1)}</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                            <div className={`h-full rounded-full ${color} opacity-70`} style={{ width: `${Math.min(Number(value), 100)}%` }} />
                          </div>
                        </div>
                      ))}
                      <div className="pt-2 border-t text-xs text-muted-foreground flex items-center justify-between">
                        <span>Priority: <span className="font-semibold">{humanize(metrics.restoration.priority_level ?? '—')}</span></span>
                        <span>Score: <span className="font-semibold">{Number(metrics.restoration.suitability_score).toFixed(1)}/100</span></span>
                      </div>
                    </CardContent>
                  </Card>
                )}
              </div>
            )}

            {/* Project & Site Details */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Project Details</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      ['Project Name', project.name],
                      ['Organisation', (project as any).organizationName ?? (project as any).userName ?? 'Registered contributor'],
                      ['Location', project.location],
                      ['Ecosystem Type', humanize((project as any).ecosystemType ?? '—')],
                      ['Site Area (ha)', fmt(project.areaHectares ?? project.area ?? metrics?.boundary?.area_ha)],
                      ['Submission Date', fmtDate(project.submittedAt)],
                      ['Baseline Completion', fmtDate((project as any).baselineCompletedAt)],
                      ['Current Status', humanize(project.status)],
                    ].map(([label, value]) => (
                      <div key={label} className="rounded-lg border bg-muted/10 p-2.5">
                        <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
                        <p className="font-medium text-sm mt-0.5 truncate">{fmt(value)}</p>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>

              {/* Review Actions */}
              {effectiveRunId && (
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm">Report Review Workflow</CardTitle>
                    <CardDescription>Manage report lifecycle for the current monitoring cycle</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ReviewActions
                      projectId={projectId}
                      runId={effectiveRunId}
                      review={reportReview?.review ?? null}
                      onSuccess={() => {
                        queryClient.invalidateQueries({ queryKey: ['report-review', projectId, effectiveRunId] });
                        queryClient.invalidateQueries({ queryKey: ['evidence-run-history-details', projectId] });
                      }}
                    />
                  </CardContent>
                </Card>
              )}
            </div>
          </TabsContent>

          {/* ── GIS & Evidence Tab ── */}
          <TabsContent value="gis" className="space-y-6">
            {effectiveRunId ? (
              <>
                <div className="flex items-center gap-3">
                  <div className="h-px flex-1 bg-border" />
                  <span className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground px-2">
                    Satellite Evidence — {fmtDate(evidenceRuns?.runs?.[0]?.completedAt ?? evidenceRuns?.runs?.[0]?.startedAt)}
                  </span>
                  <div className="h-px flex-1 bg-border" />
                </div>
                {REPORT_SECTIONS.map((section, idx) => {
                  const data = sectionData[section.id];
                  if (!data) return null;
                  return (
                    <HubEvidenceSection
                      key={section.id}
                      section={section}
                      runId={effectiveRunId}
                      projectId={projectId!}
                      sectionMetrics={data.sectionMetrics.filter(m => m.value !== '—')}
                      observations={data.observations}
                      interpretation={data.interpretation}
                      failedImgs={failedAssets}
                      onImgError={(f) => setFailedAssets((prev) => new Set(prev).add(f))}
                      flip={idx % 2 === 1}
                      generatedAt={manifest?.created_at}
                      datasetSource={SECTION_DATASET[section.id]}
                      workflowOrigin={SECTION_WORKFLOW[section.id]}
                    />
                  );
                })}
              </>
            ) : (
              <div className="py-16 text-center text-muted-foreground border border-dashed rounded-xl">
                <Satellite className="w-10 h-10 mx-auto mb-3 opacity-30" />
                <p className="text-sm font-medium">No satellite evidence available yet</p>
                <p className="text-xs mt-1 max-w-sm mx-auto">Trigger a monitoring analysis from the Overview tab to generate satellite imagery, vegetation maps, and ecological evidence for this project.</p>
              </div>
            )}
          </TabsContent>

          {/* ── Trend Analysis Tab ── */}
          <TabsContent value="analysis" className="space-y-6">
            {/* NDVI Trend */}
            <Card>
              <CardHeader>
                <CardTitle>Vegetation Trend — Annual NDVI</CardTitle>
                <CardDescription>Historical NDVI trajectory from Sentinel-2 annual composites{temporalCompareLabel ? ` · ${temporalCompareLabel}` : ''}</CardDescription>
              </CardHeader>
              <CardContent>
                {historical?.yearly_metrics?.length ? (
                  <div className="h-[280px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={historical.yearly_metrics}>
                        <defs>
                          <linearGradient id="ndviGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#059669" stopOpacity={0.3} />
                            <stop offset="95%" stopColor="#059669" stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="year" tick={{ fontSize: 11 }} />
                        <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11 }} />
                        <Tooltip formatter={(v: any) => [Number(v).toFixed(4), 'NDVI']} />
                        <Area type="monotone" dataKey="ndvi_mean" stroke="#059669" strokeWidth={2.5} fill="url(#ndviGrad)" dot activeDot={{ r: 5 }} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="py-12 text-center text-muted-foreground border border-dashed rounded-xl text-sm">Historical NDVI data unavailable for this run.</div>
                )}
              </CardContent>
            </Card>

            {/* KPI summary row */}
            {(() => {
              const yearly = historical?.yearly_metrics ?? [];
              const firstNdvi = yearly.length ? yearly[0]?.ndvi_mean : null;
              const lastNdvi = yearly.length ? yearly[yearly.length - 1]?.ndvi_mean : null;
              const recoveryPct = firstNdvi != null && lastNdvi != null && firstNdvi > 0
                ? ((lastNdvi - firstNdvi) / Math.abs(firstNdvi)) * 100 : null;
              const annualRate = historical?.trend_strength != null && yearly.length > 1
                ? Number(historical.trend_strength).toFixed(4) : null;
              return (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  {[
                    {
                      label: 'Trend Direction',
                      value: humanize(historical?.trend_direction ?? summary?.ecosystemTrajectory ?? '—'),
                      color: historical?.trend_direction === 'improving' ? 'text-emerald-600 dark:text-emerald-400' : historical?.trend_direction === 'declining' ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400',
                    },
                    {
                      label: 'Annual Rate (NDVI/yr)',
                      value: annualRate != null ? annualRate : '—',
                      color: historical?.trend_direction === 'improving' ? 'text-emerald-600 dark:text-emerald-400' : historical?.trend_direction === 'declining' ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground',
                    },
                    {
                      label: 'Vegetation Recovery',
                      value: recoveryPct != null ? `${recoveryPct > 0 ? '+' : ''}${recoveryPct.toFixed(1)}%` : '—',
                      color: recoveryPct != null ? (recoveryPct > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400') : 'text-muted-foreground',
                    },
                    {
                      label: 'Ecosystem Health',
                      value: ecosystemHealth != null ? `${ecosystemHealth}/100` : '—',
                      color: ecosystemHealth != null ? (ecosystemHealth >= 70 ? 'text-emerald-600 dark:text-emerald-400' : ecosystemHealth >= 50 ? 'text-amber-600 dark:text-amber-400' : 'text-red-600 dark:text-red-400') : 'text-muted-foreground',
                    },
                  ].map(({ label, value, color }) => (
                    <Card key={label}>
                      <CardHeader className="pb-2">
                        <CardDescription>{label}</CardDescription>
                        <CardTitle className={`text-xl tabular-nums ${color}`}>{fmt(value)}</CardTitle>
                      </CardHeader>
                    </Card>
                  ))}
                </div>
              );
            })()}

            {/* Vegetation cover trend (LULC) */}
            {(metrics?.lulc?.vegetation_pct != null || metrics?.lulc?.water_pct != null) && (
              <Card>
                <CardHeader>
                  <CardTitle>Land Cover Composition</CardTitle>
                  <CardDescription>Current surface cover distribution from Google Dynamic World v1</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    {[
                      { label: 'Vegetation', value: metrics?.lulc?.vegetation_pct, color: 'bg-emerald-500', textColor: 'text-emerald-700 dark:text-emerald-400' },
                      { label: 'Water', value: metrics?.lulc?.water_pct, color: 'bg-cyan-500', textColor: 'text-cyan-700 dark:text-cyan-400' },
                      { label: 'Barren', value: metrics?.lulc?.barren_pct, color: 'bg-amber-500', textColor: 'text-amber-700 dark:text-amber-400' },
                      { label: 'Built-up', value: metrics?.lulc?.builtup_pct, color: 'bg-slate-500', textColor: 'text-slate-700 dark:text-slate-400' },
                    ].filter(({ value }) => value != null).map(({ label, value, color, textColor }) => (
                      <div key={label} className="rounded-xl border p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-muted-foreground">{label}</span>
                          <span className={`text-base font-bold tabular-nums ${textColor}`}>{Number(value).toFixed(1)}%</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                          <div className={`h-full ${color} rounded-full`} style={{ width: `${Math.min(Number(value), 100)}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Thermal profile */}
            {metrics?.thermal?.lst_mean != null && (
              <Card>
                <CardHeader>
                  <CardTitle>Thermal Profile</CardTitle>
                  <CardDescription>Land surface temperature from Landsat 8/9 thermal band (ST_B10)</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
                    {[
                      { label: 'LST Mean (°C)', value: fmt(metrics.thermal.lst_mean) },
                      { label: 'LST Min (°C)', value: fmt(metrics.thermal.lst_min) },
                      { label: 'LST Max (°C)', value: fmt(metrics.thermal.lst_max) },
                      { label: 'Std Dev', value: fmt(metrics.thermal.lst_std) },
                    ].map(({ label, value }) => (
                      <div key={label} className="rounded-lg border bg-muted/10 p-3">
                        <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">{label}</p>
                        <p className="font-semibold tabular-nums text-orange-600 dark:text-orange-400">{value}</p>
                      </div>
                    ))}
                  </div>
                  {(() => {
                    const lstSeries = historical?.yearly_metrics?.filter((y: any) => y.lst_mean != null);
                    return lstSeries?.length ? (
                      <div className="h-[220px]">
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart data={lstSeries}>
                            <CartesianGrid strokeDasharray="3 3" />
                            <XAxis dataKey="year" tick={{ fontSize: 11 }} />
                            <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11 }} unit="°C" />
                            <Tooltip formatter={(v: any) => [`${Number(v).toFixed(2)} °C`, 'LST Mean']} />
                            <Line type="monotone" dataKey="lst_mean" stroke="#ea580c" strokeWidth={2.5} dot activeDot={{ r: 5 }} />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                    ) : null;
                  })()}
                  {sortedObservations.filter((o: any) => o.category === 'thermal').length > 0 && (
                    <div className="mt-4 space-y-2 border-t pt-3">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Thermal Findings</p>
                      {sortedObservations.filter((o: any) => o.category === 'thermal').slice(0, 2).map((o: any) => (
                        <div key={o.id} className="rounded-lg border p-3">
                          <Badge className={badgeClass(o.severity)}>{humanize(o.severity)}</Badge>
                          <p className="font-medium mt-2 text-sm">{humanize(o.finding)}</p>
                          <p className="text-sm text-muted-foreground mt-1">{humanize(o.recommendation)}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Multi-Index Vegetation Comparison */}
            {(metrics?.vegetation?.evi_mean != null || metrics?.vegetation?.savi_mean != null || metrics?.vegetation?.nbr_mean != null) && (
              <Card>
                <CardHeader>
                  <CardTitle>Vegetation Index Profile</CardTitle>
                  <CardDescription>Multi-index spectral indicators from Sentinel-2 — current monitoring period</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    {([
                      { label: 'NDVI', value: metrics?.vegetation?.ndvi_mean, desc: 'Vegetation density', color: 'text-emerald-600 dark:text-emerald-400', barColor: 'bg-emerald-500', domain: [-1, 1] },
                      { label: 'EVI', value: metrics?.vegetation?.evi_mean, desc: 'Enhanced vegetation', color: 'text-green-600 dark:text-green-400', barColor: 'bg-green-500', domain: [-1, 1] },
                      { label: 'SAVI', value: metrics?.vegetation?.savi_mean, desc: 'Soil-adjusted veg', color: 'text-lime-600 dark:text-lime-400', barColor: 'bg-lime-500', domain: [-1, 1] },
                      { label: 'NDWI', value: metrics?.vegetation?.ndwi_mean, desc: 'Water content', color: 'text-cyan-600 dark:text-cyan-400', barColor: 'bg-cyan-500', domain: [-1, 1] },
                      { label: 'NDMI', value: metrics?.vegetation?.ndmi_mean, desc: 'Moisture index', color: 'text-sky-600 dark:text-sky-400', barColor: 'bg-sky-500', domain: [-1, 1] },
                      { label: 'NBR', value: metrics?.vegetation?.nbr_mean, desc: 'Burn ratio', color: 'text-orange-600 dark:text-orange-400', barColor: 'bg-orange-400', domain: [-1, 1] },
                      { label: 'BSI', value: metrics?.vegetation?.bsi_mean, desc: 'Bare soil index', color: 'text-amber-600 dark:text-amber-400', barColor: 'bg-amber-400', domain: [-1, 1] },
                    ] as Array<{ label: string; value: any; desc: string; color: string; barColor: string; domain: [number, number] }>)
                      .filter(d => d.value != null)
                      .map(({ label, value, desc, color, barColor, domain }) => {
                        const pct = Math.max(0, Math.min(100, ((Number(value) - domain[0]) / (domain[1] - domain[0])) * 100));
                        return (
                          <div key={label} className="rounded-xl border p-3 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-medium text-muted-foreground">{label}</span>
                              <span className={`text-base font-bold tabular-nums ${color}`}>{Number(value).toFixed(3)}</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                              <div className={`h-full ${barColor} rounded-full`} style={{ width: `${pct}%` }} />
                            </div>
                            <p className="text-[10px] text-muted-foreground">{desc}</p>
                          </div>
                        );
                      })}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Risk Profile */}
            {metrics?.risk && (
              <Card>
                <CardHeader>
                  <CardTitle>Ecological Risk Profile</CardTitle>
                  <CardDescription>Component risk scores — overall: {Number(metrics.risk.overall_risk_score).toFixed(1)}/100 · urgency: {humanize(metrics.risk.intervention_urgency ?? '—')}</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-4">
                    {([
                      { label: 'Vegetation Risk', value: metrics.risk.vegetation_risk, good: false },
                      { label: 'Moisture Risk', value: metrics.risk.moisture_risk, good: false },
                      { label: 'Thermal Risk', value: metrics.risk.thermal_risk, good: false },
                      { label: 'Hydrology Risk', value: (metrics.risk as any).hydrology_risk, good: false },
                      { label: 'Trend Risk', value: (metrics.risk as any).trend_risk, good: false },
                      { label: 'Confidence', value: metrics.risk.confidence_score, good: true },
                    ] as Array<{ label: string; value: any; good: boolean }>)
                      .filter(d => d.value != null)
                      .map(({ label, value, good }) => {
                        const n = Number(value);
                        const isRisk = !good;
                        const colorClass = isRisk
                          ? (n <= 30 ? 'text-emerald-600 dark:text-emerald-400' : n <= 60 ? 'text-amber-600 dark:text-amber-400' : 'text-red-600 dark:text-red-400')
                          : (n >= 70 ? 'text-emerald-600 dark:text-emerald-400' : n >= 40 ? 'text-amber-600 dark:text-amber-400' : 'text-red-600 dark:text-red-400');
                        const barColor = isRisk
                          ? (n <= 30 ? 'bg-emerald-500' : n <= 60 ? 'bg-amber-400' : 'bg-red-500')
                          : (n >= 70 ? 'bg-emerald-500' : n >= 40 ? 'bg-amber-400' : 'bg-red-500');
                        return (
                          <div key={label} className="rounded-xl border p-3 space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] text-muted-foreground">{label}</span>
                              <span className={`text-sm font-bold tabular-nums ${colorClass}`}>{n.toFixed(1)}</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                              <div className={`h-full ${barColor} rounded-full`} style={{ width: `${Math.min(n, 100)}%` }} />
                            </div>
                          </div>
                        );
                      })}
                  </div>
                  <div className="rounded-lg border p-3 grid grid-cols-3 gap-2 text-center text-xs">
                    <div>
                      <p className="text-muted-foreground">Restoration Priority</p>
                      <p className="font-semibold mt-0.5">{humanize(metrics.risk.restoration_priority ?? '—')}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Monitoring Priority</p>
                      <p className="font-semibold mt-0.5">{humanize(metrics.risk.monitoring_priority ?? '—')}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Intervention</p>
                      <p className="font-semibold mt-0.5">{humanize(metrics.risk.intervention_urgency ?? '—')}</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Restoration Suitability Detail */}
            {metrics?.restoration && (
              <Card>
                <CardHeader>
                  <CardTitle>Restoration Suitability Breakdown</CardTitle>
                  <CardDescription>Score: {Number(metrics.restoration.suitability_score).toFixed(1)}/100 · Priority: {humanize(metrics.restoration.priority_level ?? '—')}</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    {([
                      { label: 'Vegetation Condition', value: metrics.restoration.vegetation_condition, icon: '🌿' },
                      { label: 'Moisture Condition', value: metrics.restoration.moisture_condition, icon: '💧' },
                      { label: 'Soil Condition', value: (metrics.restoration as any).soil_condition, icon: '🌱' },
                      { label: 'Slope Condition', value: metrics.restoration.slope_condition, icon: '⛰️' },
                    ] as Array<{ label: string; value: any; icon: string }>)
                      .filter(d => d.value != null)
                      .map(({ label, value, icon }) => {
                        const n = Number(value);
                        const colorClass = n >= 70 ? 'text-emerald-600 dark:text-emerald-400' : n >= 40 ? 'text-amber-600 dark:text-amber-400' : 'text-red-600 dark:text-red-400';
                        const barColor = n >= 70 ? 'bg-emerald-500' : n >= 40 ? 'bg-amber-400' : 'bg-red-500';
                        return (
                          <div key={label} className="rounded-xl border p-3 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs text-muted-foreground">{label}</span>
                              <span className={`text-lg font-bold tabular-nums ${colorClass}`}>{n.toFixed(1)}</span>
                            </div>
                            <div className="h-2 rounded-full bg-muted overflow-hidden">
                              <div className={`h-full ${barColor} rounded-full`} style={{ width: `${Math.min(n, 100)}%` }} />
                            </div>
                            <p className="text-[10px] text-muted-foreground">{icon} out of 100</p>
                          </div>
                        );
                      })}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Historical Observations */}
            <Card>
              <CardHeader>
                <CardTitle>Historical Observations</CardTitle>
                <CardDescription>Structured findings tied to historical change trajectory</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {(() => {
                  const obs = sortedObservations.filter((o: any) => o.category === 'historical_change');
                  return obs.length ? obs.map((o: any) => (
                    <div key={o.id} className="rounded-lg border p-3">
                      <Badge className={badgeClass(o.severity)}>{humanize(o.severity)}</Badge>
                      <p className="font-medium mt-2 text-sm">{humanize(o.finding)}</p>
                      <p className="text-sm text-muted-foreground mt-1">{humanize(o.recommendation)}</p>
                    </div>
                  )) : <p className="text-sm text-muted-foreground">No historical observations generated for this package.</p>;
                })()}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ── Change Detection Tab ── */}
          <TabsContent value="changes" className="space-y-6">
            {/* Temporal comparison header */}
            <Card className="border-primary/20 bg-primary/5 dark:bg-primary/10">
              <CardContent className="py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <GitCompare className="w-4 h-4 text-muted-foreground" />
                  <span className="text-sm font-semibold">
                    {temporalCompareLabel
                      ? `Ecological Change: Current ${temporalCompareLabel}`
                      : temporalMode === 'none'
                      ? 'No comparison period selected — use the Compare selector above'
                      : 'No historical data available for the selected comparison period'}
                  </span>
                  {temporalMode !== 'none' && !temporalCompareLabel && (
                    <span className="text-xs text-muted-foreground">Run MRV analysis to generate historical yearly metrics.</span>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Before / After KPI comparison — always shown when a run is selected */}
            {effectiveRunId && (
              <Card>
                <CardHeader>
                  <CardTitle>Before / After Comparison</CardTitle>
                  <CardDescription>
                    {temporalCompareLabel
                      ? `Current monitoring period ${temporalCompareLabel} · Indicators with reference data show absolute and percentage change`
                      : 'Current period values shown. Select a comparison period above to enable before/after deltas.'}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Indicator</TableHead>
                        <TableHead className="text-right">Current</TableHead>
                        <TableHead className="text-right">Reference {temporalCompareLabel ?? '—'}</TableHead>
                        <TableHead className="text-right">Δ Change</TableHead>
                        <TableHead className="text-right">% Change</TableHead>
                        <TableHead>Direction</TableHead>
                        <TableHead>Assessment</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {kpiDeltas.map((d) => {
                        const hasRef = d.previous != null;
                        const hasDelta = d.delta != null;
                        return (
                          <TableRow key={d.label}>
                            <TableCell className="font-medium">{d.label}</TableCell>
                            <TableCell className="text-right tabular-nums font-semibold">
                              {d.current != null ? `${d.current.toFixed(3)}${d.unit}` : '—'}
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-muted-foreground">
                              {hasRef ? `${d.previous!.toFixed(3)}${d.unit}` : (
                                <span className="text-xs italic text-muted-foreground/60">
                                  {temporalMode === 'none' ? 'No period' : 'Not in history'}
                                </span>
                              )}
                            </TableCell>
                            <TableCell className={`text-right tabular-nums font-semibold ${hasDelta ? (d.sentiment === 'positive' ? 'text-emerald-600 dark:text-emerald-400' : d.sentiment === 'negative' ? 'text-red-500 dark:text-red-400' : 'text-muted-foreground') : 'text-muted-foreground/50'}`}>
                              {hasDelta ? `${d.delta! > 0 ? '+' : ''}${d.delta!.toFixed(3)}${d.unit}` : '—'}
                            </TableCell>
                            <TableCell className={`text-right tabular-nums text-sm ${hasDelta ? (d.sentiment === 'positive' ? 'text-emerald-600 dark:text-emerald-400' : d.sentiment === 'negative' ? 'text-red-500 dark:text-red-400' : 'text-muted-foreground') : 'text-muted-foreground/50'}`}>
                              {d.deltaPct != null ? `${d.deltaPct > 0 ? '+' : ''}${d.deltaPct.toFixed(1)}%` : '—'}
                            </TableCell>
                            <TableCell>
                              {d.direction === 'up' && <TrendingUp className="w-4 h-4 text-emerald-500" />}
                              {d.direction === 'down' && <TrendingDown className="w-4 h-4 text-red-500" />}
                              {d.direction === 'stable' && <Minus className="w-4 h-4 text-amber-500" />}
                              {d.direction === 'none' && <span className="text-xs text-muted-foreground/40">—</span>}
                            </TableCell>
                            <TableCell>
                              {hasDelta ? (
                                <Badge className={badgeClass(d.sentiment === 'positive' ? 'pass' : d.sentiment === 'negative' ? 'fail' : 'warning')}>
                                  {d.sentiment === 'positive' ? 'Improving' : d.sentiment === 'negative' ? 'Declining' : 'Stable'}
                                </Badge>
                              ) : (
                                <span className="text-[11px] text-muted-foreground/50 italic">No reference</span>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                  {kpiDeltas.every(d => d.delta == null) && temporalMode !== 'none' && (
                    <p className="text-xs text-muted-foreground mt-3 pt-3 border-t">
                      Reference values are derived from historical yearly metrics. Only NDVI is available in the historical record. Risk, Temperature, Vegetation Cover, and Restoration reference values require a second full monitoring cycle.
                    </p>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Change detection summary grid */}
            <Card>
              <CardHeader>
                <CardTitle>Ecological Change Summary</CardTitle>
                <CardDescription>
                  {temporalCompareLabel
                    ? `Multi-indicator change assessment — current ${temporalCompareLabel}`
                    : 'Select a temporal comparison period to enable change detection.'}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ChangeDetectionPanel items={changeSummaries} />
              </CardContent>
            </Card>

            {/* NDVI delta chart — always shown when historical data exists */}
            {historical?.yearly_metrics?.length ? (
              <Card>
                <CardHeader>
                  <CardTitle>NDVI Trajectory & Annual Change</CardTitle>
                  <CardDescription>Year-on-year vegetation index from Sentinel-2 annual composites{temporalCompareLabel ? ` · comparison ${temporalCompareLabel}` : ''}</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="h-[260px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={historical.yearly_metrics}>
                        <defs>
                          <linearGradient id="deltaGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#059669" stopOpacity={0.3} />
                            <stop offset="95%" stopColor="#059669" stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="year" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} domain={['auto', 'auto']} />
                        <Tooltip formatter={(v: any, name: string) => [Number(v).toFixed(4), name === 'ndvi_mean' ? 'NDVI Mean' : 'Annual Δ']} />
                        <Legend formatter={(v) => v === 'ndvi_mean' ? 'NDVI Mean' : 'Annual Δ'} />
                        <Area type="monotone" dataKey="ndvi_mean" name="ndvi_mean" stroke="#059669" strokeWidth={2.5} fill="url(#deltaGrad)" dot={{ r: 3 }} activeDot={{ r: 5 }} />
                        {historical.yearly_metrics.some((y: any) => y.delta != null) && (
                          <Line type="monotone" dataKey="delta" name="delta" stroke="#6366f1" strokeWidth={1.5} dot={false} strokeDasharray="4 2" />
                        )}
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="grid grid-cols-3 gap-3 mt-4 pt-4 border-t text-center">
                    <div>
                      <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Trend Direction</p>
                      <p className={`font-bold text-sm mt-0.5 ${trendDir === 'improving' ? 'text-emerald-600' : trendDir === 'declining' ? 'text-red-600' : 'text-amber-600'}`}>{humanize(trendDir ?? 'Unknown')}</p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Slope (NDVI/yr)</p>
                      <p className="font-bold text-sm mt-0.5">{trendStrength != null ? Number(trendStrength).toFixed(4) : '—'}</p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Years Monitored</p>
                      <p className="font-bold text-sm mt-0.5">{historical.yearly_metrics.length}</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ) : effectiveRunId ? (
              <Card>
                <CardContent className="py-10 text-center text-muted-foreground text-sm">
                  <Activity className="w-8 h-8 mx-auto mb-2 opacity-30" />
                  Historical yearly metrics not available for this run. Trigger a new MRV analysis to generate multi-year NDVI trajectory data.
                </CardContent>
              </Card>
            ) : null}
          </TabsContent>

          {/* ── FEATURE 7: History Tab ── */}
          <TabsContent value="timeline" className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* MRV Run History table */}
              <Card className="lg:col-span-2">
                <CardHeader>
                  <CardTitle>MRV Run History</CardTitle>
                  <CardDescription>Evidence package runs, validation outcomes, and report review state</CardDescription>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Cycle</TableHead>
                        <TableHead>Date</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Validation</TableHead>
                        <TableHead>Evidence Files</TableHead>
                        <TableHead>Report</TableHead>
                        <TableHead>Review State</TableHead>
                        <TableHead>Action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {runDetails.length ? runDetails.map((item: any) => (
                        <TableRow
                          key={item.run.runId}
                          className={item.run.runId === effectiveRunId ? 'bg-primary/5 dark:bg-primary/10' : ''}
                        >
                          <TableCell className="font-mono text-xs">{runShortId(item.run.runId)}</TableCell>
                          <TableCell className="text-sm">{fmtDate(item.run.completedAt ?? item.run.startedAt)}</TableCell>
                          <TableCell><Badge className={badgeClass(item.run.status)}>{humanize(item.run.status)}</Badge></TableCell>
                          <TableCell><Badge className={badgeClass(item.validation?.validation?.status)}>{humanize(item.validation?.validation?.status ?? 'pending')}</Badge></TableCell>
                          <TableCell className="tabular-nums">{item.validation?.validation?.generated_assets?.length ?? 0}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{item.review?.review ? 'draft-report.docx' : '—'}</TableCell>
                          <TableCell><Badge className={badgeClass(item.review?.review?.status)}>{humanize(item.review?.review?.status ?? 'not started')}</Badge></TableCell>
                          <TableCell>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 text-xs"
                              onClick={() => {
                                setSelectedRunId(item.run.runId);
                                setActiveTab('overview');
                              }}
                            >
                              View
                            </Button>
                          </TableCell>
                        </TableRow>
                      )) : (
                        <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground py-8 text-sm">No monitoring cycles found. Trigger a monitoring analysis to generate evidence packages.</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>

              {/* FEATURE 7: Project Timeline */}
              <Card className="lg:col-span-2">
                <CardHeader>
                  <CardTitle>Project Timeline</CardTitle>
                  <CardDescription>Chronological project lifecycle events</CardDescription>
                </CardHeader>
                <CardContent>
                  <ProjectTimeline project={project} evidenceRuns={evidenceRuns} runDetails={runDetails} />
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          {/* ── FEATURE 8: Report Center ── */}
          <TabsContent value="reports" className="space-y-6">
            <ReportCenter
              projectId={projectId}
              runId={effectiveRunId ?? null}
              runDetails={runDetails}
              legacyReports={legacyReports}
              review={reportReview?.review ?? null}
              releases={releasesHistory?.releases ?? []}
              latestRelease={releasesHistory?.latest ?? null}
              auditEvents={auditHistory?.events ?? []}
              releasesMap={releasesMap}
              onReleaseSuccess={() => {
                queryClient.invalidateQueries({ queryKey: ['report-releases', projectId, effectiveRunId] });
                queryClient.invalidateQueries({ queryKey: ['report-audit', projectId, effectiveRunId] });
                queryClient.invalidateQueries({ queryKey: ['evidence-run-history-details', projectId] });
              }}
            />
          </TabsContent>

          {/* ── FEATURE 3: Observation Workbench ── */}
          <TabsContent value="observations" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Observation Workbench</CardTitle>
                <CardDescription>Filter, search, and sort structured ecological observations from evidence package</CardDescription>
              </CardHeader>
              <CardContent>
                <ObservationWorkbench observations={sortedObservations} />
              </CardContent>
            </Card>
          </TabsContent>

          {/* ── FEATURE 5: Validation / Evidence Health ── */}
          <TabsContent value="validation" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Evidence Package Summary</CardTitle>
                <CardDescription>Monitoring confidence, package completeness, and quality diagnostics</CardDescription>
              </CardHeader>
              <CardContent>
                <EvidenceHealthPanel validation={validation} manifest={manifest} runId={effectiveRunId} />
              </CardContent>
            </Card>

            {/* Detailed lists */}
            <Card>
              <CardHeader>
                <CardTitle>Evidence Completeness Detail</CardTitle>
                <CardDescription>Review alerts, issues, missing files, and confirmed evidence files</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {[
                  { title: 'Alerts', values: validation?.warnings ?? [], icon: <AlertTriangle className="w-4 h-4 text-amber-500" /> },
                  { title: 'Issues', values: validation?.errors ?? [], icon: <XCircle className="w-4 h-4 text-red-500" /> },
                  { title: 'Missing Files', values: validation?.missing_assets ?? [], icon: <ZapOff className="w-4 h-4 text-red-400" /> },
                  { title: 'Confirmed Evidence Files', values: validation?.generated_assets ?? [], icon: <CheckCircle2 className="w-4 h-4 text-emerald-500" /> },
                ].map(({ title, values, icon }) => (
                  <div key={title} className="rounded-lg border p-4">
                    <p className="font-semibold mb-3 flex items-center gap-2">{icon}{title} <span className="text-muted-foreground font-normal text-sm">({values.length})</span></p>
                    {values.length ? (
                      <div className="space-y-1.5 max-h-52 overflow-auto">
                        {values.map((v: string) => <div key={v} className="text-xs text-muted-foreground font-mono bg-muted/40 px-2 py-1 rounded">{v}</div>)}
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground">None</p>
                    )}
                  </div>
                ))}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ── AI-1: Grounded Ecological Insights ── */}
          <TabsContent value="insights" className="space-y-6">
            <AiInsightsPanel projectId={projectId} runId={effectiveRunId} />
          </TabsContent>

          {/* ── OPS-2: Review & Discussion ── */}
          <TabsContent value="review" className="space-y-6">
            <div>
              <h2 className="text-lg font-semibold">Review & Discussion</h2>
              <p className="text-sm text-muted-foreground mt-1">
                Use this space to communicate with the verifier team, respond to clarification requests, and track the review progress for this project.
              </p>
            </div>
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
              <div className="xl:col-span-2">
                <Card>
                  <CardContent className="pt-6">
                    <ReviewDiscussion projectId={projectId} deepLink={`/operations/project/${projectId}`} />
                  </CardContent>
                </Card>
              </div>
              <div className="xl:col-span-1">
                <ReviewTimeline projectId={projectId} />
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </div>

    </div>
  );
}
