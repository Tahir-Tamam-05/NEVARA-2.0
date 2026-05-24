## **NEVARA — PRINCIPAL ARCHITECT BLUEPRINT**

---

### **1\. CURRENT PLATFORM AUDIT**

**What exists:**

* Auth ✅  
* Contributor portal (project submit \+ polygon draw) ✅  
* Ops dashboard ✅  
* GEE auth \+ single analysis trigger ✅  
* Basic NDVI → map overlay ✅  
* Rudimentary report (pdfkit/puppeteer) ✅

**What missing:**

* No workflow pack engine (all scripts hardcoded)  
* No evidence package (outputs scattered, not structured)  
* No AI interpretation layer (no GEE→AI handoff)  
* No editable draft report (only PDF output — wrong)  
* No asset storage strategy (no organized file system)  
* No multi-workflow orchestration  
* No historical change detection pipeline  
* No LULC, LST, DEM/Hydrology, Restoration Suitability, Risk Score in platform  
* Only NDVI computed. 6 workflows exist in GEE scripts. 1 wired.

**GEE Scripts audit (Handenahalli master):**

| Script | What it computes | Status |
| ----- | ----- | ----- |
| 0 | Boundary \+ area (sq.m, ha, acres) | Not wired |
| 1 | True color, NDVI, NDWI, vegetation mask | NDVI only wired |
| 2 | LST (Landsat thermal) | Not wired |
| 3 | Restoration suitability index | Not wired |
| 4 | DEM, slope, runoff, hydro stress | Not wired |
| 5 | Historical NDVI change (2020→2025), urban expansion | Not wired |
| 6 | LULC classification (water/veg/builtup/baresoil) | Not wired |

**Report format audit (from PDF):**

Report has 9 sections:

1. Executive Intelligence Summary (KPI cards: NDVI, NDWI, LST, Restoration, Risk)  
2. Project Overview \+ methodology table  
3. Study Area \+ Baseline Condition  
4. Vegetation, Land Cover & Thermal Analysis (4 map images)  
5. Historical Trends & Risk (4 timeline satellite images)  
6. Restoration Priority & Cost-to-Impact  
7. Monitoring Efficiency & MRV Framework  
8. Area Metrics & Hydrological Recovery (quantified zones table)  
9. ESG / Sustainability / Conclusion \+ Document Control

**Evidence assets required per report:**

* `true-color.png`  
* `ndvi.png`  
* `ndwi.png`  
* `lulc.png`  
* `lst.png`  
* `restoration.png`  
* `risk.png`  
* `historical-YYYY.png` × 4 (2019, 2021, 2023, 2024\)  
* `boundary-overview.png`  
* `metrics.json` (all computed values)  
* `observations.json` (AI-generated text)

---

### **2\. FUTURE ARCHITECTURE**

CLIENT  
  └── Contributor Portal → Create Project → Draw Polygon → Submit

OPS PORTAL  
  └── Review Project  
       └── Launch Ecological Analysis  
            └── Workflow Pack Engine  
                 ├── GEE Script Runner (parallel)  
                 ├── Asset Exporter (Drive → Storage)  
                 └── Evidence Package Builder  
            └── AI Interpretation Layer  
                 └── metrics.json \+ images → Claude API → observations.json  
            └── Draft Report Generator  
                 └── evidence/ \+ template → HTML/DOCX draft  
            └── Human Review \+ Edit  
            └── Deliver to Client

**Core law:**

* GEE computes ALL numbers  
* AI writes ALL words  
* AI never invents numbers  
* Report \= GEE facts \+ GEE images \+ AI words

---

### **3\. WORKFLOW PACK ARCHITECTURE**

Each pack \= self-contained module. No core app change to add new pack.

