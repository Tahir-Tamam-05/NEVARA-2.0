# Report Review & Approval Workflow

## Purpose

Phase 4C adds an internal review lifecycle for evidence-based DOCX draft reports before release to organisations. It is additive and does not change MRV execution, contributor workflows, AI systems, workflow packs, GCS, or the report builder structure.

## State Machine

Allowed states:

```text
draft
under_review
changes_requested
approved
published
```

Allowed transitions:

```text
draft -> under_review
under_review -> changes_requested
under_review -> approved
changes_requested -> under_review
approved -> published
```

Invalid transitions are rejected by `server/reports/report-review-service.ts`.

## Lifecycle

1. A verifier/admin builds a DOCX draft report.
2. The report builder creates or updates a review record with `status = draft`.
3. A verifier/admin starts review: `draft -> under_review`.
4. During review, the reviewer either requests changes or approves:
   - `under_review -> changes_requested`
   - `under_review -> approved`
5. A changed report can return to review:
   - `changes_requested -> under_review`
6. Only an approved report can be published:
   - `approved -> published`

## Persistence

Migration:

```text
migrations/0011_report_review_workflow.sql
```

Table:

```text
report_reviews
```

Fields:

| Field | Purpose |
|---|---|
| `id` | Review record ID |
| `project_id` | Project ID |
| `run_id` | Evidence run ID |
| `report_path` | Local DOCX draft path |
| `status` | Review lifecycle status |
| `review_notes` | Reviewer notes or requested changes |
| `reviewed_by` | Reviewer user ID |
| `reviewed_at` | Last review action timestamp |
| `published_at` | Publication timestamp |
| `created_at` | Record creation timestamp |
| `updated_at` | Last update timestamp |

In non-database mode, the service persists a local `review.json` alongside the generated draft report under:

```text
reports/{projectId}/{runId}/review.json
```

## API Surface

All endpoints require verifier/admin access.

```http
GET /api/reports/:projectId/:runId/review
POST /api/reports/:projectId/:runId/review/start
POST /api/reports/:projectId/:runId/review/request-changes
POST /api/reports/:projectId/:runId/review/approve
POST /api/reports/:projectId/:runId/review/publish
```

Request body for transition endpoints may include:

```json
{
  "review_notes": "Change notes or approval notes"
}
```

Responses return the full review record.

## Publish Gate

Publishing requires both:

```text
validation.status === "pass"
review.status === "approved"
```

If evidence validation fails or the review record is not approved, publication is rejected.

## Future Organisation Release Workflow

Phase 4C only marks an internal report as `published`. Future release work can add:

- organisation-facing release records
- signed final report versions
- notification delivery
- GCS-backed public/private report storage
- immutable published-report hashes
- revocation or supersession records

## Limitations

- `published` marks internal lifecycle completion; it does not send the report externally.
- No AI-generated narrative is added.
- No GCS or external storage is implemented.
- No UI changes are included.
- No reviewer comment history is stored yet; the current record stores the latest notes.
