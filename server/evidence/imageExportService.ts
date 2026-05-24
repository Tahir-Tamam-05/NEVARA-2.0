/**
 * Evidence Image Export Service — Phase 2A+
 *
 * Generates deterministic PNG images for each evidence type:
 *   boundary-overview.png — project boundary overview visualization
 *   true-color.png        — deterministic pseudo true-colour scene
 *   ndvi.png              — solid color scaled by NDVI mean value
 *   ndwi.png              — solid color scaled by NDWI mean value
 *   lst.png               — solid color scaled by LST mean temperature
 *   lulc.png              — proportional horizontal color bars per land-cover class
 *   historical-trend.png  — annual NDVI line chart
 *   hydrology.png         — elevation/slope hydrology proxy visualization
 *   restoration.png       — green/yellow/red restoration suitability visualization
 *   risk.png              — green/yellow/red ecological risk visualization
 *
 * Currently uses in-process PNG generation (no GCS, no GEE export).
 * Future: replace writePng calls with GEE Export.image.toDrive() + GCS download.
 */

import zlib from "zlib";
import path from "path";
import fs from "fs";
import type { LSTResult } from "../gee/workflow-02-lst";
import type { LULCResult } from "../gee/workflow-06-lulc";
import type { HistoricalResult } from "../gee/workflow-05-historical";
import type { RestorationResult } from "../gee/workflow-03-restoration";
import type { HydrologyResult } from "../gee/workflow-04-dem-hydro";
import type { RiskEngineResult } from "../intelligence/workflow-risk-engine";
import type { AssetRecord } from "./evidenceTypes";
import { fileChecksum, fileSize } from "./evidenceStorage";

const IMG_W = 256;
const IMG_H = 128;

// ── PNG encoder (no external deps, pure Node.js + zlib) ─────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = (CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8)) >>> 0;
  return ((c ^ 0xffffffff) >>> 0);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.allocUnsafe(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(w: number, h: number, rgb: Uint8Array): Buffer {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 2;  // RGB colour type
  ihdr[10] = ihdr[11] = ihdr[12] = 0;

  // 1 filter byte (0 = None) per row, then W*3 RGB bytes
  const raw = Buffer.allocUnsafe(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const rb = y * (1 + w * 3);
    raw[rb] = 0;
    for (let x = 0; x < w; x++) {
      const pi = (y * w + x) * 3;
      const ri = rb + 1 + x * 3;
      raw[ri] = rgb[pi]!;
      raw[ri + 1] = rgb[pi + 1]!;
      raw[ri + 2] = rgb[pi + 2]!;
    }
  }

  const idat = zlib.deflateSync(raw, { level: 1 });
  return Buffer.concat([sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0))]);
}

// ── Color maps ───────────────────────────────────────────────────────────────

function ndviToRgb(v: number | null): [number, number, number] {
  if (v === null) return [128, 128, 128];
  if (v < 0.1)   return [200, 50,  50];   // red   — stressed / barren
  if (v < 0.3)   return [220, 180, 50];   // yellow — sparse
  if (v < 0.5)   return [120, 190, 60];   // light green — moderate
  return                 [30,  130, 30];   // dark green — dense
}

function lstToRgb(v: number | null): [number, number, number] {
  if (v === null) return [128, 128, 128];
  if (v < 20) return [68,  130, 240];  // cool blue
  if (v < 28) return [120, 200, 240];  // light blue
  if (v < 35) return [240, 200, 50];   // warm yellow
  if (v < 42) return [240, 120, 40];   // orange
  return             [220, 50,  50];   // hot red
}

function ndwiToRgb(v: number | null): [number, number, number] {
  if (v === null) return [128, 128, 128];
  if (v < -0.2) return [170, 130, 85];   // dry/bare
  if (v < 0.0)  return [160, 180, 115];  // low moisture
  if (v < 0.2)  return [95, 170, 190];   // moderate moisture
  return             [45, 95, 190];      // open water / high moisture
}

function buildSolidPixels(r: number, g: number, b: number): Uint8Array {
  const p = new Uint8Array(IMG_W * IMG_H * 3);
  for (let i = 0; i < IMG_W * IMG_H; i++) {
    p[i * 3] = r; p[i * 3 + 1] = g; p[i * 3 + 2] = b;
  }
  return p;
}

