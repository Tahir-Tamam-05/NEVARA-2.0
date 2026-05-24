/**
 * Report Release Service — Phase Release Audit
 *
 * Manages:
 * - Release records: report_releases (file-backed or DB)
 * - Audit events:   report_audit_events (file-backed or DB)
 * - Versioning:     tracks v1, v2, v3… per project+runId
 *
 * Constraints:
 * - Published reports are never overwritten.
 * - Released versions become immutable.
 * - Release only allowed when validation.status === "pass" AND review.status === "published".
 * - Previous versions are marked "superseded" when a new release is created.
 */

import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { isDatabaseModeEnabled, getPool } from "../db";
import { reportReviewService } from "./report-review-service";
import { validateEvidencePackage } from "../evidence/evidence-validator";

// ─── Types ────────────────────────────────────────────────────────────────────

export type ReleaseStatus =
  | "draft"
  | "approved"
  | "published"
  | "released"
  | "superseded";

export interface ReportReleaseRecord {
  releaseId: string;
  projectId: string;
  runId: string;
  reportVersion: number;
  isLatest: boolean;
  releasedBy: string | null;
  releasedAt: string | null;
  releaseNotes: string | null;
  status: ReleaseStatus;
  reportPath: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AuditAction =
  | "review_started"
  | "changes_requested"
  | "approved"
  | "published"
  | "released"
  | "version_created"
  | "superseded";

export interface AuditEvent {
  id: string;
  projectId: string;
  runId: string;
  action: AuditAction;
  actor: string | null;
  notes: string | null;
  timestamp: string;
}

export interface ReleaseStore {
  releases: ReportReleaseRecord[];
  events: AuditEvent[];
}

// ─── File paths ───────────────────────────────────────────────────────────────

const RELEASE_BASE_DIR = path.resolve(process.cwd(), "reports");

function releaseStorePath(projectId: string, runId: string): string {
  return path.join(RELEASE_BASE_DIR, projectId, runId, "release-store.json");
}

// ─── File-backed storage helpers ─────────────────────────────────────────────

async function readStore(projectId: string, runId: string): Promise<ReleaseStore> {
  try {
    const content = await fs.promises.readFile(releaseStorePath(projectId, runId), "utf-8");
    return JSON.parse(content) as ReleaseStore;
  } catch {
    return { releases: [], events: [] };
  }
}

async function writeStore(projectId: string, runId: string, store: ReleaseStore): Promise<void> {
  const filePath = releaseStorePath(projectId, runId);
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  await fs.promises.writeFile(filePath, JSON.stringify(store, null, 2), "utf-8");
}

// ─── DB helpers ──────────────────────────────────────────────────────────────

function mapDbRelease(row: any): ReportReleaseRecord {
  return {
    releaseId: row.release_id ?? row.id,
    projectId: row.project_id,
    runId: row.run_id,
    reportVersion: Number(row.report_version ?? 1),
    isLatest: Boolean(row.is_latest),
    releasedBy: row.released_by ?? null,
    releasedAt: row.released_at ? new Date(row.released_at).toISOString() : null,
    releaseNotes: row.release_notes ?? null,
    status: row.status,
    reportPath: row.report_path ?? null,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

function mapDbEvent(row: any): AuditEvent {
  return {
    id: row.id,
    projectId: row.project_id,
    runId: row.run_id,
    action: row.action,
    actor: row.actor ?? null,
    notes: row.notes ?? null,
    timestamp: row.timestamp ? new Date(row.timestamp).toISOString() : new Date().toISOString(),
  };
}

// ─── Service ─────────────────────────────────────────────────────────────────

export class ReportReleaseService {

  // ── Read ──────────────────────────────────────────────────────────────────

  async getReleases(projectId: string, runId: string): Promise<ReportReleaseRecord[]> {
    if (isDatabaseModeEnabled()) {
      try {
        const result = await getPool().query(
          `SELECT * FROM public.report_releases WHERE project_id = $1 AND run_id = $2 ORDER BY report_version ASC`,
          [projectId, runId],
        );
        return result.rows.map(mapDbRelease);
      } catch {
        // table may not exist — fall through to file
      }
    }
    const store = await readStore(projectId, runId);
    return store.releases.sort((a, b) => a.reportVersion - b.reportVersion);
  }

  async getLatestRelease(projectId: string, runId: string): Promise<ReportReleaseRecord | null> {
    const releases = await this.getReleases(projectId, runId);
    return releases.filter((r) => r.isLatest)[0] ?? releases[releases.length - 1] ?? null;
  }

  async getAuditEvents(projectId: string, runId: string): Promise<AuditEvent[]> {
    if (isDatabaseModeEnabled()) {
      try {
        const result = await getPool().query(
          `SELECT * FROM public.report_audit_events WHERE project_id = $1 AND run_id = $2 ORDER BY timestamp ASC`,
          [projectId, runId],
        );
        return result.rows.map(mapDbEvent);
      } catch {
        // table may not exist — fall through to file
      }
    }
    const store = await readStore(projectId, runId);
    return store.events.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  }

  // ── Audit event writer ────────────────────────────────────────────────────

  async appendAuditEvent(params: {
    projectId: string;
    runId: string;
    action: AuditAction;
    actor: string | null;
    notes?: string | null;
  }): Promise<AuditEvent> {
    const event: AuditEvent = {
      id: randomUUID(),
      projectId: params.projectId,
      runId: params.runId,
      action: params.action,
      actor: params.actor,
      notes: params.notes ?? null,
      timestamp: new Date().toISOString(),
    };

    if (isDatabaseModeEnabled()) {
      try {
        await getPool().query(
          `INSERT INTO public.report_audit_events (id, project_id, run_id, action, actor, notes, timestamp)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT DO NOTHING`,
          [event.id, params.projectId, params.runId, params.action, params.actor, params.notes ?? null, event.timestamp],
        );
        return event;
      } catch {
        // fall through to file
      }
    }

    const store = await readStore(params.projectId, params.runId);
    store.events.push(event);
    await writeStore(params.projectId, params.runId, store);
    return event;
  }

  // ── Release workflow ──────────────────────────────────────────────────────

  /**
   * Create a new release record from a published report.
   * Gates: validation must pass AND review must be published.
   * Marks all previous releases as superseded.
   */
  async createRelease(params: {
    projectId: string;
    runId: string;
    actor: string | null;
    releaseNotes?: string | null;
    reportPath?: string | null;
  }): Promise<ReportReleaseRecord> {
    // Gate 1: validation must pass
    const validationResult = await validateEvidencePackage(params.projectId, params.runId);
    if (validationResult.validation.status !== "pass") {
      throw new Error("Cannot release report: evidence validation is not pass.");
    }

    // Gate 2: review must be published
    const review = await reportReviewService.getReview(params.projectId, params.runId);
    if (!review) {
      throw new Error("Cannot release report: no review record found. Build and review the report first.");
    }
    if (review.status !== "published") {
      throw new Error(`Cannot release report: review status is "${review.status}". Report must be published before release.`);
    }

    const now = new Date().toISOString();

    if (isDatabaseModeEnabled()) {
      try {
        const pool = getPool();

        // Get next version number
        const countResult = await pool.query(
          `SELECT COALESCE(MAX(report_version), 0) AS max_ver FROM public.report_releases WHERE project_id = $1 AND run_id = $2`,
          [params.projectId, params.runId],
        );
        const nextVersion = Number(countResult.rows[0]?.max_ver ?? 0) + 1;

        // Mark previous as superseded
        await pool.query(
          `UPDATE public.report_releases SET status = 'superseded', is_latest = false, updated_at = NOW()
           WHERE project_id = $1 AND run_id = $2 AND status = 'released'`,
          [params.projectId, params.runId],
        );

        const releaseId = randomUUID();
        const result = await pool.query(
          `INSERT INTO public.report_releases
             (release_id, project_id, run_id, report_version, is_latest, released_by, released_at, release_notes, status, report_path, created_at, updated_at)
           VALUES ($1, $2, $3, $4, true, $5, $6, $7, 'released', $8, $9, $9)
           RETURNING *`,
          [releaseId, params.projectId, params.runId, nextVersion, params.actor, now, params.releaseNotes ?? null, params.reportPath ?? null, now],
        );
        const record = mapDbRelease(result.rows[0]);
        await this.appendAuditEvent({ projectId: params.projectId, runId: params.runId, action: "released", actor: params.actor, notes: params.releaseNotes });
        return record;
      } catch (dbErr: any) {
        // If table does not exist, fall through to file mode
        if (!String(dbErr?.message).includes("does not exist")) throw dbErr;
      }
    }

    // File mode
    const store = await readStore(params.projectId, params.runId);
    const nextVersion = store.releases.length > 0
      ? Math.max(...store.releases.map((r) => r.reportVersion)) + 1
      : 1;

    // Mark existing "released" as superseded
    for (const r of store.releases) {
      if (r.status === "released") {
        r.status = "superseded";
        r.isLatest = false;
        r.updatedAt = now;
      }
    }

    const record: ReportReleaseRecord = {
      releaseId: randomUUID(),
      projectId: params.projectId,
      runId: params.runId,
      reportVersion: nextVersion,
      isLatest: true,
      releasedBy: params.actor,
      releasedAt: now,
      releaseNotes: params.releaseNotes ?? null,
      status: "released",
      reportPath: params.reportPath ?? review.reportPath ?? null,
      createdAt: now,
      updatedAt: now,
    };

    store.releases.push(record);
    store.events.push({
      id: randomUUID(),
      projectId: params.projectId,
      runId: params.runId,
      action: "released",
      actor: params.actor,
      notes: params.releaseNotes ?? null,
      timestamp: now,
    });

    await writeStore(params.projectId, params.runId, store);
    return record;
  }

  /**
   * Sync audit events from the review record into the audit log.
   * Called on GET to backfill any review transitions not yet in the audit store.
   */
  async syncReviewAuditEvents(projectId: string, runId: string): Promise<void> {
    const review = await reportReviewService.getReview(projectId, runId);
    if (!review) return;

    const store = await readStore(projectId, runId);
    const existingActions = new Set(store.events.map((e) => e.action));

    const eventsToAdd: AuditEvent[] = [];

    if (review.status !== "draft" && !existingActions.has("review_started")) {
      eventsToAdd.push({
        id: randomUUID(),
        projectId,
        runId,
        action: "review_started",
        actor: review.reviewedBy ?? null,
        notes: null,
        timestamp: review.reviewedAt ?? review.createdAt,
      });
    }

    if (["approved", "published"].includes(review.status) && !existingActions.has("approved")) {
      eventsToAdd.push({
        id: randomUUID(),
        projectId,
        runId,
        action: "approved",
        actor: review.reviewedBy ?? null,
        notes: review.reviewNotes ?? null,
        timestamp: review.reviewedAt ?? review.updatedAt,
      });
    }

    if (review.status === "published" && !existingActions.has("published")) {
      eventsToAdd.push({
        id: randomUUID(),
        projectId,
        runId,
        action: "published",
        actor: review.reviewedBy ?? null,
        notes: null,
        timestamp: review.publishedAt ?? review.updatedAt,
      });
    }

    if (review.status === "changes_requested" && !existingActions.has("changes_requested")) {
      eventsToAdd.push({
        id: randomUUID(),
        projectId,
        runId,
        action: "changes_requested",
        actor: review.reviewedBy ?? null,
        notes: review.reviewNotes ?? null,
        timestamp: review.reviewedAt ?? review.updatedAt,
      });
    }

    if (eventsToAdd.length > 0) {
      store.events.push(...eventsToAdd);
      store.events.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
      await writeStore(projectId, runId, store);
    }
  }
}

export const reportReleaseService = new ReportReleaseService();
