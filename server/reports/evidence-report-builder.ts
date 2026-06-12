import fs from "fs";
import path from "path";
import { storage } from "../storage";
import { evidenceService } from "../evidence/evidenceService";
import { validateEvidencePackage } from "../evidence/evidence-validator";
import { evidenceExportService } from "../gee/evidence-export-service";
import { reportReviewService } from "./report-review-service";
import { ensureObservationsArtifact, type ObservationsJson } from "../intelligence/observation-engine";
import { readJsonFile } from "../evidence/evidenceStorage";
import type { EvidenceManifest, MetricsJson } from "../evidence/evidenceTypes";
import type { NarrativeSectionId } from "../intelligence/narrative-contract";
import { insightService } from "../intelligence/insight-service";
import { buildInsightInjectionMap } from "./insight-narrative-injection";

// ── Narrative Injection Contract (Feature 6 — AI Narrative Contract Layer) ───
//
// Defines the exact insertion points where future AI narrative text can be
// injected into an evidence report. No AI is called here. These types and
// placeholders are the contract surface for the future narrative generation phase.
//
// Invariant: A NarrativePlaceholder is NEVER populated by this builder.
// Future integration: the AI layer assembles a NarrativeInjectionMap and passes
// it to buildReportModel via the optional `narrativeInjection` parameter.

/** A single narrative insertion slot. Future AI fills `generated_text`. */
export interface NarrativePlaceholder {
  /** Which report section this slot belongs to. */
  section_id: NarrativeSectionId;
  /** Human-readable label for the insertion point. */
  label: string;
  /** Character budget for AI-generated text in this slot. */
  max_chars: number;
  /** True if this slot must be filled before a report can be published. */
  required: boolean;
  /**
   * AI-generated narrative text. Null until the AI phase populates it.
   * Must satisfy all grounding rules before being accepted.
   */
  generated_text: string | null;
  /** IDs of NarrativeClaims attached to this slot's generated_text. */
  claim_ids: string[];
  /** True when generated_text has been validated by the narrative validator. */
  grounding_verified: boolean;
}

/** The full set of narrative injection slots for one evidence report. */
export interface NarrativeInjectionMap {
  schema_version: "1.0";
  /** The narrative_id of the ClaimRegistry that must accompany this injection map. */
  narrative_id: string | null;
  run_id: string;
  project_id: string;
  slots: Partial<Record<NarrativeSectionId, NarrativePlaceholder>>;
}

/** Factory: create an empty NarrativeInjectionMap with placeholder-only slots. */
export function createEmptyNarrativeInjectionMap(
  runId: string,
  projectId: string,
): NarrativeInjectionMap {
  const slots: Partial<Record<NarrativeSectionId, NarrativePlaceholder>> = {
    executive_summary: {
      section_id: "executive_summary",
      label: "Executive Summary — AI Narrative",
      max_chars: 800,
      required: true,
      generated_text: null,
      claim_ids: [],
      grounding_verified: false,
    },
    project_overview: {
      section_id: "project_overview",
      label: "Project Overview — AI Narrative",
      max_chars: 600,
      required: false,
      generated_text: null,
      claim_ids: [],
      grounding_verified: false,
    },
    vegetation_analysis: {
      section_id: "vegetation_analysis",
      label: "Vegetation Analysis — AI Narrative",
      max_chars: 700,
      required: false,
      generated_text: null,
      claim_ids: [],
      grounding_verified: false,
    },
    thermal_analysis: {
      section_id: "thermal_analysis",
      label: "Thermal Analysis — AI Narrative",
      max_chars: 500,
      required: false,
      generated_text: null,
      claim_ids: [],
      grounding_verified: false,
    },
    land_use_analysis: {
      section_id: "land_use_analysis",
      label: "Land Use Analysis — AI Narrative",
      max_chars: 500,
      required: false,
      generated_text: null,
      claim_ids: [],
      grounding_verified: false,
    },
    historical_change: {
      section_id: "historical_change",
      label: "Historical Change — AI Narrative",
      max_chars: 700,
      required: false,
      generated_text: null,
      claim_ids: [],
      grounding_verified: false,
    },
    hydrology_assessment: {
      section_id: "hydrology_assessment",
      label: "Hydrology Assessment — AI Narrative",
      max_chars: 500,
      required: false,
      generated_text: null,
      claim_ids: [],
      grounding_verified: false,
    },
    restoration_suitability: {
      section_id: "restoration_suitability",
      label: "Restoration Suitability — AI Narrative",
      max_chars: 600,
      required: false,
      generated_text: null,
      claim_ids: [],
      grounding_verified: false,
    },
    risk_assessment: {
      section_id: "risk_assessment",
      label: "Ecological Risk Assessment — AI Narrative",
      max_chars: 600,
      required: false,
      generated_text: null,
      claim_ids: [],
      grounding_verified: false,
    },
    recommendations: {
      section_id: "recommendations",
      label: "Recommendations — AI Narrative",
      max_chars: 700,
      required: true,
      generated_text: null,
      claim_ids: [],
      grounding_verified: false,
    },
    monitoring_priorities: {
      section_id: "monitoring_priorities",
      label: "Monitoring Priorities — AI Narrative",
      max_chars: 500,
      required: false,
      generated_text: null,
      claim_ids: [],
      grounding_verified: false,
    },
  };
  return { schema_version: "1.0", narrative_id: null, run_id: runId, project_id: projectId, slots };
}

/**
 * Returns section narrative for the report.
 * Priority: (1) AI/insight-generated grounded text, (2) metrics-grounded
 * deterministic interpretation derived from evidence values.
 */
function narrativePlaceholderText(
  sectionId: NarrativeSectionId,
  injection: NarrativeInjectionMap | null,
  metrics?: MetricsJson,
): string[] {
  const slot = injection?.slots[sectionId];
  if (slot?.generated_text && slot.grounding_verified) {
    return [slot.generated_text];
  }
  if (metrics) {
    return generateEcologicalNarrative(sectionId, metrics);
  }
  return [];
}

