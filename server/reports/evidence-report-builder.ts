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

/** Returns the placeholder paragraph text for a section. Used when AI has not yet generated narrative. */
function narrativePlaceholderText(
  sectionId: NarrativeSectionId,
  injection: NarrativeInjectionMap | null,
): string[] {
  const slot = injection?.slots[sectionId];
  if (slot?.generated_text && slot.grounding_verified) {
    return [slot.generated_text];
  }
  return [
    `[NARRATIVE_PLACEHOLDER — ${sectionId}] AI narrative generation has not been performed for this section. ` +
    `Evidence metrics are displayed above. This placeholder will be replaced by grounded AI narrative in a future release.`,
  ];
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

  const sections: DocxReportSection[] = [
    {
      title: "Executive Summary",
      paragraphs: narrativePlaceholderText("executive_summary", narrativeInjection),
    },
    {
      title: "1. Project Information",
      paragraphs: narrativePlaceholderText("project_overview", narrativeInjection),
      tables: [
        table("Project Details", [
          ["Project Name", projectName],
          ["Organization", organization],
          ["Location", project?.location ?? "N/A"],
          ["Area Hectares", formatValue(areaHectares)],
          ["Monitoring Cycle", `${metrics.monitoring.cycle_type}${metrics.monitoring.cycle_id ? ` / ${metrics.monitoring.cycle_id}` : ""}`],
          ["Generation Date", new Date().toISOString()],
        ]),
      ],
    },
    {
      title: "2. Boundary Overview",
      tables: [table("Boundary Metrics", rowsFromRecord(metrics.boundary))],
      images: imageSectionAsset(manifest, evidenceDir, "boundary-overview.png", "Boundary Overview"),
    },
    {
      title: "3. Vegetation Indicators",
      paragraphs: narrativePlaceholderText("vegetation_analysis", narrativeInjection),
      tables: [
        table("Vegetation Metrics", rowsFromRecord(metrics.vegetation, {
          ndvi_mean: "NDVI mean",
          ndvi_min: "NDVI min",
          ndvi_max: "NDVI max",
          evi_mean: "EVI mean",
          savi_mean: "SAVI mean",
          ndwi_mean: "NDWI mean",
          ndmi_mean: "NDMI mean",
          nbr_mean: "NBR mean",
          bsi_mean: "BSI mean",
        })),
      ],
      images: [
        ...imageSectionAsset(manifest, evidenceDir, "ndvi.png", "NDVI Evidence"),
        ...imageSectionAsset(manifest, evidenceDir, "ndwi.png", "NDWI Evidence"),
      ],
    },
    {
      title: "4. Thermal Analysis",
      paragraphs: narrativePlaceholderText("thermal_analysis", narrativeInjection),
      tables: [table("LST Metrics", rowsFromRecord(metrics.thermal ?? {}))],
      images: imageSectionAsset(manifest, evidenceDir, "lst.png", "LST Evidence"),
    },
    {
      title: "5. Land Use Analysis",
      paragraphs: narrativePlaceholderText("land_use_analysis", narrativeInjection),
      tables: [table("LULC Metrics", rowsFromRecord(metrics.lulc ?? {}))],
      images: imageSectionAsset(manifest, evidenceDir, "lulc.png", "LULC Evidence"),
    },
    {
      title: "6. Historical Change Analysis",
      paragraphs: narrativePlaceholderText("historical_change", narrativeInjection),
      tables: [
        table("Historical Metrics", rowsFromRecord({
          baseline_year: metrics.historical?.baseline_year,
          current_year: metrics.historical?.current_year,
          trend_direction: metrics.historical?.trend_direction,
          trend_strength: metrics.historical?.trend_strength,
          dataset: metrics.historical?.dataset,
        })),
        table("Yearly NDVI Metrics", [
          ["Year", "NDVI Mean", "Delta"],
          ...(metrics.historical?.yearly_metrics ?? []).map((item) => [
            String(item.year),
            formatValue(item.ndvi_mean),
            formatValue(item.delta),
          ]),
        ]),
      ],
      images: imageSectionAsset(manifest, evidenceDir, "historical-trend.png", "Historical Trend Evidence"),
    },
    {
      title: "7. Hydrology Assessment",
      paragraphs: narrativePlaceholderText("hydrology_assessment", narrativeInjection),
      tables: [table("Hydrology Metrics", rowsFromRecord(metrics.hydrology ?? {}))],
      images: imageSectionAsset(manifest, evidenceDir, "hydrology.png", "Hydrology Evidence"),
    },
    {
      title: "8. Restoration Suitability",
      paragraphs: narrativePlaceholderText("restoration_suitability", narrativeInjection),
      tables: [table("Restoration Metrics", rowsFromRecord(metrics.restoration ?? {}))],
      images: imageSectionAsset(manifest, evidenceDir, "restoration.png", "Restoration Suitability Evidence"),
    },
    {
      title: "9. Ecological Risk Assessment",
      paragraphs: narrativePlaceholderText("risk_assessment", narrativeInjection),
      tables: [table("Risk Metrics", rowsFromRecord(metrics.risk ?? {}))],
      images: imageSectionAsset(manifest, evidenceDir, "risk.png", "Ecological Risk Evidence"),
    },
    {
      title: "10. Key Ecological Findings",
      paragraphs: narrativePlaceholderText("recommendations", narrativeInjection),
      tables: groupedObservationTables(observations),
    },
    {
      title: "11. Evidence Validation Summary",
      paragraphs: narrativePlaceholderText("monitoring_priorities", narrativeInjection),
      tables: [table("Validation Summary", validationRows(validation))],
    },
  ];

  return {
    title: "NEVARA Evidence Draft Report",
    subtitle: `${projectName} / ${metrics.run_id}`,
    generatedAt: new Date().toISOString(),
    sections,
  };
}

export class EvidenceReportBuilderService {
  async buildDraftReport(projectId: string, runId: string): Promise<EvidenceReportBuildResult> {
    const run = await storage.getAnalysisRun(runId);
    if (!run || run.projectId !== projectId) {
      throw new Error("Evidence run not found");
    }

    await evidenceExportService.materializeAssets({
      projectId,
      runId,
      attemptRemoteExports: true,
      retries: 1,
    });
    await ensureObservationsArtifact(projectId, runId);

    const validationReport = await validateEvidencePackage(projectId, runId);
    if (validationReport.validation.status !== "pass") {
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
    const model = buildReportModel({
      project,
      organization,
      metrics,
      manifest,
      observations,
      evidenceDir,
      validation: validationReport.validation,
    });
    const outputPath = getDraftReportPath(projectId, runId);
    const result = await exportEvidenceReportDocx(model, outputPath);
    await reportReviewService.createReviewRecord({ projectId, runId, reportPath: result.path });
    const generatedPngs = collectGeneratedPngAssets(manifest, evidenceDir);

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
      if (validationReport.validation.status !== "pass") {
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