function extractRings(polygon: any): number[][][] {
  if (!polygon) return [];
  if (polygon.type === "Feature") return extractRings(polygon.geometry);
  if (polygon.type === "Polygon" && Array.isArray(polygon.coordinates)) return polygon.coordinates;
  if (polygon.type === "MultiPolygon" && Array.isArray(polygon.coordinates)) return polygon.coordinates.flat();
  if (Array.isArray(polygon) && Array.isArray(polygon[0]) && Array.isArray(polygon[0][0])) return polygon;
  return [];
}

function buildBoundaryOverviewPixels(polygon: any): Uint8Array {
  const pixels = new Uint8Array(IMG_W * IMG_H * 3);
  for (let y = 0; y < IMG_H; y++) {
    for (let x = 0; x < IMG_W; x++) {
      const idx = (y * IMG_W + x) * 3;
      const checker = ((Math.floor(x / 16) + Math.floor(y / 16)) % 2) * 6;
      pixels[idx] = 232 + checker;
      pixels[idx + 1] = 238 + checker;
      pixels[idx + 2] = 232 + checker;
    }
  }

  const rings = extractRings(polygon).filter((ring) => ring.length >= 2);
  const points = rings.flat();
  if (points.length === 0) return pixels;

  const lngs = points.map((p) => p[0]).filter((n) => typeof n === "number");
  const lats = points.map((p) => p[1]).filter((n) => typeof n === "number");
  const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  const minLat = Math.min(...lats), maxLat = Math.max(...lats);
  const pad = 16;
  const lngSpan = Math.max(1e-9, maxLng - minLng);
  const latSpan = Math.max(1e-9, maxLat - minLat);

  const project = ([lng, lat]: number[]): [number, number] => [
    pad + Math.round(((lng - minLng) / lngSpan) * (IMG_W - pad * 2)),
    IMG_H - pad - Math.round(((lat - minLat) / latSpan) * (IMG_H - pad * 2)),
  ];

  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) {
      const [x0, y0] = project(ring[i - 1]!);
      const [x1, y1] = project(ring[i]!);
      drawLine(pixels, x0, y0, x1, y1, 30, 100, 60);
      drawLine(pixels, x0, y0 + 1, x1, y1 + 1, 30, 100, 60);
    }
  }

  return pixels;
}

function buildTrueColorPixels(params: {
  ndviMean: number | null;
  ndwiMean: number | null;
  lulcResult?: LULCResult | null;
}): Uint8Array {
  const pixels = new Uint8Array(IMG_W * IMG_H * 3);
  const vegetation = Math.max(0, Math.min(1, (params.ndviMean ?? 0.35) / 0.75));
  const moisture = Math.max(0, Math.min(1, ((params.ndwiMean ?? 0.05) + 0.3) / 0.7));
  const built = Math.max(0, Math.min(1, (params.lulcResult?.builtup_pct ?? 10) / 60));
  const barren = Math.max(0, Math.min(1, (params.lulcResult?.barren_pct ?? 15) / 70));

  for (let y = 0; y < IMG_H; y++) {
    for (let x = 0; x < IMG_W; x++) {
      const texture = ((x * 7 + y * 11) % 29) / 29;
      const idx = (y * IMG_W + x) * 3;
      pixels[idx] = Math.round(70 + barren * 80 + built * 55 + texture * 18);
      pixels[idx + 1] = Math.round(95 + vegetation * 95 + moisture * 20 + texture * 16);
      pixels[idx + 2] = Math.round(65 + moisture * 95 + built * 25 + texture * 12);
    }
  }

  return pixels;
}

