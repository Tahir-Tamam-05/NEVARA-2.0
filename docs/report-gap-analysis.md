# Ecological Report Gap Analysis — Phase REPORT-1

This gap analysis compares the generated DOCX report layout against the real-world ecological assessment workflow and required scientific indicators. It catalogs present, partially implemented, and missing sections, assets, metrics, and rendering parameters, and provides a fact-based implementation plan.

---

## 1. Evidence Asset Audit

We verified the generation and presentation of all 10 standard evidence assets across three key surfaces: the **Project Intelligence Hub GIS tab**, the **DOCX report generator**, and the **materialized file directory**.

| Evidence Asset | Disk Path | Hub GIS View | DOCX Report | Status / Analysis |
|---|---|---|---|---|
| **boundary-overview** | `boundary-overview.png` | ✅ Rendered | ✅ Rendered | **Implemented** in Section 2 (Boundary Overview). |
| **true-color** | `true-color.png` | ✅ Rendered | ❌ **Missing** | **Missing from report.** The true-colour composite is generated but never mapped or embedded in the DOCX document. |
| **ndvi** | `ndvi.png` | ✅ Rendered | ✅ Rendered | **Implemented** in Section 3 (Vegetation Indicators). |
| **ndwi** | `ndwi.png` | ✅ Rendered | ✅ Rendered | **Implemented** in Section 3 (Vegetation Indicators). |
| **lst** | `lst.png` | ✅ Rendered | ✅ Rendered | **Implemented** in Section 4 (Thermal Analysis). |
| **lulc** | `lulc.png` | ✅ Rendered | ✅ Rendered | **Implemented** in Section 5 (Land Use Analysis). |
| **historical** | `historical-trend.png` | ✅ Rendered | ✅ Rendered | **Implemented** in Section 6 (Historical Change Analysis). |
| **hydrology** | `hydrology.png` | ✅ Rendered | ✅ Rendered | **Implemented** in Section 7 (Hydrology Assessment). |
| **restoration** | `restoration.png` | ✅ Rendered | ✅ Rendered | **Implemented** in Section 8 (Restoration Suitability). |
| **risk** | `risk.png` | ✅ Rendered | ✅ Rendered | **Implemented** in Section 9 (Ecological Risk Assessment). |

---

## 2. Report Section Audit

We audited the sections generated in `evidence-report-builder.ts` against the requirements of a complete, real-world ecological assessment document.

### Section-by-Section Mapping

1. **Executive Summary**
   * *Classification:* **Partially Implemented**
   * *Gaps:* Currently renders a standard text placeholder. Lacks a high-level summary table of the key ecological scores (Ecosystem Health, Risk Score, Restoration Priority, Validation Status).
2. **Project Information**
   * *Classification:* **Implemented**
   * *Gaps:* None. Displays a detailed table of metadata including Name, Organization, Location, Area, Monitoring Cycle, and Date.
3. **Boundary Overview**
   * *Classification:* **Partially Implemented**
   * *Gaps:* Renders `boundary-overview.png` and boundary metrics. However, **`true-color.png` (True Colour Composite) is missing**, which is essential for verifiers to inspect visual canopy and actual ground conditions.
4. **Vegetation Analysis**
   * *Classification:* **Partially Implemented**
   * *Gaps:* Currently named **"3. Vegetation Indicators"**. Includes NDVI, EVI, SAVI metrics. However, NDWI and NDMI are bundled here, leading to conceptual overlap with water indicators.
5. **Water Analysis**
   * *Classification:* **Missing (Bundled inside Vegetation)**
   * *Gaps:* There is no separate **"Water Analysis"** section. The water index metrics (NDWI, NDMI) and the `ndwi.png` visual asset are currently nested under Section 3 (Vegetation Indicators).
6. **Land Cover Analysis**
   * *Classification:* **Implemented** (under "Land Use Analysis")
   * *Gaps:* Renders LULC composition table (`vegetation_pct`, `water_pct`, `barren_pct`, `builtup_pct`, `other_pct`) and embeds `lulc.png`.
7. **Thermal Analysis**
   * *Classification:* **Implemented**
   * *Gaps:* Renders Land Surface Temperature (LST) statistics and embeds `lst.png`.
8. **Historical Change**
   * *Classification:* **Implemented** (under "Historical Change Analysis")
   * *Gaps:* Renders historical trend metrics, yearly NDVI table (2020-2026), and embeds `historical-trend.png`.