/workflow-packs/

  lake-restoration/

    pack.json          ← manifest

    scripts/

      00-boundary.js

      01-ndvi-ndwi.js

      02-lst.js

      03-restoration.js

      04-dem-hydro.js

      05-historical.js

      06-lulc.js

    outputs.json       ← what each script produces

    report-sections.json ← which outputs → which report section

  wetland-restoration/

    pack.json

    scripts/...

  mangrove-restoration/

    ...

  river-restoration/

    ...

  urban-ecology/

    ...

**`pack.json` structure:**

json  
{  
  "id": "lake-restoration",  
  "name": "Lake Restoration Pack",  
  "version": "1.0",  
  "scripts": \[  
    { "id": "boundary", "file": "00-boundary.js", "outputs": \["area\_sqm","area\_ha","area\_acres"\] },  
    { "id": "ndvi-ndwi", "file": "01-ndvi-ndwi.js", "outputs": \["ndvi\_mean","ndwi\_mean","ndvi.png","ndwi.png","true-color.png"\] },  
    { "id": "lst", "file": "02-lst.js", "outputs": \["lst\_mean","lst.png"\] },  
    { "id": "restoration", "file": "03-restoration.js", "outputs": \["restoration\_score","restoration.png"\] },  
    { "id": "dem-hydro", "file": "04-dem-hydro.js", "outputs": \["elevation\_mean","dem.png","slope.png"\] },  
    { "id": "historical", "file": "05-historical.js", "outputs": \["ndvi\_2020","ndvi\_2025","ndvi\_change","historical-2019.png","historical-2021.png","historical-2023.png","historical-2024.png"\] },  
    { "id": "lulc", "file": "06-lulc.js", "outputs": \["lulc.png","water\_pct","vegetation\_pct","builtup\_pct","baresoil\_pct"\] }  
  \],  
  "risk\_formula": "composite(ndvi\_mean, ndwi\_mean, lst\_mean)",  
  "report\_template": "lake-restoration-report.html"  
}

**How new pack added:** Drop folder in `/workflow-packs/`. Register in DB. Zero core code change.

---

### **4\. EVIDENCE PACKAGE SPECIFICATION**

Per project, per analysis run:

/evidence/

  {project-id}/

    {run-id}/           ← timestamp-based

      true-color.png

      ndvi.png

      ndwi.png

      lulc.png

      lst.png

      dem.png

      restoration.png

      risk.png

      historical-2019.png

      historical-2021.png

      historical-2023.png

      historical-2024.png

      boundary-overview.png

      metrics.json

      observations.json   ← AI-generated, added after GEE completes

      evidence-manifest.json  ← checksums, timestamps, GEE job IDs

**`metrics.json` schema:**

json  
{  
  "run\_id": "...",  
  "project\_id": "...",  
  "generated\_at": "ISO8601",  
  "gee\_job\_ids": {...},  
  "boundary": { "area\_sqm": 0, "area\_ha": 0, "area\_acres": 0 },  
  "vegetation": { "ndvi\_mean": 0.285, "ndwi\_mean": \-0.315, "vegetation\_pct": 0 },  
  "thermal": { "lst\_mean": 35.0 },  
  "restoration": { "suitability\_score": 0.369 },  
  "risk": { "environmental\_risk": 0.631 },  
  "lulc": { "water\_pct": 0, "vegetation\_pct": 0, "builtup\_pct": 0, "baresoil\_pct": 0 },  
  "historical": { "ndvi\_2020": 0, "ndvi\_2025": 0.285, "ndvi\_change": 0 },  
  "hydrology": { "elevation\_mean": 0, "runoff\_zones\_pct": 0 }  
}

Evidence package \= immutable after creation. New analysis \= new run-id.

---

### **5\. REPORT GENERATION PIPELINE**

**evidence/metrics.json \+ observations.json \+ images**

         **↓**

**Report Template Engine**

         **↓**

**Draft HTML (editable in browser)**

   **OR**

**Draft DOCX (downloadable, editable in Word)**

         **↓**