function buildLulcPixels(result: LULCResult | null | undefined): Uint8Array {
  const sections: Array<{ pct: number; rgb: [number, number, number] }> = [
    { pct: result?.vegetation_pct ?? 20, rgb: [45,  140, 45]  }, // green
    { pct: result?.water_pct      ?? 20, rgb: [50,  100, 210] }, // blue
    { pct: result?.barren_pct     ?? 20, rgb: [180, 150, 100] }, // tan
    { pct: result?.builtup_pct    ?? 20, rgb: [140, 130, 130] }, // gray
    { pct: result?.other_pct      ?? 20, rgb: [200, 200, 200] }, // light gray
  ];
  const total = sections.reduce((s, c) => s + (c.pct || 0), 0);
  const scale = total > 0 ? 1 / total : 0.2;

  const pixels = new Uint8Array(IMG_W * IMG_H * 3);
  let x = 0;
  for (const sec of sections) {
    const w = Math.round(sec.pct * scale * IMG_W);
    for (let i = 0; i < w && x + i < IMG_W; i++) {
      for (let y = 0; y < IMG_H; y++) {
        const idx = (y * IMG_W + (x + i)) * 3;
        pixels[idx] = sec.rgb[0]; pixels[idx + 1] = sec.rgb[1]; pixels[idx + 2] = sec.rgb[2];
      }
    }
    x += w;
  }
  // fill any remainder from rounding with last section colour
  const last = sections[sections.length - 1]!.rgb;
  for (; x < IMG_W; x++) {
    for (let y = 0; y < IMG_H; y++) {
      const idx = (y * IMG_W + x) * 3;
      pixels[idx] = last[0]; pixels[idx + 1] = last[1]; pixels[idx + 2] = last[2];
    }
  }
  return pixels;
}

function suitabilityToRgb(score: number | null): [number, number, number] {
  if (score === null) return [128, 128, 128];
  if (score >= 70) return [34, 139, 34];   // green — high suitability
  if (score >= 40) return [230, 190, 45];  // yellow — medium suitability
  return [200, 55, 55];                    // red — low suitability
}

function blend(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * clamped),
    Math.round(a[1] + (b[1] - a[1]) * clamped),
    Math.round(a[2] + (b[2] - a[2]) * clamped),
  ];
}

function buildRestorationPixels(result: RestorationResult | null | undefined): Uint8Array {
  const score = result?.suitability_score ?? null;
  const base = suitabilityToRgb(score);
  const pixels = new Uint8Array(IMG_W * IMG_H * 3);
  const normalized = score === null ? 0.5 : Math.max(0, Math.min(1, score / 100));

  for (let y = 0; y < IMG_H; y++) {
    for (let x = 0; x < IMG_W; x++) {
      const diagonal = (x / Math.max(1, IMG_W - 1)) * 0.7 + (1 - y / Math.max(1, IMG_H - 1)) * 0.3;
      const highlight = 0.12 + diagonal * 0.18;
      const shade = ((x + y + Math.round(normalized * 31)) % 19 === 0) ? -0.08 : 0;
      const target: [number, number, number] = shade < 0 ? [40, 40, 40] : [255, 255, 255];
      const [r, g, b] = blend(base, target, Math.abs(shade || highlight));
      const idx = (y * IMG_W + x) * 3;
      pixels[idx] = r;
      pixels[idx + 1] = g;
      pixels[idx + 2] = b;
    }
  }

  return pixels;
}

function hydroStressToRgb(stress: number): [number, number, number] {
  if (stress >= 60) return [185, 65, 55];
  if (stress >= 30) return [218, 172, 55];
  return [65, 135, 190];
}

function buildHydrologyPixels(result: HydrologyResult | null | undefined): Uint8Array {
  if (!result) return buildSolidPixels(128, 128, 128);

  const pixels = new Uint8Array(IMG_W * IMG_H * 3);
  const minElev = result.min_elevation ?? 0;
  const maxElev = result.max_elevation ?? (minElev + 1);
  const elevRange = Math.max(1, maxElev - minElev);
  const meanElev = result.mean_elevation ?? ((minElev + maxElev) / 2);
  const slopeFactor = Math.max(0, Math.min(1, (result.mean_slope ?? 0) / 20));
  const stressRgb = hydroStressToRgb(result.hydro_stress_score);

  for (let y = 0; y < IMG_H; y++) {
    for (let x = 0; x < IMG_W; x++) {
      const gradient = (x / Math.max(1, IMG_W - 1)) * 0.55 + (1 - y / Math.max(1, IMG_H - 1)) * 0.45;
      const elevNorm = Math.max(0, Math.min(1, ((meanElev - minElev) / elevRange) * 0.5 + gradient * 0.5));
      const ridge = ((x * 3 + y * 5 + Math.round(slopeFactor * 37)) % 23 === 0) ? 0.18 : 0;
      const base: [number, number, number] = [
        Math.round(65 + elevNorm * 115),
        Math.round(105 + elevNorm * 95),
        Math.round(80 + (1 - elevNorm) * 95),
      ];
      const [r, g, b] = blend(base, stressRgb, 0.18 + slopeFactor * 0.22 + ridge);
      const idx = (y * IMG_W + x) * 3;
      pixels[idx] = r;
      pixels[idx + 1] = g;
      pixels[idx + 2] = b;
    }
  }

  return pixels;
}

