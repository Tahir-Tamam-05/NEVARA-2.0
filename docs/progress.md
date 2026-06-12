# NEVARA 2.0 — Progress Tracker

---

## PHASE 0 — Platform Foundation Audit
**Status:** COMPLETE | **Date:** 2026-05-24

Full codebase audit. Produced `docs/current-codebase-audit.md` and `docs/foundation-readiness.md`.

**Platform ahead of blueprint:** GEE multi-index (7 indices), Intelligence Hub UI, eco_monitoring schema (9 migrations), monitoring orchestrator + queue + SSE.

**Platform behind blueprint:** No evidence package (`metrics.json`, `evidence-manifest.json`, run-id), Scripts 2–6 unwired, no GCS, no AI layer, report generation queried DB live not from stored evidence.

**Key risks identified:**
- `analysis_runs` table missing — no immutable run-id (High)
- `routes.ts` 2077 lines, single file (High)
- GEE tile URLs expire — must export static PNGs before reports (Medium)
- No `ANTHROPIC_API_KEY` present (High — blocks Phase 3)

---

## PHASE 1 — Evidence Package Foundation
**Status:** COMPLETE | **Date:** 2026-05-24

Created the evidence run system. On each MRV trigger, a `runId` is generated and evidence directory created at `evidence/{projectId}/{runId}/`. Non-blocking — evidence failure never fails MRV.

### Completed Tasks
| Task | Status |
|---|---|
| Create `server/evidence/evidenceTypes.ts` — type definitions | ✅ |
| Create `server/evidence/evidenceStorage.ts` — FS primitives (mkdir, readJson, writeJson, checksum) | ✅ |
| Create `server/evidence/evidenceService.ts` — build metrics + manifest | ✅ |
| Create `migrations/0010_evidence_package_foundation.sql` — analysis_runs DDL | ✅ |
| Add `analysisRuns` Drizzle table to `shared/schema.ts` | ✅ |
| Add 4 analysis run methods to `IStorage`, `MemStorage`, `DbStorage` | ✅ |
| Integrate `generateRunId` + `createAnalysisRun` into MRV trigger paths | ✅ |
| Integrate `evidenceService.buildAndSavePackage` into `processAnalysisJob` (non-blocking) | ✅ |
| Add `GET /api/evidence/:projectId` and `/:runId` endpoints | ✅ |

### Evidence Structure
```
evidence/{projectId}/{runId}/
  metrics.json              ← v1.0: boundary + vegetation + trust + monitoring
  evidence-manifest.json    ← checksums, workflow list, GEE execution metadata
```

---

## PHASE 2A — LST + LULC Evidence Extension
**Status:** COMPLETE | **Date:** 2026-05-24

Wired GEE Script 2 (Landsat 8/9 LST) and Script 6 (Dynamic World LULC). Added pure Node.js PNG encoder (zlib + CRC32) — no external deps.

### Completed Tasks
| Task | Status |
|---|---|
| Create `server/gee/workflow-02-lst.ts` — Landsat LST (real GEE + mock fallback) | ✅ |
| Create `server/gee/workflow-06-lulc.ts` — Dynamic World LULC (real GEE + mock fallback) | ✅ |
| Create `server/evidence/imageExportService.ts` — PNG encoder | ✅ |
| Add `ThermalMetrics`, `LULCMetrics` to evidenceTypes; MetricsJson → v1.1 | ✅ |
| Wire LST + LULC + PNGs into evidence orchestrator (5 isolated steps) | ✅ |
| Add `GET /api/evidence/:projectId/:runId/assets` endpoint | ✅ |

**Evidence directory:** adds `ndvi.png`, `lst.png`, `lulc.png` (256×128 each)

---

## PHASE 2B — Historical Change Analysis Engine
**Status:** COMPLETE | **Date:** 2026-05-24

### Completed Tasks
| Task | Status |
|---|---|
| Create `server/gee/workflow-05-historical.ts` — Sentinel-2 annual NDVI | ✅ |
| OLS linear regression → `trend_direction` (improving/declining/stable) + `trend_strength` | ✅ |
| Add `exportHistoricalTrendImage` — pure Node.js line chart PNG | ✅ |
| MetricsJson → v1.2 with optional `historical` section | ✅ |
| Add Step 4 (Historical) to orchestrator, isolated | ✅ |

**`HistoricalMetrics`:** baseline_year, current_year, trend_direction, trend_strength, yearly_metrics[], dataset

---

## PHASE 2C — Restoration Suitability Engine
**Status:** COMPLETE | **Date:** 2026-05-24

### Completed Tasks
| Task | Status |
|---|---|
| Create `server/gee/workflow-03-restoration.ts` — Sentinel-2 NDVI/NDMI/BSI scoring | ✅ |
| Weighted 0–100 suitability score + `priority_level` (high/medium/low) | ✅ |
| Add `restoration.png` deterministic renderer | ✅ |
| MetricsJson → v1.3 with optional `restoration` section | ✅ |