/** Generates professional ecological interpretation text from evidence metrics. No LLM involved. */
function generateEcologicalNarrative(sectionId: NarrativeSectionId, metrics: MetricsJson): string[] {
  switch (sectionId) {
    case "executive_summary": {
      const hi = metrics.trust?.ecosystem_health_index;
      const risk = metrics.risk?.overall_risk_score;
      const ndvi = metrics.vegetation?.ndvi_mean;
      const trend = metrics.historical?.trend_direction;
      const restoration = metrics.restoration?.suitability_score;
      const urgency = metrics.risk?.intervention_urgency ?? "routine";
      const ndviDesc = ndvi == null ? "not available" :
        ndvi >= 0.6 ? "healthy dense vegetation cover" :
        ndvi >= 0.4 ? "moderate vegetation density with stable canopy" :
        ndvi >= 0.2 ? "sparse vegetation with stress indicators" :
        "critically low vegetation cover";
      const riskDesc = risk == null ? "not determined" :
        risk >= 70 ? `elevated ecological concern (${risk.toFixed(0)}/100)` :
        risk >= 40 ? `moderate ecological risk (${risk.toFixed(0)}/100)` :
        `low ecological risk (${risk.toFixed(0)}/100)`;
      return [
        `This Ecological Intelligence Report presents a satellite-based assessment of the monitored project site, derived from multi-spectral remote sensing analysis and validated through the NEVARA MRV evidence chain.`,
        `The ecosystem health index is ${hi != null ? `${hi.toFixed(0)}/100` : "not determined for this cycle"}. ` +
        `Vegetation analysis indicates ${ndviDesc}${ndvi != null ? ` (NDVI: ${ndvi.toFixed(3)})` : ""}. ` +
        `Composite ecological risk registers as ${riskDesc}.`,
        `${trend ? `Historical trajectory analysis indicates a ${trend} trend in vegetation condition over the monitoring period. ` : ""}` +
        `${restoration != null ? `Restoration suitability scores ${restoration.toFixed(0)}/100, indicating ${restoration >= 70 ? "high" : restoration >= 40 ? "moderate" : "low"} ecological restoration potential. ` : ""}` +
        `Recommended intervention posture: ${urgency.toUpperCase()}.`,
      ];
    }
    case "project_overview": {
      const sat = metrics.monitoring.satellite_source ?? "Sentinel-2 SR Harmonized";
      const cycle = metrics.monitoring.cycle_type;
      const cloud = metrics.monitoring.cloud_cover_pct;
      return [
        `This monitoring cycle was conducted using ${sat} imagery. ` +
        `Analysis type: ${cycle}. ` +
        `${cloud != null ? `A cloud-cover filter of ${cloud}% was applied to ensure data quality. ` : ""}` +
        `All spectral indices and derived metrics were calculated from atmospherically corrected surface reflectance data.`,
      ];
    }
    case "vegetation_analysis": {
      const ndvi = metrics.vegetation?.ndvi_mean;
      const evi = metrics.vegetation?.evi_mean;
      const bsi = metrics.vegetation?.bsi_mean;
      const ndmi = metrics.vegetation?.ndmi_mean;
      if (!ndvi && !evi) return [];
      const conditionLabel = ndvi == null ? "" :
        ndvi >= 0.6 ? "excellent" : ndvi >= 0.4 ? "good" : ndvi >= 0.2 ? "moderate" : "poor";
      return [
        `Vegetation health was assessed using multiple spectral indices derived from Sentinel-2 surface reflectance imagery. ` +
        `${ndvi != null ? `The Normalized Difference Vegetation Index (NDVI: ${ndvi.toFixed(3)}) indicates ${conditionLabel} vegetation density across the project area. ` : ""}` +
        `${evi != null ? `Enhanced Vegetation Index (EVI: ${evi.toFixed(3)}) provides a canopy chlorophyll content indicator. ` : ""}` +
        `${bsi != null ? `Bare Soil Index (BSI: ${bsi.toFixed(3)}) reflects ${bsi > 0.2 ? "significant" : bsi > 0.1 ? "moderate" : "minimal"} soil exposure. ` : ""}` +
        `${ndmi != null ? `Normalised Difference Moisture Index (NDMI: ${ndmi.toFixed(3)}) characterises foliar water content and drought stress. ` : ""}`,
      ];
    }
    case "thermal_analysis": {
      const lst = metrics.thermal?.lst_mean;
      const lstMin = metrics.thermal?.lst_min;
      const lstMax = metrics.thermal?.lst_max;
      if (lst == null) return [];
      const tempDesc = lst < 20 ? "cool, well-vegetated conditions" :
        lst < 28 ? "mild, typical temperate conditions" :
        lst < 35 ? "warm conditions with moderate thermal load" :
        lst < 42 ? "hot conditions indicating thermal stress" :
        "extreme thermal stress conditions";
      return [
        `Land Surface Temperature (LST) was derived from Landsat 8/9 Collection 2 thermal infrared imagery. ` +
        `Mean surface temperature of ${lst.toFixed(1)} °C indicates ${tempDesc} across the monitoring area. ` +
        `${lstMin != null && lstMax != null ? `Thermal range spans ${lstMin.toFixed(1)} °C to ${lstMax.toFixed(1)} °C, a spread of ${(lstMax - lstMin).toFixed(1)} °C. ` : ""}` +
        `${lst >= 35 ? "Elevated surface temperatures may indicate reduced canopy cover, increased bare soil exposure, or localised urban heat effects. Vegetation-based cooling interventions are recommended. " : ""}`,
      ];
    }
    case "land_use_analysis": {
      const vegPct = metrics.lulc?.vegetation_pct;
      const builtPct = metrics.lulc?.builtup_pct;
      const barrenPct = metrics.lulc?.barren_pct;
      const waterPct = metrics.lulc?.water_pct;
      if (vegPct == null) return [];
      return [
        `Land use and land cover composition was classified using the Google Dynamic World v1 dataset. ` +
        `${vegPct != null ? `Vegetation cover comprises ${vegPct.toFixed(1)}% of the analysis area. ` : ""}` +
        `${waterPct != null ? `Open water and wetland areas account for ${waterPct.toFixed(1)}%. ` : ""}` +
        `${builtPct != null ? `Built-up and impervious surfaces occupy ${builtPct.toFixed(1)}%. ` : ""}` +
        `${barrenPct != null ? `Bare and sparsely vegetated ground covers ${barrenPct.toFixed(1)}%. ` : ""}` +
        `${(builtPct ?? 0) > 20 ? "Significant built-up coverage may be contributing to surface runoff, reduced infiltration, and localised thermal stress. " : ""}`,
      ];
    }
    case "historical_change": {
      const trend = metrics.historical?.trend_direction;
      const strength = metrics.historical?.trend_strength;
      const baseYear = metrics.historical?.baseline_year;
      const currentYear = metrics.historical?.current_year;
      if (!trend) return [];
      const trendDesc = trend === "improving" ? "a positive improving trajectory" :
        trend === "declining" ? "a declining trajectory indicating ongoing vegetation loss" :
        "a stable trajectory with no significant directional change";
      return [
        `Multi-year NDVI trend analysis was conducted using Sentinel-2 SR annual median composites. ` +
        `${baseYear && currentYear ? `The analysis covers the period ${baseYear} to ${currentYear}. ` : ""}` +
        `Results indicate ${trendDesc}. ` +
        `${strength != null ? `The linear regression slope of ${strength.toFixed(4)} NDVI units per year ${trend === "declining" ? "reflects ongoing ecosystem degradation and warrants targeted monitoring and intervention." : trend === "improving" ? "reflects positive ecosystem recovery, consistent with effective conservation or restoration activity." : "suggests ecosystem conditions are being maintained within current management thresholds."} ` : ""}`,
      ];
    }
    case "hydrology_assessment": {
      const runoff = metrics.hydrology?.runoff_risk;
      const stress = metrics.hydrology?.hydro_stress_score;
      const slope = metrics.hydrology?.mean_slope;
      const retention = metrics.hydrology?.water_retention_score;
      if (runoff == null && stress == null) return [];
      return [
        `Terrain hydrology was assessed using SRTM 30-metre digital elevation model data. ` +
        `${runoff ? `Surface runoff risk is classified as ${runoff.toUpperCase()}. ` : ""}` +
        `${stress != null ? `Hydrological stress score of ${stress.toFixed(0)}/100 ${stress >= 60 ? "indicates high terrain-driven hydrological pressure on vegetation, with elevated erosion and drainage risks." : stress >= 30 ? "indicates moderate hydrological stress, with localised drainage constraints." : "indicates low hydrological stress with favourable water retention characteristics."} ` : ""}` +
        `${slope != null ? `Mean terrain slope of ${slope.toFixed(1)}° characterises the site's drainage gradient. ` : ""}` +
        `${retention != null ? `Water retention capacity scores ${retention.toFixed(0)}/100. ` : ""}`,
      ];
    }
    case "restoration_suitability": {
      const score = metrics.restoration?.suitability_score;
      const priority = metrics.restoration?.priority_level;
      const vegCond = metrics.restoration?.vegetation_condition;
      const moistCond = metrics.restoration?.moisture_condition;
      if (score == null) return [];
      const suitabilityDesc = score >= 70 ? "high ecological restoration potential" :
        score >= 40 ? "moderate restoration potential, contingent on targeted site preparation" :
        "low immediate restoration suitability, requiring significant intervention before planting";
      return [
        `Restoration suitability was assessed using a multi-index composite model incorporating spectral vegetation indices, moisture conditions, soil exposure, and terrain slope derived from SRTM data. ` +
        `The site presents ${suitabilityDesc} (score: ${score.toFixed(0)}/100). ` +
        `Restoration priority is classified as ${priority?.toUpperCase() ?? "N/A"}. ` +
        `${vegCond != null ? `Vegetation condition score: ${vegCond.toFixed(0)}/100. ` : ""}` +
        `${moistCond != null ? `Moisture condition score: ${moistCond.toFixed(0)}/100. ` : ""}`,
      ];
    }
    case "risk_assessment": {
      const riskScore = metrics.risk?.overall_risk_score;
      const urgency = metrics.risk?.intervention_urgency;
      const vegRisk = metrics.risk?.vegetation_risk;
      const thermalRisk = metrics.risk?.thermal_risk;
      const trendRisk = metrics.risk?.trend_risk;
      if (riskScore == null) return [];
      const riskLevel = riskScore >= 70 ? "high" : riskScore >= 40 ? "moderate" : "low";
      return [
        `Ecological risk was aggregated from a weighted multi-domain model incorporating vegetation stress, moisture deficit, thermal loading, hydrological pressure, soil exposure, and historical trajectory metrics. ` +
        `The composite ecological risk score of ${riskScore.toFixed(0)}/100 indicates ${riskLevel} ecological risk. ` +
        `Recommended intervention posture: ${urgency?.toUpperCase() ?? "ROUTINE"}. ` +
        `${vegRisk != null ? `Vegetation risk component: ${vegRisk.toFixed(0)}/100. ` : ""}` +
        `${thermalRisk != null ? `Thermal risk component: ${thermalRisk.toFixed(0)}/100. ` : ""}` +
        `${trendRisk != null ? `Historical trend risk component: ${trendRisk.toFixed(0)}/100. ` : ""}`,
      ];
    }
    case "recommendations": {
      const urgency = metrics.risk?.intervention_urgency ?? "routine";
      const priority = metrics.restoration?.priority_level ?? "low";
      const riskScore = metrics.risk?.overall_risk_score;
      const ndvi = metrics.vegetation?.ndvi_mean;
      return [
        `The following recommendations are derived directly from satellite evidence metrics and structured ecological observations. All recommended actions are grounded in measured indicator values from this monitoring cycle.`,
        `Monitoring cadence should be maintained at ${urgency === "urgent" ? "monthly intervals" : urgency === "elevated" ? "quarterly intervals" : "standard semi-annual intervals"} based on current risk classification. ` +
        `${riskScore != null && riskScore >= 40 ? `The ecological risk score of ${riskScore.toFixed(0)}/100 warrants active monitoring and targeted site management. ` : ""}` +
        `${ndvi != null && ndvi < 0.3 ? `Low vegetation density (NDVI: ${ndvi.toFixed(3)}) indicates that vegetation recovery programmes should be considered for priority zones within the project boundary. ` : ""}` +
        `Restoration suitability classification of ${priority.toUpperCase()} should inform any active restoration planning for the current cycle.`,
      ];
    }
    case "monitoring_priorities": {
      const monPriority = metrics.risk?.monitoring_priority ?? "standard";
      const cycles = metrics.monitoring?.observation_count;
      return [
        `Based on the evidence assessment for this monitoring cycle, the recommended monitoring priority is ${monPriority.toUpperCase()}. ` +
        `${cycles != null ? `${cycles} observation cycles have been completed for this project to date. ` : ""}` +
        `Continued satellite-based monitoring is recommended to track ecosystem trajectory, validate restoration outcomes, and maintain evidence chain integrity under the NEVARA MRV framework.`,
      ];
    }
    default:
      return [];
  }
}
import {
  exportEvidenceReportDocx,
  type DocxReportModel,
  type DocxReportSection,
  type DocxTable,
} from "./docx-exporter";

