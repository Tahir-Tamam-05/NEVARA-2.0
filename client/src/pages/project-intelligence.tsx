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
  ZapOff, Zap, CalendarClock, ClipboardList,
  MapPin, Leaf, Droplets, Flame, Wind,
} from 'lucide-react';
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
  ResponsiveContainer, LineChart, Line, CartesianGrid, XAxis, YAxis, Tooltip,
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

function packageAge(createdAt?: string | null): string {
  if (!createdAt) return '—';
  const ms = Date.now() - new Date(createdAt).getTime();
  const days = Math.floor(ms / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return '1 day ago';
  return `${days} days ago`;
}

// ─── KPI Delta Card ──────────────────────────────────────────────────────────

function KpiDeltaCard({ delta }: { delta: KpiDelta }) {
  const noData = delta.current == null;
  const noDelta = delta.delta == null || delta.previous == null;

  const deltaColorClass =
    delta.sentiment === 'positive'
      ? 'text-emerald-600 dark:text-emerald-400'
      : delta.sentiment === 'negative'
      ? 'text-red-500 dark:text-red-400'
      : 'text-amber-500 dark:text-amber-400';

  const sign = delta.delta != null && delta.delta > 0 ? '+' : '';
  const deltaLabel = noDelta
    ? 'No comparison'
    : `${sign}${delta.delta!.toFixed(2)}${delta.unit}${delta.deltaPct != null ? ` (${sign}${delta.deltaPct.toFixed(1)}%)` : ''}`;

  return (
    <Card className="relative overflow-hidden">
      <div
        className={`absolute inset-x-0 top-0 h-0.5 ${
          delta.sentiment === 'positive'
            ? 'bg-emerald-500'
            : delta.sentiment === 'negative'
            ? 'bg-red-500'
            : 'bg-amber-400'
        }`}
      />
      <CardHeader className="pb-2">
        <CardDescription>{delta.label}</CardDescription>
        <CardTitle className="text-2xl tabular-nums">
          {noData ? '—' : `${delta.current!.toFixed(2)}${delta.unit}`}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className={`flex items-center gap-1 text-sm font-medium ${noData ? 'text-muted-foreground' : deltaColorClass}`}>
          {!noDelta && delta.direction === 'up' && <TrendingUp className="w-4 h-4" />}
          {!noDelta && delta.direction === 'down' && <TrendingDown className="w-4 h-4" />}
          {!noDelta && delta.direction === 'stable' && <Minus className="w-4 h-4" />}
          <span className="truncate">{deltaLabel}</span>
        </div>
        {!noDelta && (
          <p className="text-xs text-muted-foreground mt-1">
            Previous: {delta.previous!.toFixed(2)}{delta.unit}
          </p>
        )}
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
    return 'border-amber-200 dark:border-amber-800 bg-amber-50/30 dark:bg-amber-950/10';
  };

  if (!items.length) {
    return (
      <div className="py-10 text-center border border-dashed rounded-xl space-y-2">
        <GitCompare className="w-8 h-8 mx-auto text-muted-foreground/40" />
        <p className="text-sm font-medium text-muted-foreground">No comparison data available</p>
        <p className="text-xs text-muted-foreground max-w-sm mx-auto">
          Change detection compares metrics between two evidence runs. Use the run selector above to choose a baseline run, or trigger a new MRV analysis to generate a second run.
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
                  onLoad={() => console.debug(`[evidence-asset] render:ok ${section.filename} run=${runId}`)}
                  onError={() => {
                    console.warn(`[evidence-asset] render:fail ${section.filename} url=${src}`);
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
        No evidence run available.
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
          <p className="text-xs text-muted-foreground mt-1">Validation score / 100</p>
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
          { label: 'Generated Assets', value: generated, icon: <Package className="w-4 h-4 text-emerald-500" /> },
          { label: 'Missing Assets', value: missing, icon: <ZapOff className="w-4 h-4 text-red-500" /> },
          { label: 'Warnings', value: warnings, icon: <AlertTriangle className="w-4 h-4 text-amber-500" /> },
          { label: 'Errors', value: errors, icon: <XCircle className="w-4 h-4 text-red-500" /> },
          { label: 'Workflows Run', value: workflows, icon: <Zap className="w-4 h-4 text-blue-500" /> },
          { label: 'Evidence Version', value: version, icon: <FileText className="w-4 h-4 text-muted-foreground" /> },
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
      toast({ title: `${label} failed`, description: err.message, variant: 'destructive' });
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
    events.push({
      date: r.completedAt ?? r.startedAt,
      label: `MRV Evidence Run`,
      sub: `${runShortId(r.runId)} · ${humanize(r.status)}`,
      icon: <Satellite className="w-3.5 h-3.5" />,
      color: (r.status === 'complete' || r.status === 'completed') ? 'border-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-600 dark:text-emerald-400' : 'border-amber-400 bg-amber-50 dark:bg-amber-950/30 text-amber-600 dark:text-amber-400',
    });

    if (item.review?.review) {
      const rev = item.review.review;
      const revLabel =
        rev.status === 'published' ? 'Report Published' :
        rev.status === 'approved' ? 'Report Approved' :
        rev.status === 'under_review' ? 'Review Started' :
        rev.status === 'changes_requested' ? 'Changes Requested' : 'Draft Created';
      events.push({
        date: rev.updatedAt ?? rev.createdAt,
        label: revLabel,
        sub: `Run ${runShortId(r.runId)}`,
        icon: <Eye className="w-3.5 h-3.5" />,
        color: rev.status === 'published' ? 'border-violet-400 bg-violet-50 dark:bg-violet-950/30 text-violet-600 dark:text-violet-400' : 'border-muted-foreground/30 bg-muted/30 text-muted-foreground',
      });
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
      toast({ title: 'Release failed', description: err.message, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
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
              <p className="font-semibold text-sm">{latestRelease.releasedBy ? latestRelease.releasedBy.slice(0, 8).toUpperCase() : '—'}</p>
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
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Report</TableHead>
          <TableHead>Run</TableHead>
          <TableHead>Version</TableHead>
          <TableHead>Review</TableHead>
          <TableHead>Validation</TableHead>
          <TableHead>Created</TableHead>
          <TableHead>Approved</TableHead>
          <TableHead>Published</TableHead>
          <TableHead>Released</TableHead>
          <TableHead className="text-right">Download</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {runDetails.map((item) => {
          const rev = item.review?.review;
          const val = item.validation?.validation;
          const runId = item.run.runId;
          const releases = releasesMap[runId] ?? [];
          const latestRel = releases.filter((r: any) => r.isLatest)[0] ?? releases[releases.length - 1] ?? null;
          if (!rev && val?.status !== 'pass') return null;
          return (
            <TableRow key={runId}>
              <TableCell className="font-medium">
                <div className="flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  <span className="text-sm">draft-report.docx</span>
                  {latestRel?.status === 'released' && <Badge className="text-[10px] bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300">Released</Badge>}
                </div>
              </TableCell>
              <TableCell className="font-mono text-xs">{runShortId(runId)}</TableCell>
              <TableCell className="text-sm">{latestRel ? `v${latestRel.reportVersion}` : '—'}</TableCell>
              <TableCell><Badge className={badgeClass(rev?.status)}>{humanize(rev?.status ?? 'none')}</Badge></TableCell>
              <TableCell><Badge className={badgeClass(val?.status)}>{humanize(val?.status ?? 'pending')}</Badge></TableCell>
              <TableCell className="text-xs">{fmtDate(rev?.createdAt)}</TableCell>
              <TableCell className="text-xs">{rev?.reviewedAt && (rev?.status === 'approved' || rev?.status === 'published' || rev?.status === 'released') ? fmtDate(rev.reviewedAt) : '—'}</TableCell>
              <TableCell className="text-xs">{fmtDate(rev?.publishedAt)}</TableCell>
              <TableCell className="text-xs">{fmtDate(latestRel?.releasedAt)}</TableCell>
              <TableCell className="text-right">
                <Button
                  id={`hist-download-${runId}`}
                  size="sm"
                  variant="ghost"
                  className="h-7 text-xs"
                  onClick={() => window.open(`/api/reports/${projectId}/${runId}/download`, '_blank')}
                >
                  <FileDown className="w-3.5 h-3.5" />
                </Button>
              </TableCell>
            </TableRow>
          );
        }).filter(Boolean)}
        {runDetails.filter((item) => item.review?.review || item.validation?.validation?.status === 'pass').length === 0 && (
          <TableRow><TableCell colSpan={10} className="text-center text-muted-foreground py-8 text-sm">No report history. Run MRV analysis and complete the review workflow to build reports.</TableCell></TableRow>
        )}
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
          <CardTitle>Evidence Draft Reports</CardTitle>
          <CardDescription>DOCX evidence reports with validation gating and review workflow</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Report</TableHead>
                <TableHead>Run</TableHead>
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
                            window.open(`/api/reports/${projectId}/${itemRunId}/download`, '_blank');
                          } catch (err: any) {
                            toast({ title: 'Download failed', description: err.message, variant: 'destructive' });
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
                <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground py-8 text-sm">No evidence reports generated yet. Validation must pass before a report can be built.</TableCell></TableRow>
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
              <CardDescription>Release and version governing for run {runShortId(runId)}</CardDescription>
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
                        onClick={() => window.open(`/api/projects/${projectId}/reports/${r.id}/download`, '_blank')}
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
  });

  // ── MRV status ─────────────────────────────────────────────────────────────
  const { data: mrvData } = useQuery({
    queryKey: ['/api/mrv', projectId],
    queryFn: () => intelligenceApi.getMRVStatus(projectId),
    enabled: !!projectId,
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
  });

  // ── Evidence runs ──────────────────────────────────────────────────────────
  const { data: evidenceRuns, isLoading: runsLoading } = useQuery({
    queryKey: ['evidence-runs', projectId],
    queryFn: () => intelligenceApi.getEvidenceRuns(projectId),
    enabled: !!projectId,
    retry: false,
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
    staleTime: 60_000,
  });

  const { data: prevEvidencePackage } = useQuery({
    queryKey: ['evidence-package', projectId, prevRunId],
    queryFn: () => intelligenceApi.getEvidencePackage(projectId, prevRunId!),
    enabled: !!projectId && !!prevRunId && prevRunId !== effectiveRunId,
    retry: false,
    staleTime: 60_000,
  });

  // ── Validation ─────────────────────────────────────────────────────────────
  const { data: evidenceValidation } = useQuery({
    queryKey: ['evidence-validation', projectId, effectiveRunId],
    queryFn: () => intelligenceApi.getEvidenceValidation(projectId, effectiveRunId!),
    enabled: !!projectId && !!effectiveRunId,
    retry: false,
    staleTime: 60_000,
  });

  // ── Review ─────────────────────────────────────────────────────────────────
  const { data: reportReview, refetch: refetchReview } = useQuery({
    queryKey: ['report-review', projectId, effectiveRunId],
    queryFn: () => intelligenceApi.getReportReview(projectId, effectiveRunId!),
    enabled: !!projectId && !!effectiveRunId,
    retry: false,
    staleTime: 15_000,
  });

  // ── Releases ───────────────────────────────────────────────────────────────
  const { data: releasesHistory, refetch: refetchReleases } = useQuery({
    queryKey: ['report-releases', projectId, effectiveRunId],
    queryFn: () => intelligenceApi.getReleases(projectId, effectiveRunId!),
    enabled: !!projectId && !!effectiveRunId,
    retry: false,
    staleTime: 15_000,
  });

  // ── Audit History ──────────────────────────────────────────────────────────
  const { data: auditHistory, refetch: refetchAudit } = useQuery({
    queryKey: ['report-audit', projectId, effectiveRunId],
    queryFn: () => intelligenceApi.getAuditHistory(projectId, effectiveRunId!),
    enabled: !!projectId && !!effectiveRunId,
    retry: false,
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
      toast({ title: 'Failed to start MRV', description: err.message, variant: 'destructive' });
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

  // KPI deltas (current vs prev)
  const kpiDeltas = useMemo(
    () => computeKpiDeltas(evidencePackage, prevEvidencePackage),
    [evidencePackage, prevEvidencePackage],
  );

  // Change summaries
  const changeSummaries = useMemo(
    () => computeChangeSummary(evidencePackage, prevEvidencePackage),
    [evidencePackage, prevEvidencePackage],
  );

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
  function handleRefresh() {
    queryClient.invalidateQueries({ queryKey: ['intelligence-summary', projectId] });
    queryClient.invalidateQueries({ queryKey: ['evidence-runs', projectId] });
    queryClient.invalidateQueries({ queryKey: ['evidence-package', projectId, effectiveRunId] });
    queryClient.invalidateQueries({ queryKey: ['evidence-validation', projectId, effectiveRunId] });
    queryClient.invalidateQueries({ queryKey: ['evidence-assets', projectId, effectiveRunId] });
    queryClient.invalidateQueries({ queryKey: ['report-review', projectId, effectiveRunId] });
    queryClient.invalidateQueries({ queryKey: ['evidence-run-history-details', projectId] });
  }

  const handleDownloadReport = async (type: string) => {
    toast({ title: 'Generating report', description: 'Please wait…' });
    try {
      const res = await intelligenceApi.generateReport(projectId, type);
      if (res?.id) {
        window.open(`/api/projects/${projectId}/reports/${res.id}/download`, '_blank');
      } else {
        window.open(`/api/mrv/report/${projectId}`, '_blank');
      }
    } catch {
      window.open(`/api/mrv/report/${projectId}`, '_blank');
    }
  };

  // ── Guards ─────────────────────────────────────────────────────────────────
  if (!projectId) {
    return (
      <div className="min-h-screen flex items-center justify-center flex-col gap-4">
        <AlertTriangle className="w-12 h-12 text-amber-500" />
        <p className="font-semibold">Route parameter missing</p>
        <Button variant="ghost" onClick={() => setLocation(backDest)}>
          <ArrowLeft className="w-4 h-4 mr-2" /> Back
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
        <Button variant="ghost" onClick={() => setLocation(backDest)}><ArrowLeft className="w-4 h-4 mr-2" /> Back</Button>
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
              <ArrowLeft className="w-4 h-4 mr-2" /> Back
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
              MRV: {mrvStatus}
            </span>
            <Button size="sm" variant="ghost" onClick={handleRefresh} title="Refresh">
              <RefreshCw className="w-4 h-4" />
            </Button>
            <Button size="sm" variant="outline" onClick={() => handleDownloadReport('monitoring')}>
              <FileDown className="w-4 h-4 mr-2" /> Export Report
            </Button>
          </div>
        </div>
      </div>

      <div className="container mx-auto px-6 py-8 space-y-6">

        {/* ── FEATURE 1: Run Selector ── */}
        {evidenceRuns?.runs && evidenceRuns.runs.length > 0 && (
          <Card className="border-primary/20 bg-primary/5 dark:bg-primary/10">
            <CardContent className="py-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <GitCompare className="w-4 h-4 text-muted-foreground shrink-0" />
                  <span className="text-sm font-medium text-muted-foreground">Run Selector</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">Viewing:</span>
                  <Select
                    value={effectiveRunId ?? ''}
                    onValueChange={(v) => {
                      setSelectedRunId(v);
                      queryClient.invalidateQueries({ queryKey: ['evidence-package', projectId, v] });
                      queryClient.invalidateQueries({ queryKey: ['evidence-validation', projectId, v] });
                    }}
                  >
                    <SelectTrigger id="run-selector-primary" className="h-7 w-60 text-xs border-primary/30">
                      <SelectValue placeholder="Select run…" />
                    </SelectTrigger>
                    <SelectContent>
                      {evidenceRuns.runs.map((r, i) => (
                        <SelectItem key={r.runId} value={r.runId}>
                          <span className="font-mono">{runShortId(r.runId)}</span>
                          <span className="text-muted-foreground ml-2">{fmtDate(r.completedAt ?? r.startedAt)}</span>
                          {i === 0 && <span className="text-emerald-600 ml-1 text-[10px]">latest</span>}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">Compare vs:</span>
                  <Select
                    value={compareRunId ?? 'none'}
                    onValueChange={(v) => setCompareRunId(v === 'none' ? null : v)}
                  >
                    <SelectTrigger id="run-selector-compare" className="h-7 w-52 text-xs">
                      <SelectValue placeholder="No comparison" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No comparison</SelectItem>
                      {evidenceRuns.runs.filter((r) => r.runId !== effectiveRunId).map((r) => (
                        <SelectItem key={r.runId} value={r.runId}>
                          <span className="font-mono">{runShortId(r.runId)}</span>
                          <span className="text-muted-foreground ml-2">{fmtDate(r.completedAt ?? r.startedAt)}</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="ml-auto flex items-center gap-2">
                  {(() => {
                    const run = evidenceRuns.runs.find((r) => r.runId === effectiveRunId);
                    return run ? (
                      <>
                        <Badge className={badgeClass(run.status)}>{humanize(run.status)}</Badge>
                        <span className="text-xs text-muted-foreground font-mono">{fmtDateTime(run.completedAt ?? run.startedAt)}</span>
                        {validation?.status && <Badge className={badgeClass(validation.status)}>{humanize(validation.status)}</Badge>}
                      </>
                    ) : null;
                  })()}
                </div>
              </div>
            </CardContent>
          </Card>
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

        {/* ── FEATURE 2: KPI Delta Cards ── */}
        {(effectiveRunId || summary) ? (
          <div>
            {pkgLoading ? (
              <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                {[0,1,2,3,4].map((i) => <CardSkeleton key={i} />)}
              </div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                {kpiDeltas.map((delta) => (
                  <KpiDeltaCard key={delta.label} delta={delta} />
                ))}
              </div>
            )}
          </div>
        ) : summaryLoading ? (
          <div className="flex items-center gap-2 text-muted-foreground text-sm py-4">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading intelligence…
          </div>
        ) : (
          <Card className="border-dashed">
            <CardContent className="py-8 flex flex-col items-center justify-center text-center gap-2">
              <Activity className="w-8 h-8 text-muted-foreground/40 mb-2" />
              <p className="font-medium text-muted-foreground">
                {mrvIsIdle ? 'Run MRV analysis to populate ecological intelligence.' : mrvIsRunning ? 'Analysis in progress.' : 'Evidence package unavailable.'}
              </p>
            </CardContent>
          </Card>
        )}

        {/* ── Main Intelligence Tabs ── */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <div className="overflow-x-auto">
            <TabsList className="bg-muted/50 p-1 w-max">
              <TabsTrigger value="overview" id="tab-overview" className="data-[state=active]:bg-background">
                <Activity className="w-4 h-4 mr-2" /> Overview
              </TabsTrigger>
              <TabsTrigger value="gis" id="tab-gis" className="data-[state=active]:bg-background">
                <MapIcon className="w-4 h-4 mr-2" /> GIS &amp; Evidence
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
            </TabsList>
          </div>

          {/* ── Overview Tab ── */}
          <TabsContent value="overview" className="space-y-6 animate-in fade-in slide-in-from-bottom-2">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <Card className="lg:col-span-2">
                <CardHeader>
                  <CardTitle>Project Overview</CardTitle>
                  <CardDescription>Evidence package and project registration details</CardDescription>
                </CardHeader>
                <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {[
                    ['Project Name', project.name],
                    ['Organisation', (project as any).organizationName ?? (project as any).organization ?? (project as any).organisation ?? (project as any).userName ?? 'Registered contributor'],
                    ['Location', project.location],
                    ['Ecosystem Type', humanize((project as any).ecosystemType ?? '—')],
                    ['Area (ha)', project.areaHectares ?? project.area ?? metrics?.boundary?.area_ha],
                    ['Submission Date', fmtDate(project.submittedAt)],
                    ['Monitoring Frequency', project.monitoringFrequency ?? '—'],
                    ['Baseline Completion', fmtDate((project as any).baselineCompletedAt)],
                    ['Next Monitoring Due', fmtDate((project as any).nextMonitoringDue)],
                    ['Current Status', humanize(project.status)],
                    ['Risk Rating', humanize(risk?.intervention_urgency ?? risk?.restoration_priority ?? '—')],
                    ['Restoration Priority', humanize(restoration?.priority_level ?? risk?.restoration_priority ?? '—')],
                    ['Evidence Version', metrics?.schema_version ?? '—'],
                    ['Package Generated', fmtDate(manifest?.created_at)],
                  ].map(([label, value]) => (
                    <div key={label} className="rounded-lg border bg-muted/10 p-3">
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
                      <p className="font-medium mt-1">{fmt(value)}</p>
                    </div>
                  ))}
                </CardContent>
              </Card>

              <div className="space-y-4">
                {/* Evidence State */}
                <Card>
                  <CardHeader>
                    <CardTitle>Evidence State</CardTitle>
                    <CardDescription>Validation and workflow status</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {[
                      ['Validation', <Badge key="v" className={badgeClass(validation?.status)}>{humanize(validation?.status ?? 'pending')}</Badge>],
                      ['Score', <span key="s" className="font-semibold">{validation?.score != null ? `${validation.score}/100` : '—'}</span>],
                      ['Risk Score', <span key="rs" className="font-semibold">{risk?.overall_risk_score != null ? `${Number(risk.overall_risk_score).toFixed(1)}/100` : '—'}</span>],
                      ['Restoration Score', <span key="rts" className="font-semibold">{restoration?.suitability_score != null ? `${Number(restoration.suitability_score).toFixed(1)}/100` : '—'}</span>],
                      ['Review', <Badge key="rv" className={badgeClass(reportReview?.review?.status)}>{humanize(reportReview?.review?.status ?? 'not started')}</Badge>],
                      ['Release', <Badge key="rel" className={badgeClass(releasesHistory?.latest?.status ?? 'none')}>{humanize(releasesHistory?.latest?.status ?? 'none')}</Badge>],
                      ['Run ID', <span key="r" className="font-mono text-[11px]">{effectiveRunId ? runShortId(effectiveRunId) : '—'}</span>],
                    ].map(([label, el]) => (
                      <div key={String(label)} className="flex items-center justify-between">
                        <span className="text-sm text-muted-foreground">{label}</span>
                        {el}
                      </div>
                    ))}
                    <div className={`rounded-lg p-3 text-xs ${validation?.status === 'pass' ? 'bg-emerald-50 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300' : 'bg-muted text-muted-foreground'}`}>
                      {validation?.status === 'pass' ? 'Evidence package is ready for report review.' : 'Evidence package requires validation before publication.'}
                    </div>
                  </CardContent>
                </Card>

                {/* FEATURE 4: Review Actions inline on overview */}
                {effectiveRunId && (
                  <Card>
                    <CardHeader>
                      <CardTitle>Review Actions</CardTitle>
                      <CardDescription>Report lifecycle workflow</CardDescription>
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
            </div>
          </TabsContent>

          {/* ── GIS & Evidence Tab ── */}
          <TabsContent value="gis" className="space-y-6 animate-in fade-in slide-in-from-bottom-2">
            {effectiveRunId ? (
              <>
                <div className="flex items-center gap-3">
                  <div className="h-px flex-1 bg-border" />
                  <span className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground px-2">
                    Evidence Report — Run {runShortId(effectiveRunId)}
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
              <div className="py-16 text-center text-muted-foreground border border-dashed rounded-xl text-sm">
                No evidence run available for this project.
              </div>
            )}
          </TabsContent>

          {/* ── Trend Analysis Tab ── */}
          <TabsContent value="analysis" className="space-y-6 animate-in fade-in slide-in-from-bottom-2">
            <Card>
              <CardHeader>
                <CardTitle>Annual NDVI Trend</CardTitle>
                <CardDescription>Historical workflow trajectory and monitoring comparison</CardDescription>
              </CardHeader>
              <CardContent>
                {historical?.yearly_metrics?.length ? (
                  <div className="h-[320px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={historical.yearly_metrics}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="year" tick={{ fontSize: 11 }} />
                        <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Line type="monotone" dataKey="ndvi_mean" stroke="#059669" strokeWidth={3} dot activeDot={{ r: 5 }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="py-12 text-center text-muted-foreground border border-dashed rounded-xl text-sm">Historical NDVI data unavailable for this run.</div>
                )}
              </CardContent>
            </Card>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {[
                ['Trend Direction', humanize(historical?.trend_direction ?? summary?.ecosystemTrajectory)],
                ['Trend Strength', fmt(historical?.trend_strength)],
                ['Ecosystem Health', ecosystemHealth ?? '—'],
                ['Monitoring Cycles', completedCycles],
              ].map(([label, value]) => (
                <Card key={label}>
                  <CardHeader className="pb-2"><CardDescription>{label}</CardDescription><CardTitle className="text-xl">{fmt(value)}</CardTitle></CardHeader>
                </Card>
              ))}
            </div>

            {/* Temperature trend — shown only when LST data available */}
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
                      { label: 'LST Min (°C)',  value: fmt(metrics.thermal.lst_min) },
                      { label: 'LST Max (°C)',  value: fmt(metrics.thermal.lst_max) },
                      { label: 'Std Dev',       value: fmt(metrics.thermal.lst_std) },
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
                      <div className="h-[240px]">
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
                    <div className="mt-4 space-y-2">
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

          {/* ── FEATURE 6: Change Detection Tab ── */}
          <TabsContent value="changes" className="space-y-6 animate-in fade-in slide-in-from-bottom-2">
            <Card>
              <CardHeader>
                <CardTitle>Change Detection</CardTitle>
                <CardDescription>
                  {prevRunId && prevRunId !== effectiveRunId
                    ? `Comparing run ${effectiveRunId ? runShortId(effectiveRunId) : '—'} vs ${runShortId(prevRunId)}`
                    : 'Select a comparison run in the run selector above to enable change detection.'}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ChangeDetectionPanel items={prevRunId && prevRunId !== effectiveRunId ? changeSummaries : []} />
              </CardContent>
            </Card>

            {/* FEATURE 2: Full KPI delta comparison table */}
            {prevRunId && prevRunId !== effectiveRunId && (
              <Card>
                <CardHeader>
                  <CardTitle>KPI Delta Comparison</CardTitle>
                  <CardDescription>Metric-by-metric change between selected runs</CardDescription>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Indicator</TableHead>
                        <TableHead className="text-right">Current</TableHead>
                        <TableHead className="text-right">Previous</TableHead>
                        <TableHead className="text-right">Delta</TableHead>
                        <TableHead className="text-right">Change %</TableHead>
                        <TableHead>Sentiment</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {kpiDeltas.map((d) => (
                        <TableRow key={d.label}>
                          <TableCell className="font-medium">{d.label}</TableCell>
                          <TableCell className="text-right tabular-nums">{d.current != null ? `${d.current.toFixed(2)}${d.unit}` : '—'}</TableCell>
                          <TableCell className="text-right tabular-nums text-muted-foreground">{d.previous != null ? `${d.previous.toFixed(2)}${d.unit}` : '—'}</TableCell>
                          <TableCell className={`text-right tabular-nums font-medium ${d.sentiment === 'positive' ? 'text-emerald-600' : d.sentiment === 'negative' ? 'text-red-500' : ''}`}>
                            {d.delta != null ? `${d.delta > 0 ? '+' : ''}${d.delta.toFixed(2)}${d.unit}` : '—'}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-muted-foreground">
                            {d.deltaPct != null ? `${d.deltaPct > 0 ? '+' : ''}${d.deltaPct.toFixed(1)}%` : '—'}
                          </TableCell>
                          <TableCell>
                            <Badge className={badgeClass(d.sentiment === 'positive' ? 'pass' : d.sentiment === 'negative' ? 'fail' : 'warning')}>
                              {humanize(d.sentiment)}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            )}
          </TabsContent>

          {/* ── FEATURE 7: History Tab ── */}
          <TabsContent value="timeline" className="space-y-6 animate-in fade-in slide-in-from-bottom-2">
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
                        <TableHead>Run ID</TableHead>
                        <TableHead>Date</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Validation</TableHead>
                        <TableHead>Assets</TableHead>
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
                        <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground py-8 text-sm">No MRV evidence runs found.</TableCell></TableRow>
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
          <TabsContent value="reports" className="space-y-6 animate-in fade-in slide-in-from-bottom-2">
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
          <TabsContent value="observations" className="space-y-6 animate-in fade-in slide-in-from-bottom-2">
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
          <TabsContent value="validation" className="space-y-6 animate-in fade-in slide-in-from-bottom-2">
            <Card>
              <CardHeader>
                <CardTitle>Evidence Health Panel</CardTitle>
                <CardDescription>Package quality, completeness, and validation diagnostics</CardDescription>
              </CardHeader>
              <CardContent>
                <EvidenceHealthPanel validation={validation} manifest={manifest} runId={effectiveRunId} />
              </CardContent>
            </Card>

            {/* Detailed lists */}
            <Card>
              <CardHeader>
                <CardTitle>Evidence Completeness Detail</CardTitle>
                <CardDescription>Validation warnings, errors, missing files, and generated artifacts</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {[
                  { title: 'Warnings', values: validation?.warnings ?? [], icon: <AlertTriangle className="w-4 h-4 text-amber-500" /> },
                  { title: 'Errors', values: validation?.errors ?? [], icon: <XCircle className="w-4 h-4 text-red-500" /> },
                  { title: 'Missing Assets', values: validation?.missing_assets ?? [], icon: <ZapOff className="w-4 h-4 text-red-400" /> },
                  { title: 'Generated Assets', values: validation?.generated_assets ?? [], icon: <CheckCircle2 className="w-4 h-4 text-emerald-500" /> },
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
        </Tabs>
      </div>

    </div>
  );
}