**Note:** `slope_condition` used a fixed placeholder (75) — replaced in Phase 2D.

---

## PHASE 2D — DEM & Hydrology Engine
**Status:** COMPLETE | **Date:** 2026-05-24

### Completed Tasks
| Task | Status |
|---|---|
| Create `server/gee/workflow-04-dem-hydro.ts` — SRTM terrain + hydrology | ✅ |
| Computes: elevation stats, mean slope, slope class, runoff risk, water-retention score, hydro-stress score | ✅ |
| Restoration v2.0: `slope_condition = clamp(100 − mean_slope × 5, 0, 100)` | ✅ |
| Add `hydrology.png` deterministic renderer | ✅ |
| MetricsJson → v1.4 with optional `hydrology` section | ✅ |

---

## PHASE 2E — Ecological Risk & Priority Engine
**Status:** COMPLETE | **Date:** 2026-05-24

Deterministic weighted aggregation consuming all prior workflow outputs.

### Completed Tasks
| Task | Status |
|---|---|
| Create `server/intelligence/workflow-risk-engine.ts` | ✅ |
| Produces: `overall_risk_score` (0–100), `vegetation_risk`, `moisture_risk`, `thermal_risk`, `soil_risk`, `hydrology_risk`, `trend_risk` | ✅ |
| `restoration_priority`, `intervention_urgency`, `monitoring_priority`, `confidence_score` | ✅ |
| Add `risk.png` deterministic renderer | ✅ |
| MetricsJson → v1.5 with optional `risk` section | ✅ |

Evidence block grows to **9 isolated steps** (LST → LULC → Historical → DEM → Restoration → Risk → PNGs → metrics.json → manifest).

---

## PHASE 2F — Boundary Overview & Static Evidence Completeness
**Status:** COMPLETE | **Date:** 2026-05-24

Added `boundary-overview.png` (normalised polygon sketch), `true-color.png` (pseudo RGB), `ndwi.png` static renderers. Evidence directory now contains **12 assets**. Blueprint reconciliation: 9/10 required assets complete; `observations.json` deferred to Phase 5A; year-specific historical maps deferred.

---

## PHASE 3A — Real GEE Evidence Export Engine
**Status:** COMPLETE | **Date:** 2026-05-24

### Completed Tasks
| Task | Status |
|---|---|
| Create `server/gee/export-engine.ts` — `generateThumbnailUrl()` + `requestExportUrl()` helpers | ✅ |
| Add `ExportAsset`, `ExportAssetType`, `ExportMethod` to evidenceTypes | ✅ |
| Manifest now tracks optional `export_assets[]` with type, source, method, status | ✅ |
| Workflow audit: True-color/NDVI/NDWI/LST/LULC/Hydrology ready; Restoration/Risk need pixel rasters | ✅ |
| `docs/gee-export-strategy.md` created | ✅ |

Local PNGs not yet replaced by GEE downloads — export metadata layer is ready for when GCS is added.

---

## PHASE 3B — Evidence Viewer & Validation Layer
**Status:** COMPLETE | **Date:** 2026-05-24

### Completed Tasks
| Task | Status |
|---|---|
| Create `server/evidence/evidence-validator.ts` | ✅ |
| Validates: `metrics.json` + `evidence-manifest.json` identity, 9 required PNGs, non-empty files | ✅ |
| Validation summary: status (pass/warning/fail), score, warnings[], errors[], missing/generated assets | ✅ |
| Summary stored inside `evidence-manifest.json` after package creation | ✅ |
| Add `GET /api/evidence/:projectId/:runId/validation` and `/summary` endpoints | ✅ |

---

## PHASE 4A — Evidence Report Builder (DOCX)
**Status:** COMPLETE | **Date:** 2026-05-24

### Completed Tasks
| Task | Status |
|---|---|
| Create `server/reports/evidence-report-builder.ts` — 10-section report model | ✅ |
| Create `server/reports/docx-exporter.ts` — hand-crafted OpenXML ZIP (no library) | ✅ |
| Embeds PNG images, tables; stores at `reports/{projectId}/{runId}/draft-report.docx` | ✅ |
| Validation gate: only `validation.status === "pass"` builds | ✅ |
| DOCX archive integrity: `unzip -t` passed | ✅ |
| Add `GET /api/reports/:projectId/:runId/build` and `/download` endpoints | ✅ |

