// Direct test of the full orchestrator pipeline including storage writes
process.env.NODE_ENV = "development";

import { initGEE } from "./server/geeService";
import { storage } from "./server/storage";
import { monitoringOrchestratorService } from "./server/mrv/monitoring-orchestrator";
import { analysisQueueService } from "./server/mrv/analysis-queue";

async function main() {
  await initGEE();
  
  // Start queue workers
  await analysisQueueService.initialize();
  await analysisQueueService.registerProcessor((payload) => 
    (monitoringOrchestratorService as any).processAnalysisJob(payload)
  );
  
  // Create test project in storage
  const alice = Array.from((storage as any).users?.values() || []).find((u: any) => u.role === "contributor") as any;
  const userId = alice?.id || "test-user";
  
  const project = await storage.createProject({
    name: "Test GEE Project",
    description: "Direct test",
    location: "test",
    area: 5,
    ecosystemType: "Mangrove",
    userId,
    annualCO2: 10,
    lifetimeCO2: 200,
    co2Captured: 0,
    landBoundary: '[{"lat":15.677312463594609,"lng":73.72851848602296},{"lat":15.674337485234547,"lng":73.72826099395753},{"lat":15.675659703190771,"lng":73.73658657073976}]',
  });
  
  console.log("Created project:", project.id, "mrvStatus:", project.mrvStatus);
  console.log("Triggering baseline analysis...");
  
  const queued = await monitoringOrchestratorService.triggerBaselineAnalysis({
    projectId: project.id,
    landBoundary: project.landBoundary!,
    triggeredBy: "test",
  });
  console.log("Queued:", queued);
  
  // Wait for async job to complete
  console.log("Waiting 30 seconds for job to process...");
  await new Promise(r => setTimeout(r, 30000));
  
  // Check results
  const measurements = await storage.getNdviMeasurements(project.id);
  const score = await storage.getMrvScore(project.id);
  const proj = await storage.getProject(project.id);
  
  console.log("\n=== RESULTS ===");
  console.log("mrvStatus:", proj?.mrvStatus);
  console.log("measurements:", measurements.length);
  console.log("score trustScore:", score?.trustScore);
  if (measurements.length > 0) {
    console.log("NDVI mean:", measurements[0].ndviMean);
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
