# NEVARA 2.0 — Project Context Document

> **Purpose:** Complete technical handoff for continuing development in a fresh session.  
> **Last updated:** 2026-05-28  
> **Status:** Pre-AWS/DB-persistence integration. UI complete, production hardened.

---

## 1. Project Purpose

NEVARA is an **institutional ecological MRV (Monitoring, Reporting, and Verification) platform** for blue carbon and terrestrial restoration projects. It enables:

- **Contributors** (land owners, NGOs, developers) to submit ecological restoration projects with GIS boundaries and field evidence
- **Verifiers / Admins** to review, approve, run satellite MRV analyses, generate DOCX evidence reports, and release them through a multi-stage workflow
- **Automated satellite intelligence** via Google Earth Engine (GEE) that computes NDVI, NDWI, LST, LULC, hydrology, restoration suitability, and historical trends from Sentinel-2 and Landsat data
- **Tamper-evident evidence packages** stored as flat files with checksums, manifests, and signed audit trails


---

## 2. Business Requirements

| Requirement | Status |
|---|---|
| Role-based access (contributor / verifier / admin) | ✅ Complete |
| Project submission with GIS polygon and field evidence upload | ✅ Complete |
| Verifier review workflow (approve / reject / clarify) | ✅ Complete |
| Satellite MRV pipeline (GEE multi-index) | ✅ Wired, GEE credentials needed |
| Evidence packages (metrics.json, manifest, PNGs) | ✅ Complete |
| DOCX evidence report generation | ✅ Complete |
| Report review lifecycle (draft → approved → published → released) | ✅ Complete |
| Organisation release workflow (verifier/admin only) | ✅ Complete |
| Audit log (append-only, hash-chained) | ✅ Complete |
| JWT session management with expiry detection | ✅ Complete |
| Portfolio intelligence dashboard (contributor) | ✅ Complete |
| Operations command center (verifier/admin) | ✅ Complete |
| Email notifications on project state changes | ❌ Not implemented |
| AWS RDS database persistence | ❌ Not implemented (MemStorage active) |
| AWS S3 / GCS for file storage | ❌ Not implemented (local disk active) |
| Multi-tenant / organisation accounts | ❌ Not implemented |

---

## 3. Architecture

### Tech Stack

```
Frontend:  React 18 + Vite + TypeScript + Tailwind CSS + shadcn/ui
Routing:   wouter (client-side)
State:     @tanstack/react-query v5 (queries + mutations)
Forms:     react-hook-form + zod
Maps:      Leaflet + react-leaflet + leaflet-draw (GIS boundary drawing)
Charts:    recharts (NDVI trend charts)

Backend:   Node.js + Express (ESM, TypeScript via tsx)
Auth:      JWT (jsonwebtoken) + bcryptjs — stateless, token in localStorage
Database:  Drizzle ORM → PostgreSQL (pg pool) — DISABLED by default (MemStorage)
File I/O:  multer (upload) + local disk (evidence/)
Reports:   Custom DOCX generation via OOXML (no external Word library)
GEE:       @google/earthengine SDK (requires service account key)
```

### Directory Structure

