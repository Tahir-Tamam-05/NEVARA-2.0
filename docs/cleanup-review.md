# Cleanup Review Candidates (Unknown & Structural Candidates)

These files, tables, fields, or systems have been identified during the **Phase PROD-1** cleanup process as obsolete in active client dashboards but are kept because they serve write-only logging, legacy fallbacks, or structural DB setups. 

> [!WARNING]
> Do NOT delete these files automatically. They require database migration synchronization, orchestrator updates, or product decisions before pruning.

---

## 1. Database & Storage Layer (Write-Only or Legacy)

### Tables

#### `eco_monitoring.project_site_profiles`
* **File Definition:** [schema.foundation.ts](file:///Users/tahirtamam/Desktop/NEVARA-2.0/shared/schema.foundation.ts#L63)
* **Status:** **WRITE-ONLY**
* **Context:** The table is written to by `ecologicalInitializationService.initializeProject()` during project creation, but is **never read** by any active backend API or client dashboard.
* **Action Required:** Verify if historical project metadata computed during initialization is needed for audit logs. If not, this table can be dropped via a standard Drizzle migration, and the insert logic in `ecological-initialization-service.ts` can be removed.

### Schema Fields

#### `creditsPurchased` (in `users` table)
* **File Definition:** [schema.ts](file:///Users/tahirtamam/Desktop/NEVARA-2.0/shared/schema.ts#L20)
* **Status:** Legacy field. Replaced by rewardPoints and specific credit transactions.

#### `username` (in `users` table)
* **File Definition:** [schema.ts](file:///Users/tahirtamam/Desktop/NEVARA-2.0/shared/schema.ts#L18)
* **Status:** Unused legacy field. Authentication has transitioned entirely to email.

#### `co2Captured` (in `projects` table)
* **File Definition:** [schema.ts](file:///Users/tahirtamam/Desktop/NEVARA-2.0/shared/schema.ts#L43)
* **Status:** Legacy field. Now identical in practice to `lifetimeCO2`.

---

## 2. Legacy PDF Generation Pipeline (Kept as Fallback)

Even though active MRV reports use the editable DOCX workflow generated via `evidence-report-builder.ts`, the legacy PDF rendering pipeline remains inside the codebase.

#### [server/reports/report-generator.ts](file:///Users/tahirtamam/Desktop/NEVARA-2.0/server/reports/report-generator.ts)
* **Status:** Kept. Called by `monitoring-orchestrator.ts` during MRV execution.

#### [server/reports/pdf-renderer.ts](file:///Users/tahirtamam/Desktop/NEVARA-2.0/server/reports/pdf-renderer.ts)
* **Status:** Kept. Imported by `report-generator.ts` to perform Puppeteer HTML-to-PDF compilation.

#### [server/reports/report-foundation-service.ts](file:///Users/tahirtamam/Desktop/NEVARA-2.0/server/reports/report-foundation-service.ts)
* **Status:** Kept. Exists purely as a compatibility layer re-exporting type aliases and service singletons from `report-generator.ts`.

#### [server/intelligence/project-intelligence-aggregation-service.ts](file:///Users/tahirtamam/Desktop/NEVARA-2.0/server/intelligence/project-intelligence-aggregation-service.ts)
* **Status:** Kept. Re-calculated intelligence endpoints are unused by client views, but this service's methods are still imported by `report-generator.ts` to compile historical project summaries and satellite indices for legacy PDFs.

---

## 3. Public Route Fallback

#### `GET /api/mrv/report/:projectId` (in `server/routes.ts`)
* **Status:** Kept. It serves as a redirect fallback on download failures or when the run draft is not fully built.