**Ops team reviews \+ edits**

         **↓**

**Final delivery to client**

**Report sections map to evidence:**

| Section | GEE metrics used | Images used | AI text |
| ----- | ----- | ----- | ----- |
| Executive Summary | ndvi, ndwi, lst, restoration, risk | — | executive\_summary |
| Project Overview | boundary area | boundary-overview.png | methodology\_text |
| Study Area | location metadata | true-color.png | study\_area\_text |
| Vegetation \+ Thermal | ndvi\_mean, ndwi\_mean, lst\_mean | ndvi.png, lulc.png, lst.png | vegetation\_findings |
| Historical Trends | ndvi\_2020, ndvi\_2025, ndvi\_change | historical-\*.png | historical\_narrative |
| Restoration Priority | restoration\_score | restoration.png | priority\_recommendations |
| Monitoring \+ MRV | all | — | monitoring\_plan |
| Area Metrics | all zone areas | — | area\_interpretation |
| ESG / Conclusion | restoration\_score, risk | restoration.png | conclusion\_text |

**Template engine:** Mustache or Handlebars. Variables \= `{{ndvi_mean}}`, `{{ai.executive_summary}}`. One template file per pack type.

**Output formats:**

* Primary: HTML (editable in browser, can be sent to client as web page)  
* Secondary: DOCX via `docxtemplater` (download for Word editing)  
* Final client PDF: ops team exports from HTML (browser print) — NOT platform-generated

---

### **6\. AI INTERPRETATION LAYER**

**Input to AI:**

json  
{  
  "system": "You are an ecological intelligence analyst for NEVARA. Use only the provided satellite-derived metrics. Never invent values. Generate professional environmental report text.",  
  "metrics": { ...metrics.json content... },  
  "image\_descriptions": { "ndvi": "NDVI heatmap clipped to lake boundary \+ 300m buffer" },  
  "project\_context": { "name": "Handenahalli Lake", "type": "lake", "location": "Karnataka" },  
  "pack\_type": "lake-restoration"  
}

**AI outputs `observations.json`:**

json  
{  
  "executive\_summary": "...",  
  "study\_area\_description": "...",  
  "vegetation\_findings": "...",  
  "thermal\_findings": "...",  
  "historical\_narrative": "...",  
  "restoration\_recommendations": "...",  
  "monitoring\_plan": "...",  
  "area\_interpretation": "...",  
  "risk\_narrative": "...",  
  "conclusion": "...",  
  "esg\_alignment": "..."  
}

**Hard rule enforced in system prompt:** "Quantitative values must appear exactly as provided in metrics JSON. Do not round, estimate, or extrapolate. Do not generate any numbers not present in metrics."

AI called once after GEE completes. Observations stored in evidence package. Report generation uses stored observations — AI not called during report render.

---

### **7\. STORAGE STRATEGY**

/workflow-packs/          ← Git-versioned, not DB  
/gee-scripts/             ← Referenced by packs, versioned  
/evidence/  
  {project-id}/  
    {run-id}/             ← Cloud storage (S3/GCS)  
/report-templates/        ← Git-versioned HTML/DOCX templates  
/generated-reports/  
  {project-id}/  
    {run-id}/  
      draft-report.html  
      draft-report.docx

**Storage backend:** Google Cloud Storage (natural fit with GEE ecosystem). Evidence package uploaded from GEE export → GCS bucket → app reads for report generation.

**GEE export flow:**

* GEE scripts export map tiles → GCS `/evidence/{project-id}/{run-id}/`  
* GEE `reduceRegion` stats → app backend (direct API call)  
* App assembles `metrics.json` from stats responses  
* App calls AI with metrics  
* App generates report from evidence \+ AI output

---

### **8\. MIGRATION ROADMAP**

**Gap between current state and target:**