```
NEVARA-2.0/
├── client/
│   └── src/
│       ├── pages/
│       │   ├── new-landing/        # Public marketing pages (Landing, HowItWorks, etc.)
│       │   ├── login.tsx           # Auth page (JWT login/signup)
│       │   ├── user-dashboard.tsx  # Contributor dashboard (portfolio, project list, submit)
│       │   ├── operations-dashboard.tsx  # Verifier/admin operations centre
│       │   ├── project-intelligence.tsx  # Intelligence hub per project (evidence, reports, release)
│       │   └── mrv-report.tsx      # Public/verifier evidence report viewer
│       ├── components/
│       │   ├── gis-land-map.tsx    # Leaflet GIS drawing map (used in submission form)
│       │   ├── mrv-workflow.tsx    # MRV pipeline status widget
│       │   ├── project-submission-form.tsx
│       │   ├── navbar.tsx          # Top navigation with notification bell
│       │   ├── notification-center.tsx  # LocalStorage-persisted notification system
│       │   ├── activity-timeline.tsx    # Audit event feed (admin/verifier)
│       │   └── offline-banner.tsx
│       └── lib/
│           ├── auth-context.tsx    # JWT auth context, token expiry detection
│           ├── queryClient.ts      # React Query config, ApiError, retry logic, offline detection
│           ├── intelligence-api.ts # All intelligence hub API calls (authFetch + safeJson)
│           ├── portfolio-api.ts    # Contributor portfolio API calls
│           ├── safe-error.ts       # safeErrorMsg() — strips technical errors before display
│           └── map-preview.ts      # Canvas-based satellite preview in submission form
├── server/
│   ├── index.ts                   # Express app entry point
│   ├── routes.ts                  # All 78 API routes (~2500 lines)
│   ├── storage.ts                 # IStorage interface + MemStorage + DbStorage
│   ├── db.ts                      # Drizzle + pg pool (USE_DATABASE=true to enable)
│   ├── auth.ts                    # JWT sign/verify, requireAuth middleware
│   ├── seed.ts                    # Seeds demo users and projects
│   ├── gee/                       # GEE workflow modules
│   │   ├── workflow-02-lst.ts     # Land Surface Temperature (Landsat 8/9)
│   │   ├── workflow-03-restoration.ts  # Restoration suitability composite
│   │   ├── workflow-04-dem-hydro.ts    # DEM hydrology analysis (SRTM)
│   │   ├── workflow-05-historical.ts   # Annual NDVI trend (2018–2025)
│   │   └── workflow-06-lulc.ts    # Land use/land cover classification
│   ├── evidence/
│   │   ├── evidenceService.ts     # Orchestrates full evidence run
│   │   ├── evidenceStorage.ts     # File I/O helpers (checksum, size)
│   │   ├── evidenceTypes.ts       # TypeScript interfaces for evidence
│   │   ├── evidence-validator.ts  # Validates evidence completeness
│   │   └── imageExportService.ts  # PNG generation (1200×600, fractal noise, cartoOverlay)
│   ├── reports/
│   │   ├── docx-exporter.ts       # DOCX generation via OOXML DrawingML
│   │   ├── report-foundation-service.ts
│   │   ├── report-review-service.ts   # Review lifecycle state machine
│   │   ├── report-release-service.ts  # Release versioning
│   │   └── organization-release-service.ts
│   ├── intelligence/
│   │   └── workflow-risk-engine.ts    # Ecological risk scoring
│   ├── mrv/                       # MRV queue + orchestrator
│   ├── scheduler/                 # Monitoring schedule triggers
│   └── observability/             # Sentry, slow query logging, env validator
├── shared/
│   ├── schema.ts                  # Drizzle tables: users, projects, audit_logs, mrv, etc.
│   └── schema.foundation.ts       # eco_monitoring schema (advanced monitoring tables)
├── evidence/                      # Runtime flat-file evidence store (per-run directories)
│   └── {projectId}/{runId}/       # boundary-overview.png, ndvi.png, metrics.json, etc.
├── scripts/
│   └── regen-evidence-images.ts   # Regenerates all PNG evidence from existing metrics.json
└── docs/
    └── progress.md                # Historical implementation progress tracker
```

---

## 4. Database Models

### Primary Schema (`shared/schema.ts`)

#### `users`
| Column | Type | Notes |
|---|---|---|
| id | varchar PK | UUID |
| name | text | |
| email | text UNIQUE | Must be Gmail in signup |
| password | text | bcrypt hashed |
| role | enum | `admin` \| `verifier` \| `contributor` |
| rewardPoints | real | Blue Points system |
| deletedAt | timestamp | Soft delete |

#### `projects`
| Column | Type | Notes |
|---|---|---|
| id | varchar PK | UUID |
| name / description / location | text | |
| area | real | Hectares |
| ecosystemType | text | One of 11 canonical types |
| annualCO2 / lifetimeCO2 / co2Captured | real | Carbon calc |
| creditsEarned | real | Default = lifetimeCO2 |
| status | enum | `pending` \| `verified` \| `rejected` \| `needs_clarification` |
| userId | varchar FK → users | Owner |
| verifierId | varchar FK → users | Assigned verifier |
| proofFileUrl | text | Field evidence upload |
| landBoundary | text | GeoJSON polygon as JSON string |
| polygon / centroid / bbox | text | PostGIS geometry (WKT) |
| areaHectares / perimeterKm | real | Auto-computed from polygon |
| registryId | varchar(64) | Carbon registry ID (future) |
| mrvStatus | text | `NONE` \| `PENDING` \| `COMPLETED` \| `FAILED` |
| monitoringFrequency | text | `biweekly` \| `monthly` \| `quarterly` |
| isListed | boolean | Admin soft-hide |