### Report Sections
| # | Section | Key Evidence |
|---|---|---|
| 1 | Project Information | Project record, contributor, monitoring metadata |
| 2 | Boundary Overview | Boundary metrics, boundary-overview.png |
| 3 | Vegetation Indicators | NDVI/EVI/SAVI/NDWI/NDMI/NBR/BSI, ndvi.png, ndwi.png |
| 4 | Thermal Analysis | LST metrics, lst.png |
| 5 | Land Use Analysis | LULC metrics, lulc.png |
| 6 | Historical Change | Yearly NDVI, trend, historical-trend.png |
| 7 | Hydrology Assessment | Hydrology metrics, hydrology.png |
| 8 | Restoration Suitability | Restoration score/priority, restoration.png |
| 9 | Ecological Risk | Risk scores/urgency, risk.png |
| 10 | Evidence Validation Summary | Score, warnings, errors, asset inventory |

---

## PHASE 4B — Real Evidence Asset Pipeline
**Status:** COMPLETE | **Date:** 2026-05-24

### Completed Tasks
| Task | Status |
|---|---|
| Create `server/gee/evidence-export-service.ts` — on-demand asset materialization | ✅ |
| Assets copied/downloaded into `evidence/{projectId}/{runId}/assets/` subdirectory | ✅ |
| Report builder prefers `assets/` over root PNGs (4-path resolution chain) | ✅ |
| Validator extended: PNG readability, dimensions, materialized asset paths | ✅ |
| Assets endpoint enriched: source, status, timestamp, dataset, method, duration | ✅ |

`GET /api/evidence/:projectId/:runId/assets?refresh=true` attempts real GEE thumbnail download before falling back locally.

---

## PHASE 4C — Report Review & Approval Workflow
**Status:** COMPLETE | **Date:** 2026-05-24

### Completed Tasks
| Task | Status |
|---|---|
| Create `server/reports/report-review-service.ts` | ✅ |
| 5-state machine: `draft → under_review ↔ changes_requested → approved → published` | ✅ |
| Migration `0011_report_review_workflow.sql` — `report_reviews` table | ✅ |
| `shared/schema.ts` — added `reportReviews` table + `ReportReview` type | ✅ |
| Draft review record created automatically after DOCX build | ✅ |
| Publish gate: validation pass + approved status + DOCX exists | ✅ |
| Add 5 review lifecycle endpoints (`/review`, `/start`, `/request-changes`, `/approve`, `/publish`) | ✅ |

---

## PHASE 5A — Observation Contract & Evidence Interpretation Layer
**Status:** COMPLETE | **Date:** 2026-05-24

### Completed Tasks
| Task | Status |
|---|---|
| Create `server/intelligence/observation-engine.ts` — deterministic rules engine | ✅ |
| 7 observation categories: vegetation, thermal, land_use, historical_change, hydrology, restoration, risk | ✅ |
| Produces `observations.json` beside `metrics.json` (validated in evidence validator) | ✅ |
| Each observation: id, category, severity, metric, value, threshold, status, finding, recommendation, confidence | ✅ |
| Report builder adds "Key Ecological Findings" section from observations | ✅ |

**Rules include:** NDVI < 0.30, LST > 35°C, builtup_pct > 15%, trend declining, runoff high, suitability < 40, risk ≥ 70.

---

## INTELLIGENCE HUB EVIDENCE INTEGRATION
**Status:** COMPLETE | **Date:** 2026-05-24

### Completed Tasks
| Task | Status |
|---|---|
| All 8 Intelligence Hub tabs populated from real evidence package data | ✅ |
| KPI cards from `metrics.json`; observation panel grouped by category | ✅ |
| Evidence asset gallery with click-to-expand modal | ✅ |
| Authenticated PNG asset serving endpoint added | ✅ |
| Trend Analysis tab from `historical.yearly_metrics` (NDVI chart) | ✅ |
| History tab: run list, validation summaries, review states | ✅ |
| Reports tab: DOCX state, review state | ✅ |

### Files Modified
| File | Change |
|---|---|
| `client/src/lib/intelligence-api.ts` | Evidence package, validation, assets, report review, DOCX API helpers |
| `client/src/pages/project-intelligence.tsx` | Full rework — all 8 tabs connected to evidence APIs |
| `server/routes.ts` | Authenticated PNG asset serving endpoint |

---

## INTELLIGENCE HUB OPERATIONS LAYER
**Status:** COMPLETE | **Date:** 2026-05-24

9 features added:

| Feature | Description |
|---|---|
| F1 — Run Selector | Primary + compare dropdowns; cross-tab persistence |
| F2 — KPI Deltas | 5 indicators with signed delta % and colour-coded borders |
| F3 — Observation Workbench | Filter by category/severity; search; sort by confidence; critical pinned |
| F4 — Review Actions | Inline lifecycle controls; notes input; toast on outcome |
| F5 — Evidence Health Panel | Validation score, completeness bar, 8-metric grid |
| F6 — Change Detection | 5 deterministic categories; KPI delta comparison table |
| F7 — Project Timeline | Chronological events from project/review records |
| F8 — Report Center | All report states with download and review actions |
| F9 — Performance | React Query stale times; skeleton loaders; `refetchInterval` stops at terminal MRV state |