export interface EvidenceReportBuildMetadata {
  projectId: string;
  runId: string;
  status: "generated";
  reportPath: string;
  filename: "draft-report.docx";
  sizeBytes: number;
  generatedAt: string;
  validation: NonNullable<EvidenceManifest["validation"]>;
  sectionCount: number;
  imageCount: number;
}

export interface EvidenceReportBlockedResult {
  projectId: string;
  runId: string;
  status: "blocked";
  reason: "validation_failed";
  validation: Awaited<ReturnType<typeof validateEvidencePackage>>["validation"];
}

export type EvidenceReportBuildResult = EvidenceReportBuildMetadata | EvidenceReportBlockedResult;

export const EVIDENCE_REPORTS_BASE_DIR = path.resolve(process.cwd(), "reports");

function reportDir(projectId: string, runId: string): string {
  return path.join(EVIDENCE_REPORTS_BASE_DIR, projectId, runId);
}

export function getDraftReportPath(projectId: string, runId: string): string {
  return path.join(reportDir(projectId, runId), "draft-report.docx");
}

export function getSnapshotPath(projectId: string, runId: string): string {
  return path.join(reportDir(projectId, runId), "snapshot.json");
}

export interface EvidenceSnapshot {
  schema_version: "1.0";
  run_id: string;
  project_id: string;
  generated_at: string;
  kpis: {
    ecosystem_health_index: number | null;
    ndvi_mean: number | null;
    overall_risk_score: number | null;
    suitability_score: number | null;
    trend_direction: string | null;
    trend_strength: number | null;
    validation_score: number | null;
    validation_status: string;
  };
  metrics_summary: {
    vegetation: Record<string, number | null>;
    risk: Record<string, number | string | null>;
    restoration: Record<string, number | string | null>;
    thermal: Record<string, number | null>;
    hydrology: Record<string, number | string | null>;
    lulc: Record<string, number | string | null>;
  };
  observations_summary: {
    total: number;
    critical: number;
    high: number;
    moderate: number;
    low: number;
  };
  validation: {
    status: string;
    score: number;
    validated_at: string;
    generated_assets: string[];
    missing_assets: string[];
    warnings: string[];
    errors: string[];
  };
  review_state: string | null;
  asset_inventory: string[];
}

