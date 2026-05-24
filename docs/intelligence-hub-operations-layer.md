# Intelligence Hub Operations Layer

## Purpose

This document describes the Intelligence Hub Operations Layer implemented as an additive overlay on the existing `project-intelligence.tsx` page. It transforms the Intelligence Hub from a static evidence viewer into a fully operational monitoring workspace.

No new routes or pages were created. The existing `/operations/project/:id` route is preserved.

---

## Feature Overview

| Feature | ID | Description |
|---|---|---|
| Run Selector | F1 | Switch between evidence runs, compare two runs, persist selection across tabs |
| KPI Delta System | F2 | Show metric changes between runs with directional indicators |
| Observation Workbench | F3 | Filter/search/sort structured evidence observations |
| Review Actions | F4 | Inline review lifecycle workflow controls |
| Evidence Health Panel | F5 | Package quality metrics, validation score, completeness |
| Change Detection | F6 | Deterministic rule-based change summary between runs |
| Project Timeline | F7 | Chronological lifecycle event display |
| Report Center | F8 | Enhanced Reports tab with review state and download actions |
| Performance | F9 | React Query caching, stale times, skeleton loaders, error boundaries |

---

## Feature 1 — Run Selector

Displayed as a persistent banner card above the KPI cards. Contains:

- **Viewing** dropdown: switches the primary run context, keyed by `runId`.
- **Compare vs** dropdown: selects a secondary run for delta/change comparison.
- Selected run metadata: status badge, validation badge, execution timestamp.

The selected `runId` is kept in local component state and propagates through `effectiveRunId` to all evidence queries. Switching runs invalidates and re-fetches only the affected queries.

### Run persistence

Tab state is maintained within the current page session. Run selection persists across tab changes within the same Intelligence Hub view.

---

## Feature 2 — KPI Delta System

### Computation

`computeKpiDeltas()` in `intelligence-api.ts` computes five KPIs deterministically from two `EvidencePackageDetail` objects:

| KPI | Metric Source | Positive Direction |
|---|---|---|
| NDVI | `metrics.vegetation.ndvi_mean` | Higher is better |
| Risk Score | `metrics.risk.overall_risk_score` | Lower is better |
| Restoration Score | `metrics.restoration.suitability_score` | Higher is better |
| Temperature | `metrics.thermal.lst_mean` | Lower is better |
| Vegetation Cover | `metrics.lulc.vegetation_pct` | Higher is better |

### Colour coding

| Sentiment | Colour |
|---|---|
| `positive` | Emerald green |
| `negative` | Red |
| `neutral` | Amber |

Each `KpiDeltaCard` displays: current value, delta (absolute and percent), trend icon, and coloured top border.

---

## Feature 3 — Observation Workbench

Replaces the previous simple category list with a full workbench UI.

### Filters

- **Search**: full-text across `finding`, `recommendation`, `category`
- **Category**: dropdown filter for all 7 observation categories
- **Severity**: dropdown filter for critical / high / moderate / low
- **Sort**: severity (default), confidence descending, category alphabetical

### Display

- Critical observations are always pinned to the top with a red `CRITICAL — Pinned` header
- Each observation is collapsible to show `recommendation` and `metric: value / threshold`
- Result count is shown in the toolbar

---

## Feature 4 — Review Actions

Inline within the Overview tab and callable from run context. Uses only the existing review API endpoints from Phase 4C.

### State machine

```text
draft → under_review
under_review → changes_requested
under_review → approved
changes_requested → under_review
approved → published
```

### UI

- Visual lifecycle progress bar showing all 5 states
- Available actions computed deterministically from `review.status`
- `null` status shows "Start Review" (draft entry point)
- Optional review notes input
- Success/failure toast notifications
- Queries invalidated on success

---

## Feature 5 — Evidence Health Panel

Located in the Validation tab.

### Metrics displayed

| Metric | Source |
|---|---|
| Validation Score | `validation.score` |
| Pass/Warn/Fail badge | `validation.status` |
| Generated assets | `validation.generated_assets.length` |
| Missing assets | `validation.missing_assets.length` |
| Warnings | `validation.warnings.length` |
| Errors | `validation.errors.length` |
| Workflow count | `manifest.workflows.length` |
| Evidence version | `manifest.schema_version` |
| Package age | Computed from `manifest.created_at` |
| Completion % | `generated / (generated + missing) × 100` |

Completion bar changes colour: emerald ≥ 80%, amber ≥ 50%, red < 50%.

---

## Feature 6 — Change Detection