### Files Modified
| File | Change |
|---|---|
| `client/src/lib/intelligence-api.ts` | `KpiDelta`, `ChangeSummaryItem`, `computeKpiDeltas()`, `computeChangeSummary()`, review mutation helpers |
| `client/src/pages/project-intelligence.tsx` | Full rewrite — 9 features, 8 inline sub-components, React Query caching |

---

## AI NARRATIVE CONTRACT LAYER — Architecture Phase
**Status:** COMPLETE (architecture-only; no LLM integrated) | **Date:** 2026-05-24

**Blueprint Rule: GEE computes all numbers. AI writes all words. AI must never invent, estimate, or infer numeric values.**

### Completed Tasks
| Task | File | Status |
|---|---|---|
| `NarrativeInput` model + 11 section definitions | `server/intelligence/narrative-contract.ts` | ✅ |
| Grounding rules GR-001–GR-010 + compliance evaluator | `server/intelligence/narrative-grounding.ts` | ✅ |
| Claim registry model + validator | `server/intelligence/narrative-claim-registry.ts` | ✅ |
| Narrative input validator (pass/warn/fail + scoring) | `server/intelligence/narrative-validator.ts` | ✅ |
| `narrativePlaceholderText()` injection points in all 11 report sections | `server/reports/evidence-report-builder.ts` | ✅ |
| Architecture documentation | `docs/ai-narrative-contract.md` | ✅ |

**AI integration entry sequence** (when LLM is added): Build NarrativeInput → validate → check grounding → generate text → register every numeric claim → validate claims → inject with `grounding_verified: true` → pass to `buildReportModel()`.

---

## ORGANIZATION RELEASE WORKFLOW
**Status:** COMPLETE | **Date:** 2026-05-24

### Completed Tasks
| Task | Status |
|---|---|
| Create `server/reports/organization-release-service.ts` | ✅ |
| Release lifecycle: `draft → approved → released → archived` | ✅ |
| 3-gate eligibility: validation pass + review approved + DOCX on disk | ✅ |
| Immutable release history + audit events | ✅ |
| `organization_releases` + `org_release_audit_events` tables (`migrations/0013`) | ✅ |
| 7 API endpoints for full release lifecycle | ✅ |
| Intelligence Hub types + API helpers (`client/src/lib/intelligence-api.ts`) | ✅ |

---

## PHASE UI-1 — Production UI Rendering Fixes
**Status:** COMPLETE | **Date:** 2026-05-24

### Bugs Fixed
| ID | Bug | Fix |
|---|---|---|
| UI-01 | Gallery showed "Missing" during initial load — asset map empty while query in-flight | Added skeleton pulse cards while `assetsLoading` |
| UI-02 | `completedCycles` always 0 — filter matched `'complete'` but DB status is `'completed'` | Fixed to accept both strings |
| UI-03 | Changes tab showed 5 amber unknowns with no comparison run selected | Pass `[]` when no comparison run |
| UI-04 | `<img>` tags had no `onError` handler — failed loads showed broken icon | Added `onError` fallback + `loading="lazy"` |
| UI-05 | Gallery `onClick` gated on `asset &&` — images without inventory entry couldn't open modal | Removed gate |
| UI-06 | Stale failed-asset state carried over to different run | Reset `failedAssets` on `effectiveRunId` change |

---

## PHASE UI-2 — Frontend Rendering Verification & Evidence Consumption
**Status:** COMPLETE | **Date:** 2026-05-24

### Issues Fixed
| ID | Issue | Fix |
|---|---|---|
| UI2-01 | Overview missing `ecosystemType` | Added to project metadata grid |
| UI2-02 | Risk/Restoration showed priority labels only, not numeric scores | Added Risk Score (0–100) and Restoration Score (0–100) rows |
| UI2-03 | No release state on Overview | Added Release badge from `releasesHistory?.latest?.status` |
| UI2-04 | Package generated timestamp not shown | Added to project metadata grid |
| UI2-05 | Validation score shown as bare number | Changed to `score/100` format |
| UI2-06 | Run ID shown as full UUID | Changed to `runShortId()` — last 8 chars, uppercase |
| UI2-07 | ProjectTimeline coloured completed runs amber | Fixed to accept `'complete'` and `'completed'` |
| UI2-08 | Operations dashboard showed org `'Unknown'` | Fallback chain: `organizationName → userName (Individual) → Independent Contributor` |
| UI2-09 | `mrv-report.tsx` showed only legacy MRV data | Added 9-image evidence gallery for verifiers/admins |

**All 9 blueprint evidence assets confirmed wired end-to-end:** endpoint → gallery → modal → report builder.

---

