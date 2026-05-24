# NEVARA 2.0 — Foundation Readiness Assessment

**Date:** 2026-05-24  
**Phase:** Pre-Phase 1 (Audit Only)  
**Purpose:** Identify every file, route, service, component, model, and DB structure affected by the four upcoming system additions.

---

## 1. DEPENDENCY MAP

```
User
└── /dashboard (contributor) or /operations (verifier/admin)
    └── Project
        └── POST /api/projects
            └── GIS enrichment (turf.js → polygon-ingestion.ts)
            └── Ecological initialization
        └── PUT /api/projects/:id/review (status: pending → verified/rejected)
        └── POST /api/mrv/trigger
            └── MonitoringOrchestratorService
                └── AnalysisQueueService
                    └── GEEIntegrationService
                        └── gee-multi-index-pipeline.ts
                            └── geeService.ts (GEE SDK)
                                └── [NDVI,EVI,SAVI,NDWI,NDMI,NBR,BSI only]
                                └── [LST, LULC, DEM, Historical: NOT WIRED]
                        └── observationProcessingService
                            └── eco_monitoring.environmental_observations
                            └── eco_monitoring.monitoring_cycles
                        └── storage.createNdviMeasurement()
                        └── storage.createMrvScore()
                └── reportGeneratorService.generateReport() [auto, fire-and-forget]
                    └── IntelligenceAggregationService [live DB queries]
                    └── HistoricalAnalysisService [live DB queries]
                    └── report-templates.ts → renderHtmlToPdf (Puppeteer)
                    └── mrv-service/reports/{projectId}/{reportId}.html/.pdf
    └── Analysis
        └── /api/projects/:id/environmental-summary
        └── /api/projects/:id/timeline
        └── /api/projects/:id/satellite-artifacts
        └── /api/projects/:id/changes
        └── /api/projects/:id/indicator-history
        └── [etc — 15+ intelligence endpoints]
    └── Intelligence Hub
        └── /operations/project/:id → project-intelligence.tsx
            └── intelligence-api.ts → all 15 intelligence endpoints
    └── Reports
        └── /api/projects/:id/reports (list)
        └── /api/projects/:id/reports/generate (POST)
        └── /api/projects/:id/reports/latest-view (GET HTML)
        └── /api/projects/:id/reports/:id/view (GET specific HTML)
        └── /api/projects/:id/reports/:id/download (GET PDF)
        └── /api/mrv/report/:projectId (legacy jsPDF)
```

### Coupling Points Identified
| Coupling | Risk |
|---|---|
| `routes.ts` contains ALL routes (2077 lines, 1 file) | High — any new route must be added here; no modular route splitting |
| `geeService.ts` is a single flat file with all GEE logic | High — Phase 1 splits this into 7 modular workflows |
| Report generation fetches live from DB at render time | Medium — evidence package pattern (stored `metrics.json`) is incompatible with current flow |
| `mrv-service/reports/` is local disk, not GCS | High — blueprint requires GCS; current path is hardcoded |
| `report-templates.ts` contains inline TypeScript HTML strings | Medium — blueprint requires Handlebars/Mustache file templates |
| Orchestrator auto-generates report at end of every MRV run | Low — currently works; Phase 3 will need to separate evidence-complete from report-ready |
| `storage.ts` is a monolith (memory + DB modes in one file) | Medium — new evidence/run tables will need new storage methods |

---

## 2. FILES AFFECTED BY: Evidence Package System (Phase 1)

### Backend — New Files Needed
| File | What it does |
|---|---|
| `server/evidence/evidenceService.ts` | Creates run-id, assembles `metrics.json`, writes `evidence-manifest.json` |
| `server/evidence/evidenceStorage.ts` | Manages local evidence directory or GCS upload |
| `server/gee/workflow-00-boundary.ts` | GEE boundary + area computation (Script 0) |
| `server/gee/workflow-02-lst.ts` | LST computation (Script 2) |
| `server/gee/workflow-03-restoration.ts` | Restoration suitability (Script 3) |
| `server/gee/workflow-04-dem-hydro.ts` | DEM/slope/hydrology (Script 4) |
| `server/gee/workflow-05-historical.ts` | Historical NDVI change detection (Script 5) |
| `server/gee/workflow-06-lulc.ts` | LULC classification (Script 6) |
| `config/storage.ts` | Storage backend config (local vs GCS) |

### Backend — Modified Files
| File | Change needed |
|---|---|
| `server/geeService.ts` | Split into modular workflow functions; existing multi-index stays |
| `server/mrv/gee-multi-index-pipeline.ts` | Add GCS export capability alongside tile URL |
| `server/mrv/gee-integration-service.ts` | Orchestrate 7 scripts instead of 1 multi-index pass |
| `server/mrv/monitoring-orchestrator.ts` | Integrate evidence package assembly post-GEE |
| `server/routes.ts` | Add evidence package endpoints |
| `server/storage.ts` | Add methods for analysis runs table |

