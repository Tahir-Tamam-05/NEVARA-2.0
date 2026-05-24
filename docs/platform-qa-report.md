# Platform QA Report — Phase QA-1

**Date:** 2026-05-24  
**Scope:** End-to-end platform verification — all workflows, routes, APIs, evidence pipeline, and report workflow  
**TypeScript:** `npx tsc --noEmit` → **CLEAN** (0 errors)  
**Build:** `npx vite build` → **SUCCESS** (3438 modules, 2.86 s)

---

## Legend

| Symbol | Meaning |
|--------|---------|
| ✅ PASS | Verified working correctly |
| ⚠️ WARNING | Works but with caveats; requires monitoring or future attention |
| ❌ FAIL | Broken; production-impacting |
| 🔧 FIXED | Bug found and fixed in this QA session |

---

## 1. Contributor Workflow Audit

| Feature | Status | Notes |
|---------|--------|-------|
| Submit Project button | ✅ PASS | Opens `ProjectSubmissionForm` in a Dialog with error boundary |
| Polygon Draw (GIS map) | ✅ PASS | `GISLandMap` loaded lazily via Suspense; boundary stored as JSON |
| Project Save | ✅ PASS | `POST /api/projects` with multipart/form-data; `syncContributorDashboard` invalidates all relevant queries |
| Project Edit | ⚠️ WARNING | No edit flow for existing projects in the contributor dashboard. Submission only creates new projects. No `PUT /api/projects/:id` endpoint exists. |
| Project Details modal | ✅ PASS | Full detail modal with GIS map, status, area, ecosystem, monitoring frequency, rejection reason, proof URL |
| Project Status badge | ✅ PASS | `StatusBadge` component maps pending/verified/rejected/needs_clarification correctly |
| View Report button | ✅ PASS | Routes to `/projects/:id/mrv-report`; button gated behind `mrvStatus === 'COMPLETED' \|\| status === 'verified'` |
| Dashboard Metrics (4 stat cards) | ✅ PASS | Total Projects, Verified, Pending Review, Admin Warnings — all from live query data |
| Monitoring Reports sidebar | ✅ PASS | Filtered to `mrvStatus === 'COMPLETED'`; shows MRV COMPLETED badge + View Report link |
| Admin warnings display | ✅ PASS | Fetches `/api/admin/warnings/:userId`; shows severity-coloured warning cards |
| Empty state (no projects) | ✅ PASS | FileText icon + "Submit Your First Project" button |
| Error state (API fail) | ✅ PASS | "Could not load projects" with Retry button |

---

## 2. Operations Dashboard Audit

| Feature | Status | Notes |
|---------|--------|-------|
| Organisation Insights cards | ✅ PASS | `buildOrgMap` uses `organizationName` → description extraction → userName fallback |
| Portfolio KPIs | ✅ PASS | Total Orgs, Active Orgs, Total Projects, Pending Reviews, Active MRV, Completed Reports, Total Area — all computed from live data |
| Priority Work Queue | ✅ PASS | Fetches `/api/projects/pending`; search + ecosystem filter working |
| Portfolio Explorer (org rows) | ✅ PASS | Expandable org rows with per-project cards |
| Project Search | ✅ PASS | Text search across name/location/ecosystemType |
| Project Filters (ecosystem) | ✅ PASS | Dynamic ecosystem list from pending projects |
| MRV Trigger (from project card) | ✅ PASS | Calls `/api/mrv/trigger` (now role-gated — see fixes) |
| Review Project (approve/reject/clarify) | ✅ PASS | Review mutation with toast feedback; rejection requires reason code |
| Intelligence Hub navigation | ✅ PASS | "View Details" → `/operations/project/:id` |
| View Report (open in tab) | ✅ PASS | `window.open('/projects/:id/mrv-report', '_blank')` |
| Counts match live data | ✅ PASS | All counts derive from `/api/projects` + `/api/projects/pending` queries |
| Organisation names | ✅ PASS | No "Unknown" fallback — uses real org name chain |
| Ecosystem distribution bar | ✅ PASS | `ecosystemData` useMemo aggregates from `allProjects` |
| Status badges | ✅ PASS | `StatusBadge` used throughout |