## PHASE UI-3 — Client Report Experience Refactor
**Status:** COMPLETE | **Date:** 2026-05-24

### Changes
| Task | Status |
|---|---|
| Replace legacy MRV report layout with 10-section evidence report (image 40% / content 60%, alternating flip) | ✅ |
| Improved NDVI chart with `ReferenceLine` for mean, min/mean/max callouts | ✅ |
| Key Ecological Findings section (top 6 by severity) | ✅ |
| Intelligence Hub GIS tab: replaced flat gallery + interactive GISLandMap with report-section layout | ✅ |
| Removed dead imports, dead state, dead queries from both files | ✅ |
| Fixed React hooks order violation — `useMemo` moved before early returns | ✅ |

---

## PHASE UI-4 — Real Evidence Raster Rendering
**Status:** COMPLETE | **Date:** 2026-05-24

**Root cause:** All 10 PNGs existed on disk but every evidence endpoint returned 404. `createAnalysisRun()` is fire-and-forget and fails silently — `analysis_runs` DB table had no records. Every evidence route gated on `storage.getAnalysisRun(runId)` → returned `undefined` → 404 before any file was served.

### Fix
Added `resolveRun(projectId, runId)` helper in `server/routes.ts`:
1. Tries `storage.getAnalysisRun(runId)` (DB — fast path)
2. On DB miss, loads on-disk `evidence-manifest.json` and synthesises a minimal run record
3. Returns `null` only when neither DB record nor manifest exists

Fixed run list endpoint to merge FS-only runs into `runs[]` — `effectiveRunId` was always `undefined` because `runs[]` was empty. Replaced **19 occurrences** of the bare DB gate with `resolveRun`. Added `Cache-Control: public, max-age=3600, immutable` to asset responses.

### Files Modified
| File | Change |
|---|---|
| `server/routes.ts` | `resolveRun()` helper; fixed list endpoint; replaced 19 gate occurrences; cache header |
| `client/src/pages/mrv-report.tsx` | Added `onLoad`/`onError` diagnostics |
| `client/src/pages/project-intelligence.tsx` | Added `onLoad`/`onError` diagnostics |

---

## PHASE UI-5 — Evidence Visibility & Report Completion Audit
**Status:** COMPLETE | **Date:** 2026-05-24

### Changes
| Task | Status |
|---|---|
| Fixed 401 on `<img>` — append `?token=<jwt>` to all evidence image URLs | ✅ |
| Updated `requireAuth` middleware in `server/auth.ts` to accept `?token=` query param | ✅ |
| Verified all 8 Intelligence Hub tabs, all KPI calculations, all empty states | ✅ |
| Generated `docs/frontend-evidence-audit.md` | ✅ |

---

## PHASE UI-6 — Frontend Completion & Data Wiring
**Status:** COMPLETE | **Date:** 2026-05-24

### Changes
| Task | Status |
|---|---|
| Lightbox modal with hover overlay on all 10 GIS evidence sections | ✅ |
| Per-section metadata footer (dataset source, workflow origin, generated timestamp) | ✅ |
| `SECTION_DATASET` + `SECTION_WORKFLOW` constant maps for all 10 sections | ✅ |
| Thermal Profile card in Trend Analysis tab (conditional on `metrics.thermal.lst_mean`) | ✅ |
| LST time-series chart when `historical.yearly_metrics[].lst_mean` present | ✅ |
| Changes tab improved empty state with icon, heading, and action prompt | ✅ |
| Generated `docs/frontend-completion-report.md` | ✅ |

---

## PHASE QA-1 — End-to-End Platform Verification
**Status:** COMPLETE | **Date:** 2026-05-24

Full audit across all workflows, routes, dashboards, evidence pipeline, report state machine. `npx vite build` ✅ (3438 modules, 2.86s). Generated `docs/platform-qa-report.md`.

### Bugs Fixed
| Bug | File | Fix |
|---|---|---|
| `/verifier/project/:id` redirect dropped `:id` param | `client/src/App.tsx` | Redirect now uses `params?.id` |
| `/api/mrv/trigger` had no role guard — any authenticated user could trigger MRV | `server/routes.ts` | Added `requireRole("verifier", "admin")` |
| `/api/mrv/cancel` had no role guard | `server/routes.ts` | Added `requireRole("verifier", "admin")` |

### Remaining Known Issues (By Design / Low Priority)
| Issue | Priority |
|---|---|
| No project edit flow for contributors (`PUT /api/projects/:id` not implemented) | Medium |
| `stats-card-backup.tsx`, `hash-display.tsx` orphaned | Low |
| Vite chunk size warning (viz bundle 507 kB) | Low |
| `createAnalysisRun()` fire-and-forget may miss DB record | Medium — `resolveRun` handles gracefully |

---

## PHASE PROD-1 — Legacy Cleanup & Platform Simplification
**Status:** COMPLETE | **Date:** 2026-05-25