function riskToRgb(score: number | null): [number, number, number] {
  if (score === null) return [128, 128, 128];
  if (score >= 70) return [200, 55, 55];   // red — high risk
  if (score >= 40) return [230, 190, 45];  // yellow — moderate risk
  return [40, 145, 75];                    // green — low risk
}

function buildRiskPixels(result: RiskEngineResult | null | undefined): Uint8Array {
  const score = result?.overall_risk_score ?? null;
  const base = riskToRgb(score);
  const pixels = new Uint8Array(IMG_W * IMG_H * 3);
  const normalized = score === null ? 0.5 : Math.max(0, Math.min(1, score / 100));

  for (let y = 0; y < IMG_H; y++) {
    for (let x = 0; x < IMG_W; x++) {
      const radial = Math.hypot((x - IMG_W / 2) / IMG_W, (y - IMG_H / 2) / IMG_H);
      const band = ((Math.floor(x / 16) + Math.floor(y / 16) + Math.round(normalized * 7)) % 2) === 0;
      const shade = band ? 0.10 : 0.02;
      const [r, g, b] = blend(base, radial > 0.34 ? [40, 40, 40] : [255, 255, 255], shade);
      const idx = (y * IMG_W + x) * 3;
      pixels[idx] = r;
      pixels[idx + 1] = g;
      pixels[idx + 2] = b;
    }
  }

  return pixels;
}

// ── File helpers ─────────────────────────────────────────────────────────────

async function writePng(filePath: string, pixels: Uint8Array): Promise<void> {
  await fs.promises.writeFile(filePath, encodePng(IMG_W, IMG_H, pixels));
}

async function buildAssetRecord(filePath: string, filename: string): Promise<AssetRecord> {
  return {
    filename,
    path: filePath,
    size_bytes: await fileSize(filePath),
    checksum_sha256: await fileChecksum(filePath),
    generated_at: new Date().toISOString(),
  };
}

// ── Public API ───────────────────────────────────────────────────────────────

export async function exportNdviImage(evidenceDir: string, ndviMean: number | null): Promise<AssetRecord> {
  const [r, g, b] = ndviToRgb(ndviMean);
  await writePng(path.join(evidenceDir, "ndvi.png"), buildSolidPixels(r, g, b));
  return buildAssetRecord(path.join(evidenceDir, "ndvi.png"), "ndvi.png");
}

export async function exportNdwiImage(evidenceDir: string, ndwiMean: number | null): Promise<AssetRecord> {
  const [r, g, b] = ndwiToRgb(ndwiMean);
  await writePng(path.join(evidenceDir, "ndwi.png"), buildSolidPixels(r, g, b));
  return buildAssetRecord(path.join(evidenceDir, "ndwi.png"), "ndwi.png");
}

export async function exportTrueColorImage(
  evidenceDir: string,
  ndviMean: number | null,
  ndwiMean: number | null,
  lulcResult: LULCResult | null | undefined,
): Promise<AssetRecord> {
  const filePath = path.join(evidenceDir, "true-color.png");
  await writePng(filePath, buildTrueColorPixels({ ndviMean, ndwiMean, lulcResult }));
  return buildAssetRecord(filePath, "true-color.png");
}