#### `audit_logs`
Append-only. Never UPDATE or DELETE.
| Column | Notes |
|---|---|
| id, userId, actionType, entityType, entityId | |
| metadata | JSON string |
| timestamp | Immutable |

**AUDIT_ACTION_TYPES:** `LOGIN_SUCCESS`, `LOGIN_FAILURE`, `SIGNUP`, `PROJECT_SUBMITTED`, `PROJECT_APPROVED`, `PROJECT_REJECTED`, `PROJECT_CLARIFICATION_REQUESTED`, `CREDITS_PURCHASED`, `CERTIFICATE_ISSUED`, `VERIFIER_ASSIGNED`, `ROLE_CHANGED`

#### `analysis_runs`
Each MRV execution produces one run.
| Column | Notes |
|---|---|
| id (PK), runId (unique, 64 chars) | Format: `YYYYMMDDTHHmmss-{8hex}` |
| projectId FK | |
| status | `created` \| `running` \| `complete` \| `failed` |
| evidencePath | Absolute path to run directory |

#### `report_reviews`
One per (projectId, runId) — unique constraint enforced.
| Column | Notes |
|---|---|
| id, projectId, runId | |
| reportPath | Path to generated DOCX |
| status | `draft` \| `in_review` \| `changes_requested` \| `approved` \| `published` |
| reviewNotes, reviewedBy, reviewedAt, publishedAt | |

#### `ndvi_measurements`, `mrv_scores`, `mrv_audit_log`
Legacy MRV tables from Phase 1. `mrv_audit_log` has hash-chained entries (`prevHash` → `sha256Hash`).

#### `warnings`
Contributor warning system (severity: Low / Medium / Critical).

### Foundation Schema (`shared/schema.foundation.ts`) — `eco_monitoring` PostgreSQL schema

Advanced monitoring tables, currently partially wired:
- `project_site_profiles` — DEM, slope, climate, soil, flood risk per project
- `monitoring_cycles` — Full monitoring run lifecycle with imagery timestamps
- `environmental_observations` — Per-index observations with statistics, raster paths, quality flags

---

## 5. API Endpoints

### Auth
| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/api/auth/login` | Public | Returns JWT |
| POST | `/api/auth/signup` | Public | Gmail only, contributor role only |
| GET | `/api/auth/profile` | JWT | Returns current user |
| PATCH | `/api/users/:id/role` | Admin | Change user role |

### Projects
| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/api/projects` | Public | All verified projects |
| GET | `/api/projects/my` | JWT | Contributor's own projects |
| GET | `/api/projects/pending` | Verifier/Admin | Review queue |
| GET | `/api/projects/my-reviews` | Verifier/Admin | Assigned reviews |
| GET | `/api/projects/:id` | Public | Single project |
| POST | `/api/projects` | JWT | Submit new project (multipart/form-data) |
| POST | `/api/projects/:id/review` | Verifier/Admin | Approve/reject/clarify |
| PUT | `/api/projects/:id/assign` | Verifier/Admin | Assign verifier |
| GET | `/api/projects/:id/certificate` | Public | Download certificate (verified only) |
| GET | `/api/projects/:id/environmental-summary` | Verifier/Admin | Synthesised intelligence summary |

### MRV Pipeline
| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/api/mrv/trigger` | Verifier/Admin | Start GEE analysis run |
| POST | `/api/mrv/cancel` | Verifier/Admin | Cancel running job |
| GET | `/api/mrv/:projectId` | Public | Current MRV status + data |
| GET | `/api/mrv/report/:projectId` | Public | MRV report view |
| POST | `/api/mrv/webhook` | Public | Webhook from external GEE service |

### Evidence Packages
| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/api/evidence/:projectId` | Verifier/Admin | List all runs for project |
| GET | `/api/evidence/:projectId/:runId` | Verifier/Admin | Full package (manifest + metrics) |
| GET | `/api/evidence/:projectId/:runId/validation` | Verifier/Admin | Validation summary |
| GET | `/api/evidence/:projectId/:runId/assets` | Verifier/Admin | PNG asset inventory |
| GET | `/api/evidence/:projectId/:runId/asset/:filename` | Verifier/Admin | Serve PNG file |
| GET | `/api/evidence/:projectId/:runId/summary` | Verifier/Admin | Evidence viewer metadata |

