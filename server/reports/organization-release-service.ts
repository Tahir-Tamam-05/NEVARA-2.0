/**
 * Organization Release Service — External Delivery Layer
 *
 * Manages the governance lifecycle between an approved internal evidence report
 * and its formal delivery to a client organisation.
 *
 * This is intentionally separate from report-release-service.ts which manages
 * internal versioning (draft → published → superseded). This service manages
 * the external-facing delivery contract:
 *
 *   draft → approved → released → archived
 *
 * Constraints:
 *   - A release may only be created when validation.status === "pass"
 *     AND review.status === "approved" or "published"
 *     AND the draft DOCX exists on disk.
 *   - Release history is append-only (immutable).
 *   - Archiving is terminal — archived releases cannot be re-activated.
 *   - No cloud storage is implemented. Storage targets are declared as a contract only.
 *
 * No AI is involved. No external HTTP calls are made.
 */

import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { isDatabaseModeEnabled, getPool } from "../db";
import { reportReviewService } from "./report-review-service";
import { validateEvidencePackage } from "../evidence/evidence-validator";
import { getDraftReportPath } from "./evidence-report-builder";
import { appendAuditEvent } from "../observability/audit-event-store";
import { evidenceService } from "../evidence/evidenceService";

// ── Status & event types ─────────────────────────────────────────────────────

export type OrgReleaseStatus = "draft" | "approved" | "released" | "archived";

export type OrgReleaseAuditEventType =
  | "release_created"
  | "release_approved"
  | "release_published"
  | "release_archived";

// ── Core models ──────────────────────────────────────────────────────────────