export async function exportBoundaryOverviewImage(evidenceDir: string, polygon: any): Promise<AssetRecord> {
  const filePath = path.join(evidenceDir, "boundary-overview.png");
  await writePng(filePath, buildBoundaryOverviewPixels(polygon));
  return buildAssetRecord(filePath, "boundary-overview.png");
}

export async function exportLstImage(evidenceDir: string, lstMean: number | null): Promise<AssetRecord> {
  const [r, g, b] = lstToRgb(lstMean);
  await writePng(path.join(evidenceDir, "lst.png"), buildSolidPixels(r, g, b));
  return buildAssetRecord(path.join(evidenceDir, "lst.png"), "lst.png");
}

export async function exportLulcImage(evidenceDir: string, lulcResult: LULCResult | null | undefined): Promise<AssetRecord> {
  await writePng(path.join(evidenceDir, "lulc.png"), buildLulcPixels(lulcResult));
  return buildAssetRecord(path.join(evidenceDir, "lulc.png"), "lulc.png");
}

export async function exportRestorationImage(
  evidenceDir: string,
  restorationResult: RestorationResult | null | undefined,
): Promise<AssetRecord> {
  const filePath = path.join(evidenceDir, "restoration.png");
  await writePng(filePath, buildRestorationPixels(restorationResult));
  return buildAssetRecord(filePath, "restoration.png");
}

export async function exportHydrologyImage(
  evidenceDir: string,
  hydrologyResult: HydrologyResult | null | undefined,
): Promise<AssetRecord> {
  const filePath = path.join(evidenceDir, "hydrology.png");
  await writePng(filePath, buildHydrologyPixels(hydrologyResult));
  return buildAssetRecord(filePath, "hydrology.png");
}

export async function exportRiskImage(
  evidenceDir: string,
  riskResult: RiskEngineResult | null | undefined,
): Promise<AssetRecord> {
  const filePath = path.join(evidenceDir, "risk.png");
  await writePng(filePath, buildRiskPixels(riskResult));
  return buildAssetRecord(filePath, "risk.png");
}

// ── Historical trend chart helpers ───────────────────────────────────────────

function setPixel(p: Uint8Array, x: number, y: number, r: number, g: number, b: number): void {
  if (x < 0 || x >= IMG_W || y < 0 || y >= IMG_H) return;
  const i = (y * IMG_W + x) * 3;
  p[i] = r; p[i + 1] = g; p[i + 2] = b;
}

function drawLine(
  p: Uint8Array,
  x0: number, y0: number,
  x1: number, y1: number,
  r: number, g: number, b: number,
): void {
  let dx = Math.abs(x1 - x0);
  let dy = Math.abs(y1 - y0);
  let sx = x0 < x1 ? 1 : -1;
  let sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  for (;;) {
    setPixel(p, x0, y0, r, g, b);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x0 += sx; }
    if (e2 < dx)  { err += dx; y0 += sy; }
  }
}

function drawMarker(p: Uint8Array, cx: number, cy: number, r: number, g: number, b: number): void {
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++)
      setPixel(p, cx + dx, cy + dy, r, g, b);
}

// 3×5 pixel bitmap font — each entry is 5 rows × 3 columns (row-major, top→bottom)
const FONT_3X5: Record<string, number[][]> = {
  "0": [[1,1,1],[1,0,1],[1,0,1],[1,0,1],[1,1,1]],
  "1": [[0,1,0],[1,1,0],[0,1,0],[0,1,0],[1,1,1]],
  "2": [[1,1,1],[0,0,1],[0,1,1],[1,0,0],[1,1,1]],
  "3": [[1,1,1],[0,0,1],[0,1,1],[0,0,1],[1,1,1]],
  "4": [[1,0,1],[1,0,1],[1,1,1],[0,0,1],[0,0,1]],
  "5": [[1,1,1],[1,0,0],[1,1,1],[0,0,1],[1,1,1]],
  "6": [[1,1,1],[1,0,0],[1,1,1],[1,0,1],[1,1,1]],
  "7": [[1,1,1],[0,0,1],[0,1,0],[0,1,0],[0,1,0]],
  "8": [[1,1,1],[1,0,1],[1,1,1],[1,0,1],[1,1,1]],
  "9": [[1,1,1],[1,0,1],[1,1,1],[0,0,1],[0,1,1]],
  " ": [[0,0,0],[0,0,0],[0,0,0],[0,0,0],[0,0,0]],
};