### Reports
| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/api/reports/:projectId/:runId/build` | Verifier/Admin | Generate DOCX |
| GET | `/api/reports/:projectId/:runId/download` | Verifier/Admin | Download DOCX |
| GET | `/api/reports/:projectId/:runId/review` | Verifier/Admin | Get review record |
| POST | `/api/reports/:projectId/:runId/review/start` | Verifier/Admin | Begin review |
| POST | `/api/reports/:projectId/:runId/review/approve` | Verifier/Admin | Approve report |
| POST | `/api/reports/:projectId/:runId/review/publish` | Verifier/Admin | Publish report |
| POST | `/api/reports/:projectId/:runId/review/request-changes` | Verifier/Admin | Request changes |
| GET | `/api/reports/:projectId/:runId/releases` | Verifier/Admin | All releases |
| POST | `/api/reports/:projectId/:runId/release` | Verifier/Admin | Create release |
| GET | `/api/reports/:projectId/:runId/release/eligibility` | Verifier/Admin | Pre-flight check |
| GET | `/api/reports/:projectId/:runId/release/summary` | Verifier/Admin | Org release summary |
| POST | `/api/reports/:projectId/:runId/org-release` | Verifier/Admin | Create org release |
| POST | `/api/reports/:projectId/:runId/org-release/:releaseId/approve` | Verifier/Admin | |
| POST | `/api/reports/:projectId/:runId/org-release/:releaseId/publish` | Verifier/Admin | |
| GET | `/api/reports/:projectId/:runId/audit` | Verifier/Admin | Audit event log |

### Portfolio (Contributor)
| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/api/portfolio/overview` | JWT | KPIs summary |
| GET | `/api/portfolio/ecosystem-distribution` | JWT | Pie chart data |
| GET | `/api/portfolio/rankings` | JWT | Project performance rank |
| GET | `/api/portfolio/alerts` | JWT | Risk alerts |
| GET | `/api/portfolio/insights` | JWT | AI-style insights |
| GET | `/api/portfolio/projects-geo` | JWT | GeoJSON features for map |

### Operations (Admin/Verifier)
| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/api/ops/status` | Admin | Platform health summary |
| GET | `/api/ops/audit-events` | Admin | Live audit event buffer |
| GET | `/api/ops/performance` | Admin | Slow query / request metrics |
| POST | `/api/ops/cache/invalidate` | Admin | Clear query cache |
| POST | `/api/ops/cleanup` | Admin | Purge old evidence runs |

### SSE (Server-Sent Events)
| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/api/sse/mrv-progress` | Verifier/Admin | Real-time MRV job progress |
| GET | `/api/sse/audit` | Admin | Live audit event stream |

### Health
| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/health` | Public | Basic liveness check |
| GET | `/api/health` | Public | Status JSON |
| GET | `/api/health/full` | Public | DB + queue health |

---

## 6. Environment Variables

```bash
# Required in all environments
NODE_ENV=development           # or production
PORT=5001                      # Server port
JWT_SECRET=<32+ char random>   # Signs all JWT tokens — CRITICAL, never expose

# Database (disabled by default — MemStorage is used when omitted)
USE_DATABASE=true              # Set to "true" to enable PostgreSQL
DATABASE_URL=postgresql://user:pass@host:5432/dbname
DB_CLIENT_MODE=node-postgres   # or neon (for Neon serverless)

# GEE (Google Earth Engine) — needed for real satellite data
GEE_SERVICE_URL=               # External Python GEE microservice URL (optional)
# OR place service account key at: server/gee-key.json

# GCS / Storage (needed for production file persistence)
PRIVATE_OBJECT_DIR=./uploads   # Local fallback path for private objects
PUBLIC_OBJECT_SEARCH_PATHS=./public,./uploads