function buildSnapshot(params: {
  runId: string;
  projectId: string;
  metrics: MetricsJson;
  observations: ObservationsJson | null;
  validation: NonNullable<EvidenceManifest["validation"]>;
  reviewState: string | null;
  generatedAssets: string[];
}): EvidenceSnapshot {
  const { runId, projectId, metrics, observations, validation, reviewState, generatedAssets } = params;
  const obs = observations?.observations ?? [];
  const countBySeverity = (severity: string) => obs.filter((o) => o.severity === severity).length;
  return {
    schema_version: "1.0",
    run_id: runId,
    project_id: projectId,
    generated_at: new Date().toISOString(),
    kpis: {
      ecosystem_health_index: metrics.trust?.ecosystem_health_index ?? null,
      ndvi_mean: metrics.vegetation?.ndvi_mean ?? null,
      overall_risk_score: metrics.risk?.overall_risk_score ?? null,
      suitability_score: metrics.restoration?.suitability_score ?? null,
      trend_direction: metrics.historical?.trend_direction ?? null,
      trend_strength: metrics.historical?.trend_strength ?? null,
      validation_score: validation.score,
      validation_status: validation.status,
    },
    metrics_summary: {
      vegetation: {
        ndvi_mean: metrics.vegetation?.ndvi_mean ?? null,
        evi_mean: metrics.vegetation?.evi_mean ?? null,
        savi_mean: metrics.vegetation?.savi_mean ?? null,
        ndwi_mean: metrics.vegetation?.ndwi_mean ?? null,
        ndmi_mean: metrics.vegetation?.ndmi_mean ?? null,
        nbr_mean: metrics.vegetation?.nbr_mean ?? null,
        bsi_mean: metrics.vegetation?.bsi_mean ?? null,
      },
      risk: {
        overall_risk_score: metrics.risk?.overall_risk_score ?? null,
        vegetation_risk: metrics.risk?.vegetation_risk ?? null,
        moisture_risk: metrics.risk?.moisture_risk ?? null,
        thermal_risk: metrics.risk?.thermal_risk ?? null,
        hydrology_risk: metrics.risk?.hydrology_risk ?? null,
        trend_risk: metrics.risk?.trend_risk ?? null,
        intervention_urgency: metrics.risk?.intervention_urgency ?? null,
        restoration_priority: metrics.risk?.restoration_priority ?? null,
        monitoring_priority: metrics.risk?.monitoring_priority ?? null,
      },
      restoration: {
        suitability_score: metrics.restoration?.suitability_score ?? null,
        priority_level: metrics.restoration?.priority_level ?? null,
        vegetation_condition: metrics.restoration?.vegetation_condition ?? null,
        moisture_condition: metrics.restoration?.moisture_condition ?? null,
        soil_condition: metrics.restoration?.soil_condition ?? null,
        slope_condition: metrics.restoration?.slope_condition ?? null,
      },
      thermal: {
        lst_mean: metrics.thermal?.lst_mean ?? null,
        lst_min: metrics.thermal?.lst_min ?? null,
        lst_max: metrics.thermal?.lst_max ?? null,
      },
      hydrology: {
        mean_elevation: metrics.hydrology?.mean_elevation ?? null,
        mean_slope: metrics.hydrology?.mean_slope ?? null,
        runoff_risk: metrics.hydrology?.runoff_risk ?? null,
        hydro_stress_score: metrics.hydrology?.hydro_stress_score ?? null,
        water_retention_score: metrics.hydrology?.water_retention_score ?? null,
      },
      lulc: {
        vegetation_pct: metrics.lulc?.vegetation_pct ?? null,
        water_pct: metrics.lulc?.water_pct ?? null,
        barren_pct: metrics.lulc?.barren_pct ?? null,
        builtup_pct: metrics.lulc?.builtup_pct ?? null,
      },
    },
    observations_summary: {
      total: obs.length,
      critical: countBySeverity("critical"),
      high: countBySeverity("high"),
      moderate: countBySeverity("moderate"),
      low: countBySeverity("low"),
    },
    validation: {
      status: validation.status,
      score: validation.score,
      validated_at: validation.validated_at,
      generated_assets: validation.generated_assets,
      missing_assets: validation.missing_assets,
      warnings: validation.warnings,
      errors: validation.errors,
    },
    review_state: reviewState,
    asset_inventory: generatedAssets,
  };
}