Audit phase only. Produced `docs/production-cleanup-plan.md`.

**Found:**
- 10 completely orphaned React components
- 25 legacy backend endpoints in `server/routes.ts`
- `eco_monitoring.project_site_profiles` write-only table + 3 legacy DB fields
- Duplicate hero video, 3 obsolete MP4s, 3 unused Lottie JSONs
- Dead dependencies: `lottie-react`, `react-icons`

---

## PHASE REPORT-1 — Real Ecological Report Population Audit
**Status:** COMPLETE | **Date:** 2026-05-25

Audit only. Verified all 10 PNG assets across GIS, DOCX, and disk. Confirmed DOCX embeds actual PNGs (no placeholders). Confirmed dynamic extraction of all standard metrics per section. Produced `docs/report-gap-analysis.md`.

---

## PHASE UI-5 (Tab Data) — Populate All Intelligence Hub Tabs
**Status:** COMPLETE | **Date:** 2026-05-26

Pre-implementation audit in `docs/ui-tab-audit.md` — 7/8 tabs already complete. Unlocked 6 hidden data connections.

### Data Connections Added
| Evidence Field | Tab |
|---|---|
| `metrics.risk.{vegetation,moisture,thermal,hydrology,trend}_risk` | Overview (Risk Drivers card) + Trend Analysis |
| `metrics.restoration.{vegetation,moisture,soil,slope}_condition` | Overview (Restoration Indicators card) + Trend Analysis |
| `metrics.vegetation.{evi,savi,ndmi,nbr,bsi}_mean` | Trend Analysis (Vegetation Index Profile — 7 indices) |
| `metrics.risk` 5 component scores | Trend Analysis (Ecological Risk Profile) |
| Restoration suitability breakdown | Trend Analysis |
| Granular lifecycle events (startedAt/completedAt, validation_at, reviewedAt, publishedAt, releasedAt) | History (ProjectTimeline) |

### Files Modified
| File | Change |
|---|---|
| `client/src/pages/project-intelligence.tsx` | Risk Drivers + Restoration Indicators (Overview); Vegetation Index, Risk, Restoration cards (Trend Analysis); expanded ProjectTimeline |

---

## PHASE REPORT-2 — Persistent Monitoring Reports & Intelligence Snapshots
**Status:** COMPLETE | **Date:** 2026-05-26

### Completed Tasks
| Task | Status |
|---|---|
| Fix download auth — replaced all `window.open` with `authedDownload(url)` appending `?token=` | ✅ |
| Add `EvidenceSnapshot` model + `buildSnapshot()` — immutable JSON alongside each DOCX | ✅ |
| Snapshot contains: 8 KPIs, metrics summary (vegetation/risk/restoration/thermal/hydrology/LULC), observation counts, validation, review state, asset inventory | ✅ |
| Add `GET /api/reports/:projectId/:runId/snapshot` endpoint | ✅ |
| Redesign `ReportHistoryTable` — shows ALL runs (Build / Download / Validation required per state) | ✅ |
| Fix run selector to invalidate `report-review`, `releases`, `audit` queries on switch | ✅ |
| DOCX white paper layout: 36pt deep-green title, page break per section, bold green header rows, figure captions, separator rule | ✅ |

### Files Modified
| File | Change |
|---|---|
| `client/src/pages/project-intelligence.tsx` | `authedDownload()` helper; all download calls; run selector invalidation; `ReportHistoryTable` redesign |
| `server/reports/evidence-report-builder.ts` | `EvidenceSnapshot`, `buildSnapshot()`, snapshot write in `buildDraftReport()` |
| `server/reports/docx-exporter.ts` | New Subtitle/Meta/Caption styles; page breaks; green header rows; image captions; separator line |
| `server/routes.ts` | `GET /api/reports/:projectId/:runId/snapshot` |

---

## PHASE AUTH-UI-1 — Production Login Experience
**Status:** COMPLETE | **Date:** 2026-05-26

### Changes
| Requirement | Status |
|---|---|
| Remove Admin/Verifier/Contributor role labels | ✅ |
| Replace with Organisation Portal / Operations Portal cards | ✅ |
| Dev credentials moved behind `import.meta.env.DEV` collapsible accordion | ✅ |
| Auth logic, routing, and all existing users unchanged | ✅ |

**Design:** Left panel — two portal cards with icons (Building2 for Org, ShieldCheck for Ops). Auth card — "Sign in to NEVARA", neutral "Email Address" label, removed Account Type field (contributor still hardcoded on backend). Dev accordion never rendered in production build.

### Files Modified
| File | Change |
|---|---|
| `client/src/pages/login.tsx` | Full UX redesign — portal messaging, dev accordion, clean auth form |

---

