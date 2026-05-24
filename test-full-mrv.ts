import { parsePolygonFromLandBoundary } from "./server/gis/polygon-ingestion";
import { runMultiIndexPipeline } from "./server/mrv/gee-multi-index-pipeline";
import { geeIntegrationService } from "./server/mrv/gee-integration-service";
import { initGEE } from "./server/geeService";
import { randomUUID } from "crypto";

const landBoundary = '[{"lat":15.677312463594609,"lng":73.72851848602296},{"lat":15.674337485234547,"lng":73.72826099395753},{"lat":15.675659703190771,"lng":73.73658657073976}]';

async function main() {
  await initGEE();
  const parsed = parsePolygonFromLandBoundary(landBoundary);
  
  const payload = {
    jobId: randomUUID(),
    projectId: "test-proj-1",
    cycleId: "cycle-1",
    cycleType: "baseline" as const,
    polygon: parsed.polygon as any,
    triggeredBy: "test",
    startDate: "2024-01-01",
    endDate: "2024-06-01",
    retryCount: 0,
  };

  console.log("Running baseline analysis...");
  const t0 = Date.now();
  try {
    const result = await geeIntegrationService.runBaselineAnalysis(payload);
    console.log(`Done in ${Date.now() - t0}ms`);
    console.log("Observations:", result.observations.length);
    console.log("EHI:", result.ecosystemHealthIndex);
    console.log("Errors:", result.errors);
    result.observations.slice(0,3).forEach(o => {
      console.log(`  ${o.observationType}: ${o.valueMean?.toFixed(4)} qual=${o.qualityFlag}`);
    });
  } catch (err: any) {
    console.error(`FAILED in ${Date.now() - t0}ms:`, err.message);
  }
}

main().catch(console.error);