`computeChangeSummary()` in `intelligence-api.ts` generates 5 deterministic change summaries comparing current vs previous run metrics.

### Rules

| Category | Rule | Improved | Declined |
|---|---|---|---|
| Vegetation | NDVI delta > 0.01 | improved | declined |
| Thermal | LST delta < −0.5 | improved | delta > 0.5 = declined |
| Hydrology | runoff_risk rank change | lower rank = improved | higher rank = declined |
| Restoration | score delta > 2 | improved | score delta < −2 = declined |
| Risk | overall_risk_score delta < −2 | improved | delta > 2 = declined |

All logic is deterministic rule-based. No AI or external calls.

### Change tab

- Change detection panel with colour-coded cards (green/amber/red)
- KPI delta comparison table with signed delta and % change columns
- Both panels only activate when a comparison run is selected

---

## Feature 7 — Project Timeline

Displayed in the History tab alongside the MRV run table.

### Event sources

| Event | Source |
|---|---|
| Project Submitted | `project.submittedAt` |
| Baseline Completed | `project.baselineCompletedAt` |
| MRV Evidence Run | `analysisRun.completedAt` or `startedAt` |
| Review Events | `reportReview.updatedAt` or `createdAt` |
| Next Monitoring Due | `project.nextMonitoringDue` |

Events are sorted chronologically. Each event shows timestamp, label, and context detail.

---

## Feature 8 — Report Center

Replaces the minimal reports table with a full Report Center.

### Evidence draft reports table columns

| Column |
|---|
| Report filename |
| Run short ID |
| Review state badge |
| Validation state badge |
| Created date |
| Published date |
| Download action (builds on demand) |

State badges: Draft (amber), Approved (emerald), Published (violet).

### Legacy reports section

Existing legacy HTML/PDF reports remain in a separate section below the evidence DOCX table. No legacy report behaviour is changed.

---

## Feature 9 — Performance

| Mechanism | Implementation |
|---|---|
| React Query caching | `staleTime: 60_000` for packages, validation, assets; `15_000` for reviews |
| Background refresh | MRV polling with `refetchInterval` stops when terminal state reached |
| Loading skeletons | `CardSkeleton` for KPI delta cards during initial load |
| Query invalidation | Targeted per-run, per-query invalidation on refresh and MRV completion |
| Error boundaries | `retry: false` on all evidence queries (graceful null state) |
| Empty states | Every panel has deterministic empty state messaging |

---

## Data Flow

```text
GET /api/evidence/:projectId                    → run list
GET /api/evidence/:projectId/:runId             → metrics + manifest + observations
GET /api/evidence/:projectId/:runId/validation  → validation summary
GET /api/evidence/:projectId/:runId/assets      → asset inventory
GET /api/evidence/:projectId/:runId/asset/:f    → PNG serving
GET /api/reports/:projectId/:runId/review       → review state

POST /api/reports/:projectId/:runId/review/start
POST /api/reports/:projectId/:runId/review/request-changes
POST /api/reports/:projectId/:runId/review/approve
POST /api/reports/:projectId/:runId/review/publish
```

All read endpoints use `retry: false`. Review mutations use authenticated POST with JSON body.

---

## Files Modified

| File | Change |
|---|---|
| `client/src/lib/intelligence-api.ts` | Added `KpiDelta`, `ChangeSummaryItem`, `ReviewRecord`, `ReviewResponse` types; `computeKpiDeltas()`, `computeChangeSummary()` functions; review mutation helpers `startReview`, `requestChanges`, `approveReport`, `publishReport` |
| `client/src/pages/project-intelligence.tsx` | Full rewrite with all 9 features; inline `KpiDeltaCard`, `ChangeDetectionPanel`, `EvidenceHealthPanel`, `ReviewActions`, `ProjectTimeline`, `ObservationWorkbench`, `ReportCenter`, `ObsRow`, `CardSkeleton` components |

---

## Limitations

| # | Limitation | Future Path |
|---|---|---|
| OL-01 | Run selection state resets on page navigation | Persist selected run in URL query param |
| OL-02 | Change detection uses metric-level thresholds only | Add statistical significance layers |
| OL-03 | Timeline events drawn from known fields; non-standard events not captured | Add audit log timeline integration |
| OL-04 | Review notes are single-field; no threaded comment history | Add review history table |
| OL-05 | Report Center only shows DOCX evidence reports; PDF generation not added | Phase 5B can add PDF from approved DOCX |
| OL-06 | No real-time websocket updates on review state change | Add SSE subscription for review transitions |