# Error monitoring (optional)
SENTRY_DSN=                    # Sentry ingest URL

# Performance logging thresholds (optional)
SLOW_QUERY_MS=500
SLOW_REQUEST_MS=2000
LOG_LEVEL=info

# MRV concurrency
MRV_MEMORY_QUEUE_CONCURRENCY=2

# CORS (comma-separated origins in production)
CORS_ORIGINS=https://your-domain.com
```

---

## 7. Current Implementation Status

### ✅ Complete and Production-Hardened

**Authentication & Sessions**
- JWT sign/verify with bcrypt password hashing
- Client-side token expiry detection (30s clock skew buffer, 5-min polling)
- 401 interception in queryClient → redirect to `/login?reason=session_expired`
- Session expired toast on redirect

**Project Lifecycle**
- Full submission form (GIS boundary drawing, field evidence upload, satellite preview)
- Verifier review flow (approve / reject / clarify with rejection codes)
- Verifier assignment
- Status badges and timeline throughout

**MRV Pipeline (GEE workflows coded, credentials needed)**
- 6 GEE workflows: NDVI/NDWI (Sentinel-2), LST (Landsat), Restoration suitability, DEM Hydrology, Historical trend (2018–2025), LULC classification
- Ecological Risk Engine (risk scoring from all indices)
- Evidence package assembly: `metrics.json`, `evidence-manifest.json`, `observations.json`
- In-memory MRV job queue with concurrency control and SSE progress streaming

**Evidence Images (PNG generation)**
- `imageExportService.ts` generates 1200×600 PNG images with:
  - Spatial gradient fields using fractal noise (not solid colours)
  - Cartographic overlay: title bar, legend swatches, north arrow, scale bar, NEVARA footer
  - All 10 evidence types: boundary-overview, true-color, NDVI, NDWI, LST, LULC, historical-trend, hydrology, restoration, risk
- Regeneration script: `npx tsx scripts/regen-evidence-images.ts`

**Evidence Report (DOCX)**
- `docx-exporter.ts` generates full OOXML `.docx` with:
  - Embedded 1200×600 PNGs at 5.9-inch width (203 DPI)
  - Cartographic captions, evidence sections, metadata table
- Build → Download flow in Intelligence Hub

**Report Review Workflow**
- State machine: `draft` → `in_review` → `approved` → `published` → `released`
- Verifier signature block on approved reports
- Release pipeline visualiser in UI
- Audit trail download (text format)
- Organisation release (draft → approved → published)

**Intelligence Hub (Operations → Project)**
- Evidence package viewer with image gallery
- KPI delta comparison between runs
- Change detection summary (rule-based, no AI)
- Run history table with per-run review status
- Release eligibility pre-flight check

**Contributor Dashboard**
- Portfolio overview KPIs (total projects, area, CO2, risk)
- Ecosystem distribution pie chart
- Interactive portfolio map (Leaflet)
- Project performance rankings
- Alert system and insights panel

**Operations Dashboard**
- Ecological Operations Center with high-risk project detection
- Command centre with quick actions
- Activity timeline (audit event feed, admin-only)
- Verifier notes system

**Global Platform**
- Dark/light theme (next-themes)
- Notification centre (localStorage-persisted, 7 categories, 60-notification cap)
- Offline banner (browser online/offline events)
- Branded loading screen
- Custom scrollbars, page-enter animations, glassmorphism panels
- Compliance disclaimer banner

**Production Hardening (PROD-2)**
- `safeErrorMsg()` utility — strips technical noise from all user-facing error messages
- `throwOnError: false` on all non-critical React Query queries
- All `console.debug/log/warn` removed from production paths
- `safeJson()` content-type guard in all API calls (prevents HTML-as-JSON crash)
- Unhandled promise rejections fixed (satellite preview `.catch()`)
- `formatDistanceToNow` guarded against null/invalid timestamps

### ⚠️ Wired but Not Live (requires credentials)

- **GEE satellite data:** Workflows coded; requires valid `server/gee-key.json` (service account) or `GEE_SERVICE_URL`
- **PostgreSQL:** `DbStorage` fully implemented; requires `USE_DATABASE=true` + `DATABASE_URL`

### ❌ Not Implemented

- Email notifications (project status changes, clarification requests)
- Carbon registry API (Verra / Gold Standard) integration
- AWS S3 / Google Cloud Storage for file persistence
- Multi-tenant organisation model
- Contributor status timeline (why is it in each state?)
- Mobile-responsive operations dashboard
- Draft saving for submission form
- Webhook outbound notifications
- Carbon credit retirement / transfer

---

## 8. Remaining Work (Priority Order)

### P0 — Blockers for any real deployment
1. **AWS RDS + Drizzle migration** — set `USE_DATABASE=true`, run `npm run db:push`, switch `MemStorage` → `DbStorage`
2. **AWS S3 for evidence files** — replace local `evidence/` disk with S3 bucket; update `evidenceStorage.ts` read/write
3. **GEE service account key** — place valid `server/gee-key.json`; test against real project polygon

### P1 — Required for first real user
4. **Email notifications** — integrate Resend/SendGrid; trigger on project approval, rejection, clarification request
5. **Contributor status timeline** — show per-project history of state changes + verifier comments
6. **Session management in DB** — currently JWT is stateless; add refresh token + revocation table

### P2 — Required for commercial use
7. **Organisation / multi-tenant model** — `organisations` table, project visibility scoping
8. **Carbon registry stub** — POST to Verra/Gold Standard API with registry ID on release
9. **Audit trail immutability verification** — verify `sha256Hash` chain on read in `mrvAuditLog`
10. **Bulk verifier operations** — batch approve/reject, CSV export, SLA tracking (days pending)

### P3 — Quality of life
11. **Mobile responsiveness** — operations dashboard + GIS map on tablet/mobile
12. **Submission form draft saving** — `localStorage` draft state, restore on reload
13. **Real GEE thumbnails in DOCX** — replace procedural PNG generator with actual GEE exports when credentials live

---

## 9. Important Technical Decisions

### Storage: MemStorage by default
`server/storage.ts` exports either `MemStorage` (in-process HashMap, lost on restart) or `DbStorage` (PostgreSQL via Drizzle). Controlled by `USE_DATABASE=true` env var. Currently **MemStorage is active in all environments**. Data is seeded fresh on each restart by `server/seed.ts`.

**Decision:** This was intentional during development. When migrating to production, set `USE_DATABASE=true` and run `npm run db:push` to create all tables.

### Evidence files on local disk
All PNG evidence images and JSON metrics are written to `evidence/{projectId}/{runId}/` on the local filesystem. This path is **not persisted** when the server restarts on cloud infrastructure. Migration to S3 requires updating `server/evidence/evidenceStorage.ts` `writePng` and `buildAssetRecord` to use `@aws-sdk/client-s3`.

### JWT in localStorage (not httpOnly cookies)
Auth token is stored in `localStorage['bluecarbon_token']`. This was chosen for simplicity during development. For production, migrate to `httpOnly` cookie to prevent XSS token theft. The `requireAuth` middleware in `server/auth.ts` reads `Authorization: Bearer <token>` header.

### GEE: two possible integration paths
1. **Direct Node.js SDK** (`@google/earthengine`) with `server/gee-key.json` service account
2. **External Python microservice** via `GEE_SERVICE_URL` env var

The current code attempts the Python microservice first if `GEE_SERVICE_URL` is set, falls back to the Node SDK. For production, the Python microservice is preferred because GEE Python SDK has better export support than the JavaScript SDK.

### Evidence image generation (no GEE = procedural)
When GEE is unavailable, `imageExportService.ts` generates deterministic 1200×600 PNG images using fractal noise spatial gradients. These are visually meaningful (show spatial variation, correct colour ramps, cartographic overlays) but are **not real satellite imagery**. They serve as placeholders until GEE credentials are wired.

### DOCX report generation (no external Word libraries)
`docx-exporter.ts` generates valid `.docx` files entirely via raw OOXML/DrawingML without `docx.js` or any external Word library. This avoids licensing issues and keeps the bundle small. EMU calculation: `5.9 inches × 914400 EMU/inch = 5,395,360 EMU` for image width.

### React Query: `throwOnError: false` on all intelligence queries
All queries in `project-intelligence.tsx`, `user-dashboard.tsx`, and `operations-dashboard.tsx` have `throwOnError: false`. This prevents any single API failure from crashing the page via React error boundary. Components handle `undefined` data gracefully with `?? []` / `?? null` patterns.

### safeJson() guard in intelligence-api.ts
All API calls in `client/src/lib/intelligence-api.ts` use `safeJson(res)` which checks `Content-Type: application/json` before calling `.json()`. This prevents the `"Unexpected token '<'"` crash when Express falls through to the SPA catch-all (returning HTML) for missing routes.

### Route: `/api/projects/:id/environmental-summary`
This route was missing from the server, causing the Intelligence Hub to crash. It was added to `server/routes.ts` and synthesises data from the project record + latest evidence run metrics. It requires `verifier` or `admin` role.

---

## 10. Known Bugs / Limitations

| ID | Severity | Location | Description |
|---|---|---|---|
| B-01 | High | All | Evidence files lost on server restart (MemStorage + local disk) |
| B-02 | High | GEE | No real satellite imagery — procedural PNGs only until GEE credentials added |
| B-03 | Medium | Auth | JWT tokens in localStorage (XSS risk in production) |
| B-04 | Medium | ops-dashboard | `/api/ops/audit-events` restricted to `admin` only, but verifiers see the activity timeline widget (returns empty) |
| B-05 | Low | project-submission-form | Satellite preview generation uses canvas API — fails silently in environments without canvas support (SSR/Node) |
| B-06 | Low | mrv-workflow | `res.json()` called without content-type guard on MRV status poll (only `safeJson` added to intelligence-api.ts, not mrv-workflow directly) |
| B-07 | Low | portfolio-map | Map init silently fails if Leaflet container unmounts before async init completes |
| B-08 | Low | evidence images | Old evidence runs (pre-PROD-2) still have 256×128 solid-colour PNGs — run `npx tsx scripts/regen-evidence-images.ts` to regenerate |

---

## 11. Seed Data (Development)

`server/seed.ts` creates the following accounts on every fresh start:

| Email | Password | Role |
|---|---|---|
| `admin@nevara.io` | `Admin@1234` | admin |
| `verifier@nevara.io` | `Verifier@1234` | verifier |
| `contributor@nevara.io` | `Contrib@1234` | contributor |

The seed also creates sample projects with various statuses and evidence runs.

---

## 12. Key Commands

```bash
# Development
npm run dev                    # Start dev server on PORT=5001

