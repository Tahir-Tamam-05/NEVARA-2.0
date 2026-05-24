import { parsePolygonFromLandBoundary } from "./server/gis/polygon-ingestion";
import { runMultiIndexPipeline } from "./server/mrv/gee-multi-index-pipeline";
import { initGEE, geeInitialized } from "./server/geeService";

const landBoundary = '[{"lat":15.677312463594609,"lng":73.72851848602296},{"lat":15.674337485234547,"lng":73.72826099395753},{"lat":15.675659703190771,"lng":73.73658657073976}]';

async function main() {
  console.log("=== Initializing GEE ===");
  await initGEE();
  console.log("GEE initialized:", geeInitialized);
  
  console.log("\n=== Parsing polygon ===");
  const parsed = parsePolygonFromLandBoundary(landBoundary);
  console.log("Polygon:", JSON.stringify(parsed.polygon).slice(0, 200));

  console.log("\n=== Running MRV pipeline ===");
  try {
    const result = await runMultiIndexPipeline({
      projectId: "test-project",
      polygon: parsed.polygon as any,
      startDate: "2024-01-01",
      endDate: "2024-06-01",
      cycleType: "baseline",
    });
    console.log("Observations:", result.observations.length);
    result.observations.forEach(o => {
      console.log(`  ${o.observationType}: mean=${o.valueMean} quality=${o.qualityFlag} fallback=${o.attribution?.fallbackUsed}`);
    });
    console.log("Errors:", result.errors);
  } catch (err: any) {
    console.error("PIPELINE ERROR:", err.message);
    console.error(err.stack?.split('\n').slice(0,5).join('\n'));
  }
}

main().catch(console.error);