### Database — New Tables Needed
| Table | Purpose |
|---|---|
| `eco_monitoring.analysis_runs` | run-id, project-id, pack-id, status, evidence-path |
| `eco_monitoring.evidence_packages` | Manifest: run-id, checksums, GEE job IDs, timestamps |

### Frontend — Modified Files
| File | Change |
|---|---|
| `client/src/components/mrv-workflow.tsx` | Show 7 workflow steps instead of 1 |
| `client/src/pages/project-intelligence.tsx` | Evidence package viewer tab |
| `client/src/components/intelligence/satellite-viewer.tsx` | Display GCS-hosted images |

---

## 3. FILES AFFECTED BY: Workflow Pack Engine (Phase 2)

### Backend — New Files Needed
| File | What it does |
|---|---|
| `server/packs/packLoader.ts` | Reads pack.json, loads scripts dynamically |
| `server/packs/workflowEngine.ts` | Runs scripts in pack order, collects outputs |
| `server/models/AnalysisRun.ts` | TypeScript model for analysis_runs table |
| `/workflow-packs/lake-restoration/pack.json` | Manifest for lake restoration pack |
| `/workflow-packs/lake-restoration/scripts/` | 7 GEE script files |
| `/workflow-packs/lake-restoration/outputs.json` | Output spec per script |
| `/workflow-packs/lake-restoration/report-sections.json` | Section mapping |

### Backend — Modified Files
| File | Change |
|---|---|
| `server/routes.ts` | Analysis trigger reads pack from request; pack selection endpoints |
| `server/mrv/monitoring-orchestrator.ts` | Delegate to workflowEngine instead of direct GEE call |
| `server/storage.ts` | Add analysis_runs CRUD |

### Database — New Tables Needed
| Table | Purpose |
|---|---|
| `workflow_packs` | id, name, version, active |
| `analysis_runs` | project_id, pack_id, run_id, status, evidence_path |

### Frontend — Modified Files
| File | Change |
|---|---|
| `client/src/pages/operations-dashboard.tsx` | "Select Analysis Pack" dropdown before MRV trigger |
| `client/src/components/mrv-workflow.tsx` | Dynamic step count from pack |

---

## 4. FILES AFFECTED BY: AI Interpretation Layer (Phase 3)

### Backend — New Files Needed
| File | What it does |
|---|---|
| `server/ai/aiService.ts` | Calls Claude API with `metrics.json` + pack context → `observations.json` |
| `server/ai/observationValidator.ts` | Validates AI output — ensures no invented numbers |

### Backend — Modified Files
| File | Change |
|---|---|
| `server/mrv/monitoring-orchestrator.ts` | Call AI after evidence-complete, before report-ready |
| `server/evidence/evidenceService.ts` | Add `observations.json` to evidence package |
| `server/routes.ts` | AI status endpoint (optional) |

### New Dependencies Needed
- `@anthropic-ai/sdk` for Claude API calls

### Files NOT Changed
- `server/geeService.ts` — AI never touches GEE
- `shared/schema.ts` — observation types unchanged

---

## 5. FILES AFFECTED BY: Draft Report Generator (Phase 3)

### Backend — New Files Needed
| File | What it does |
|---|---|
| `server/reports/reportGenerator.ts` (new version) | Takes evidence/ folder → Handlebars template → HTML/DOCX |
| `report-templates/lake-restoration-report.html` | Handlebars template (replaces inline TypeScript) |
| `report-templates/shared/header.partial.html` | Shared partials |
| `report-templates/shared/footer.partial.html` | Shared partials |
| `server/reports/docxExporter.ts` | `docxtemplater` integration for DOCX output |

### Backend — Modified Files
| File | Change |
|---|---|
| `server/reports/report-generator.ts` | Replace live-DB-query pattern with evidence package read |
| `server/reports/report-templates.ts` | Replace inline TypeScript HTML with Handlebars loader |
| `server/reports/pdf-renderer.ts` | Keep Puppeteer but serve from GCS if configured |
| `server/routes.ts` | New routes: `/api/reports/:runId/draft`, `/api/reports/:runId/docx` |

### Frontend — New/Modified Files
| File | Change |
|---|---|
| `client/src/components/intelligence/report-preview-panel.tsx` | "Generate Draft Report" button + DOCX download |
| New: `client/src/pages/report-draft-viewer.tsx` | In-browser HTML report preview |

### New Dependencies Needed
- `handlebars` for template engine
- `docxtemplater` + `pizzip` for DOCX export

---

## 6. VERIFICATION RESULTS

### Authentication
- `POST /api/auth/login` — **WIRED** (JWT, bcrypt, lockout)
- `POST /api/auth/signup` — **WIRED** (Gmail-only, password complexity)
- `GET /api/auth/profile` — **WIRED** (requireAuth)

