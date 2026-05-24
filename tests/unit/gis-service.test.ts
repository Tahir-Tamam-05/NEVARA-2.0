/**
 * tests/unit/gis-service.test.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Unit tests for GIS service layer:
 *   - Polygon ingestion + validation
 *   - Geometry validation rules
 *   - Spatial metrics computation
 *   - Polygon bounds extraction
 *   - Invalid geometry rejection
 *
 * Run with:  node --experimental-vm-modules --test tests/unit/gis-service.test.ts
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { makePolygonGeoJSON, assertApprox, assertHasKeys } from "../helpers/test-utils.js";

// ─── Polygon ingestion tests ─────────────────────────────────────────────────

describe("parsePolygonFromLandBoundary", () => {
  it("parses valid GeoJSON Polygon string", async () => {
    const { parsePolygonFromLandBoundary } = await import(
      "../../server/gis/polygon-ingestion.js"
    );
    const geoJson = makePolygonGeoJSON();
    const result = parsePolygonFromLandBoundary(JSON.stringify(geoJson));
    assertHasKeys(result, ["polygon", "geojsonText", "warnings"], "Parsed polygon result");
    assert.equal(result.polygon.type, "Polygon");
  });

  it("parses Feature-wrapped polygon", async () => {
    const { parsePolygonFromLandBoundary } = await import(
      "../../server/gis/polygon-ingestion.js"
    );
    const feature = {
      type: "Feature",
      geometry: makePolygonGeoJSON(),
      properties: {},
    };
    const result = parsePolygonFromLandBoundary(JSON.stringify(feature));
    assert.equal(result.polygon.type, "Polygon");
  });

  it("throws on invalid JSON", async () => {
    const { parsePolygonFromLandBoundary } = await import(
      "../../server/gis/polygon-ingestion.js"
    );
    assert.throws(() => parsePolygonFromLandBoundary("NOT_JSON_AT_ALL"), /SyntaxError/i);
  });

  it("throws on empty string", async () => {
    const { parsePolygonFromLandBoundary } = await import(
      "../../server/gis/polygon-ingestion.js"
    );
    assert.throws(() => parsePolygonFromLandBoundary(""));
  });
});

// ─── Geometry validation tests ────────────────────────────────────────────────

describe("validatePolygonGeometry", () => {
  it("accepts valid polygon within area bounds", async () => {
    const { validatePolygonGeometry } = await import(
      "../../server/gis/geometry-validation.js"
    );
    const geoJson = makePolygonGeoJSON(21.5, 90.3, 0.1);
    const result = validatePolygonGeometry(geoJson as any);
    assert.ok(result.valid, `Expected valid, got: ${JSON.stringify(result)}`);
  });

  it("rejects polygon with fewer than 4 coordinate points", async () => {
    const { validatePolygonGeometry } = await import(
      "../../server/gis/geometry-validation.js"
    );
    const tinyPoly = {
      type: "Polygon",
      coordinates: [
        [
          [90.3, 21.5],
          [90.35, 21.5],
          [90.3, 21.5], // triangle — not enough to be valid ring
        ],
      ],
    };
    const result = validatePolygonGeometry(tinyPoly as any);
    assert.ok(!result.valid, "Expected invalid polygon to fail");
  });
});

// ─── Spatial metrics tests ────────────────────────────────────────────────────

describe("computeSpatialMetrics", () => {
  it("returns area in hectares for known polygon", async () => {
    const { computeSpatialMetrics } = await import(
      "../../server/gis/spatial-service.js"
    );
    // Approximately 1 km x 1 km = ~100 ha
    const geoJson = makePolygonGeoJSON(21.5, 90.3, 0.09); // ~10km²
    const metrics = computeSpatialMetrics(geoJson as any);
    assertHasKeys(metrics, ["areaHectares", "perimeterKm", "centroid", "bbox"], "Spatial metrics");
    assert.ok(metrics.areaHectares > 0, "Area should be positive");
    assert.ok(metrics.centroid.lat !== 0, "Centroid lat should be set");
    assert.ok(metrics.centroid.lng !== 0, "Centroid lng should be set");
  });

  it("centroid is within bounding box", async () => {
    const { computeSpatialMetrics } = await import(
      "../../server/gis/spatial-service.js"
    );
    const geoJson = makePolygonGeoJSON(21.5, 90.3, 0.1);
    const metrics = computeSpatialMetrics(geoJson as any);
    // Centroid lat should be between 21.4 and 21.7 roughly
    assert.ok(metrics.centroid.lat >= 21.4 && metrics.centroid.lat <= 21.7);
    assert.ok(metrics.centroid.lng >= 90.2 && metrics.centroid.lng <= 90.5);
  });
});

// ─── Overlap detection tests ──────────────────────────────────────────────────

describe("detectOverlapWithProjects", () => {
  it("returns no overlap for empty project list", async () => {
    const { detectOverlapWithProjects } = await import(
      "../../server/gis/spatial-service.js"
    );
    const geoJson = makePolygonGeoJSON();
    const result = detectOverlapWithProjects(geoJson as any, []);
    assert.equal(result.overlaps, false);
  });

  it("detects overlap with identical polygon", async () => {
    const { detectOverlapWithProjects } = await import(
      "../../server/gis/spatial-service.js"
    );
    const geoJson = makePolygonGeoJSON(21.5, 90.3, 0.1);
    const existingProjects = [
      {
        id: "existing-proj",
        name: "Existing Project",
        status: "verified",
        landBoundary: JSON.stringify(makePolygonGeoJSON(21.5, 90.3, 0.1)),
      },
    ];
    const result = detectOverlapWithProjects(geoJson as any, existingProjects as any);
    // Should find the overlapping project
    assert.equal(result.overlaps, true, "Should detect identical polygon overlap");
    assert.equal(result.overlapProjectName, "Existing Project");
  });

  it("returns no overlap for non-overlapping polygons", async () => {
    const { detectOverlapWithProjects } = await import(
      "../../server/gis/spatial-service.js"
    );
    const geoJson = makePolygonGeoJSON(21.5, 90.3, 0.05);
    const existingProjects = [
      {
        id: "far-away",
        name: "Far Away Project",
        status: "verified",
        landBoundary: JSON.stringify(makePolygonGeoJSON(10.0, 50.0, 0.05)), // Far away
      },
    ];
    const result = detectOverlapWithProjects(geoJson as any, existingProjects as any);
    assert.equal(result.overlaps, false, "Non-overlapping polygons should have no overlap");
  });
});