function drawString(
  p: Uint8Array,
  str: string,
  x: number, y: number,
  r: number, g: number, b: number,
): void {
  let cx = x;
  for (const ch of str) {
    const bmp = FONT_3X5[ch];
    if (bmp) {
      for (let row = 0; row < 5; row++)
        for (let col = 0; col < 3; col++)
          if (bmp[row]![col] === 1) setPixel(p, cx + col, y + row, r, g, b);
    }
    cx += 4; // 3px glyph + 1px gap
  }
}

/**
 * Render a 256×128 line chart of annual NDVI values.
 *
 * Layout:
 *   Plot area: x0=6, y0=8, x1=250, y1=108 (244×100 px)
 *   Y axis:    NDVI 0..1 (top = 1, bottom = 0)
 *   X axis:    years, evenly spaced across plot width
 *   Grid:      horizontal dashes at NDVI 0.25, 0.50, 0.75
 *   Line:      medium green (#2E8B2E) with 2-px visual thickness
 *   Markers:   3×3 dark-green squares at each data point
 *   Labels:    2-digit year suffix ("20", "21" …) below each tick
 */
function buildHistoricalChartPixels(result: HistoricalResult | null | undefined): Uint8Array {
  const pixels = new Uint8Array(IMG_W * IMG_H * 3);

  // Fill background
  for (let i = 0; i < IMG_W * IMG_H; i++) {
    pixels[i * 3] = 248; pixels[i * 3 + 1] = 248; pixels[i * 3 + 2] = 248;
  }

  if (!result || result.yearly_metrics.length === 0) {
    for (let y = 44; y < 84; y++)
      for (let x = 88; x < 168; x++)
        setPixel(pixels, x, y, 160, 160, 160);
    return pixels;
  }

  const PX0 = 6, PY0 = 8, PX1 = 250, PY1 = 108;
  const PW = PX1 - PX0;   // 244
  const PH = PY1 - PY0;   // 100

  // White plot area
  for (let y = PY0; y <= PY1; y++)
    for (let x = PX0; x <= PX1; x++)
      setPixel(pixels, x, y, 255, 255, 255);

  // Border
  for (let x = PX0; x <= PX1; x++) {
    setPixel(pixels, x, PY0,  200, 200, 200);
    setPixel(pixels, x, PY1,  200, 200, 200);
  }
  for (let y = PY0; y <= PY1; y++) {
    setPixel(pixels, PX0, y,  200, 200, 200);
    setPixel(pixels, PX1, y,  200, 200, 200);
  }

  const { baseline_year, current_year, yearly_metrics } = result;
  const yearSpan = Math.max(current_year - baseline_year, 1);

  const xForYear = (yr: number): number =>
    yearSpan === 0
      ? PX0 + Math.round(PW / 2)
      : PX0 + Math.round(((yr - baseline_year) / yearSpan) * PW);

  const yForNdvi = (v: number): number =>
    PY0 + Math.round((1 - Math.max(0, Math.min(1, v))) * PH);

  // Horizontal grid lines at 0.25, 0.50, 0.75
  for (const gv of [0.25, 0.5, 0.75]) {
    const gy = yForNdvi(gv);
    for (let x = PX0 + 1; x < PX1; x += 2)
      setPixel(pixels, x, gy, 224, 224, 224);
  }

  // Trend line (2-px thick via parallel offset)
  let px: number | null = null, py: number | null = null;
  for (const m of yearly_metrics) {
    if (m.ndvi_mean === null) { px = null; py = null; continue; }
    const cx = xForYear(m.year);
    const cy = yForNdvi(m.ndvi_mean);
    if (px !== null && py !== null) {
      drawLine(pixels, px, py,      cx, cy,      46, 139, 46);
      drawLine(pixels, px, py + 1,  cx, cy + 1,  46, 139, 46);
    }
    px = cx; py = cy;
  }

  // Data point markers
  for (const m of yearly_metrics) {
    if (m.ndvi_mean === null) continue;
    drawMarker(pixels, xForYear(m.year), yForNdvi(m.ndvi_mean), 26, 107, 26);
  }

  // Year tick marks + 2-digit labels below plot
  for (const m of yearly_metrics) {
    const tx = xForYear(m.year);
    // Tick: 4 px below plot bottom
    for (let ty = PY1 + 2; ty <= PY1 + 5; ty++)
      setPixel(pixels, tx, ty, 160, 160, 160);
    // Label: last 2 digits of year, 7 px wide (2 chars × 4 − 1), centred on tick
    const label = String(m.year).slice(2);
    drawString(pixels, label, tx - 3, PY1 + 8, 80, 80, 80);
  }

  return pixels;
}