### Contributor Portal
- `POST /api/projects` — **WIRED** (polygon submit, GIS validation, ecological init)
- `GET /api/projects/my` — **WIRED**
- Submission form: `client/src/components/project-submission-form.tsx` — **EXISTS**
- Polygon draw: `client/src/components/gis-land-map.tsx` — **EXISTS**

### Operations Dashboard
- `GET /api/projects/pending` — **WIRED** (verifier/admin)
- `POST /api/projects/:id/review` — **WIRED** (approve/reject/clarify)
- `GET /api/verifier/status` — **WIRED**
- Route: `/operations` → `operations-dashboard.tsx` — **EXISTS**

### Project Creation
- `POST /api/projects` — **WIRED**

### Project Review
- `POST /api/projects/:id/review` — **WIRED**
- `POST /api/projects/:id/verifier-foundation-review` — **WIRED**

### MRV Trigger
- `POST /api/mrv/trigger` — **WIRED** (baseline or scheduled based on `baselineCompletedAt`)
- Queue worker starts on server boot via `monitoringOrchestratorService.startWorkers()`

### Intelligence Hub Route
- Frontend route: `/operations/project/:id` → `ProjectIntelligenceOverview` — **EXISTS**
- Backend: 15+ intelligence API endpoints — **ALL WIRED**

### Report Route
- `GET /api/projects/:id/reports` — **WIRED**
- `POST /api/projects/:id/reports/generate` — **WIRED**
- `GET /api/projects/:id/reports/latest-view` — **WIRED**
- `GET /api/mrv/report/:projectId` (legacy) — **WIRED**

---

## 7. BROKEN ITEMS IDENTIFIED

| # | Item | Severity | Detail |
|---|---|---|---|
| B-01 | No evidence package | Critical | No `evidence/{project-id}/{run-id}/` directory. No `metrics.json`. No `evidence-manifest.json`. Phase 1 build target. |
| B-02 | GEE Scripts 2–6 not wired | Critical | LST, Restoration, DEM/Hydro, Historical, LULC produce no data. Report KPI cards will be null for these fields. |
| B-03 | No GCS storage integration | High | Reports saved to local disk (`mrv-service/reports/`). Blueprint requires GCS. Server restarts may lose in-memory report index. |
| B-04 | Report template hardcoded in TypeScript | High | `server/reports/report-templates.ts` contains inline HTML strings. Blueprint requires Handlebars file templates per pack. |
| B-05 | No AI layer | High | No `observations.json`. No Claude API integration. Report text is template-generated with static phrases, not AI-generated from GEE metrics. |
| B-06 | No workflow pack engine | High | Scripts are hardcoded in pipeline. No `pack.json`. No `/workflow-packs/` directory. |
| B-07 | Report data fetched live, not from evidence | Medium | `report-generator.ts` calls 6 services at render time. If observations are missing, report sections are empty. |
| B-08 | Tile URLs expire | Medium | GEE tile map URLs (`https://earthengine.googleapis.com/v1alpha/...`) have TTLs. Stored in `rawGeeResponse` as string — may be stale on report render. |
| B-09 | No DOCX export | Medium | Blueprint requires `docxtemplater` for Word-editable reports. Only HTML and PDF currently. |
| B-10 | No `analysis_runs` table | Medium | No run-id concept. Each MRV trigger overwrites previous `mrvStatus`. No immutable evidence package pointer. |
| B-11 | Python MRV service coupling | Low | `GEE_SERVICE_URL` / `MRV_SERVICE_URL` env var; if set, pipeline calls Python service. If not set, uses Node.js SDK directly. Dependency is conditional but undocumented. |
| B-12 | `gee-key.json.json` duplicated | Low | Present at both root and `server/`. Blueprint consolidation needed. |
| B-13 | Project status enum mixed | Low | `projectStatusEnum` includes both lifecycle states (`pending`, `verified`) and MRV states (`IDLE`, `RUNNING`). Contradicts blueprint's clean separation. |

---

## 8. PHASE 1 FOUNDATION PREREQUISITES

Before Phase 1 can begin, the following infrastructure must exist:

| Prerequisite | Status |
|---|---|
| GEE authentication working | Conditional (mock fallback if key missing) |
| PostgreSQL connection working | Required for eco_monitoring schema |
| `eco_monitoring` schema applied (migrations 0004–0009) | Must be verified on target DB |
| `mrv-service/reports/` writable directory | Exists (reports present) |
| GCS bucket (for blueprint-compliant storage) | NOT configured — local disk only today |
| Claude API key (for Phase 3 AI layer) | NOT present in codebase |

**Minimum for Phase 1 to proceed:** GEE auth + DB connection + writable local evidence directory (GCS can be deferred).
