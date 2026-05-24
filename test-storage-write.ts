// Test that MRV write -> read works correctly with in-memory storage
import { storage } from "./server/storage";

async function main() {
  const projectId = "debug-proj-1";
  
  console.log("Before create:", (await storage.getNdviMeasurements(projectId)).length, "measurements");
  
  const m = await storage.createNdviMeasurement({
    projectId,
    ndviMean: 0.42,
    ndviMin: 0.36,
    ndviMax: 0.48,
    cloudCoverPct: 15.0,
    satelliteSource: "Sentinel-2",
    polygon: "[]",
    rawGeeResponse: null,
  });
  console.log("Created measurement:", m.id, m.ndviMean);
  
  const measurements = await storage.getNdviMeasurements(projectId);
  console.log("After create:", measurements.length, "measurements", measurements[0]?.ndviMean);
  
  const score = await storage.createMrvScore({
    projectId,
    trustScore: 75,
    confidence: "HIGH",
    baselineNdvi: 0.42,
    currentNdvi: 0.42,
    ndviDeltaPct: 0.0,
    canopyPct: 42.0,
    ecosystemFactor: 0.8,
    areaHa: 5.0,
  });
  console.log("Created score:", score.id, score.trustScore);
  
  const retrieved = await storage.getMrvScore(projectId);
  console.log("Retrieved score:", retrieved?.trustScore, retrieved?.baselineNdvi);
}

main().catch(console.error);