function formatValue(value: unknown, suffix = ""): string {
  if (value === null || value === undefined || value === "") return "N/A";
  if (typeof value === "number") {
    return `${Number.isFinite(value) ? Number(value.toFixed(4)).toString() : "N/A"}${suffix}`;
  }
  return `${String(value)}${suffix}`;
}

function rowsFromRecord(record: object, labels?: Record<string, string>): string[][] {
  return Object.entries(record as Record<string, unknown>).map(([key, value]) => [
    labels?.[key] ?? key.replace(/_/g, " "),
    formatValue(value),
  ]);
}

function table(title: string, rows: string[][]): DocxTable {
  return {
    title,
    rows: [["Metric", "Value"], ...rows],
  };
}

function imagePath(manifest: EvidenceManifest | null, evidenceDir: string, filename: string): string | null {
  const exportedPath = manifest?.asset_exports?.find((asset) => asset.filename === filename && asset.localPath)?.localPath;
  if (exportedPath && fs.existsSync(exportedPath)) return exportedPath;
  const materializedPath = path.join(evidenceDir, "assets", filename);
  if (fs.existsSync(materializedPath)) return materializedPath;
  const manifestPath = manifest?.assets.find((asset) => asset.filename === filename)?.path;
  if (manifestPath && fs.existsSync(manifestPath)) return manifestPath;
  const legacyPath = path.join(evidenceDir, filename);
  return fs.existsSync(legacyPath) ? legacyPath : null;
}

function imageSectionAsset(
  manifest: EvidenceManifest | null,
  evidenceDir: string,
  filename: string,
  title: string,
): { title: string; path: string; altText: string }[] {
  const resolved = imagePath(manifest, evidenceDir, filename);
  return resolved ? [{ title, path: resolved, altText: `${title} evidence asset` }] : [];
}

function collectGeneratedPngAssets(manifest: EvidenceManifest | null, evidenceDir: string): string[] {
  const filenames = new Set<string>();
  for (const asset of manifest?.assets ?? []) {
    if (asset.filename.endsWith(".png") && fs.existsSync(asset.path)) filenames.add(asset.filename);
  }
  try {
    const assetsDir = path.join(evidenceDir, "assets");
    if (fs.existsSync(assetsDir)) {
      for (const filename of fs.readdirSync(assetsDir)) {
        if (filename.endsWith(".png")) filenames.add(filename);
      }
    }
    for (const filename of fs.readdirSync(evidenceDir)) {
      if (filename.endsWith(".png")) filenames.add(filename);
    }
  } catch {
    // Empty inventory if the package directory is unavailable.
  }
  return Array.from(filenames).sort();
}

function validationRows(validation: NonNullable<EvidenceManifest["validation"]>): string[][] {
  return [
    ["Status", validation.status],
    ["Score", String(validation.score)],
    ["Validated At", validation.validated_at],
    ["Warnings", validation.warnings.length ? validation.warnings.join("; ") : "None"],
    ["Errors", validation.errors.length ? validation.errors.join("; ") : "None"],
    ["Missing Assets", validation.missing_assets.length ? validation.missing_assets.join(", ") : "None"],
    ["Generated Assets", validation.generated_assets.length ? validation.generated_assets.join(", ") : "None"],
  ];
}

function groupedObservationTables(observations: ObservationsJson | null): DocxTable[] {
  const items = observations?.observations ?? [];
  if (items.length === 0) {
    return [table("Structured Observations", [["Status", "No observations available"]])];
  }
  const byCategory = new Map<string, typeof items>();
  for (const item of items) {
    const existing = byCategory.get(item.category) ?? [];
    existing.push(item);
    byCategory.set(item.category, existing);
  }
  return Array.from(byCategory.entries()).map(([category, categoryItems]) => ({
    title: category.replace(/_/g, " "),
    rows: [
      ["Severity", "Metric", "Value", "Finding", "Recommendation", "Confidence"],
      ...categoryItems.map((item) => [
        item.severity,
        item.metric,
        formatValue(item.value),
        item.finding,
        item.recommendation,
        formatValue(item.confidence),
      ]),
    ],
  }));
}

