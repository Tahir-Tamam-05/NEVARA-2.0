/**
 * One-shot script — regenerates all existing evidence PNG images using the
 * updated high-resolution imageExportService (1200×600, spatial gradients,
 * cartographic overlays). Safe to re-run; never modifies metrics/manifests.
 *
 * Usage: npx tsx scripts/regen-evidence-images.ts
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { exportAllImages } from "../server/evidence/imageExportService";

const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);
const EVIDENCE_ROOT = path.resolve(__dirname, "../evidence");

async function regenDir(runDir: string): Promise<void> {
  const metricsPath = path.join(runDir, "metrics.json");
  if (!fs.existsSync(metricsPath)) {
    console.log(`  skip (no metrics.json): ${runDir}`);
    return;
  }

  let metrics: any = {};
  try { metrics = JSON.parse(fs.readFileSync(metricsPath, "utf8")); } catch { /* ignore */ }

  // Load polygon from manifest if present
  let polygon: any = null;
  const manifestPath = path.join(runDir, "evidence-manifest.json");
  if (fs.existsSync(manifestPath)) {
    try {
      const m = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      polygon = m.polygon ?? m.boundary ?? null;
    } catch { /* ignore */ }
  }

  await exportAllImages(runDir, {
    polygon,
    ndvi_mean:         metrics?.vegetation?.ndvi_mean       ?? null,
    ndwi_mean:         metrics?.vegetation?.ndwi_mean       ?? metrics?.water?.ndwi_mean ?? null,
    lst_mean:          metrics?.thermal?.lst_mean           ?? null,
    lulcResult:        metrics?.lulc                        ?? undefined,
    historicalResult:  metrics?.historical                  ?? undefined,
    hydrologyResult:   metrics?.hydrology                   ?? undefined,
    restorationResult: metrics?.restoration                 ?? undefined,
    riskResult:        metrics?.risk                        ?? undefined,
  });

  console.log(`  ✓ regenerated: ${path.basename(runDir)}`);
}

async function main(): Promise<void> {
  if (!fs.existsSync(EVIDENCE_ROOT)) {
    console.error("evidence/ directory not found:", EVIDENCE_ROOT);
    process.exit(1);
  }

  const projectDirs = fs.readdirSync(EVIDENCE_ROOT)
    .map((d) => path.join(EVIDENCE_ROOT, d))
    .filter((d) => fs.statSync(d).isDirectory());

  let total = 0;
  for (const projectDir of projectDirs) {
    const runDirs = fs.readdirSync(projectDir)
      .map((d) => path.join(projectDir, d))
      .filter((d) => fs.statSync(d).isDirectory());

    for (const runDir of runDirs) {
      console.log(`\n[${path.basename(projectDir)}] run: ${path.basename(runDir)}`);
      await regenDir(runDir);
      total++;
    }
  }

  console.log(`\nDone — processed ${total} run(s).`);
}

main().catch((err) => { console.error(err); process.exit(1); });