| Current | Target | Gap |
| ----- | ----- | ----- |
| 1 GEE workflow (NDVI) | 7 GEE workflows | 6 scripts to wire |
| No evidence package | Structured evidence/ | Storage \+ export pipeline |
| No AI interpretation | observations.json | Claude API integration |
| PDF report (pdfkit) | HTML/DOCX draft | Template engine |
| Hardcoded scripts | Workflow pack engine | Pack manifest system |
| No asset storage | GCS structured storage | Bucket \+ path conventions |
| No historical analysis | 5-year change detection | Script 5 wired |

---

### **9\. IMPLEMENTATION PHASES**

---

#### **PHASE 1 — Evidence Package Foundation**

**Duration:** 2–3 weeks  
 **Objective:** Wire all 7 GEE scripts. Store outputs in structured evidence package.

**Backend changes:**

* `geeService.js` → split into 7 modular workflow functions  
* New `evidenceService.js` → creates run-id, writes metrics.json, manifest  
* GCS bucket setup \+ upload utility  
* GEE export-to-GCS for all map layers (not just NDVI tiles)  
* `metrics.json` assembled from all script outputs

**Frontend changes:**

* Ops dashboard: analysis progress shows 7 steps (not 1\)  
* Evidence package viewer (list of generated assets per run)

**Files affected:**

* `services/geeService.js` (major rewrite into modules)  
* `services/evidenceService.js` (new)  
* `routes/analysis.js`  
* `config/storage.js` (new)

**Risks:**

* GEE export-to-GCS requires service account bucket permissions  
* LST requires Landsat availability (cloud cover filter may fail for some dates)  
* Historical script needs date range parameterization

**Testing:**

* Run all 7 scripts against Handenahalli geometry  
* Verify `metrics.json` matches values in sample report (NDVI 0.285, NDWI \-0.315, LST 35°C)  
* Verify all images exported to GCS

---

#### **PHASE 2 — Workflow Pack Engine**

**Duration:** 2 weeks  
 **Objective:** Abstract hardcoded scripts into pluggable pack system.

**Backend changes:**

* `packLoader.js` → reads pack.json, loads scripts dynamically  
* DB table: `workflow_packs` (id, name, version, active)  
* DB table: `analysis_runs` (project\_id, pack\_id, run\_id, status, evidence\_path)  
* Analysis trigger reads pack → runs scripts in pack order  
* Risk formula engine (reads formula from pack.json, applies to metrics)

**Frontend changes:**

* Ops: "Select Analysis Pack" dropdown before launch  
* Pack badge shown on project card

**Files affected:**

* `services/packLoader.js` (new)  
* `services/workflowEngine.js` (new)  
* `models/AnalysisRun.js` (new)  
* `routes/analysis.js` (updated)  
* Frontend analysis trigger component

**Risks:**

* Pack scripts must be idempotent (re-run safe)  
* Pack versioning: project must lock to pack version used at analysis time

**Testing:**

* Add dummy "test-pack" with 2 scripts, verify engine runs it  
* Verify lake-restoration pack runs all 7 in order  
* Verify new pack added without touching core engine

---

#### **PHASE 3 — AI Interpretation Layer \+ Draft Report**

**Duration:** 3 weeks  
 **Objective:** Generate `observations.json` via Claude API. Render editable draft report.

**Backend changes:**

* `aiService.js` → takes metrics.json \+ pack context → calls Claude API → returns observations.json  
* Strict system prompt with no-invention rule  
* `reportGenerator.js` → takes evidence/ folder → renders HTML from Handlebars template  
* DOCX export via `docxtemplater`  
* New routes: `/api/reports/{run-id}/draft`, `/api/reports/{run-id}/docx`

**Frontend changes:**

* Ops dashboard: "Generate Draft Report" button (after evidence complete)  
* In-browser HTML report preview  
* "Download DOCX" button  
* Report status: `pending → generating → ready → delivered`

**Files affected:**

