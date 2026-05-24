# Production Cleanup & Platform Simplification Plan

This cleanup plan outlines candidate systems, routes, components, APIs, storage schemas, and static assets identified for removal or consolidation in **Phase PROD-1** to reduce codebase footprint and bundle size before production deployment.

> [!NOTE]
> Per project guidelines, no files have been deleted, no database schema changes have been executed, and no functional code has been modified in this phase. This document serves as a verified, compilation-safe, and risk-assessed roadmap.

---

## 1. Safe To Remove

These components, assets, and routes have been verified to have **zero active references** in the main application flow. They are safe to delete immediately without breaking typescript compilation (`npx tsc --noEmit` verified) or runtime behavior.

### Frontend Components

The transition of the **Project Intelligence Hub** to an inline, unified architecture within `project-intelligence.tsx` has left several heavy sub-components and widgets completely orphaned.

* **[change-detection-panel.tsx](file:///Users/tahirtamam/Desktop/NEVARA-2.0/client/src/components/intelligence/change-detection-panel.tsx)**
  * *Reason:* Obsoleted by the restructured change-detection panel defined inline in `project-intelligence.tsx`.
* **[environmental-summary-cards.tsx](file:///Users/tahirtamam/Desktop/NEVARA-2.0/client/src/components/intelligence/environmental-summary-cards.tsx)**
  * *Reason:* Replaced by inline summary cards inside the main dashboard overview page.
* **[historical-chart.tsx](file:///Users/tahirtamam/Desktop/NEVARA-2.0/client/src/components/intelligence/historical-chart.tsx)**
  * *Reason:* NDVI charts are now handled inline by the main tab views.
* **[monitoring-notification-foundations.tsx](file:///Users/tahirtamam/Desktop/NEVARA-2.0/client/src/components/intelligence/monitoring-notification-foundations.tsx)**
  * *Reason:* Legacy notification stub. Never imported.
* **[monitoring-timeline.tsx](file:///Users/tahirtamam/Desktop/NEVARA-2.0/client/src/components/intelligence/monitoring-timeline.tsx)**
  * *Reason:* Overridden by the inline timeline implementation.
* **[satellite-viewer.tsx](file:///Users/tahirtamam/Desktop/NEVARA-2.0/client/src/components/intelligence/satellite-viewer.tsx)**
  * *Reason:* Unused satellite imagery preview wrapper.
* **[temporal-comparison-viewer.tsx](file:///Users/tahirtamam/Desktop/NEVARA-2.0/client/src/components/intelligence/temporal-comparison-viewer.tsx)**
  * *Reason:* Unused.
* **[timeline-playback-controls.tsx](file:///Users/tahirtamam/Desktop/NEVARA-2.0/client/src/components/intelligence/timeline-playback-controls.tsx)**
  * *Reason:* Legacy controls. Never imported.
* **[stats-card-backup.tsx](file:///Users/tahirtamam/Desktop/NEVARA-2.0/client/src/components/stats-card-backup.tsx)**
  * *Reason:* Backup file. Replaced by active `stats-card.tsx`.
* **[hash-display.tsx](file:///Users/tahirtamam/Desktop/NEVARA-2.0/client/src/components/hash-display.tsx)**
  * *Reason:* Not imported anywhere.

### Unused Static & Duplicate Assets

These media files are completely unreferenced in the frontend codebase and occupy substantial disk space, which bloats the client bundle repository.

* **[client/src/assets/hero.mp4](file:///Users/tahirtamam/Desktop/NEVARA-2.0/client/src/assets/hero.mp4)** (~25 MB)
  * *Reason:* Complete duplicate of the active hero video located at `client/public/hero.mp4`.
* **[client/src/assets/videos/mangrove.mp4](file:///Users/tahirtamam/Desktop/NEVARA-2.0/client/src/assets/videos/mangrove.mp4)** (~3.8 MB)
  * *Reason:* No references. Leftover from previous iterations.
* **[client/src/assets/videos/saltmarsh.mp4](file:///Users/tahirtamam/Desktop/NEVARA-2.0/client/src/assets/videos/saltmarsh.mp4)** (~4.7 MB)
  * *Reason:* No references. Leftover from previous iterations.
* **[client/src/assets/videos/seagrass.mp4](file:///Users/tahirtamam/Desktop/NEVARA-2.0/client/src/assets/videos/seagrass.mp4)** (~5.3 MB)
  * *Reason:* No references. Leftover from previous iterations.
* **[client/src/assets/lottie/gis.json](file:///Users/tahirtamam/Desktop/NEVARA-2.0/client/src/assets/lottie/gis.json)** (~413 KB)
  * *Reason:* Unused.
* **[client/src/assets/lottie/registry.json](file:///Users/tahirtamam/Desktop/NEVARA-2.0/client/src/assets/lottie/registry.json)** (~19 KB)
  * *Reason:* Unused.
* **[client/src/assets/lottie/visibility.json](file:///Users/tahirtamam/Desktop/NEVARA-2.0/client/src/assets/lottie/visibility.json)** (~2.1 MB)
  * *Reason:* Unused.

### Dead Dependencies (package.json)

These dependencies are listed in `package.json` but have no active imports in any TypeScript/JavaScript files.

* **`lottie-react`**
  * *Reason:* Lottie files have been removed from frontend page templates.
* **`react-icons`**
  * *Reason:* Frontend has fully migrated to `lucide-react`.

### Obsolete Backend API Endpoints

Over 24 routes in `server/routes.ts` are obsolete because the frontend now queries the unified `/api/evidence/:projectId/:runId` and performs client-side calculations:

```typescript
// Safe to remove from server/routes.ts:
GET  /api/projects/:id/timeline
GET  /api/projects/:id/monitoring-timeline
GET  /api/projects/:id/historical-observations
GET  /api/projects/:id/indicator-history
GET  /api/projects/:id/changes
GET  /api/projects/:id/baseline-vs-current
GET  /api/projects/:id/satellite-artifacts
GET  /api/projects/:id/trend-anomalies
GET  /api/projects/:id/restoration-risk-score
GET  /api/projects/:id/monitoring-alerts
GET  /api/projects/:id/environmental-insights
GET  /api/projects/:id/restoration-trajectory
GET  /api/projects/:id/seasonal-patterns
GET  /api/projects/:id/notification-foundations
GET  /api/projects/:id/monitoring-recommendations
GET  /api/intelligence/threshold-rules
GET  /api/intelligence/calibration-presets
GET  /api/projects/:id/calibration-profile
POST /api/intelligence/calibration-profile
POST /api/projects/:id/field-evidence
GET  /api/projects/:id/field-vs-satellite
POST /api/projects/:id/ecological-review-note
POST /api/projects/:id/verifier-override-log
GET  /api/projects/:id/registry
GET  /api/registry
```

*Corresponding Client API methods in [intelligence-api.ts](file:///Users/tahirtamam/Desktop/NEVARA-2.0/client/src/lib/intelligence-api.ts) can also be deleted:*
`getTimeline`, `getMonitoringTimeline`, `getHistoricalObservations`, `getIndicatorHistory`, `getChanges`, `getBaselineVsCurrent`, `getSatelliteArtifacts`, `getRegistry`, `getEvidenceAssets`.

---

## 2. Needs Verification

These elements are structural (e.g., database schema tables, fields) or repository methods. They should be verified in staging/production deployment scripts before executing actual SQL drop migrations.

### Write-Only Database Tables

* **`eco_monitoring.project_site_profiles`** (in `shared/schema.foundation.ts`)
  * *Status:* The table is written to by `ecologicalInitializationService` on project creation, but is **never read** by any active backend query or API endpoint.
  * *Verification Step:* Determine whether historical project metadata computed during initialization is required for external systems. If not, this table can be dropped, and the initialization insert logic in `ecological-initialization-service.ts` can be removed.

### Obsolete Table Fields

* **`creditsPurchased`** (in `users` table)
  * *Status:* Unused legacy field. Signup/login are email-based and credits are handled differently in active flows.
* **`username`** (in `users` table)
  * *Status:* Unused legacy field. Auth is fully email-based now.
* **`co2Captured`** (in `projects` table)
  * *Status:* Replaced by `lifetimeCO2` in all active views, but still mirrored inside the insert statements.

### Repository Methods

* **`getUserByUsername`** (in `server/storage.ts` Drizzle + MemStorage implementations)
  * *Status:* Unused by any active router or auth flow since auth transitioned to email.

---

## 3. Keep

These are the primary active frontend routes, components, and backend endpoints that form the core product logic and must not be altered.

### Dashboards & Core Views

The application relies on three distinct dashboard and portal layouts:

1. **Contributor Portal:** Served at `/dashboard` (`UserDashboard`).
2. **Operations Dashboard:** Served at `/operations` (`OperationsDashboard`).
3. **Project Intelligence Hub:** Served at `/operations/project/:id` (`ProjectIntelligenceOverview`).
4. **Public MRV Report:** Served at `/projects/:id/mrv-report` (`MRVReport`).

### Active Frontend Routes (wouter)

All active routes in `client/src/App.tsx` that must remain:
* `/` (New Landing)
* `/how-it-works`
* `/why-nevara`
* `/roadmap`
* `/about`
* `/login`
* `/dashboard` (Contributor Portal)
* `/operations` (Operations Dashboard)
* `/operations/project/:id` (Project Intelligence Hub)
* `/projects/:id/mrv-report` (Public MRV)
* `/terms` (Terms of Service)
* `/privacy` (Privacy Policy)
* `*` (Not Found fallback)

### Active Frontend Components
* `ThemeToggle.tsx`
* `compliance-disclaimer.tsx`
* `gis-land-map.tsx`
* `how-it-works-modal.tsx`
* `mrv-score-badge.tsx`
* `mrv-workflow.tsx`
* `navbar.tsx`
* `ocean-background.tsx`
* `project-submission-form.tsx`
* `stats-card.tsx`
* `status-badge.tsx`
* `client/src/components/intelligence/mrv-live-progress.tsx`
* `client/src/components/intelligence/report-preview-panel.tsx`

---

## 4. Risky To Remove

These systems contain legacy components that still support fallback functionality, secondary pipelines, or are imported by services not yet fully decoupled.

### Legacy PDF Report Support

* **[server/reports/report-generator.ts](file:///Users/tahirtamam/Desktop/NEVARA-2.0/server/reports/report-generator.ts)** & **[server/reports/pdf-renderer.ts](file:///Users/tahirtamam/Desktop/NEVARA-2.0/server/reports/pdf-renderer.ts)**
  * *Risk:* Even though MRV reports have migrated to editable DOCX formats built via `evidence-report-builder.ts`, the legacy PDF rendering pipeline is still called by `monitoring-orchestrator.ts` during MRV execution, and `/api/mrv/report/:projectId` serves as a fallback redirect when the draft isn't ready.
  * *Mitigation:* Keep these files intact until the orchestrator is updated to support direct DOCX hooks.

### Legacy Intelligence Services

* **[server/intelligence/project-intelligence-aggregation-service.ts](file:///Users/tahirtamam/Desktop/NEVARA-2.0/server/intelligence/project-intelligence-aggregation-service.ts)**
  * *Risk:* Although the frontend now handles calculations on the client side, the legacy PDF generator in `report-generator.ts` still imports this service to load project summaries, timelines, and satellite artifacts.
  * *Mitigation:* Retain these service methods until the PDF generator is fully deprecated.

* **[server/reports/report-foundation-service.ts](file:///Users/tahirtamam/Desktop/NEVARA-2.0/server/reports/report-foundation-service.ts)**
  * *Risk:* Exists purely as a backward-compatibility layer, re-exporting types and services from `report-generator.ts`.
  * *Mitigation:* Can be safely simplified later by changing the imports in calling files, but should be left for now to avoid any compilation issues.