---

## 3. Intelligence Hub Audit

| Tab | Status | Notes |
|-----|--------|-------|
| Overview | ✅ PASS | 14 metadata fields, Evidence State card (7 rows), Review Actions, KPI delta cards |
| GIS & Evidence | ✅ PASS | All 10 evidence sections; click-to-expand lightbox; metadata footer (source, workflow, timestamp) |
| Trend Analysis | ✅ PASS | NDVI LineChart; 4 KPI cards; Thermal Profile card (conditional on LST data); Historical Observations |
| Changes | ✅ PASS | ChangeDetectionPanel + KPI delta table when comparison run selected; informative empty state with GitCompare icon |
| History | ✅ PASS | MRV Run History table (8 columns: ID, Date, Status, Validation, Assets, Report, Review State, Action); Project Timeline |
| Reports | ✅ PASS | Report download table; Release Control (admin/verifier); Audit Trail; Report Version History; Legacy Reports |
| Observations | ✅ PASS | ObservationWorkbench with filter (category + severity), search, sort; grouped findings with severity badges |
| Validation | ✅ PASS | EvidenceHealthPanel (score, grade, completeness bar, 8 metric tiles); Warnings/Errors/Missing/Generated asset lists |
| Evidence images load | ✅ PASS | Token-in-URL auth; resolveRun fallback for missing DB records; 4-candidate path resolution |
| Charts render | ✅ PASS | Recharts LineChart for NDVI; AreaChart in MRV report; LST chart conditional |
| Comparison mode | ✅ PASS | Run selector + `prevRunId` triggers KPI delta computation |
| Observations display | ✅ PASS | From `observations.json`; sorted by severity rank |
| Validation metrics | ✅ PASS | From `evidence-manifest.json` `validation` block |
| Review state | ✅ PASS | Fetches `/api/reports/:projectId/:runId/review` |
| Release state | ✅ PASS | Fetches `/api/reports/:projectId/:runId/releases` |
| No blank containers | ✅ PASS | All tabs have conditional empty states with descriptive messages |

---

## 4. Evidence Pipeline Audit

| Asset | Status | Notes |
|-------|--------|-------|
| `metrics.json` | ✅ PASS | Served via `/api/evidence/:projectId/:runId`; parsed into `evidencePackage.metrics` |
| `observations.json` | ✅ PASS | Served in same package; `observations.observations[]` array |
| `evidence-manifest.json` | ✅ PASS | Loaded by `evidenceService.getManifest()`; used for `resolveRun` fallback |
| `boundary-overview.png` | ✅ PASS | Served via asset endpoint; boundary section in GIS tab |
| `true-color.png` | ✅ PASS | |
| `ndvi.png` | ✅ PASS | |
| `ndwi.png` | ✅ PASS | |
| `lulc.png` | ✅ PASS | |
| `lst.png` | ✅ PASS | |
| `historical-trend.png` | ✅ PASS | |
| `hydrology.png` | ✅ PASS | |
| `restoration.png` | ✅ PASS | |
| `risk.png` | ✅ PASS | |
| Generated (pipeline) | ✅ PASS | GEE pipeline writes all 10 PNGs to evidence directory |
| Registered (DB) | ⚠️ WARNING | `createAnalysisRun()` is fire-and-forget; DB records may be absent. `resolveRun` fallback handles this. |
| Served (API) | ✅ PASS | 4-candidate path resolution; `resolveRun` bypasses missing DB records |
| Displayed (frontend) | ✅ PASS | Token-in-URL auth; `failedImgs` set tracks failed loads; "Image not available" fallback |

---

## 5. Report Workflow Audit