* `services/aiService.js` (new)  
* `services/reportGenerator.js` (new)  
* `report-templates/lake-restoration-report.html` (new)  
* `routes/reports.js` (new)  
* Frontend report viewer component

**Risks:**

* AI must not hallucinate metrics. System prompt \+ output validation required.  
* Validate: every number in observations.json must exist in metrics.json  
* Image paths in HTML report must resolve correctly from GCS URLs

**Testing:**

* Generate report for Handenahalli, verify all 9 sections populated  
* Cross-check KPI values in report match metrics.json exactly  
* DOCX renders cleanly in Word \+ Google Docs  
* Human reviewer can edit HTML in browser

---

#### **PHASE 4 — Contributor Portal Integration \+ Monitoring**

**Duration:** 2 weeks  
 **Objective:** End-to-end flow from contributor submission to ops draft generation.

**Backend changes:**

* Contributor submit → ops review queue → pack selection → analysis trigger → evidence → report  
* Project status machine: `submitted → under-review → analysis-launched → evidence-ready → report-draft → delivered`  
* Monitoring job scheduler: cron-based re-analysis (monthly NDVI, seasonal NDWI, quarterly LST)  
* Notification system: ops notified when evidence ready, report ready

**Frontend changes:**

* Contributor: project status tracker ("Your project is under analysis")  
* Ops: full project lifecycle view  
* Monitoring dashboard: next scheduled analysis dates per project

**Files affected:**

* `models/Project.js` (status machine update)  
* `services/schedulerService.js` (new)  
* `services/notificationService.js` (new)  
* Contributor portal status page  
* Ops project detail page

**Risks:**

* GEE quotas on repeated analysis runs (monitor usage)  
* Scheduled jobs must handle GEE timeout gracefully (retry logic)

**Testing:**

* Submit project as contributor → trace full flow to report draft  
* Verify ops cannot skip review step  
* Scheduled re-analysis generates new run-id, does not overwrite old evidence

---

### **RECOMMENDED DIRECTORY STRUCTURE**

/workflow-packs/  
  lake-restoration/  
    pack.json  
    scripts/  
      00-boundary.js  
      01-ndvi-ndwi.js  
      02-lst.js  
      03-restoration.js  
      04-dem-hydro.js  
      05-historical.js  
      06-lulc.js  
    outputs.json  
    report-sections.json  
  wetland-restoration/  
  mangrove-restoration/

/gee-scripts/  
  lib/  
    exportToGCS.js  
    reduceRegion.js  
    cloudFilter.js

/report-templates/  
  lake-restoration-report.html  
  wetland-restoration-report.html  
  shared/  
    header.partial.html  
    footer.partial.html  
    kpi-card.partial.html

/evidence/                    ← GCS bucket root  
  {project-id}/  
    {run-id}/  
      metrics.json  
      observations.json  
      evidence-manifest.json  
      true-color.png  
      ndvi.png  
      ndwi.png  
      lulc.png  
      lst.png  
      restoration.png  
      risk.png  
      historical-\*.png

/generated-reports/           ← GCS bucket  
  {project-id}/  
    {run-id}/  
      draft-report.html  
      draft-report.docx

### ---

### **CRITICAL DECISIONS SUMMARY**

| Decision | Choice | Reason |
| ----- | ----- | ----- |
| Report format | HTML first, DOCX second | Human editing mandatory |
| AI role | Words only, never numbers | Scientific integrity |
| Script storage | Git \+ pack folders | Versioned, auditable |
| Evidence storage | GCS | GEE native export target |
| AI call timing | After GEE completes, before report | Observations stored, not live |
| Pack extensibility | Manifest-driven | Zero core code change for new pack |
| Risk score | GEE formula in pack.json | Computed by GEE, not AI |
| Historical images | 4 timeline snapshots | Matches sample report structure |

---

Phase 1 start \= wire all 7 GEE scripts \+ evidence package. Everything else builds on that foundation. Start there.