9. **Hydrology**
   * *Classification:* **Implemented** (under "Hydrology Assessment")
   * *Gaps:* Renders elevation statistics, slope parameters, and runoff risk indicators, and embeds `hydrology.png`.
10. **Restoration Suitability**
    * *Classification:* **Implemented**
    * *Gaps:* Renders suitability score, priority levels, and condition parameters, and embeds `restoration.png`.
11. **Risk Assessment**
    * *Classification:* **Implemented** (under "Ecological Risk Assessment")
    * *Gaps:* Renders overall risk score, individual risk factor scores, and embeds `risk.png`.
12. **Recommendations**
    * *Classification:* **Partially Implemented** (Nested inside Section 10 "Key Ecological Findings")
    * *Gaps:* Recommendations are nested inside Section 10 rather than being separated into a dedicated Section 12.

---

## 3. Image Rendering Verification

The report builder successfully retrieves PNG assets using a robust 4-candidate fallback logic (`resolveRun` directories, `assets/` directories, and legacy paths).
* **Placeholder Boxes:** **None.** The OpenXML generation embeds actual images under `word/media/` and maps them using relation IDs.
* **"Image Unavailable" States:** Only triggered if files are physically deleted from disk. (All 10 required assets are confirmed to exist).
* **Interactive Maps:** **None.** The exporter strictly embeds static, high-resolution PNG renders from Earth Engine exports.

---

## 4. Metrics & Observations Audit

### Metric Coverage
We verified that every metric declared in `metrics.json` is correctly extracted and formatted:
* **NDVI, EVI, SAVI, NDWI, NDMI, NBR, BSI:** All populated from `metrics.vegetation` with proper precision.
* **LST:** Mean, min, and max populated from `metrics.thermal`.
* **LULC:** All classes parsed from `metrics.lulc`.
* **Hydrology:** Elevation (mean/min/max), slope, runoff risk, and stress index mapped from `metrics.hydrology`.
* **Restoration:** Suitability score and condition sub-scores mapped from `metrics.restoration`.
* **Risk:** Overall risk, sub-factors, urgency levels mapped from `metrics.risk`.
* **Dummy Values:** **None.** Every metric is dynamically loaded from the validated Earth Engine outputs, avoiding hardcoded mock fallbacks in report outputs.

### Observations Integration
* **Observations surfaced:** **Yes.** Renders all structured observations found in `observations.json`.
* **Surfaced in findings:** **Yes.** Renders in Section 10 (Key Ecological Findings).
* **Grouped by category:** **Yes.** Observations are grouped dynamically by categories (`vegetation`, `thermal`, `hydrology`, etc.) with their respective severity level, metric path, actual value, and specific verifier recommendations.

---

## 5. Implementation Plan (Gaps Remediation)

To achieve 100% compliance with real-world ecological reports, we propose the following minor layout improvements (zero architectural changes, no AI, no cloud dependencies):

### Step 1: Add a Dedicated Water Analysis Section
* Move **NDWI** (Normalized Difference Water Index), **NDMI** (Normalized Difference Moisture Index), and the **`ndwi.png`** image from Section 3 (Vegetation Indicators) to a new **Section 4. Water Analysis**.
* Rename Section 3 to **"3. Vegetation Analysis"** (to match the required naming conventions).

### Step 2: Integrate `true-color.png` into Section 2 (Boundary Overview)
* Add **`true-color.png`** (True Colour Composite) alongside **`boundary-overview.png`** in Section 2, providing a visual true-color reference next to the GIS boundary metrics.

### Step 3: Enhance Executive Summary with a Key Performance Indicators Table
* Append a deterministic **"Ecological KPI Summary"** table in Section 1 showing:
  * Overall Ecosystem Health Score (`trust.ecosystem_health_index`)
  * Overall Ecological Risk Score (`risk.overall_risk_score`)
  * Restoration Suitability Score (`restoration.suitability_score`)
  * Completed Monitoring Cycles Count (`monitoring.observation_count`)
  * Evidence Package Validation Status (`validation.status` / `score`)

### Step 4: Create a Dedicated Recommendations Section
* Separate recommendations out of Section 10 (Findings) into a dedicated **Section 12. Recommendations & Action Plan**, listing action items based on risk factors and restoration priority.