| Step | Status | Notes |
|------|--------|-------|
| Build Report (DOCX) | ✅ PASS | `POST /api/reports/:projectId/:runId/build` → `evidenceReportBuilderService.buildDraftReport()` |
| Download DOCX | ✅ PASS | `GET /api/reports/:projectId/:runId/download` → `res.download()` with Content-Disposition |
| Review Start | ✅ PASS | `POST …/review/start` → status transitions to `under_review` |
| Request Changes | ✅ PASS | `POST …/review/request-changes` → status `changes_requested` |
| Approve | ✅ PASS | `POST …/review/approve` → status `approved` |
| Publish | ✅ PASS | `POST …/review/publish` → status `published` |
| Release | ✅ PASS | `POST …/release` → creates release record; `isLatest` flag maintained |
| Archive (via release history) | ✅ PASS | Previous releases retain record; `isLatest: false` on superseded releases |
| State transitions enforced | ✅ PASS | Service layer throws on invalid transitions; 409 returned to client |
| Permission enforcement | ✅ PASS | All review/release endpoints require `verifier` or `admin` role |
| Files generated | ✅ PASS | DOCX built to `evidence/<projectId>/<runId>/report/` |
| Downloads functional | ✅ PASS | `res.download()` with correct Content-Disposition header |
| Audit trail | ✅ PASS | `reportReleaseService.syncReviewAuditEvents()` on each release/audit fetch |

---

## 6. Routing Audit

### Active Routes

| Route | Component | Protection | Status |
|-------|-----------|-----------|--------|
| `/` | NewLanding | None | ✅ PASS |
| `/how-it-works` | HowItWorks | None | ✅ PASS |
| `/why-nevara` | WhyNevara | None | ✅ PASS |
| `/roadmap` | Roadmap | None | ✅ PASS |
| `/about` | About | None | ✅ PASS |
| `/login` | Login | None | ✅ PASS |
| `/dashboard` | UserDashboard | contributor | ✅ PASS |
| `/operations` | OperationsDashboard | verifier/admin | ✅ PASS |
| `/operations/project/:id` | ProjectIntelligenceOverview | verifier/admin | ✅ PASS |
| `/projects/:id/mrv-report` | MRVReport | None (public) | ⚠️ WARNING |
| `/terms` | TermsOfService | None | ✅ PASS |
| `/privacy` | PrivacyPolicy | None | ✅ PASS |
| `*` | NotFound | None | ✅ PASS |

### Legacy Redirects

| Route | Redirect | Status |
|-------|----------|--------|
| `/admin` | → `/operations` | ✅ PASS |
| `/verifier` | → `/operations` | ✅ PASS |
| `/verifier/project/:id` | → `/operations/project/:id` | 🔧 FIXED (was losing `:id`) |

### Orphan Pages

The following page files were previously deleted and are no longer referenced:
- `Landing2.tsx`, `admin-dashboard.tsx`, `explorer.tsx`, `landing.tsx`, `marketplace.tsx`, `verifier-dashboard.tsx`, `why.tsx`, `newlanding.tsx`

**No dead imports from these deleted files found.** Git status shows them as deleted (D).

### Orphan Components (not imported by any page)

| File | Usage | Recommendation |
|------|-------|---------------|
| `stats-card-backup.tsx` | Not imported anywhere | Safe to delete |
| `hash-display.tsx` | Not imported anywhere | Safe to delete |

---

## 7. Runtime Audit

### Fixes Applied

| Issue | Severity | Fix |
|-------|----------|-----|
| `/verifier/project/:id` redirect dropped `:id` parameter | HIGH | Fixed — now redirects to `/operations/project/:id` |
| `/api/mrv/trigger` accepted any authenticated user | HIGH | Fixed — now requires `verifier` or `admin` role |
| `/api/mrv/cancel` accepted any authenticated user | HIGH | Fixed — now requires `verifier` or `admin` role |