# Build
npm run build                  # Vite frontend + esbuild server bundle → dist/

# Type checking
npx tsc --noEmit               # Must show 0 errors before deployment

# Database
npm run db:push                # Apply schema to PostgreSQL (requires USE_DATABASE=true)

# Evidence images
npx tsx scripts/regen-evidence-images.ts  # Regenerate all existing evidence PNGs

# Tests
npm run test:unit              # Unit tests
npm run validate:health        # Health check script

# Linting
npm run check                  # TypeScript check
```

---

## 13. Next Session: Where to Start

If continuing with **AWS/DB integration:**
1. Set `USE_DATABASE=true` and `DATABASE_URL` in `.env`
2. Run `npm run db:push` to create tables
3. Test login, project submission, evidence run with DB storage
4. Replace `evidence/` local disk writes with S3 (`@aws-sdk/client-s3`)
5. Update `server/evidence/evidenceStorage.ts` and `imageExportService.ts` to write to S3
6. Add `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `AWS_S3_BUCKET` env vars

If continuing with **GEE integration:**
1. Obtain service account JSON key from GCP Console
2. Place at `server/gee-key.json`
3. Set `GEE_PROJECT_ID` env var
4. Test `server/gee/workflow-05-historical.ts` against Handenahalli project polygon
5. Remove procedural PNG fallback from `imageExportService.ts` once GEE is confirmed working

If continuing with **email notifications:**
1. Install `resend` or `nodemailer` + `@sendgrid/mail`
2. Add `RESEND_API_KEY` or `SENDGRID_API_KEY` env var
3. Create `server/notifications/emailService.ts`
4. Hook into `server/routes.ts` project review endpoints
5. Templates needed: project approved, rejected, clarification requested, MRV complete

---

*Generated by Claude Code — NEVARA 2.0 pre-deployment session, 2026-05-28*
