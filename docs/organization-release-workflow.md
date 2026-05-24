# Organization Release Workflow

**Status:** Implemented — architecture and governance layer only. No cloud storage or external delivery is wired.

---

## Purpose

The Organization Release Workflow is the final governance layer between an internally approved evidence report and its formal delivery to a client organisation.

It is intentionally separate from the internal report versioning system (`report-release-service.ts`, migration 0012). The internal system manages the `published → released → superseded` audit trail for NEVARA operators. This system manages the external-facing delivery contract addressed to a specific `organization_id`.

---

## Architecture Boundary

```
Internal review lifecycle (report-review-service.ts):
  draft → under_review → changes_requested → approved → published

Internal versioning (report-release-service.ts):
  published → released → superseded

Organization release lifecycle (organization-release-service.ts):
  draft → approved → released → archived
```

The org release layer sits AFTER the internal review lifecycle. A release can only be created when:
1. `validation.status === "pass"` — evidence package has passed validation
2. `review.status === "approved"` OR `"published"` — internal review is complete
3. Draft DOCX exists on disk — report builder has run

---

## Release Lifecycle

```
  ┌─────────────────────────────────────────────────────────────────────┐
  │                                                                     │
  │  [Eligibility Check]                                                │
  │    validation.status === "pass"                                     │
  │    review.status === "approved" | "published"                       │
  │    draft-report.docx exists                                         │
  │                                                                     │
  └──────────────────────┬──────────────────────────────────────────────┘
                         │ POST /org-release
                         ▼
                    ┌─────────┐
                    │  draft  │ ← release_created audit event
                    └────┬────┘   client package manifest built
                         │ POST /org-release/:id/approve
                         ▼
                    ┌──────────┐
                    │ approved │ ← release_approved audit event
                    └────┬─────┘
                         │ POST /org-release/:id/publish
                         ▼
                    ┌──────────┐
                    │ released │ ← release_published audit event
                    └────┬─────┘   released_at timestamp set
                         │ POST /org-release/:id/archive
                         ▼
                    ┌──────────┐
                    │ archived │ ← release_archived audit event
                    └──────────┘   terminal state
```

Archiving is terminal. Archived releases cannot be reactivated.

---

## Feature 1 — Organization Release Model

**File:** `server/reports/organization-release-service.ts`

**Interface:**

```typescript
interface OrgRelease {
  release_id: string;
  project_id: string;
  run_id: string;
  report_version: number;           // monotonically increasing per project+run
  organization_id: string | null;   // client organisation addressee
  release_status: OrgReleaseStatus; // "draft" | "approved" | "released" | "archived"
  released_by: string | null;
  released_at: string | null;       // set when status → "released"
  notes: string | null;
  report_path: string | null;
  review_status_at_release: string | null;   // snapshot at creation time
  validation_score_at_release: number | null; // snapshot at creation time
  package_manifest_path: string | null;
  created_at: string;
  updated_at: string;
}
```

**Persistence:** File-backed to `reports/{projectId}/{runId}/org-release-store.json`. DB-backed when `USE_DATABASE=true` against `organization_releases` table (migration 0013).

---

## Feature 2 — Release Eligibility Check

`organizationReleaseService.checkEligibility(projectId, runId)` returns:

```typescript
interface ReleaseEligibilityResult {
  eligible: boolean;
  blocking_reasons: string[];    // human-readable reasons if not eligible
  validation_status: string | null;
  validation_score: number | null;
  review_status: string | null;
  docx_exists: boolean;
}
```

**Gate conditions:**

| Gate | Condition | Blocking reason on failure |
|---|---|---|
| Evidence validation | `validation.status === "pass"` | Status and score included in message |
| Report review | `review.status === "approved"` OR `"published"` | Current status included in message |
| DOCX exists | `fs.existsSync(draft-report.docx)` | Instructs caller to run report builder |

All three gates must pass. Partial failures return all blocking reasons simultaneously.

---

## Feature 3 — Release History

`getReleaseHistory(projectId, runId)` returns an immutable append-only log of all releases for a run:

```typescript
interface OrgReleaseHistoryEntry {
  version: number;
  release_date: string | null;
  operator: string | null;
  review_version: string | null;   // review status at release creation
  validation_score: number | null; // validation score at release creation
  status: OrgReleaseStatus;
  release_id: string;
}
```

Releases are never overwritten. Each new `createRelease()` call increments `report_version` and adds a new record. Old records retain their historical status.

---

## Feature 4 — Client Package Model

When a release is created, `buildClientPackageManifest()` assembles the delivery metadata:

```typescript
interface ClientPackageManifest {
  schema_version: "1.0";
  manifest_id: string;
  release_id: string;
  project_id: string;
  run_id: string;
  report_version: number;
  generated_at: string;
  artifacts: ClientPackageArtifact[];
  declared_storage_target: ReleaseStorageTarget;
  total_artifacts: number;
  present_artifacts: number;
  missing_artifacts: string[];
}
```

**Artifacts tracked:**

| Name | Filename |
|---|---|
| Evidence Draft Report | `draft-report.docx` |
| Run Metrics | `metrics.json` |
| Structured Observations | `observations.json` |
| Evidence Manifest | `evidence-manifest.json` |

Each artifact records `local_path`, `storage_target_path` (declared, not yet uploaded), `present`, and `size_bytes`.

The manifest is persisted to `reports/{projectId}/{runId}/client-package-v{version}.json`.

---

## Feature 5 — Intelligence Hub Integration

Three read-only endpoints expose release visibility to the Intelligence Hub:

| Endpoint | Data |
|---|---|
| `GET /release/eligibility` | Pre-flight check: eligible + blocking reasons |
| `GET /release/latest` | Latest org release record + release history |
| `GET /release/summary` | Hub-facing panel: status, version, release date, history count |

Client types in `client/src/lib/intelligence-api.ts`:

```typescript
type OrgReleaseStatus = "draft" | "approved" | "released" | "archived";
interface OrgReleaseSummary { has_releases, latest_status, latest_version, latest_released_at, release_count, history }
```

Client functions added to `intelligenceApi`:
- `checkReleaseEligibility(projectId, runId)`
- `getOrgLatestRelease(projectId, runId)`
- `getOrgReleaseSummary(projectId, runId)`
- `createOrgRelease(projectId, runId, organizationId?, notes?)`
- `approveOrgRelease(projectId, runId, releaseId, notes?)`
- `publishOrgRelease(projectId, runId, releaseId, notes?)`
- `archiveOrgRelease(projectId, runId, releaseId, notes?)`

---

## Feature 6 — Audit Events

Every release lifecycle transition emits two audit records:

1. **Org-level audit event** (`OrgReleaseAuditEvent`) persisted to `org-release-store.json` / `org_release_audit_events` DB table.
2. **Central audit event store** (`audit-event-store.ts`, category `"REPORT"`) for SSE streaming and Intelligence Hub visibility.

**Event types:**

| Event | Trigger |
|---|---|
| `release_created` | `createRelease()` succeeds |
| `release_approved` | `approveRelease()` succeeds |
| `release_published` | `publishRelease()` succeeds |
| `release_archived` | `archiveRelease()` succeeds |

The org-level audit events include `release_id` for cross-referencing. The central event store emits them under category `"REPORT"` for SSE consumers.

---

## Feature 7 — Storage Contract

The `ReleaseStorageTarget` interface declares the intended future storage destination without implementing any upload:

```typescript
type ReleaseStorageProvider = "local" | "gcs" | "s3";

interface ReleaseStorageTarget {
  provider: ReleaseStorageProvider;
  bucket: string | null;   // null for local; "gs://{bucket}" or "s3://{bucket}" when configured
  prefix: string | null;   // "org-releases/{organizationId}/{projectId}/{runId}/v{version}/"
  uploaded: boolean;       // always false until cloud integration is implemented
}
```

`defaultStorageTarget()` constructs a `local` target with a well-defined `prefix` that maps the logical delivery path for future GCS or S3 integration. No upload is performed.

---

## Feature 8 — APIs

