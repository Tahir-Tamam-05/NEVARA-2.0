import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { isDatabaseModeEnabled, getPool } from "../db";
import { validateEvidencePackage } from "../evidence/evidence-validator";

export type ReportReviewStatus =
  | "draft"
  | "under_review"
  | "changes_requested"
  | "approved"
  | "published";

export interface ReportReviewRecord {
  id: string;
  projectId: string;
  runId: string;
  reportPath: string;
  status: ReportReviewStatus;
  reviewNotes: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const REVIEW_REPORTS_BASE_DIR = path.resolve(process.cwd(), "reports");

const VALID_TRANSITIONS: Record<ReportReviewStatus, ReportReviewStatus[]> = {
  draft: ["under_review"],
  under_review: ["changes_requested", "approved"],
  changes_requested: ["under_review"],
  approved: ["published"],
  published: [],
};

function reviewJsonPath(projectId: string, runId: string): string {
  return path.join(REVIEW_REPORTS_BASE_DIR, projectId, runId, "review.json");
}

function mapDbRow(row: any): ReportReviewRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    runId: row.run_id,
    reportPath: row.report_path,
    status: row.status,
    reviewNotes: row.review_notes ?? null,
    reviewedBy: row.reviewed_by ?? null,
    reviewedAt: row.reviewed_at ? new Date(row.reviewed_at).toISOString() : null,
    publishedAt: row.published_at ? new Date(row.published_at).toISOString() : null,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

async function readFallback(projectId: string, runId: string): Promise<ReportReviewRecord | null> {
  try {
    const content = await fs.promises.readFile(reviewJsonPath(projectId, runId), "utf-8");
    return JSON.parse(content) as ReportReviewRecord;
  } catch {
    return null;
  }
}

async function writeFallback(record: ReportReviewRecord): Promise<ReportReviewRecord> {
  const filePath = reviewJsonPath(record.projectId, record.runId);
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  await fs.promises.writeFile(filePath, JSON.stringify(record, null, 2), "utf-8");
  return record;
}

function assertTransition(current: ReportReviewStatus, next: ReportReviewStatus): void {
  if (!VALID_TRANSITIONS[current].includes(next)) {
    throw new Error(`Invalid report review transition: ${current} -> ${next}`);
  }
}

export class ReportReviewService {
  async createReviewRecord(params: {
    projectId: string;
    runId: string;
    reportPath: string;
  }): Promise<ReportReviewRecord> {
    if (isDatabaseModeEnabled()) {
      const result = await getPool().query(
        `
          INSERT INTO public.report_reviews (id, project_id, run_id, report_path, status)
          VALUES ($1, $2, $3, $4, 'draft')
          ON CONFLICT (project_id, run_id)
          DO UPDATE SET report_path = EXCLUDED.report_path, updated_at = NOW()
          RETURNING *
        `,
        [randomUUID(), params.projectId, params.runId, params.reportPath],
      );
      return mapDbRow(result.rows[0]);
    }

    const existing = await readFallback(params.projectId, params.runId);
    if (existing) {
      return writeFallback({
        ...existing,
        reportPath: params.reportPath,
        updatedAt: new Date().toISOString(),
      });
    }

    const now = new Date().toISOString();
    return writeFallback({
      id: randomUUID(),
      projectId: params.projectId,
      runId: params.runId,
      reportPath: params.reportPath,
      status: "draft",
      reviewNotes: null,
      reviewedBy: null,
      reviewedAt: null,
      publishedAt: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  async getReview(projectId: string, runId: string): Promise<ReportReviewRecord | null> {
    if (isDatabaseModeEnabled()) {
      const result = await getPool().query(
        "SELECT * FROM public.report_reviews WHERE project_id = $1 AND run_id = $2 LIMIT 1",
        [projectId, runId],
      );
      return result.rows[0] ? mapDbRow(result.rows[0]) : null;
    }

    return readFallback(projectId, runId);
  }

  async transition(params: {
    projectId: string;
    runId: string;
    nextStatus: ReportReviewStatus;
    reviewerId: string | null;
    reviewNotes?: string | null;
  }): Promise<ReportReviewRecord> {
    const existing = await this.getReview(params.projectId, params.runId);
    if (!existing) throw new Error("Report review record not found. Build the draft report first.");
    assertTransition(existing.status, params.nextStatus);

    if (params.nextStatus === "published") {
      const validation = await validateEvidencePackage(params.projectId, params.runId);
      if (validation.validation.status !== "pass") {
        throw new Error("Cannot publish report because evidence validation is not pass");
      }
      if (existing.status !== "approved") {
        throw new Error("Cannot publish report before approval");
      }
    }

    const now = new Date().toISOString();
    const reviewedAt = params.nextStatus === "under_review"
      ? existing.reviewedAt
      : now;
    const publishedAt = params.nextStatus === "published" ? now : existing.publishedAt;
    const reviewNotes = params.reviewNotes !== undefined ? params.reviewNotes : existing.reviewNotes;

    if (isDatabaseModeEnabled()) {
      const result = await getPool().query(
        `
          UPDATE public.report_reviews
          SET status = $3,
              review_notes = $4,
              reviewed_by = $5,
              reviewed_at = $6,
              published_at = $7,
              updated_at = NOW()
          WHERE project_id = $1 AND run_id = $2
          RETURNING *
        `,
        [
          params.projectId,
          params.runId,
          params.nextStatus,
          reviewNotes,
          params.reviewerId,
          reviewedAt,
          publishedAt,
        ],
      );
      if (!result.rows[0]) throw new Error("Report review record not found");
      return mapDbRow(result.rows[0]);
    }

    return writeFallback({
      ...existing,
      status: params.nextStatus,
      reviewNotes,
      reviewedBy: params.reviewerId,
      reviewedAt,
      publishedAt,
      updatedAt: now,
    });
  }

  startReview(projectId: string, runId: string, reviewerId: string | null, notes?: string | null): Promise<ReportReviewRecord> {
    return this.transition({ projectId, runId, nextStatus: "under_review", reviewerId, reviewNotes: notes ?? null });
  }

  requestChanges(projectId: string, runId: string, reviewerId: string | null, notes?: string | null): Promise<ReportReviewRecord> {
    return this.transition({ projectId, runId, nextStatus: "changes_requested", reviewerId, reviewNotes: notes ?? null });
  }

  approve(projectId: string, runId: string, reviewerId: string | null, notes?: string | null): Promise<ReportReviewRecord> {
    return this.transition({ projectId, runId, nextStatus: "approved", reviewerId, reviewNotes: notes ?? null });
  }

  publish(projectId: string, runId: string, reviewerId: string | null, notes?: string | null): Promise<ReportReviewRecord> {
    return this.transition({ projectId, runId, nextStatus: "published", reviewerId, reviewNotes: notes });
  }
}

export const reportReviewService = new ReportReviewService();