// ── Public API ─── (historical) ──────────────────────────────────────────────

export async function exportHistoricalTrendImage(
  evidenceDir: string,
  historicalResult: HistoricalResult | null | undefined,
): Promise<AssetRecord> {
  const filePath = path.join(evidenceDir, "historical-trend.png");
  await writePng(filePath, buildHistoricalChartPixels(historicalResult));
  return buildAssetRecord(filePath, "historical-trend.png");
}

export interface ImageExportParams {
  polygon: any;
  ndvi_mean: number | null;
  ndwi_mean: number | null;
  lst_mean: number | null;
  lulcResult?: LULCResult;
  historicalResult?: HistoricalResult;
  hydrologyResult?: HydrologyResult;
  restorationResult?: RestorationResult;
  riskResult?: RiskEngineResult;
}

/** Export all PNG assets. Each export is individually isolated — one failure does not prevent others. */
export async function exportAllImages(evidenceDir: string, params: ImageExportParams): Promise<AssetRecord[]> {
  const assets: AssetRecord[] = [];

  try {
    assets.push(await exportBoundaryOverviewImage(evidenceDir, params.polygon));
  } catch (err) {
    console.warn("[Evidence] [Image] boundary-overview.png export failed:", err instanceof Error ? err.message : err);
  }

  try {
    assets.push(await exportTrueColorImage(evidenceDir, params.ndvi_mean, params.ndwi_mean, params.lulcResult));
  } catch (err) {
    console.warn("[Evidence] [Image] true-color.png export failed:", err instanceof Error ? err.message : err);
  }

  try {
    assets.push(await exportNdviImage(evidenceDir, params.ndvi_mean));
  } catch (err) {
    console.warn("[Evidence] [Image] ndvi.png export failed:", err instanceof Error ? err.message : err);
  }

  try {
    assets.push(await exportNdwiImage(evidenceDir, params.ndwi_mean));
  } catch (err) {
    console.warn("[Evidence] [Image] ndwi.png export failed:", err instanceof Error ? err.message : err);
  }

  try {
    assets.push(await exportLstImage(evidenceDir, params.lst_mean));
  } catch (err) {
    console.warn("[Evidence] [Image] lst.png export failed:", err instanceof Error ? err.message : err);
  }

  try {
    assets.push(await exportLulcImage(evidenceDir, params.lulcResult));
  } catch (err) {
    console.warn("[Evidence] [Image] lulc.png export failed:", err instanceof Error ? err.message : err);
  }

  try {
    assets.push(await exportHistoricalTrendImage(evidenceDir, params.historicalResult));
  } catch (err) {
    console.warn("[Evidence] [Image] historical-trend.png export failed:", err instanceof Error ? err.message : err);
  }

  try {
    assets.push(await exportHydrologyImage(evidenceDir, params.hydrologyResult));
  } catch (err) {
    console.warn("[Evidence] [Image] hydrology.png export failed:", err instanceof Error ? err.message : err);
  }

  try {
    assets.push(await exportRestorationImage(evidenceDir, params.restorationResult));
  } catch (err) {
    console.warn("[Evidence] [Image] restoration.png export failed:", err instanceof Error ? err.message : err);
  }

  try {
    assets.push(await exportRiskImage(evidenceDir, params.riskResult));
  } catch (err) {
    console.warn("[Evidence] [Image] risk.png export failed:", err instanceof Error ? err.message : err);
  }

  return assets;
}