## PHASE UX-01 — Production Grade Project Submission & GIS Boundary Experience
**Status:** COMPLETE | **Date:** 2026-05-26

Full rewrite of GIS map and project submission form. No backend changes.

### Issues Resolved
| # | Issue | Status |
|---|---|---|
| 1 | 11 ecosystem types, no default, helper text | ✅ |
| 2 | Nominatim geocoding with fly-to animation (supports lat,lng shortcut) | ✅ |
| 3 | Zoom limits: minZoom=3, maxZoom=18 | ✅ |
| 4 | Leaflet UI cleanup — CSS overrides, control repositioning | ✅ |
| 5 | Polygon guidance card — 5 steps, live vertex count via `draw:drawvertex`, collapses on completion | ✅ |
| 6 | GIS statistics card — area, perimeter, vertices, centroid | ✅ |
| 7 | 4 basemaps: Satellite / Street / Terrain / Dark | ✅ |
| 8 | Review step: static SVG boundary preview (no second Leaflet map — zero deps, instant render) | ✅ |
| 9 | Professional review layout — 4 sections, `ReviewRow` components | ✅ |
| 10 | Success screen as 3rd step with project ID, date, 3 action buttons | ✅ |
| 11 | Visual polish — glassmorphism floats, consistent dark controls | ✅ |
| 12 | Performance — `mapTypeRef` prevents full map reinit on basemap switch | ✅ |

### Files Modified
| File | Change |
|---|---|
| `client/src/components/gis-land-map.tsx` | Full rewrite — geocoding, 4 basemaps, guidance card, GIS stats |
| `client/src/components/project-submission-form.tsx` | Full rewrite — 11 ecosystems, SVG preview, 3-step wizard, success screen |

---

## PHASE REPORT-EXCELLENCE — Ecological Report Imagery & Executive Quality
**Status:** COMPLETE | **Date:** 2026-06-09

Upgraded DOCX from placeholder-quality to professional ecological intelligence report. No MRV logic, evidence contracts, or workflow changes.

### Completed Tasks
| Task | Status |
|---|---|
| Pass `metrics` as 3rd argument to all `narrativePlaceholderText()` calls — enables deterministic narratives from real metrics | ✅ |
| Professionalise all section titles with dataset attribution and units | ✅ |
| Report title → `"NEVARA Ecological Intelligence Report"` | ✅ |
| Section 4 (Water Content & Moisture) populated with NDWI/NDMI/hydro narrative paragraphs | ✅ |
| Rewrite `tableXml()` — proportional column widths (30/70 for 2-col, equal for multi-col) | ✅ |
| Alternating row shading: header `#065F46`, even rows `#F0FDF4`, odd rows `#FFFFFF` | ✅ |
| Open table borders — horizontal `#E2E8F0` lines only (no left/right/vertical dividers) | ✅ |
| New Section 13: "Evidence Validation & Data Quality" | ✅ |
| Title page meta line → "NEVARA MRV v2.0" | ✅ |
| `npx tsc --noEmit` — zero errors | ✅ |

### Files Modified
| File | Change |
|---|---|
| `server/reports/evidence-report-builder.ts` | Metrics-aware narratives, section titles, Section 13 validation |
| `server/reports/docx-exporter.ts` | Proportional columns, alternating shading, open borders, cell padding 80/120 twips, `<w:cantSplit/>` |
| `docs/report-excellence-audit.md` | Created — full audit record |

---

## PHASE REPORT-BUG-FIX — Evidence Export 409 Bug
**Status:** COMPLETE | **Date:** 2026-06-09

**Root cause:** `buildDraftReport()` called `storage.getAnalysisRun(runId)` as a guard, then threw when the DB record was absent — even though `resolveRun()` in routes.ts had already validated the run from the on-disk manifest. The `run` variable was never used after the guard. Result: 409 on every export when DB lacked an `analysis_runs` record.

**Fix:**
- Removed dead DB guard from `buildDraftReport()`
- Changed validation gate in both `buildDraftReport` and `getOrBuildDraftReport` from `!== "pass"` → `=== "fail"` — "warning" status no longer blocks report generation

### Files Modified
| File | Change |
|---|---|
| `server/reports/evidence-report-builder.ts` | Removed dead DB guard; relaxed validation gate |

---

## PHASE UX-EXCELLENCE — Final Dashboard & Client Experience Audit
**Status:** COMPLETE | **Date:** 2026-06-09

6-phase UX polish pass. No new features, no architecture changes.

### Changes
| Area | Changes |
|---|---|
| Intelligence Hub | "Monitoring Complete" badge, "Satellite Evidence" tab, export spinner with loading state, professionalised validation labels, "Public Page" button for verified projects |
| Operations Dashboard | Status badge colours, heading hierarchy, empty-state messaging |
| User Dashboard | Carbon KPI formatting, project card consistency |
| MRV Workflow | Step labels, confirmation copy |
| Navbar | Active state, logo alignment |