function buildReportModel(params: {
  project: Awaited<ReturnType<typeof storage.getProject>>;
  organization: string;
  metrics: MetricsJson;
  manifest: EvidenceManifest | null;
  observations: ObservationsJson | null;
  evidenceDir: string;
  validation: NonNullable<EvidenceManifest["validation"]>;
  /** Optional AI narrative injection map. When null all sections emit placeholder paragraphs. */
  narrativeInjection?: NarrativeInjectionMap | null;
}): DocxReportModel {
  const { project, organization, metrics, manifest, observations, evidenceDir, validation, narrativeInjection = null } = params;
  const projectName = project?.name ?? metrics.project_id;
  const areaHectares = project?.areaHectares ?? project?.area ?? metrics.boundary.area_ha;

  const ni = narrativeInjection;
  const mx = metrics;

  const sections: DocxReportSection[] = [
    {
      title: "Executive Summary",
      paragraphs: narrativePlaceholderText("executive_summary", ni, mx),
      tables: [
        table("Ecological Intelligence KPI Summary", [
          ["Ecosystem Health Index", formatValue(metrics.trust?.ecosystem_health_index, " / 100")],
          ["Vegetation Density (NDVI)", formatValue(metrics.vegetation?.ndvi_mean)],
          ["Ecological Risk Score", formatValue(metrics.risk?.overall_risk_score, " / 100")],
          ["Restoration Suitability Score", formatValue(metrics.restoration?.suitability_score, " / 100")],
          ["Vegetation Trend", metrics.historical?.trend_direction ?? "N/A"],
          ["Annual NDVI Rate of Change", formatValue(metrics.historical?.trend_strength, " NDVI/yr")],
          ["Intervention Urgency", metrics.risk?.intervention_urgency?.toUpperCase() ?? "N/A"],
          ["Monitoring Cycles Completed", formatValue(metrics.monitoring?.observation_count)],
          ["Evidence Validation Status", `${validation.status.toUpperCase()} (${validation.score} / 100)`],
        ]),
      ],
    },
    {
      title: "1. Project Overview",
      paragraphs: narrativePlaceholderText("project_overview", ni, mx),
      tables: [
        table("Project & Monitoring Details", [
          ["Project Name", projectName],
          ["Organisation", organization],
          ["Location", project?.location ?? "N/A"],
          ["Ecosystem Type", project?.ecosystemType ?? "N/A"],
          ["Site Area", formatValue(areaHectares, " ha")],
          ["Monitoring Cycle Type", `${metrics.monitoring.cycle_type}${metrics.monitoring.cycle_id ? ` / ${metrics.monitoring.cycle_id}` : ""}`],
          ["Primary Satellite Dataset", metrics.monitoring.satellite_source ?? "Sentinel-2 SR Harmonized"],
          ["Analysis Period", `${metrics.monitoring.start_date ?? "N/A"} → ${metrics.monitoring.end_date ?? "N/A"}`],
          ["Cloud Cover Filter Applied", formatValue(metrics.monitoring.cloud_cover_pct, "%")],
          ["Report Generated", new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric" })],
        ]),
      ],
    },
    {
      title: "2. Project Boundary & Site Overview",
      paragraphs: [],
      tables: [
        table("Boundary & Spatial Metrics", [
          ["Site Area", formatValue(metrics.boundary.area_ha, " ha")],
          ["Site Area (sq m)", formatValue(metrics.boundary.area_sqm, " m²")],
          ["Perimeter", formatValue(metrics.boundary.perimeter_km, " km")],
          ["Centroid Latitude", formatValue(metrics.boundary.centroid_lat, "°")],
          ["Centroid Longitude", formatValue(metrics.boundary.centroid_lng, "°")],
        ]),
      ],
      images: [
        ...imageSectionAsset(manifest, evidenceDir, "boundary-overview.png",
          "Figure 1 — Project Boundary: GIS-delineated site extent with terrain context"),
        ...imageSectionAsset(manifest, evidenceDir, "true-color.png",
          "Figure 2 — True Colour Composite: Sentinel-2 SR (B4/B3/B2) visual canopy and land-cover verification"),
      ],
    },
    {
      title: "3. Vegetation Health Analysis",
      paragraphs: narrativePlaceholderText("vegetation_analysis", ni, mx),
      tables: [
        table("Multi-Index Vegetation Health Assessment", [
          ["NDVI Mean (Vegetation Density)", formatValue(metrics.vegetation?.ndvi_mean)],
          ["NDVI Minimum", formatValue(metrics.vegetation?.ndvi_min)],
          ["NDVI Maximum", formatValue(metrics.vegetation?.ndvi_max)],
          ["EVI Mean (Enhanced Vegetation)", formatValue(metrics.vegetation?.evi_mean)],
          ["SAVI Mean (Soil-Adjusted Vegetation)", formatValue(metrics.vegetation?.savi_mean)],
          ["NDMI Mean (Moisture Index)", formatValue(metrics.vegetation?.ndmi_mean)],
          ["NBR Mean (Burn Ratio)", formatValue(metrics.vegetation?.nbr_mean)],
          ["BSI Mean (Bare Soil Index)", formatValue(metrics.vegetation?.bsi_mean)],
        ]),
      ],
      images: imageSectionAsset(manifest, evidenceDir, "ndvi.png",
        "Figure 3 — NDVI Vegetation Density Map: Sentinel-2 SR (B8/B4) · Dark green = dense canopy (NDVI > 0.6), red = bare or stressed cover (NDVI < 0.1)"),
    },
    {
      title: "4. Water Content & Moisture Analysis",
      paragraphs: (() => {
        const ndwi = metrics.vegetation?.ndwi_mean;
        const ndmi = metrics.vegetation?.ndmi_mean;
        const waterPct = metrics.lulc?.water_pct;
        const stressScore = metrics.hydrology?.hydro_stress_score;
        return [
          `Water content and moisture conditions across the project site were assessed using the Normalised Difference Water Index (NDWI) and Normalised Difference Moisture Index (NDMI) derived from Sentinel-2 surface reflectance imagery. ` +
          `${ndwi != null ? `NDWI of ${ndwi.toFixed(3)} indicates ${ndwi >= 0.2 ? "the presence of open water bodies or high canopy water content" : ndwi >= 0.0 ? "moderate moisture availability with no persistent standing water" : "dry or water-stressed conditions across the majority of the site"}.` : ""}` +
          `${ndmi != null ? ` NDMI of ${ndmi.toFixed(3)} characterises foliar water content and drought stress in the vegetation canopy.` : ""}` +
          `${waterPct != null ? ` Open water and wetland areas comprise ${waterPct.toFixed(1)}% of the classified land cover.` : ""}` +
          `${stressScore != null ? ` Hydrological stress score: ${stressScore.toFixed(0)}/100.` : ""}`,
        ];
      })(),
      tables: [
        table("Water & Moisture Index Summary", [
          ["NDWI Mean (Water Index)", formatValue(metrics.vegetation?.ndwi_mean)],
          ["NDMI Mean (Moisture Index)", formatValue(metrics.vegetation?.ndmi_mean)],
          ["Water Body Coverage", formatValue(metrics.lulc?.water_pct, "%")],
          ["Hydrological Stress Score", formatValue(metrics.hydrology?.hydro_stress_score, " / 100")],
          ["Water Retention Score", formatValue(metrics.hydrology?.water_retention_score, " / 100")],
        ]),
      ],
      images: imageSectionAsset(manifest, evidenceDir, "ndwi.png",
        "Figure 4 — NDWI Moisture Map: Sentinel-2 SR (B3/B8) · Blue = high moisture / open water, brown = dry stress"),
    },
    {
      title: "5. Land Surface Temperature Analysis",
      paragraphs: narrativePlaceholderText("thermal_analysis", ni, mx),
      tables: [
        table("Land Surface Temperature (LST) — Landsat 8/9 Thermal Infrared", [
          ["LST Mean", formatValue(metrics.thermal?.lst_mean, " °C")],
          ["LST Minimum", formatValue(metrics.thermal?.lst_min, " °C")],
          ["LST Maximum", formatValue(metrics.thermal?.lst_max, " °C")],
          ["Thermal Range", metrics.thermal?.lst_max != null && metrics.thermal?.lst_min != null
            ? formatValue(metrics.thermal.lst_max - metrics.thermal.lst_min, " °C") : "N/A"],
          ["Source Dataset", metrics.thermal?.dataset ?? "Landsat 8/9 Collection 2 ST_B10"],
        ]),
      ],
      images: imageSectionAsset(manifest, evidenceDir, "lst.png",
        "Figure 5 — Land Surface Temperature Map: Landsat 8/9 Collection 2 (ST_B10) · Blue = cool (< 25 °C), orange-red = thermal stress (> 40 °C)"),
    },
    {
      title: "6. Land Use & Cover Classification",
      paragraphs: narrativePlaceholderText("land_use_analysis", ni, mx),
      tables: [
        table("Land Use / Land Cover Composition — Dynamic World v1", [
          ["Vegetation Cover", formatValue(metrics.lulc?.vegetation_pct, "%")],
          ["Open Water & Wetland", formatValue(metrics.lulc?.water_pct, "%")],
          ["Barren / Sparse Vegetation", formatValue(metrics.lulc?.barren_pct, "%")],
          ["Built-up / Impervious", formatValue(metrics.lulc?.builtup_pct, "%")],
          ["Other Land Cover", formatValue(metrics.lulc?.other_pct, "%")],
          ["Classification Dataset", metrics.lulc?.dataset ?? "Google Dynamic World v1"],
        ]),
      ],
      images: imageSectionAsset(manifest, evidenceDir, "lulc.png",
        "Figure 6 — Land Cover Classification: Google Dynamic World v1 · Green = vegetation, blue = water, grey = built-up, tan = bare ground"),
    },
    {
      title: "7. Multi-Year NDVI Trend Analysis",
      paragraphs: narrativePlaceholderText("historical_change", ni, mx),
      tables: [
        table("Historical Vegetation Trend Summary", [
          ["Baseline Year", formatValue(metrics.historical?.baseline_year)],
          ["Current Year", formatValue(metrics.historical?.current_year)],
          ["Trend Direction", metrics.historical?.trend_direction?.toUpperCase() ?? "N/A"],
          ["Annual NDVI Rate of Change", formatValue(metrics.historical?.trend_strength, " NDVI / year")],
          ["Years in Analysis Window", String((metrics.historical?.yearly_metrics ?? []).length)],
          ["Dataset", "Sentinel-2 SR Harmonized (COPERNICUS/S2_SR_HARMONIZED)"],
        ]),
        table("Annual NDVI Trajectory", [
          ["Year", "NDVI Mean", "Year-on-Year Change"],
          ...(metrics.historical?.yearly_metrics ?? []).map((item: any) => [
            String(item.year),
            formatValue(item.ndvi_mean),
            item.delta != null ? formatValue(item.delta) : "Baseline year",
          ]),
        ]),
      ],
      images: imageSectionAsset(manifest, evidenceDir, "historical-trend.png",
        "Figure 7 — Annual NDVI Trend: Sentinel-2 SR median composites with vegetation health threshold bands (dense > 0.6, moderate > 0.4, sparse > 0.2)"),
    },
    {
      title: "8. Terrain Hydrology & Drainage Assessment",
      paragraphs: narrativePlaceholderText("hydrology_assessment", ni, mx),
      tables: [
        table("Terrain Hydrology — SRTM 30m Digital Elevation Model", [
          ["Mean Elevation", formatValue(metrics.hydrology?.mean_elevation, " m")],
          ["Minimum Elevation", formatValue(metrics.hydrology?.min_elevation, " m")],
          ["Maximum Elevation", formatValue(metrics.hydrology?.max_elevation, " m")],
          ["Mean Terrain Slope", formatValue(metrics.hydrology?.mean_slope, "°")],
          ["Slope Class", metrics.hydrology?.slope_class?.toUpperCase() ?? "N/A"],
          ["Surface Runoff Risk", metrics.hydrology?.runoff_risk?.toUpperCase() ?? "N/A"],
          ["Water Retention Score", formatValue(metrics.hydrology?.water_retention_score, " / 100")],
          ["Hydrological Stress Score", formatValue(metrics.hydrology?.hydro_stress_score, " / 100")],
        ]),
      ],
      images: imageSectionAsset(manifest, evidenceDir, "hydrology.png",
        "Figure 8 — Terrain Hydrology Map: SRTM 30m DEM · Blue = drainage channels / low runoff zones, green-yellow = moderate terrain, red = high hydrological stress"),
    },
    {
      title: "9. Ecological Restoration Suitability",
      paragraphs: narrativePlaceholderText("restoration_suitability", ni, mx),
      tables: [
        table("Restoration Suitability Assessment — Multi-Index Composite", [
          ["Overall Suitability Score", formatValue(metrics.restoration?.suitability_score, " / 100")],
          ["Priority Classification", metrics.restoration?.priority_level?.toUpperCase() ?? "N/A"],
          ["Vegetation Condition Score", formatValue(metrics.restoration?.vegetation_condition, " / 100")],
          ["Moisture Condition Score", formatValue(metrics.restoration?.moisture_condition, " / 100")],
          ["Soil Condition Score", formatValue(metrics.restoration?.soil_condition, " / 100")],
          ["Terrain Slope Condition", formatValue(metrics.restoration?.slope_condition, " / 100")],
          ["Methodology Version", metrics.restoration?.methodology_version ?? "restoration-suitability-v2.0"],
        ]),
      ],
      images: imageSectionAsset(manifest, evidenceDir, "restoration.png",
        "Figure 9 — Restoration Suitability Map: Multi-index composite (NDVI + NDMI + BSI + terrain slope) · Dark green = high suitability (> 70), red = low suitability (< 40)"),
    },
    {
      title: "10. Ecological Risk Assessment",
      paragraphs: narrativePlaceholderText("risk_assessment", ni, mx),
      tables: [
        table("Ecological Risk — Weighted Multi-Domain Assessment", [
          ["Overall Ecological Risk Score", formatValue(metrics.risk?.overall_risk_score, " / 100")],
          ["Vegetation Risk Component", formatValue(metrics.risk?.vegetation_risk, " / 100")],
          ["Moisture Risk Component", formatValue(metrics.risk?.moisture_risk, " / 100")],
          ["Thermal Risk Component", formatValue(metrics.risk?.thermal_risk, " / 100")],
          ["Hydrological Risk Component", formatValue(metrics.risk?.hydrology_risk, " / 100")],
          ["Historical Trend Risk", formatValue(metrics.risk?.trend_risk, " / 100")],
          ["Restoration Priority", metrics.risk?.restoration_priority?.toUpperCase() ?? "N/A"],
          ["Intervention Urgency", metrics.risk?.intervention_urgency?.toUpperCase() ?? "N/A"],
          ["Monitoring Priority", metrics.risk?.monitoring_priority?.toUpperCase() ?? "N/A"],
          ["Confidence Score", formatValue(metrics.risk?.confidence_score, " / 100")],
          ["Methodology Version", metrics.risk?.methodology_version ?? "ecological-risk-v1.0"],
        ]),
      ],
      images: imageSectionAsset(manifest, evidenceDir, "risk.png",
        "Figure 10 — Ecological Risk Map: Aggregated multi-domain risk indicators · Green = low risk (< 40), amber = moderate (40–70), red = high risk (> 70)"),
    },
    {
      title: "11. Key Ecological Findings",
      paragraphs: [
        `The following structured observations were generated by the NEVARA deterministic rules engine from evidence metrics. Each finding is directly grounded in satellite-derived indicator values.`,
      ],
      tables: groupedObservationTables(observations),
    },
    {
      title: "12. Recommendations & Actions",
      paragraphs: narrativePlaceholderText("recommendations", ni, mx),
      tables: (() => {
        const riskItems = observations?.observations?.filter((o: any) => o.severity === "critical" || o.severity === "high") ?? [];
        if (riskItems.length === 0) return [];
        return [
          table("Priority Action Register — Critical & High Severity Findings", [
            ["Priority", "Ecological Finding", "Recommended Action", "Urgency"],
            ...riskItems.slice(0, 8).map((o: any, i: number) => [
              String(i + 1),
              o.finding ?? "N/A",
              o.recommendation ?? "N/A",
              o.severity?.toUpperCase() ?? "N/A",
            ]),
          ]),
        ];
      })(),
    },
    {
      title: "13. Evidence Validation & Data Quality",
      paragraphs: [
        `All evidence assets in this report were validated through the NEVARA evidence validation layer prior to report generation. The following summary confirms data completeness and integrity for this monitoring cycle.`,
      ],
      tables: [
        table("Evidence Package Validation Summary", validationRows(validation)),
      ],
    },
  ];

  return {
    title: "NEVARA Ecological Intelligence Report",
    subtitle: `${projectName} · ${project?.ecosystemType ?? "Ecosystem Monitoring"} · ${new Date().getFullYear()}`,
    generatedAt: new Date().toISOString(),
    sections,
  };
}

export class EvidenceReportBuilderService {
  async buildDraftReport(projectId: string, runId: string): Promise<EvidenceReportBuildResult> {
    // Run existence is already validated by the route via resolveRun (which handles
    // DB-miss by synthesising from the on-disk manifest). Re-querying the DB here
    // would throw for manifest-only runs, so we skip the duplicate guard and let
    // validateEvidencePackage confirm project_id / run_id integrity instead.

    await evidenceExportService.materializeAssets({
      projectId,
      runId,
      attemptRemoteExports: true,
      retries: 1,
    });
    await ensureObservationsArtifact(projectId, runId);

    const validationReport = await validateEvidencePackage(projectId, runId);
    if (validationReport.validation.status === "fail") {
      return {
        projectId,
        runId,
        status: "blocked",
        reason: "validation_failed",
        validation: validationReport.validation,
      };
    }

    const [project, metrics, manifest] = await Promise.all([
      storage.getProject(projectId),
      evidenceService.getMetrics(projectId, runId),
      evidenceService.getManifest(projectId, runId),
    ]);
    if (!metrics) throw new Error("metrics.json not found for evidence run");

    const contributor = project?.userId ? await storage.getUser(project.userId) : undefined;
    const organization = contributor?.name ?? "N/A";
    const evidenceDir = evidenceService.getEvidencePath(projectId, runId);
    const observations = await readJsonFile<ObservationsJson>(evidenceDir, "observations.json");

    // AI-1 Phase 5: grounded ecological interpretations replace narrative placeholders.
    let narrativeInjection = null;
    try {
      const insights = await insightService.getInsights(projectId, runId);
      if (insights) narrativeInjection = buildInsightInjectionMap(runId, projectId, insights);
    } catch (err) {
      console.warn("[Report] insight injection failed (non-blocking):", err instanceof Error ? err.message : err);
    }

    const model = buildReportModel({
      project,
      organization,
      metrics,
      manifest,
      observations,
      evidenceDir,
      validation: validationReport.validation,
      narrativeInjection,
    });
    const outputPath = getDraftReportPath(projectId, runId);
    const result = await exportEvidenceReportDocx(model, outputPath);
    await reportReviewService.createReviewRecord({ projectId, runId, reportPath: result.path });
    const generatedPngs = collectGeneratedPngAssets(manifest, evidenceDir);

    // Write immutable snapshot alongside the DOCX
    const reviewRecord = await reportReviewService.getReview(projectId, runId).catch(() => null);
    const snapshot = buildSnapshot({
      runId,
      projectId,
      metrics,
      observations,
      validation: validationReport.validation,
      reviewState: (reviewRecord as any)?.review?.status ?? null,
      generatedAssets: generatedPngs,
    });
    await fs.promises.writeFile(
      getSnapshotPath(projectId, runId),
      JSON.stringify(snapshot, null, 2),
      "utf-8",
    );

    return {
      projectId,
      runId,
      status: "generated",
      reportPath: result.path,
      filename: "draft-report.docx",
      sizeBytes: result.sizeBytes,
      generatedAt: result.generatedAt,
      validation: validationReport.validation,
      sectionCount: model.sections.length,
      imageCount: generatedPngs.length,
    };
  }

  async getOrBuildDraftReport(projectId: string, runId: string): Promise<EvidenceReportBuildResult> {
    const outputPath = getDraftReportPath(projectId, runId);
    if (fs.existsSync(outputPath)) {
      await evidenceExportService.materializeAssets({
        projectId,
        runId,
        attemptRemoteExports: true,
        retries: 1,
      });
      await ensureObservationsArtifact(projectId, runId);
      const validationReport = await validateEvidencePackage(projectId, runId);
      if (validationReport.validation.status === "fail") {
        return {
          projectId,
          runId,
          status: "blocked",
          reason: "validation_failed",
          validation: validationReport.validation,
        };
      }
      const stats = await fs.promises.stat(outputPath);
      await reportReviewService.createReviewRecord({ projectId, runId, reportPath: outputPath });
      return {
        projectId,
        runId,
        status: "generated",
        reportPath: outputPath,
        filename: "draft-report.docx",
        sizeBytes: stats.size,
        generatedAt: stats.mtime.toISOString(),
        validation: validationReport.validation,
        sectionCount: 12,
        imageCount: validationReport.validation.generated_assets.filter((asset) => asset.endsWith(".png")).length,
      };
    }

    return this.buildDraftReport(projectId, runId);
  }
}

export const evidenceReportBuilderService = new EvidenceReportBuilderService();