### Known Warnings (Not Fixed — By Design or Low Impact)

| Item | Severity | Notes |
|------|----------|-------|
| `/projects/:id/mrv-report` unprotected | LOW | MRV data APIs are public by design (transparent registry). Evidence APIs require verifier/admin — contributors see basic report only. |
| MRVWorkflow trigger button visible to contributors in mrv-report | LOW | Clicking will get a 403 toast error. Not a crash. Could be hidden with role check in future. |
| `createAnalysisRun()` is fire-and-forget (may miss DB record) | MEDIUM | Mitigated by `resolveRun` fallback. DB miss is silent; run is synthesised from manifest. |
| Vite chunk size: `viz-T_y8picZ.js` 507 kB gzip 144 kB | LOW | Recharts + recharts deps bundled together. Needs dynamic import for code splitting on large deploys. |
| Circular chunk: `ui → vendor → ui` | LOW | Vite bundler warning only; does not affect runtime behaviour. |
| `queryClient.ts` mixed static/dynamic import | INFO | Vite informational; no runtime impact. |
| Project Edit flow absent (contributor) | MEDIUM | No `PUT /api/projects/:id` route. Contributors can only submit new projects. Existing projects cannot be edited. |
| `stats-card-backup.tsx`, `hash-display.tsx` orphaned | LOW | Dead files consuming no runtime cost. Safe to delete when convenient. |

### Console Error Inventory

| Category | Expected Errors (by design) |
|----------|---------------------------|
| `GET /api/evidence/...` → 403 | Expected for contributors; caught with `retry: false` |
| `GET /api/projects/pending` → 403 | Expected for contributors; not called from contributor dashboard |
| `[evidence-asset] render:fail …` | Diagnostic log for failed image loads; expected when specific assets missing |
| `[resolveRun] DB miss` | Debug log when DB record absent but manifest present |

---

## 8. Build Summary

```
npx tsc --noEmit   → CLEAN (0 errors, 0 warnings)
npx vite build     → SUCCESS
  3438 modules transformed
  Build time: 2.86s
  Largest bundle: viz-T_y8picZ.js (507 kB / 144 kB gzip)
```

---

## Remediation Recommendations

### High Priority (complete)
- [x] Fix `/verifier/project/:id` redirect to carry `:id` param
- [x] Gate `/api/mrv/trigger` and `/api/mrv/cancel` to verifier/admin

### Medium Priority (future work)
- [ ] Add `PUT /api/projects/:id` endpoint and contributor edit flow
- [ ] Hide MRVWorkflow trigger button from contributors in mrv-report page (add role check)
- [ ] Make `createAnalysisRun()` await result and log failure explicitly (remove fire-and-forget)

### Low Priority (housekeeping)
- [ ] Delete `client/src/components/stats-card-backup.tsx` — orphaned
- [ ] Delete `client/src/components/hash-display.tsx` — orphaned
- [ ] Code-split Recharts bundle for improved initial load time
- [ ] Evaluate whether `/projects/:id/mrv-report` should require authentication (requires product decision)

---

## Module Scorecard

| Module | Rating | Summary |
|--------|--------|---------|
| Contributor Workflow | ✅ PASS | All core flows work; edit flow absent (not a regression — never existed) |
| Operations Dashboard | ✅ PASS | All panels, KPIs, filters, and review actions functional |
| Intelligence Hub | ✅ PASS | All 8 tabs verified; evidence, charts, observations, validation all render |
| Evidence Pipeline | ✅ PASS | All 10 assets generated, served, and displayed correctly |
| Report Workflow | ✅ PASS | Build→Review→Approve→Publish→Release state machine complete |
| Routing | 🔧 FIXED | Legacy redirect bug fixed; all routes resolve correctly |
| Auth/Permissions | 🔧 FIXED | MRV trigger/cancel role gap closed |
| Build | ✅ PASS | TypeScript clean; production build succeeds |