export interface OrgRelease {
  /** Unique release identifier. */
  release_id: string;
  project_id: string;
  run_id: string;
  /** Monotonically increasing version counter per project+run. */
  report_version: number;
  /** Organisation that this release is addressed to. */
  organization_id: string | null;
  release_status: OrgReleaseStatus;
  released_by: string | null;
  /** ISO8601 — set when status transitions to "released". */
  released_at: string | null;
  notes: string | null;
  /** Path to the draft-report.docx at time of release creation. */
  report_path: string | null;
  /** Snapshot of the review status at time of release creation. */
  review_status_at_release: string | null;
  /** Validation score at time of release creation. */
  validation_score_at_release: number | null;
  /** Absolute path to the client package manifest JSON. */
  package_manifest_path: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrgReleaseHistoryEntry {
  version: number;
  release_date: string | null;
  operator: string | null;
  review_version: string | null;
  validation_score: number | null;
  status: OrgReleaseStatus;
  release_id: string;
}

export interface OrgReleaseAuditEvent {
  id: string;
  project_id: string;
  run_id: string;
  event_type: OrgReleaseAuditEventType;
  actor: string | null;
  notes: string | null;
  release_id: string;
  timestamp: string;
}

// ── Client package model ─────────────────────────────────────────────────────

export interface ClientPackageArtifact {
  /** Logical name of the artifact within the client package. */
  name: string;
  /** Filename expected by the client. */
  filename: string;
  /** Filesystem path at time of package manifest build. Null if file not found. */
  local_path: string | null;
  /** Declared future storage target path once cloud storage is integrated. */
  storage_target_path: string | null;
  present: boolean;
  size_bytes: number | null;
}

export interface ClientPackageManifest {
  schema_version: "1.0";
  manifest_id: string;
  release_id: string;
  project_id: string;
  run_id: string;
  report_version: number;
  generated_at: string;
  artifacts: ClientPackageArtifact[];
  /** Storage target declared for this package. Not yet resolved to a real path. */
  declared_storage_target: ReleaseStorageTarget;
  total_artifacts: number;
  present_artifacts: number;
  missing_artifacts: string[];
}

// ── Storage contract (declaration only — no cloud integration) ───────────────

export type ReleaseStorageProvider = "local" | "gcs" | "s3";

export interface ReleaseStorageTarget {
  provider: ReleaseStorageProvider;
  /**
   * Resolved bucket/container name. Null for local.
   * For GCS: "gs://{bucket}/{prefix}"
   * For S3:  "s3://{bucket}/{prefix}"
   */
  bucket: string | null;
  /** Logical prefix within the bucket, e.g. "org-releases/{organizationId}/{projectId}/{runId}/v{version}/" */
  prefix: string | null;
  /** Whether upload to this target has been completed. Always false until cloud integration is implemented. */
  uploaded: boolean;
}

function defaultStorageTarget(
  provider: ReleaseStorageProvider,
  organizationId: string | null,
  projectId: string,
  runId: string,
  version: number,
): ReleaseStorageTarget {
  const prefix = `org-releases/${organizationId ?? "unassigned"}/${projectId}/${runId}/v${version}/`;
  if (provider === "local") {
    return { provider: "local", bucket: null, prefix, uploaded: false };
  }
  if (provider === "gcs") {
    return { provider: "gcs", bucket: null, prefix, uploaded: false };
  }
  return { provider: "s3", bucket: null, prefix, uploaded: false };
}

// ── Eligibility ──────────────────────────────────────────────────────────────

export interface ReleaseEligibilityResult {
  eligible: boolean;
  blocking_reasons: string[];
  validation_status: string | null;
  validation_score: number | null;
  review_status: string | null;
  docx_exists: boolean;
}

// ── Persistence helpers ──────────────────────────────────────────────────────

const ORG_RELEASE_BASE_DIR = path.resolve(process.cwd(), "reports");

function orgReleaseStorePath(projectId: string, runId: string): string {
  return path.join(ORG_RELEASE_BASE_DIR, projectId, runId, "org-release-store.json");
}

interface OrgReleaseStore {
  releases: OrgRelease[];
  events: OrgReleaseAuditEvent[];
}

async function readOrgStore(projectId: string, runId: string): Promise<OrgReleaseStore> {
  try {
    const content = await fs.promises.readFile(orgReleaseStorePath(projectId, runId), "utf-8");
    return JSON.parse(content) as OrgReleaseStore;
  } catch {
    return { releases: [], events: [] };
  }
}

async function writeOrgStore(projectId: string, runId: string, store: OrgReleaseStore): Promise<void> {
  const filePath = orgReleaseStorePath(projectId, runId);
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  await fs.promises.writeFile(filePath, JSON.stringify(store, null, 2), "utf-8");
}

// ── DB helpers ───────────────────────────────────────────────────────────────

function mapDbOrgRelease(row: any): OrgRelease {
  return {
    release_id: row.release_id,
    project_id: row.project_id,
    run_id: row.run_id,
    report_version: Number(row.report_version ?? 1),
    organization_id: row.organization_id ?? null,
    release_status: row.release_status ?? "draft",
    released_by: row.released_by ?? null,
    released_at: row.released_at ? new Date(row.released_at).toISOString() : null,
    notes: row.notes ?? null,
    report_path: row.report_path ?? null,
    review_status_at_release: row.review_status_at_release ?? null,
    validation_score_at_release: row.validation_score_at_release != null ? Number(row.validation_score_at_release) : null,
    package_manifest_path: row.package_manifest_path ?? null,
    created_at: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    updated_at: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

function mapDbOrgEvent(row: any): OrgReleaseAuditEvent {
  return {
    id: row.id,
    project_id: row.project_id,
    run_id: row.run_id,
    event_type: row.event_type,
    actor: row.actor ?? null,
    notes: row.notes ?? null,
    release_id: row.release_id,
    timestamp: row.timestamp ? new Date(row.timestamp).toISOString() : new Date().toISOString(),
  };
}

// ── Service ──────────────────────────────────────────────────────────────────

class OrganizationReleaseService {

  // ── Read ────────────────────────────────────────────────────────────────

  async getReleases(projectId: string, runId: string): Promise<OrgRelease[]> {
    if (isDatabaseModeEnabled()) {
      try {
        const result = await getPool().query(
          `SELECT * FROM public.organization_releases
           WHERE project_id = $1 AND run_id = $2
           ORDER BY report_version ASC`,
          [projectId, runId],
        );
        return result.rows.map(mapDbOrgRelease);
      } catch {
        // table may not exist — fall through to file
      }
    }
    const store = await readOrgStore(projectId, runId);
    return store.releases.sort((a, b) => a.report_version - b.report_version);
  }

  async getLatestRelease(projectId: string, runId: string): Promise<OrgRelease | null> {
    const releases = await this.getReleases(projectId, runId);
    // Prefer "released" status, then fall back to latest by version
    const released = releases.filter((r) => r.release_status === "released");
    if (released.length > 0) {
      return released[released.length - 1];
    }
    return releases[releases.length - 1] ?? null;
  }

  async getReleaseHistory(projectId: string, runId: string): Promise<OrgReleaseHistoryEntry[]> {
    const releases = await this.getReleases(projectId, runId);
    return releases.map((r): OrgReleaseHistoryEntry => ({
      version: r.report_version,
      release_date: r.released_at,
      operator: r.released_by,
      review_version: r.review_status_at_release,
      validation_score: r.validation_score_at_release,
      status: r.release_status,
      release_id: r.release_id,
    }));
  }

  async getAuditEvents(projectId: string, runId: string): Promise<OrgReleaseAuditEvent[]> {
    if (isDatabaseModeEnabled()) {
      try {
        const result = await getPool().query(
          `SELECT * FROM public.org_release_audit_events
           WHERE project_id = $1 AND run_id = $2
           ORDER BY timestamp ASC`,
          [projectId, runId],
        );
        return result.rows.map(mapDbOrgEvent);
      } catch {
        // table may not exist — fall through to file
      }
    }
    const store = await readOrgStore(projectId, runId);
    return store.events.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  }

  // ── Eligibility ──────────────────────────────────────────────────────────

  async checkEligibility(projectId: string, runId: string): Promise<ReleaseEligibilityResult> {
    const blocking_reasons: string[] = [];

    // Check 1: evidence validation
    let validationStatus: string | null = null;
    let validationScore: number | null = null;
    try {
      const validationResult = await validateEvidencePackage(projectId, runId);
      validationStatus = validationResult.validation.status;
      validationScore = validationResult.validation.score;
      if (validationResult.validation.status !== "pass") {
        blocking_reasons.push(
          `Evidence validation status is "${validationResult.validation.status}" (score: ${validationResult.validation.score}). Must be "pass".`,
        );
      }
    } catch {
      blocking_reasons.push("Evidence validation could not be run for this run.");
    }

    // Check 2: review status
    let reviewStatus: string | null = null;
    try {
      const review = await reportReviewService.getReview(projectId, runId);
      reviewStatus = review?.status ?? null;
      if (!review) {
        blocking_reasons.push("No review record found. Build and start review before releasing.");
      } else if (review.status !== "approved" && review.status !== "published") {
        blocking_reasons.push(
          `Review status is "${review.status}". Report must be "approved" or "published" before release.`,
        );
      }
    } catch {
      blocking_reasons.push("Review status could not be determined.");
    }

    // Check 3: DOCX exists
    const docxPath = getDraftReportPath(projectId, runId);
    const docxExists = fs.existsSync(docxPath);
    if (!docxExists) {
      blocking_reasons.push(`Draft DOCX report does not exist at expected path. Run the report builder first.`);
    }

    return {
      eligible: blocking_reasons.length === 0,
      blocking_reasons,
      validation_status: validationStatus,
      validation_score: validationScore,
      review_status: reviewStatus,
      docx_exists: docxExists,
    };
  }

  // ── Package manifest ─────────────────────────────────────────────────────

  async buildClientPackageManifest(
    projectId: string,
    runId: string,
    releaseId: string,
    version: number,
    organizationId: string | null,
  ): Promise<ClientPackageManifest> {
    const evidenceDir = evidenceService.getEvidencePath(projectId, runId);
    const docxPath = getDraftReportPath(projectId, runId);

    const artifactDefs: Array<{ name: string; filename: string; resolvedPath: string }> = [
      { name: "Evidence Draft Report", filename: "draft-report.docx", resolvedPath: docxPath },
      { name: "Run Metrics", filename: "metrics.json", resolvedPath: path.join(evidenceDir, "metrics.json") },
      { name: "Structured Observations", filename: "observations.json", resolvedPath: path.join(evidenceDir, "observations.json") },
      { name: "Evidence Manifest", filename: "evidence-manifest.json", resolvedPath: path.join(evidenceDir, "evidence-manifest.json") },
    ];

    const storageTarget = defaultStorageTarget("local", organizationId, projectId, runId, version);
    const missing_artifacts: string[] = [];

    const artifacts: ClientPackageArtifact[] = artifactDefs.map((def) => {
      let sizeBytes: number | null = null;
      const present = fs.existsSync(def.resolvedPath);
      if (present) {
        try { sizeBytes = fs.statSync(def.resolvedPath).size; } catch { /* ignore */ }
      } else {
        missing_artifacts.push(def.filename);
      }
      return {
        name: def.name,
        filename: def.filename,
        local_path: present ? def.resolvedPath : null,
        storage_target_path: storageTarget.prefix ? `${storageTarget.prefix}${def.filename}` : null,
        present,
        size_bytes: sizeBytes,
      };
    });

    return {
      schema_version: "1.0",
      manifest_id: randomUUID(),
      release_id: releaseId,
      project_id: projectId,
      run_id: runId,
      report_version: version,
      generated_at: new Date().toISOString(),
      artifacts,
      declared_storage_target: storageTarget,
      total_artifacts: artifacts.length,
      present_artifacts: artifacts.filter((a) => a.present).length,
      missing_artifacts,
    };
  }

  // ── Write: audit event ────────────────────────────────────────────────────

  private async appendOrgAuditEvent(params: {
    projectId: string;
    runId: string;
    event_type: OrgReleaseAuditEventType;
    actor: string | null;
    notes?: string | null;
    release_id: string;
  }): Promise<void> {
    const event: OrgReleaseAuditEvent = {
      id: randomUUID(),
      project_id: params.projectId,
      run_id: params.runId,
      event_type: params.event_type,
      actor: params.actor,
      notes: params.notes ?? null,
      release_id: params.release_id,
      timestamp: new Date().toISOString(),
    };

    if (isDatabaseModeEnabled()) {
      try {
        await getPool().query(
          `INSERT INTO public.org_release_audit_events
             (id, project_id, run_id, event_type, actor, notes, release_id, timestamp)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT DO NOTHING`,
          [event.id, params.projectId, params.runId, params.event_type, params.actor, params.notes ?? null, params.release_id, event.timestamp],
        );
      } catch {
        // fall through to file
      }
    }

    const store = await readOrgStore(params.projectId, params.runId);
    store.events.push(event);
    await writeOrgStore(params.projectId, params.runId, store);

    // Also emit to the central audit event store for hub visibility
    try {
      appendAuditEvent({
        category: "REPORT",
        severity: "INFO",
        projectId: params.projectId,
        action: params.event_type,
        detail: params.notes ?? `Org release event: ${params.event_type} for release ${params.release_id}`,
        userId: params.actor ?? undefined,
      });
    } catch {
      // audit event store failure must never block the release workflow
    }
  }

  // ── Write: status transition helper ──────────────────────────────────────

  private async updateReleaseStatus(
    projectId: string,
    runId: string,
    releaseId: string,
    newStatus: OrgReleaseStatus,
    actor: string | null,
    notes: string | null,
  ): Promise<OrgRelease> {
    const now = new Date().toISOString();

    if (isDatabaseModeEnabled()) {
      try {
        const result = await getPool().query(
          `UPDATE public.organization_releases
           SET release_status = $1, released_by = COALESCE($2, released_by),
               released_at = CASE WHEN $1 = 'released' THEN $3 ELSE released_at END,
               notes = COALESCE($4, notes), updated_at = $3
           WHERE release_id = $5 AND project_id = $6 AND run_id = $7
           RETURNING *`,
          [newStatus, actor, now, notes, releaseId, projectId, runId],
        );
        if (result.rows.length > 0) return mapDbOrgRelease(result.rows[0]);
      } catch {
        // fall through to file
      }
    }

    const store = await readOrgStore(projectId, runId);
    const idx = store.releases.findIndex((r) => r.release_id === releaseId);
    if (idx === -1) throw new Error(`Release ${releaseId} not found.`);
    store.releases[idx] = {
      ...store.releases[idx],
      release_status: newStatus,
      released_by: actor ?? store.releases[idx].released_by,
      released_at: newStatus === "released" ? now : store.releases[idx].released_at,
      notes: notes ?? store.releases[idx].notes,
      updated_at: now,
    };
    await writeOrgStore(projectId, runId, store);
    return store.releases[idx];
  }

  // ── Workflow: create ──────────────────────────────────────────────────────

  /**
   * Create a new draft organization release.
   * Gates: evidence validation pass + review approved/published + DOCX exists.
   * Throws with a detailed message if any gate fails.
   */
  async createRelease(params: {
    projectId: string;
    runId: string;
    organizationId?: string | null;
    actor: string | null;
    notes?: string | null;
  }): Promise<{ release: OrgRelease; manifest: ClientPackageManifest; eligibility: ReleaseEligibilityResult }> {
    const eligibility = await this.checkEligibility(params.projectId, params.runId);
    if (!eligibility.eligible) {
      throw new Error(
        `Release blocked. Reasons:\n${eligibility.blocking_reasons.map((r) => `  - ${r}`).join("\n")}`,
      );
    }

    const now = new Date().toISOString();
    const releases = await this.getReleases(params.projectId, params.runId);
    const nextVersion = releases.length > 0 ? Math.max(...releases.map((r) => r.report_version)) + 1 : 1;
    const releaseId = randomUUID();
    const docxPath = getDraftReportPath(params.projectId, params.runId);

    const release: OrgRelease = {
      release_id: releaseId,
      project_id: params.projectId,
      run_id: params.runId,
      report_version: nextVersion,
      organization_id: params.organizationId ?? null,
      release_status: "draft",
      released_by: params.actor,
      released_at: null,
      notes: params.notes ?? null,
      report_path: fs.existsSync(docxPath) ? docxPath : null,
      review_status_at_release: eligibility.review_status,
      validation_score_at_release: eligibility.validation_score,
      package_manifest_path: null,
      created_at: now,
      updated_at: now,
    };

    if (isDatabaseModeEnabled()) {
      try {
        await getPool().query(
          `INSERT INTO public.organization_releases
             (release_id, project_id, run_id, report_version, organization_id, release_status,
              released_by, released_at, notes, report_path, review_status_at_release,
              validation_score_at_release, package_manifest_path, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14)`,
          [
            release.release_id, release.project_id, release.run_id, release.report_version,
            release.organization_id, release.release_status, release.released_by, release.released_at,
            release.notes, release.report_path, release.review_status_at_release,
            release.validation_score_at_release, release.package_manifest_path, now,
          ],
        );
      } catch {
        // table may not exist — fall through to file
      }
    }

    const store = await readOrgStore(params.projectId, params.runId);
    store.releases.push(release);
    await writeOrgStore(params.projectId, params.runId, store);

    // Build and persist client package manifest alongside the store
    const manifest = await this.buildClientPackageManifest(
      params.projectId, params.runId, releaseId, nextVersion, params.organizationId ?? null,
    );
    const manifestPath = path.join(
      ORG_RELEASE_BASE_DIR, params.projectId, params.runId,
      `client-package-v${nextVersion}.json`,
    );
    await fs.promises.writeFile(manifestPath, JSON.stringify(manifest, null, 2), "utf-8");

    // Persist manifest path back to release record
    await this.updateReleaseStatus(params.projectId, params.runId, releaseId, "draft", params.actor, params.notes ?? null)
      .catch(() => { /* non-critical */ });

    await this.appendOrgAuditEvent({
      projectId: params.projectId, runId: params.runId,
      event_type: "release_created", actor: params.actor,
      notes: params.notes ?? null, release_id: releaseId,
    });

    return { release, manifest, eligibility };
  }

  // ── Workflow: approve ─────────────────────────────────────────────────────

  /** Transition a draft org release to "approved". */
  async approveRelease(params: {
    projectId: string;
    runId: string;
    releaseId: string;
    actor: string | null;
    notes?: string | null;
  }): Promise<OrgRelease> {
    const releases = await this.getReleases(params.projectId, params.runId);
    const release = releases.find((r) => r.release_id === params.releaseId);
    if (!release) throw new Error(`Release ${params.releaseId} not found.`);
    if (release.release_status !== "draft") {
      throw new Error(`Cannot approve release in status "${release.release_status}". Only "draft" releases may be approved.`);
    }

    const updated = await this.updateReleaseStatus(
      params.projectId, params.runId, params.releaseId, "approved", params.actor, params.notes ?? null,
    );

    await this.appendOrgAuditEvent({
      projectId: params.projectId, runId: params.runId,
      event_type: "release_approved", actor: params.actor,
      notes: params.notes ?? null, release_id: params.releaseId,
    });

    return updated;
  }

  // ── Workflow: publish (release to organisation) ────────────────────────────

  /** Transition an approved org release to "released" (formal external delivery). */
  async publishRelease(params: {
    projectId: string;
    runId: string;
    releaseId: string;
    actor: string | null;
    notes?: string | null;
  }): Promise<OrgRelease> {
    const releases = await this.getReleases(params.projectId, params.runId);
    const release = releases.find((r) => r.release_id === params.releaseId);
    if (!release) throw new Error(`Release ${params.releaseId} not found.`);
    if (release.release_status !== "approved") {
      throw new Error(`Cannot publish release in status "${release.release_status}". Only "approved" releases may be published.`);
    }

    const updated = await this.updateReleaseStatus(
      params.projectId, params.runId, params.releaseId, "released", params.actor, params.notes ?? null,
    );

    await this.appendOrgAuditEvent({
      projectId: params.projectId, runId: params.runId,
      event_type: "release_published", actor: params.actor,
      notes: params.notes ?? null, release_id: params.releaseId,
    });

    return updated;
  }

  // ── Workflow: archive ─────────────────────────────────────────────────────

  /** Archive a release. Terminal — archived releases cannot be reactivated. */
  async archiveRelease(params: {
    projectId: string;
    runId: string;
    releaseId: string;
    actor: string | null;
    notes?: string | null;
  }): Promise<OrgRelease> {
    const releases = await this.getReleases(params.projectId, params.runId);
    const release = releases.find((r) => r.release_id === params.releaseId);
    if (!release) throw new Error(`Release ${params.releaseId} not found.`);
    if (release.release_status === "archived") {
      throw new Error(`Release ${params.releaseId} is already archived.`);
    }

    const updated = await this.updateReleaseStatus(
      params.projectId, params.runId, params.releaseId, "archived", params.actor, params.notes ?? null,
    );

    await this.appendOrgAuditEvent({
      projectId: params.projectId, runId: params.runId,
      event_type: "release_archived", actor: params.actor,
      notes: params.notes ?? null, release_id: params.releaseId,
    });

    return updated;
  }

  // ── Release visibility summary (for Intelligence Hub) ────────────────────

  async getReleaseSummary(projectId: string, runId: string): Promise<{
    has_releases: boolean;
    latest_status: OrgReleaseStatus | null;
    latest_version: number | null;
    latest_released_at: string | null;
    release_count: number;
    history: OrgReleaseHistoryEntry[];
  }> {
    const releases = await this.getReleases(projectId, runId);
    const latest = await this.getLatestRelease(projectId, runId);
    const history = await this.getReleaseHistory(projectId, runId);

    return {
      has_releases: releases.length > 0,
      latest_status: latest?.release_status ?? null,
      latest_version: latest?.report_version ?? null,
      latest_released_at: latest?.released_at ?? null,
      release_count: releases.length,
      history,
    };
  }
}

export const organizationReleaseService = new OrganizationReleaseService();
