import { storage } from "./server/storage";
async function run() {
  const projects = await storage.getAllProjects();
  console.log(projects);
}
run();