All endpoints require verifier or admin role.

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/reports/:projectId/:runId/release/eligibility` | Pre-flight eligibility check |
| `GET` | `/api/reports/:projectId/:runId/release/latest` | Latest org release + history |
| `GET` | `/api/reports/:projectId/:runId/release/summary` | Hub-facing release summary |
| `POST` | `/api/reports/:projectId/:runId/org-release` | Create new draft org release |
| `POST` | `/api/reports/:projectId/:runId/org-release/:releaseId/approve` | Approve a draft release |
| `POST` | `/api/reports/:projectId/:runId/org-release/:releaseId/publish` | Publish an approved release |
| `POST` | `/api/reports/:projectId/:runId/org-release/:releaseId/archive` | Archive a release (terminal) |

**Existing routes unchanged:**
- `GET /api/reports/:projectId/:runId/releases` — internal release list (reportReleaseService)
- `GET /api/reports/:projectId/:runId/releases/latest` — internal latest release
- `POST /api/reports/:projectId/:runId/release` — internal release creation

**Body parameters for POST `/org-release`:**

```json
{
  "organization_id": "org-uuid-or-slug",
  "notes": "Release notes for this delivery"
}
```

All lifecycle transition endpoints accept an optional `{ "notes": "..." }` body.

---

## Database Schema (migration 0013)

### `organization_releases`

| Column | Type | Notes |
|---|---|---|
| `release_id` | UUID PK | Auto-generated |
| `project_id` | TEXT | |
| `run_id` | TEXT | |
| `report_version` | INTEGER | Monotonically increasing per project+run |
| `organization_id` | TEXT NULL | Client organisation |
| `release_status` | TEXT | CHECK IN ('draft','approved','released','archived') |
| `released_by` | TEXT NULL | Actor user ID |
| `released_at` | TIMESTAMPTZ NULL | Set when status → 'released' |
| `notes` | TEXT NULL | |
| `report_path` | TEXT NULL | DOCX path at release creation |
| `review_status_at_release` | TEXT NULL | Snapshot |
| `validation_score_at_release` | NUMERIC(5,2) NULL | Snapshot |
| `package_manifest_path` | TEXT NULL | Path to client-package-vN.json |
| `created_at` / `updated_at` | TIMESTAMPTZ | |

### `org_release_audit_events`

| Column | Type | Notes |
|---|---|---|
| `id` | UUID PK | |
| `project_id` | TEXT | |
| `run_id` | TEXT | |
| `event_type` | TEXT | CHECK IN ('release_created','release_approved','release_published','release_archived') |
| `actor` | TEXT NULL | |
| `notes` | TEXT NULL | |
| `release_id` | UUID | Cross-reference to organization_releases |
| `timestamp` | TIMESTAMPTZ | |

---

## Files

| File | Role | Action |
|---|---|---|
| `server/reports/organization-release-service.ts` | Core service | Created |
| `migrations/0013_organization_releases.sql` | DB schema | Created |
| `server/routes.ts` | API endpoints | Modified |
| `client/src/lib/intelligence-api.ts` | Hub types + functions | Modified |
| `docs/organization-release-workflow.md` | This document | Created |

---

## Remaining Gaps Before AI Generation

| # | Gap | Blocking? | Future Path |
|---|---|---|---|
| RG-01 | No cloud storage (GCS/S3) — local DOCX only | No | Add GCS upload in storage integration phase |
| RG-02 | No ZIP packaging — artifacts listed in manifest, not bundled | No | Add ZIP bundler post-AI phase |
| RG-03 | No notification delivery (email / webhook) on release | No | Add notification service in comms phase |
| RG-04 | `organization_id` not validated against an org registry | No | Wire to organisations table when multi-tenant added |
| RG-05 | No digital signing or hash verification of released DOCX | No | Add report hash + signature on release |
| RG-06 | No revocation / supersession model in org layer | No | Add `superseded_by` FK column in migration 0014 |
| RG-07 | AI narrative contract layer has no persistence (claim registry / injection map) | Yes — blocks AI gen | Add claims table in DB schema |
| RG-08 | No LLM prompt templates | Yes — blocks AI gen | Implement in AI integration phase |
| RG-09 | Hub UI release panel not yet wired to new endpoints | No — hub reads only | Add release status card to project-intelligence.tsx |