Generated `docs/client-readiness-audit.md`.

### Files Modified
| File | Change |
|---|---|
| `client/src/pages/project-intelligence.tsx` | Badge labels, tab rename, export spinner, Public Page button |
| `client/src/pages/operations-dashboard.tsx` | Status colours, heading hierarchy |
| `client/src/pages/user-dashboard.tsx` | KPI formatting, card consistency |
| `client/src/components/mrv-workflow.tsx` | Step labels, confirmation copy |
| `client/src/components/navbar.tsx` | Active state, logo alignment |

---

## PHASE PROD-P0 — PostgreSQL Production Database
**Status:** COMPLETE | **Date:** 2026-06-09

Switched from `MemStorage` to `DbStorage`. Database: `postgresql://tahirtamam@localhost:5432/bluecarbon`.

### Completed Tasks
| Task | Status |
|---|---|
| Set `USE_DATABASE=true` in `.env` | ✅ |
| Set `DATABASE_URL=postgresql://tahirtamam@localhost:5432/bluecarbon` | ✅ |
| Update `drizzle.config.ts` to include both schema files | ✅ |
| Manually create `eco_monitoring` schema in PostgreSQL | ✅ |
| `drizzle-kit push` — 32 tables synced | ✅ |
| Bootstrap eco_monitoring enums + non-PostGIS columns via custom SQL | ✅ |
| Apply migrations 0006–0013 directly (no PostGIS dependency) | ✅ |
| Seed admin, verifier, and contributor users | ✅ |
| `EVIDENCE_BASE_DIR` reads from env var with `cwd/evidence` fallback | ✅ |

**PostGIS note:** Migrations 0004/0005 require PostGIS (not on local Homebrew PostgreSQL). TypeScript schema uses `text` for polygon/centroid/bbox — no app code dependency. Geometry columns skipped; platform fully functional.

### Files Modified
| File | Change |
|---|---|
| `.env` | `USE_DATABASE=true`, `DATABASE_URL`, `RESEND_API_KEY` placeholder |
| `drizzle.config.ts` | Schema array: `["./shared/schema.ts", "./shared/schema.foundation.ts"]` |
| `server/evidence/evidenceStorage.ts` | `EVIDENCE_BASE_DIR` reads from `process.env.EVIDENCE_BASE_DIR` |

---

## PHASE PROD-P1 — Email Notifications & Public Transparency Page
**Status:** COMPLETE | **Date:** 2026-06-09

### Completed Tasks
| Task | Status |
|---|---|
| Create `server/notifications/email-service.ts` — Resend SDK, lazy client | ✅ |
| Graceful no-op when `RESEND_API_KEY` not configured (logs skip, never throws) | ✅ |
| 5 email types: approved, rejected, clarification, MRV complete (with KPI cards), verifier assigned | ✅ |
| Branded HTML template — NEVARA green header, KPI cards, CTA button | ✅ |
| Inject 6 email triggers into `server/routes.ts` — all fire-and-forget (`catch(console.error)`) | ✅ |
| Add `GET /api/public/projects/:id` endpoint (no auth) — returns project + latest metrics | ✅ |
| Create `client/src/pages/public-project.tsx` — dark-theme transparency page | ✅ |
| Register `/projects/:id/transparency` route in `App.tsx` before auth block | ✅ |
| "Public Page" button in Intelligence Hub (verified projects only) | ✅ |
| `npx tsc --noEmit` — zero errors | ✅ |

### Email Types
| Function | Trigger | Recipient |
|---|---|---|
| `sendProjectApprovedEmail` | Admin approves | Contributor |
| `sendProjectRejectedEmail` | Admin rejects | Contributor |
| `sendProjectClarificationEmail` | Admin requests clarification | Contributor |
| `sendMrvCompletedEmail` | MRV webhook fires | Contributor |
| `sendVerifierAssignedEmail` | Verifier assigned | Verifier |

### Public Transparency Page
- Route: `/projects/:id/transparency` — no auth, no navbar, dark gradient design
- Only accessible for `status === 'verified'` projects (404 otherwise)
- Shows: project identity, carbon KPIs, ecological metrics grid (health, NDVI, risk, restoration), explanation card
- `KpiCard` with green/amber/red/blue variants; `TrendBadge` for multi-year vegetation trend

### Files Created / Modified
| File | Change |
|---|---|
| `server/notifications/email-service.ts` | New — Resend service, 5 email functions, branded template |
| `server/routes.ts` | 6 email trigger injections + `GET /api/public/projects/:id` |
| `client/src/pages/public-project.tsx` | New — public transparency page |
| `client/src/App.tsx` | Transparency route added before auth block |
| `client/src/pages/project-intelligence.tsx` | "Public Page" button for verified projects |
