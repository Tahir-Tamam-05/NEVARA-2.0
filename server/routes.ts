import type { Express } from "express";
import axios from "axios";
import { createServer, type Server } from "http";
import bcrypt from "bcryptjs";
import multer from "multer";
import { storage } from "./storage";
import { ObjectStorageService, ObjectNotFoundError } from "./objectStorage";
import { loginSchema, signupSchema, projectReviewSchema, AUDIT_ACTION_TYPES, type Project } from "@shared/schema";
import { generateToken, requireAuth, requireRole, type AuthRequest } from "./auth";
import {
  computeTransactionId,
  computeProofHash,
  computeMerkleRoot,
  computeBlockHash,
  generateValidatorSignature,
} from "./blockchain";
import { sha256 } from "js-sha256";
import { calculateCarbonSequestration } from "./carbonCalculation";
import { audit } from "./auditLog";
import { parsePolygonFromLandBoundary } from "./gis/polygon-ingestion";
import { validatePolygonGeometry } from "./gis/geometry-validation";
import { gisEnrichmentService } from "./gis/gis-enrichment-service";
import { ecologicalInitializationService } from "./ecology/ecological-initialization-service";
import { monitoringOrchestratorService } from "./mrv/monitoring-orchestrator";
import { verifierWorkflowService } from "./verifier/verifier-workflow-service";
import { projectIntelligenceAggregationService } from "./intelligence/project-intelligence-aggregation-service";
import { reportFoundationService, type FoundationReportType } from "./reports/report-foundation-service";
import { cachedIntelligence } from "./intelligence/intelligence-cache-layer";
import { registerProjectSubscriber, registerAdminSubscriber, pushAuditEvent } from "./realtime/sse-manager";
import { getLivenessResult, getFullHealthResult, getOpsStatus } from "./observability/health-service";
import { appendAuditEvent, getRecentEvents, getEventStats, auditEventEmitter } from "./observability/audit-event-store";
import { getPerformanceSummary } from "./observability/performance-profiler";
import { runAssetCleanup } from "./observability/asset-retention";
import { evidenceService } from "./evidence/evidenceService";
import { evidenceReportBuilderService } from "./reports/evidence-report-builder";
import { reportReviewService } from "./reports/report-review-service";
import { reportReleaseService } from "./reports/report-release-service";
import { organizationReleaseService } from "./reports/organization-release-service";
import { evidenceExportService } from "./gee/evidence-export-service";
import rateLimit from "express-rate-limit";
import { z } from "zod";

// UUID validation regex - matches standard UUID format
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isValidUUID = (id: string): boolean => UUID_REGEX.test(id);

// ─── Async Error Wrapper ────────────────────────────────────────────────────────────
// Wraps async route handlers to forward errors to Express error handler
// This prevents unhandled promise rejections and ensures consistent error responses
function asyncHandler(
  fn: (req: any, res: any, next: any) => Promise<any>
) {
  return (req: any, res: any, next: any) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

// ─── Configure multer ─────────────────────────────────────────────────────────
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB hard cap
});

// ─── Account Lockout Store (Task 1.1) ─────────────────────────────────────────
// In-memory store: email → { count, lockedUntil }
// This is intentionally in-memory so it resets on server restart (acceptable for
// a single-instance deployment; replace with Redis for multi-instance).
interface LockoutEntry {
  count: number;
  lockedUntil: number | null; // Unix timestamp ms, null = not locked
}

const loginAttempts = new Map<string, LockoutEntry>();

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes

function getLoginAttempts(email: string): LockoutEntry {
  return loginAttempts.get(email) ?? { count: 0, lockedUntil: null };
}

function recordFailedAttempt(email: string): LockoutEntry {
  const entry = getLoginAttempts(email);
  const newCount = entry.count + 1;
  const lockedUntil =
    newCount >= MAX_FAILED_ATTEMPTS ? Date.now() + LOCKOUT_DURATION_MS : null;
  const updated: LockoutEntry = { count: newCount, lockedUntil };
  loginAttempts.set(email, updated);
  return updated;
}

function resetLoginAttempts(email: string): void {
  loginAttempts.delete(email);
}

function isAccountLocked(email: string): { locked: boolean; remainingMs: number } {
  const entry = getLoginAttempts(email);
  if (!entry.lockedUntil) return { locked: false, remainingMs: 0 };
  const remaining = entry.lockedUntil - Date.now();
  if (remaining <= 0) {
    // Lock has expired — reset
    loginAttempts.delete(email);
    return { locked: false, remainingMs: 0 };
  }
  return { locked: true, remainingMs: remaining };
}

// ─── In-Memory Cache (Task 7.3) ───────────────────────────────────────────────
// Simple TTL cache for high-traffic read endpoints.
interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

class SimpleCache {
  private store = new Map<string, CacheEntry<any>>();

  get<T>(key: string): T | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.data as T;
  }

  set<T>(key: string, data: T, ttlMs: number): void {
    this.store.set(key, { data, expiresAt: Date.now() + ttlMs });
  }

  invalidate(key: string): void {
    this.store.delete(key);
  }

  invalidatePattern(prefix: string): void {
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) this.store.delete(key);
    }
  }
}

const cache = new SimpleCache();
const CACHE_TTL_REGISTRY = 60 * 1000;  // 60 seconds
const CACHE_TTL_STATS = 5 * 60 * 1000;    // 5 minutes
const PROJECT_SUBMIT_INIT_TIMEOUT_MS = 12_000;
const PROJECT_SUBMIT_DB_TIMEOUT_MS = 10_000;
const PROJECT_SUBMIT_MINIMAL_MODE = true;
const PROJECT_SUBMIT_ULTRA_MINIMAL_MODE = true;

const contributorSubmissionSchema = z.object({
  name: z.string().min(3, "Project name must be at least 3 characters"),
  description: z.string().min(10, "Project description must be at least 10 characters"),
  restorationObjective: z.string().min(5, "Restoration objective is required"),
  organizationName: z.string().optional(),
  restorationNotes: z.string().optional(),
  location: z.string().optional(),
  landBoundary: z.string().min(1, "Polygon boundary is required"),
  monitoringFrequency: z.enum(["biweekly", "monthly", "quarterly"]).optional(),
  ecosystemType: z.enum(["Mangrove", "Seagrass", "Salt Marsh", "Coastal", "Other"]).optional(),
  area: z.coerce.number().positive().optional(),
});

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race<T>([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function registerRoutes(app: Express): Promise<Server> {

  // ─── HEALTH CHECK (Task 5.2) ────────────────────────────────────────────────
  app.get("/health", async (_req, res) => {
    try {
      // Verify DB connectivity by running a lightweight query
      await storage.getAllUsers();
      return res.json({
        status: "ok",
        db: "connected",
        uptime: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
        environment: process.env.NODE_ENV || "development",
      });
    } catch (err: any) {
      return res.status(503).json({
        status: "degraded",
        db: "error",
        error: err.message,
        uptime: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
      });
    }
  });

  // ─── AUTH ROUTES - Public ───────────────────────────────────────────────────
  app.post("/api/auth/login", async (req, res) => {
    try {
      const { email, password } = loginSchema.parse(req.body);
      const ip = req.ip ?? req.socket?.remoteAddress ?? "unknown";

      // ── Account Lockout Check (Task 1.1) ──────────────────────────────────
      const lockStatus = isAccountLocked(email);
      if (lockStatus.locked) {
        const remainingMinutes = Math.ceil(lockStatus.remainingMs / 60000);
        // Audit: account was locked when login was attempted
        await audit({
          userId: null,
          actionType: AUDIT_ACTION_TYPES.ACCOUNT_LOCKED,
          entityType: "user",
          entityId: null,
          metadata: { email, ip, remainingMs: lockStatus.remainingMs },
        });
        return res.status(429).json({
          error: `Account temporarily locked due to too many failed login attempts. Try again in ${remainingMinutes} minute(s).`,
          lockedFor: lockStatus.remainingMs,
        });
      }

      const user = await storage.getUserByEmail(email);

      if (!user) {
        recordFailedAttempt(email);
        // Audit: login failure (unknown email)
        await audit({
          userId: null,
          actionType: AUDIT_ACTION_TYPES.LOGIN_FAILURE,
          entityType: "user",
          entityId: null,
          metadata: { email, ip, reason: "user_not_found" },
        });
        return res.status(401).json({ error: "Invalid email or password" });
      }

      // Compare hashed passwords
      const isValid = await bcrypt.compare(password, user.password);
      if (!isValid) {
        const attempt = recordFailedAttempt(email);
        const remaining = MAX_FAILED_ATTEMPTS - attempt.count;
        const isNowLocked = attempt.count >= MAX_FAILED_ATTEMPTS;
        // Audit: login failure (wrong password) — also log if account just got locked
        await audit({
          userId: user.id,
          actionType: isNowLocked
            ? AUDIT_ACTION_TYPES.ACCOUNT_LOCKED
            : AUDIT_ACTION_TYPES.LOGIN_FAILURE,
          entityType: "user",
          entityId: user.id,
          metadata: {
            ip,
            failedAttempts: attempt.count,
            reason: "invalid_password",
            accountLocked: isNowLocked,
          },
        });
        const message = isNowLocked
          ? "Account locked for 15 minutes due to too many failed attempts."
          : `Invalid email or password. ${remaining} attempt(s) remaining before lockout.`;
        return res.status(401).json({ error: message });
      }

      // Successful login — reset lockout counter
      resetLoginAttempts(email);

      // Audit: successful login
      await audit({
        userId: user.id,
        actionType: AUDIT_ACTION_TYPES.LOGIN_SUCCESS,
        entityType: "user",
        entityId: user.id,
        metadata: { ip, role: user.role },
      });

      // Generate JWT token
      const token = generateToken(user);
      const { password: _, ...userWithoutPassword } = user;

      return res.json({
        message: "Login successful",
        token,
        user: userWithoutPassword,
      });
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }
  });

  app.post("/api/auth/signup", async (req, res) => {
    try {
      const data = signupSchema.parse(req.body);
      const existing = await storage.getUserByEmail(data.email);

      if (existing) {
        return res.status(400).json({ error: "Email already registered" });
      }

      // Create user with hashed password
      const user = await storage.createUser(data);
      const token = generateToken(user);
      const { password: _, ...userWithoutPassword } = user;

      // Audit: new user signup
      await audit({
        userId: user.id,
        actionType: AUDIT_ACTION_TYPES.SIGNUP,
        entityType: "user",
        entityId: user.id,
        metadata: { role: user.role, ip: req.ip ?? "unknown" },
      });

      return res.json({
        message: "Account created successfully",
        token,
        user: userWithoutPassword,
      });
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }
  });

  app.get("/api/auth/profile", requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Authentication required" });
      }
      const user = await storage.getUser(req.user.id);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }
      const { password: _, ...userWithoutPassword } = user;
      return res.json(userWithoutPassword);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/debug/users", requireAuth, requireRole('admin'), async (req: AuthRequest, res) => {
    try {
      const allUsers = await storage.getAllUsers();
      return res.json(allUsers.map(u => {
        const { password: _, ...rest } = u;
        return rest;
      }));
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  // ─── ROLE CHANGE ROUTE (ADMIN ONLY) ───────────────────────────────────────────
  app.patch("/api/users/:id/role", requireAuth, requireRole('admin'), async (req: AuthRequest, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Authentication required" });
      }

      const { id } = req.params;
      const { role } = req.body;

      // Validate role
      const allowedRoles = ['admin', 'verifier', 'contributor'];
      if (!role || !allowedRoles.includes(role)) {
        return res.status(400).json({
          error: `Invalid role. Allowed roles: ${allowedRoles.join(', ')}`
        });
      }

      // Get existing user
      const existingUser = await storage.getUser(id);
      if (!existingUser) {
        return res.status(404).json({ error: "User not found" });
      }

      const oldRole = existingUser.role;

      // Don't allow changing own role (prevent lockout)
      if (id === req.user.id) {
        return res.status(400).json({ error: "Cannot change your own role" });
      }

      // Update user role
      const updatedUser = await storage.updateUser(id, { role });
      if (!updatedUser) {
        return res.status(500).json({ error: "Failed to update user role" });
      }

      // Audit: role changed
      await audit({
        userId: req.user.id,
        actionType: AUDIT_ACTION_TYPES.ROLE_CHANGED,
        entityType: "user",
        entityId: id,
        metadata: {
          targetUserEmail: existingUser.email,
          oldRole,
          newRole: role,
        },
      });

      return res.json({
        message: "Role updated successfully",
        user: { ...updatedUser, password: undefined }
      });
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }
  });

  app.get("/api/stats", async (_req, res) => {
    try {
      // ── Cached stats (Task 7.3) ──────────────────────────────────────────
      const CACHE_KEY = "stats:global";
      const cached = cache.get<object>(CACHE_KEY);
      if (cached) return res.json(cached);

      const projects = await storage.getAllProjects();
      const totalProjects = projects.length;
      const verifiedProjects = projects.filter(p => p.status === "verified").length;
      const totalCO2Captured = projects
        .filter(p => p.status === "verified")
        .reduce((sum, p) => sum + p.co2Captured, 0);
      const totalAreaHa = projects.reduce((sum, p) => sum + Number(p.area || 0), 0);

      const result = { totalProjects, verifiedProjects, totalCO2Captured, totalAreaHa };
      cache.set(CACHE_KEY, result, CACHE_TTL_STATS);
      return res.json(result);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  // PROJECT SUBMISSION - Protected route with ecological-first contract
  app.post("/api/projects", requireAuth, upload.any(), async (req: AuthRequest, res) => {
    const requestStartedAt = Date.now();
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Authentication required" });
      }

      console.log("[ProjectSubmit] request received", {
        userId: req.user.id,
        contentType: req.headers["content-type"],
      });

      const body = req.body ?? {};
      const validationStartedAt = Date.now();
      const parsedSubmission = contributorSubmissionSchema.parse({
        name: body.name,
        description: body.description,
        restorationObjective: body.restorationObjective ?? body.description,
        organizationName: body.organizationName,
        restorationNotes: body.restorationNotes,
        location: body.location,
        landBoundary: body.landBoundary,
        monitoringFrequency: body.monitoringFrequency,
        ecosystemType: body.ecosystemType,
        area: body.area,
      });
      console.log("[ProjectSubmit] validation passed", {
        userId: req.user.id,
        keys: Object.keys(body),
        validationMs: Date.now() - validationStartedAt,
      });

      const files = (req.files ?? []) as Express.Multer.File[];
      console.log("[ProjectSubmit] upload middleware completed", {
        userId: req.user.id,
        filesCount: files.length,
        totalMs: Date.now() - requestStartedAt,
      });
      const fieldEvidenceFile = files.find((file) => file.fieldname === "fieldEvidence");
      const legacyProofFile = files.find((file) => file.fieldname === "proof");
      const submissionAttachment = fieldEvidenceFile ?? legacyProofFile;

      console.log("[ProjectSubmit] Received submission", {
        userId: req.user.id,
        hasPolygon: Boolean(parsedSubmission.landBoundary),
        monitoringFrequency: parsedSubmission.monitoringFrequency ?? "monthly",
        fileField: submissionAttachment?.fieldname ?? null,
      });

      // Parse polygon and compute real GIS metrics immediately.
      let parsedPolygon: ReturnType<typeof parsePolygonFromLandBoundary>;
      try {
        parsedPolygon = parsePolygonFromLandBoundary(parsedSubmission.landBoundary);
        console.log("[ProjectSubmit] [GIS] polygon parsed", {
          points: parsedPolygon.polygon.coordinates?.[0]?.length ?? 0,
        });
      } catch (e) {
        console.error("[ProjectSubmit] polygon parse failed:", e);
        return res.status(400).json({ error: "Invalid polygon boundary format." });
      }

      // Synchronous GIS Geometry validation gate
      const validation = validatePolygonGeometry(parsedPolygon.polygon);
      if (!validation.valid) {
        console.warn("[ProjectSubmit] geometry validation failed:", validation.errors);
        return res.status(400).json({
          error: `Polygon validation failed: ${validation.errors.join(" ")}`
        });
      }

      // Compute real spatial metrics synchronously via turf (no network).
      const spatialMetrics = gisEnrichmentService.computeMetrics(parsedPolygon.polygon);
      const calculatedArea = spatialMetrics.areaHectares;
      console.log("[ProjectSubmit] [GIS] computed metrics", {
        areaHectares: spatialMetrics.areaHectares,
        perimeterKm: spatialMetrics.perimeterKm,
        centroid: spatialMetrics.centroid,
      });

      // Location: use user-supplied value if given, otherwise coordinate placeholder
      // (full reverse-geocoding runs in background after response).
      const coordinateFallback = `${spatialMetrics.centroid.lat.toFixed(4)}°, ${spatialMetrics.centroid.lng.toFixed(4)}°`;
      const location = parsedSubmission.location?.trim() ? parsedSubmission.location.trim() : coordinateFallback;
      const ecosystemType = parsedSubmission.ecosystemType ?? "Other";
      const monitoringFrequency = parsedSubmission.monitoringFrequency ?? "monthly";

      const descriptionSections = [
        parsedSubmission.description.trim(),
        `Restoration Objective: ${parsedSubmission.restorationObjective.trim()}`,
        parsedSubmission.organizationName?.trim() ? `Organization: ${parsedSubmission.organizationName.trim()}` : null,
        parsedSubmission.restorationNotes?.trim() ? `Restoration Notes: ${parsedSubmission.restorationNotes.trim()}` : null,
      ].filter((section): section is string => Boolean(section));
      const normalizedDescription = descriptionSections.join("\n\n");

      // Calculate carbon sequestration based on area, ecosystem, and location
      const { annualCO2, lifetimeCO2 } = calculateCarbonSequestration(
        calculatedArea,
        ecosystemType,
        location
      );

      // Handle optional field evidence/proof upload
      let proofFileUrl: string | null = null;
      let deferredEvidenceUpload:
        | {
            fileName: string;
            buffer: Buffer;
            mimetype: string;
          }
        | undefined;
      if (submissionAttachment) {
        // Validate file type
        const allowedMimeTypes = [
          'application/pdf',
          'image/jpeg',
          'image/jpg',
          'image/png',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document', // DOCX
          'application/msword', // DOC
        ];

        if (!allowedMimeTypes.includes(submissionAttachment.mimetype)) {
          return res.status(400).json({
            error: "Invalid file type. Only PDF, JPG, PNG, and DOCX files are allowed."
          });
        }

        // Check if object storage is configured
        const isObjectStorageConfigured = process.env.PRIVATE_OBJECT_DIR;

        if (isObjectStorageConfigured) {
          const fileName = `evidence-${Date.now()}-${submissionAttachment.originalname}`;
          if (PROJECT_SUBMIT_MINIMAL_MODE) {
            deferredEvidenceUpload = {
              fileName,
              buffer: submissionAttachment.buffer,
              mimetype: submissionAttachment.mimetype,
            };
            console.log("[ProjectSubmit] deferring evidence upload to background", {
              userId: req.user.id,
              fileName,
              bytes: submissionAttachment.size,
            });
          } else {
            try {
              const uploadStartedAt = Date.now();
              const objectStorage = new ObjectStorageService();
              const uploadedUrl = await objectStorage.uploadToPrivate(
                fileName,
                submissionAttachment.buffer,
                submissionAttachment.mimetype
              );
              proofFileUrl = uploadedUrl;
              console.log("[ProjectSubmit] evidence upload completed", {
                userId: req.user.id,
                uploadMs: Date.now() - uploadStartedAt,
              });
            } catch (uploadError: any) {
              console.error("File upload error:", uploadError);
              return res.status(500).json({
                error: uploadError.message || "Failed to upload proof document"
              });
            }
          }
        } else {
          // Object storage not configured - log warning and skip file upload
          console.warn("⚠️  Object storage not configured. Proof document will not be saved. To enable file uploads, set up object storage and configure PRIVATE_OBJECT_DIR environment variable.");
          // Leave proofFileUrl as null (already set in projectData initialization)
        }
      }

      // Create project with calculated carbon values and ecological-first defaults
      const projectWithCarbon = {
        name: parsedSubmission.name.trim(),
        description: normalizedDescription,
        location,
        area: calculatedArea,
        ecosystemType,
        userId: req.user.id,
        annualCO2,
        lifetimeCO2,
        co2Captured: lifetimeCO2, // Legacy field, same as lifetime
        landBoundary: parsedSubmission.landBoundary, // GIS polygon data
        ...(PROJECT_SUBMIT_ULTRA_MINIMAL_MODE
          ? {}
          : {
              proofFileUrl,
              monitoringFrequency,
              mrvStatus: "IDLE",
            }),
      };

      console.log("[ProjectSubmit] Persisting project", {
        userId: req.user.id,
        name: projectWithCarbon.name,
        area: projectWithCarbon.area,
        ecosystemType: projectWithCarbon.ecosystemType,
        minimalMode: PROJECT_SUBMIT_MINIMAL_MODE,
        ultraMinimalMode: PROJECT_SUBMIT_ULTRA_MINIMAL_MODE,
      });

      console.log("[ProjectSubmit] DB insert started", { userId: req.user.id });
      const t0Db = Date.now();
      const project = await withTimeout(
        storage.createProject(projectWithCarbon as any),
        PROJECT_SUBMIT_DB_TIMEOUT_MS,
        "project.create"
      );
      console.log("[ProjectSubmit] DB insert completed", {
        projectId: project.id,
        dbMs: Date.now() - t0Db,
      });

      console.log("[ProjectSubmit] Response sent — ecological init running in background", {
        projectId: project.id,
        status: project.status,
        totalMs: Date.now() - requestStartedAt,
      });

      // Defer all post-response work until the response is fully flushed.
      res.once("finish", () => {
        setImmediate(() => {
          void (async () => {
            if (deferredEvidenceUpload) {
              const uploadStartedAt = Date.now();
              try {
                console.log("[ProjectSubmit:BG] evidence upload started", {
                  projectId: project.id,
                  fileName: deferredEvidenceUpload.fileName,
                });
                const objectStorage = new ObjectStorageService();
                const uploadedUrl = await objectStorage.uploadToPrivate(
                  deferredEvidenceUpload.fileName,
                  deferredEvidenceUpload.buffer,
                  deferredEvidenceUpload.mimetype
                );
                await withTimeout(
                  storage.updateProject(project.id, { proofFileUrl: uploadedUrl }),
                  PROJECT_SUBMIT_DB_TIMEOUT_MS,
                  "project.updateProofFileUrl"
                );
                console.log("[ProjectSubmit:BG] evidence upload completed", {
                  projectId: project.id,
                  uploadMs: Date.now() - uploadStartedAt,
                });
              } catch (uploadErr) {
                console.warn("[ProjectSubmit:BG] evidence upload failed:", {
                  projectId: project.id,
                  error: (uploadErr as Error)?.message ?? String(uploadErr),
                  uploadMs: Date.now() - uploadStartedAt,
                });
              }
            }

            // ── GIS Enrichment: persist real spatial metrics + geocoded location ──
            try {
              console.log("[ProjectSubmit:BG] [GIS] starting full enrichment for project", project.id);
              const enrichment = await gisEnrichmentService.enrichPolygon(parsedPolygon.polygon);
              await storage.updateProject(project.id, {
                area: enrichment.areaHectares,
                areaHectares: enrichment.areaHectares,
                perimeterKm: enrichment.perimeterKm,
                centroid: JSON.stringify({ lat: enrichment.centroid.lat, lng: enrichment.centroid.lng }),
                bbox: JSON.stringify(enrichment.bbox),
                location: enrichment.location,
                country: enrichment.country,
                adminRegion: enrichment.adminRegion,
              });
              console.log("[ProjectSubmit:BG] [GIS] enrichment persisted", {
                projectId: project.id,
                areaHectares: enrichment.areaHectares,
                location: enrichment.location,
                country: enrichment.country,
              });
            } catch (gisErr) {
              console.warn("[ProjectSubmit:BG] [GIS] enrichment failed (non-blocking):", (gisErr as Error)?.message ?? gisErr);
            }

            try {
              const mrvStatusStartedAt = Date.now();
              console.log("[ProjectSubmit:BG] updateProjectMrvStatus started", { projectId: project.id });
              await withTimeout(
                storage.updateProjectMrvStatus(project.id, "IDLE"),
                PROJECT_SUBMIT_DB_TIMEOUT_MS,
                "project.updateMrvStatus"
              );
              console.log("[ProjectSubmit:BG] updateProjectMrvStatus completed", {
                projectId: project.id,
                updateMs: Date.now() - mrvStatusStartedAt,
              });
            } catch (err) {
              console.warn("[ProjectSubmit:BG] updateProjectMrvStatus failed:", err);
            }

            const t0Init = Date.now();
            try {
              console.log("[ProjectSubmit:BG] ecological initialization started", { projectId: project.id });
              const ecologicalInit = await withTimeout(
                ecologicalInitializationService.initializeProject(project),
                PROJECT_SUBMIT_INIT_TIMEOUT_MS,
                "ecologicalInitialization"
              );
              console.log("[ProjectSubmit:BG] ecological initialization completed", {
                projectId: project.id,
                initialized: ecologicalInit.initialized,
                mode: ecologicalInit.mode,
                bgMs: Date.now() - t0Init,
              });
            } catch (initError) {
              console.error("[ProjectSubmit:BG] Ecological initialization failed (non-blocking):", {
                projectId: project.id,
                error: (initError as Error)?.message ?? String(initError),
                bgMs: Date.now() - t0Init,
              });
            }

            try {
              await audit({
                userId: req.user!.id,
                actionType: AUDIT_ACTION_TYPES.PROJECT_SUBMITTED,
                entityType: "project",
                entityId: project.id,
                metadata: {
                  projectName: project.name,
                  ecosystemType: project.ecosystemType,
                  area: project.area,
                  lifetimeCO2: project.lifetimeCO2,
                  monitoringFrequency,
                  minimalMode: PROJECT_SUBMIT_MINIMAL_MODE,
                },
              });
            } catch (auditErr) {
              console.warn("[ProjectSubmit:BG] audit write failed:", auditErr);
            }
          })();
        });
      });

      res.json({
        message: "Project submitted successfully",
        project,
        carbonCalculation: {
          annualCO2,
          lifetimeCO2,
        },
      });
      console.log("[ProjectSubmit] response sent", { projectId: project.id, statusCode: 200 });
      return;
    } catch (error: any) {
      console.error("[ProjectSubmit] Submission error:", {
        message: error?.message,
        totalMs: Date.now() - requestStartedAt,
      });
      return res.status(400).json({ error: error.message || "Failed to submit project" });
    }
  });

  app.get("/api/projects", async (req, res) => {
    try {
      const { limit, offset } = parsePaginationParams(req);
      const allProjects = await storage.getAllProjects();
      const total = allProjects.length;
      
      // Sort by submittedAt descending (newest first)
      const sorted = [...allProjects].sort((a, b) => 
        new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime()
      );
      
      const paginatedProjects = sorted.slice(offset, offset + limit);
      
      return res.json({
        data: paginatedProjects,
        pagination: getPaginationMeta(total, limit, offset),
      });
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  // Get current user's projects - Protected
  app.get("/api/projects/my", requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Authentication required" });
      }
      const projects = await storage.getProjectsByUserId(req.user.id);
      return res.json(projects);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  // Get pending projects - Protected (verifier only)
  app.get("/api/projects/pending", requireAuth, requireRole('verifier', 'admin'), async (req, res) => {
    try {
      const projects = await storage.getProjectsByStatus('pending');
      return res.json(projects);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  // Get verifier's assigned reviews - Protected (verifier/admin only)
  app.get("/api/projects/my-reviews", requireAuth, requireRole('verifier', 'admin'), async (req: AuthRequest, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Authentication required" });
      }
      console.log("Fetching history for verifier:", req.user.id);
      const projects = await storage.getVerifiedProjectsByVerifierId(req.user.id);
      console.log("Projects found:", projects.length);
      return res.json(projects);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id", async (req, res) => {
    try {
      const { id } = req.params;
      const project = await storage.getProject(id);
      if (!project) {
        return res.status(404).json({ error: "Project not found" });
      }
      return res.json(project);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/projects/:id/assign", requireAuth, requireRole('verifier', 'admin'), async (req: AuthRequest, res) => {
    try {
      const { id } = req.params;
      const { verifierId } = req.body;

      const updated = await verifierWorkflowService.assignVerifier(
        id,
        verifierId,
        "system:assignment-route",
      );

      // Audit: verifier assigned to project
      await audit({
        userId: req.user?.id ?? null,
        actionType: AUDIT_ACTION_TYPES.VERIFIER_ASSIGNED,
        entityType: "project",
        entityId: id,
        metadata: { verifierId },
      });

      return res.json(updated);
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }
  });

  app.post("/api/projects/:id/verifier-foundation-review", requireAuth, requireRole("verifier", "admin"), async (req: AuthRequest, res) => {
    try {
      const { id } = req.params;
      if (!req.user) return res.status(401).json({ error: "Authentication required" });
      const project = await storage.getProject(id);
      if (!project) return res.status(404).json({ error: "Project not found" });
      const persisted = await verifierWorkflowService.submitEnhancedReview(id, req.user.id, req.body);
      return res.json({ success: true, ...persisted });
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }
  });

  app.post("/api/projects/:id/review", requireAuth, requireRole("verifier", "admin"), async (req: AuthRequest, res) => {
    try {
      const { id } = req.params;
      const { action, rejectionReason, comment, clarificationNote } = projectReviewSchema.parse({
        projectId: id,
        ...req.body,
      });

      // Day 4: Check if verification is enabled before approving
      if (action === "approve") {
        const mintingEnabled = true;
        if (!mintingEnabled) {
          return res.status(403).json({
            error: "Verification temporarily disabled by admin. Approval not allowed at this time.",
            mintingEnabled: false
          });
        }
      }

      const project = await storage.getProject(id);
      if (!project) {
        return res.status(404).json({ error: "Project not found" });
      }

      // ── Verifier Conflict of Interest Check ──────────────────────────────
      if (req.user?.id === project.userId && req.user?.role !== "admin") {
        console.warn(
          `COI attempt: User ${req.user.id} tried to verify their own project ${id}`
        );
        return res.status(403).json({
          error: "Conflict of Interest: Verifiers cannot verify their own projects.",
        });
      }

      // ── Task 2.3: Project Freeze — block reviews on already-verified projects ──
      if (project.status === "verified") {
        return res.status(400).json({
          error: "Cannot review a project that is already verified. Revoke verification first.",
        });
      }

      // ── Reject action ─────────────────────────────────────────────────────
      if (action === "reject") {
        if (!rejectionReason) {
          return res.status(400).json({
            error: "A rejection reason code is required when rejecting a project.",
          });
        }
        await storage.updateProject(id, {
          status: "rejected",
          rejectionReason: rejectionReason + (comment ? `: ${comment}` : ""),
          clarificationNote: null,
          verifierId: req.user?.id,
        });
        // Audit: project rejected
        await audit({
          userId: req.user?.id,
          actionType: AUDIT_ACTION_TYPES.PROJECT_REJECTED,
          entityType: "project",
          entityId: id,
          metadata: {
            projectName: project.name,
            contributorId: project.userId,
            rejectionReason,
            comment: comment ?? null,
          },
        });
        return res.json({ success: true, message: "Project rejected" });
      }

      // ── Task 2.1: Clarify action — uses dedicated needs_clarification status ──
      if (action === "clarify") {
        if (!clarificationNote) {
          return res.status(400).json({
            error: "A clarification note is required when requesting clarification.",
          });
        }
        await storage.updateProject(id, {
          status: "needs_clarification",
          clarificationNote,
          rejectionReason: null,
          verifierId: req.user?.id,
        });
        // Audit: clarification requested
        await audit({
          userId: req.user?.id,
          actionType: AUDIT_ACTION_TYPES.PROJECT_CLARIFICATION_REQUESTED,
          entityType: "project",
          entityId: id,
          metadata: {
            projectName: project.name,
            contributorId: project.userId,
            clarificationNote,
          },
        });
        return res.json({
          success: true,
          message: "Clarification requested. The contributor has been notified.",
        });
      }

      // ── Task 2.3: Only allow approval if project is in a reviewable state ──
      if (project.status !== "pending" && project.status !== "needs_clarification") {
        return res.status(400).json({
          error: `Cannot approve a project with status '${project.status}'.`,
        });
      }

      await storage.updateProject(id, {
        status: "verified",
        creditsEarned: project.lifetimeCO2,
        verifierId: req.user?.id,
      });

      // Invalidate stats cache so verifiers see the newly verified project
      cache.invalidate("stats:global");

      // Audit: project approved
      await audit({
        userId: req.user?.id,
        actionType: AUDIT_ACTION_TYPES.PROJECT_APPROVED,
        entityType: "project",
        entityId: id,
        metadata: {
          projectName: project.name,
          contributorId: project.userId,
          creditsIssued: project.lifetimeCO2,
        },
      });

      return res.json({ success: true, message: "Project verified successfully" });
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/certificate", async (req, res) => {
    try {
      const { id } = req.params;
      const project = await storage.getProject(id);

      if (!project || project.status !== 'verified') {
        return res.status(404).json({ error: "Verified project not found" });
      }

      const certificate = {
        projectName: project.name,
        projectDescription: project.description,
        co2Captured: project.co2Captured,
        status: project.status,
        submittedAt: project.submittedAt,
        issuedAt: new Date().toISOString(),
        certificateId: `BC-${project.id}`,
      };

      // Audit: certificate issued (accessed)
      // Note: this endpoint is public — userId may be null for unauthenticated access
      await audit({
        userId: null,
        actionType: AUDIT_ACTION_TYPES.CERTIFICATE_ISSUED,
        entityType: "project",
        entityId: id,
        metadata: {
          certificateId: certificate.certificateId,
          projectName: project.name,
          co2Captured: project.co2Captured,
        },
      });

      return res.json(certificate);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });



  // ─── PAGINATION HELPERS ───────────────────────────────────────────────────────
  const DEFAULT_LIMIT = 20;
  const MAX_LIMIT = 100;

  function parsePaginationParams(req: any) {
    const limit = Math.min(
      parseInt(req.query.limit) || DEFAULT_LIMIT,
      MAX_LIMIT
    );
    const offset = parseInt(req.query.offset) || 0;
    return { limit, offset };
  }

  function getPaginationMeta(total: number, limit: number, offset: number) {
    return {
      total,
      limit,
      offset,
      hasMore: offset + limit < total,
    };
  }



  // VERIFIER DASHBOARD STATUS (Improved Performance & Stats)
  app.get("/api/verifier/status", requireAuth, requireRole('verifier', 'admin'), async (req: AuthRequest, res) => {
    try {
      const mintingEnabled = true;

      // Get verified and rejected projects by this verifier
      const myReviews = await storage.getVerifiedProjectsByVerifierId(req.user!.id);
      // Enhanced performance aggregation
      const verifiedProjects = myReviews.filter(p => p.status === 'verified');
      const rejectedProjects = myReviews.filter(p => p.status === 'rejected');

      const totalCO2 = verifiedProjects.reduce((sum, p) => sum + (p.co2Captured || 0), 0);

      // Average review time calculation - using submittedAt as a base
      let avgReviewDays = 0;
      if (myReviews.length > 0) {
        const totalMs = myReviews.reduce((sum, p) => {
          const start = new Date(p.submittedAt).getTime();
          const end = Date.now(); // Fallback estimate since project is finalized
          return sum + (end - start);
        }, 0);
        avgReviewDays = totalMs / myReviews.length / (1000 * 60 * 60 * 24);
      }

      // Trust Score: verified projects / (verified + rejected) or 100%
      const totalReviews = verifiedProjects.length + rejectedProjects.length;
      const trustScore = totalReviews > 0
        ? Math.round((verifiedProjects.length / totalReviews) * 100)
        : 100;

      const warnings = await storage.getWarningsByContributorId(req.user!.id);

      return res.json({
        mintingEnabled,
        trustScore,
        warningCount: warnings.length,
        performance: {
          verified: verifiedProjects.length,
          rejected: rejectedProjects.length,
          totalCO2: Math.round(totalCO2 * 100) / 100,
          avgReviewTime: Math.max(0.1, Math.round(avgReviewDays * 10) / 10) || 0,
          pendingReviews: (await storage.getProjectsByStatus('pending')).length
        },
        meta: {
          verifierId: req.user!.id,
          totalInteractions: myReviews.length,
          timestamp: new Date().toISOString()
        }
      });
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/users/verifiers", async (req, res) => {
    try {
      const verifiers = await storage.getUsersByRole('verifier');
      return res.json(verifiers.map(v => ({ ...v, password: undefined })));
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });



  // OBJECT STORAGE ROUTES
  app.post("/api/objects/upload", async (req, res) => {
    try {
      const objectStorageService = new ObjectStorageService();
      const uploadURL = await objectStorageService.getObjectEntityUploadURL();
      res.json({ uploadURL });
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/proof-files", async (req, res) => {
    try {
      if (!req.body.proofFileURL) {
        return res.status(400).json({ error: "proofFileURL is required" });
      }

      const objectStorageService = new ObjectStorageService();
      const objectPath = await objectStorageService.trySetObjectEntityAclPolicy(
        req.body.proofFileURL,
        {
          owner: 'system',
          visibility: "public",
        },
      );

      res.status(200).json({ objectPath });
    } catch (error: any) {
      console.error("Error setting proof file:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  app.get("/objects/:objectPath(*)", async (req, res) => {
    const objectStorageService = new ObjectStorageService();
    try {
      const objectFile = await objectStorageService.getObjectEntityFile(req.path);
      objectStorageService.downloadObject(objectFile, res);
    } catch (error) {
      console.error("Error accessing object:", error);
      if (error instanceof ObjectNotFoundError) {
        return res.sendStatus(404);
      }
      return res.sendStatus(500);
    }
  });

  // ─── DATABASE BACKUP ENDPOINT (Task 4.3) ─────────────────────────────────────
  // Admin-only endpoint to trigger a manual backup export (JSON dump of all tables).
  // This provides a downloadable snapshot of the database state for disaster recovery.
  app.post("/api/admin/backup", requireAuth, requireRole('admin'), async (req: AuthRequest, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Authentication required" });
      }

      // Collect all data from storage
      const [
        allUsers,
        allProjects,
      ] = await Promise.all([
        storage.getAllUsers(),
        storage.getAllProjects(),
      ]);

      // Remove sensitive data (passwords) from users
      const sanitizedUsers = allUsers.map((user) => {
        const { password: _password, ...userWithoutPassword } = user;
        return userWithoutPassword;
      });

      // Get audit logs from in-memory store
      const auditLogsData = await (async () => {
        try {
          const { memAuditLog } = await import("./auditLog");
          return memAuditLog.getAll();
        } catch {
          return [];
        }
      })();

      // Build backup object with metadata
      const backup = {
        metadata: {
          exportedAt: new Date().toISOString(),
          exportedBy: req.user.id,
          version: "1.0",
          environment: process.env.NODE_ENV || "development",
        },
        counts: {
          users: sanitizedUsers.length,
          projects: allProjects.length,
          auditLogs: auditLogsData.length,
        },
        data: {
          users: sanitizedUsers,
          projects: allProjects,
          auditLogs: auditLogsData,
        },
      };

      // Set headers for file download
      const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
      const filename = `bluecarbon-backup-${timestamp}.json`;

      res.setHeader("Content-Type", "application/json");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);

      // Audit: backup was triggered
      await audit({
        userId: req.user.id,
        actionType: "BACKUP_CREATED" as any,
        entityType: "system",
        entityId: null,
        metadata: {
          filename,
          recordCounts: backup.counts,
        },
      });

      return res.json(backup);
    } catch (error: any) {
      console.error("Backup failed:", error);
      return res.status(500).json({ error: error.message });
    }
  });

  // ─── ADMIN GOVERNANCE & LEDGER ROUTES (New Upgrade) ───────────────────────────

  app.get("/api/admin/top-contributors", requireAuth, requireRole('admin'), async (_req, res) => {
    try {
      const topContributors = await storage.getTopContributors();
      return res.json(topContributors);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  // POST /api/admin/projects/:id/remove - Add UUID validation
  app.post("/api/admin/projects/:id/remove", requireAuth, requireRole('admin'), async (req: AuthRequest, res) => {
    try {
      const { id } = req.params;

      // Validate UUID format for security
      if (!isValidUUID(id)) {
        return res.status(400).json({ error: "Invalid Project ID format" });
      }

      const project = await storage.getProject(id);
      if (!project) return res.status(404).json({ error: "Project not found" });

      await storage.updateProject(id, { isListed: false });

      await audit({
        userId: req.user!.id,
        actionType: "PROJECT_REMOVED_FROM_EXPLORER" as any,
        entityType: "project",
        entityId: id,
        metadata: { projectName: project.name },
      });

      return res.json({ success: true, message: "Project removed from explorer" });
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  // POST /api/admin/warnings - Add strict severity validation
  app.post("/api/admin/warnings", requireAuth, requireRole('admin'), async (req: AuthRequest, res) => {
    try {
      const { contributorId, message, severity } = req.body;
      if (!contributorId || !message || !severity) {
        return res.status(400).json({ error: "Missing required fields" });
      }

      // Strict severity validation - only allow low, medium, critical
      const allowedSeverity = ["low", "medium", "critical"];
      if (!allowedSeverity.includes(severity.toLowerCase())) {
        return res.status(400).json({ error: "Invalid severity. Allowed values: low, medium, critical" });
      }

      const warning = await storage.issueWarning({ contributorId, message, severity: severity.toLowerCase() });

      await audit({
        userId: req.user!.id,
        actionType: "WARNING_ISSUED" as any,
        entityType: "user",
        entityId: contributorId,
        metadata: { message, severity },
      });

      return res.json(warning);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/admin/warnings/:contributorId", requireAuth, async (req: AuthRequest, res) => {
    try {
      const { contributorId } = req.params;
      // Admin can see any, contributors can only see their own
      if (req.user!.role !== 'admin' && req.user!.id !== contributorId) {
        return res.status(403).json({ error: "Access denied" });
      }
      const warnings = await storage.getWarningsByContributorId(contributorId);
      return res.json(warnings);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });



  // ─── MRV SYSTEM ROUTES (Queue-backed orchestration) ─────────────────────────

  app.post("/api/mrv/trigger", requireAuth, requireRole("verifier", "admin"), async (req: AuthRequest, res) => {
    try {
      console.log(`[MRV Trigger] Received for project ${req.body.projectId}`);

      const { projectId } = req.body;

      if (!projectId) {
        return res.status(400).json({ error: "Missing projectId in request body" });
      }

      const project = await storage.getProject(projectId);
      if (!project) {
        return res.status(404).json({ error: "Project not found" });
      }

      if (!project.landBoundary) {
        return res.status(400).json({ error: "Project has no valid GIS boundary to analyze" });
      }

      const queued = project.baselineCompletedAt
        ? await monitoringOrchestratorService.triggerScheduledMonitoring({
            projectId,
            landBoundary: project.landBoundary,
            triggeredBy: `user:${req.user?.id ?? "unknown"}`,
          })
        : await monitoringOrchestratorService.triggerBaselineAnalysis({
            projectId,
            landBoundary: project.landBoundary,
            triggeredBy: `user:${req.user?.id ?? "unknown"}`,
          });

      return res.json({ status: "started", jobId: queued.jobId, queueMode: queued.queueMode });

    } catch (err: any) {
      console.error(err);
      return res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/mrv/cancel", requireAuth, requireRole("verifier", "admin"), async (req: AuthRequest, res) => {
    try {
      const { projectId } = req.body;
      if (!projectId) return res.status(400).json({ error: "Missing projectId" });
      await monitoringOrchestratorService.cancel(projectId);
      console.log(`[MRV] Cancel requested for ${projectId}`);
      return res.json({ status: 'CANCELLED' });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/mrv/:projectId", async (req, res) => {
    try {
      const { projectId } = req.params;
      const project = await storage.getProject(projectId);
      if (!project) return res.status(404).json({ error: "Not found" });

      const score = await storage.getMrvScore(projectId);
      const measurements = await storage.getNdviMeasurements(projectId);
      const latestNdvi = measurements.length > 0 ? measurements[measurements.length - 1] : null;

      const runtimeStatus = await monitoringOrchestratorService.getStatus(projectId);
      console.log(`[MRV Poll] ${projectId}: mrvStatus=${runtimeStatus.status} progress=${runtimeStatus.progress}%`);

      // Extract tile URL from stored rawGeeResponse
      let ndviTileUrl: string | null = null;
      if (latestNdvi?.rawGeeResponse) {
        try {
          const raw = JSON.parse(latestNdvi.rawGeeResponse);
          ndviTileUrl = raw?.current?.tileUrl ?? null;
        } catch (_) {}
      }

      return res.json({
        status: runtimeStatus.status,
        progress: runtimeStatus.progress,
        step: runtimeStatus.step,
        data: score || null,
        measurements,
        ndvi: latestNdvi?.ndviMean ?? null,
        baselineNdvi: score?.baselineNdvi ?? null,
        ndviTileUrl,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // ─── Rate limiters for heavy intelligence/report endpoints ─────────────────
  const intelligenceLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Intelligence query rate limit exceeded. Try again shortly." },
    skip: () => process.env.NODE_ENV === "test",
  });

  const reportLimiter = rateLimit({
    windowMs: 5 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Report generation rate limit exceeded. Please wait before generating another report." },
    skip: () => process.env.NODE_ENV === "test",
  });

  // ─── Verifier Intelligence + Reporting APIs (cache-enabled) ─────────────────
  app.get("/api/projects/:id/timeline", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req, res) => {
    try {
      const timeline = await cachedIntelligence.getTimeline(req.params.id);
      return res.json(timeline);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/monitoring-timeline", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req, res) => {
    try {
      const timeline = await cachedIntelligence.getMonitoringTimeline(req.params.id);
      return res.json(timeline);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/historical-observations", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req, res) => {
    try {
      const indicator = req.query.indicator ? String(req.query.indicator) : undefined;
      const history = await cachedIntelligence.getHistoricalObservations(req.params.id, indicator);
      return res.json(history);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/indicator-history", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req, res) => {
    try {
      const indicator = req.query.indicator ? String(req.query.indicator) : "ndvi";
      const trend = await cachedIntelligence.getTrendPreparation(req.params.id, indicator);
      return res.json(trend);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/changes", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req, res) => {
    try {
      const change = await cachedIntelligence.getEnvironmentalChangeFoundation(req.params.id);
      return res.json(change);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/baseline-vs-current", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req, res) => {
    try {
      const indicator = req.query.indicator ? String(req.query.indicator) : "ndvi";
      const comparison = await cachedIntelligence.getBaselineVsCurrent(req.params.id, indicator);
      return res.json(comparison);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/environmental-summary", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req, res) => {
    try {
      const summary = await cachedIntelligence.getEnvironmentalSummary(req.params.id);
      return res.json(summary);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/satellite-artifacts", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req, res) => {
    try {
      const artifacts = await cachedIntelligence.getSatelliteArtifacts(req.params.id);
      return res.json(artifacts);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/trend-anomalies", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req, res) => {
    try {
      const anomalies = await cachedIntelligence.getTrendAnomalyMarkers(req.params.id);
      return res.json(anomalies);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/restoration-risk-score", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req, res) => {
    try {
      const score = await cachedIntelligence.getRestorationRiskScore(req.params.id);
      return res.json(score);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/monitoring-alerts", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req, res) => {
    try {
      const persist = String(req.query.persist || "false").toLowerCase() === "true";
      const alerts = await cachedIntelligence.getMonitoringAlerts(req.params.id, persist);
      return res.json(alerts);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/environmental-insights", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req, res) => {
    try {
      const insights = await cachedIntelligence.getAutomatedInsights(req.params.id);
      return res.json(insights);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/restoration-trajectory", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req, res) => {
    try {
      const trajectory = await cachedIntelligence.getLongTermTrajectory(req.params.id);
      return res.json(trajectory);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/seasonal-patterns", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req, res) => {
    try {
      const seasonal = await cachedIntelligence.getSeasonalPatternComparison(req.params.id);
      return res.json(seasonal);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/notification-foundations", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req, res) => {
    try {
      const events = await cachedIntelligence.getNotificationEventFoundations(req.params.id);
      return res.json(events);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/monitoring-recommendations", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req, res) => {
    try {
      const recommendations = await cachedIntelligence.getMonitoringRecommendations(req.params.id);
      return res.json(recommendations);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/intelligence/threshold-rules", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (_req, res) => {
    try {
      const config = await cachedIntelligence.getThresholdRuleConfig();
      return res.json(config);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/intelligence/calibration-presets", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (_req, res) => {
    try {
      const presets = await cachedIntelligence.getCalibrationPresets();
      return res.json(presets);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/calibration-profile", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req, res) => {
    try {
      const profile = await cachedIntelligence.getEffectiveCalibration(req.params.id);
      return res.json(profile);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/intelligence/calibration-profile", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req: AuthRequest, res) => {
    try {
      const body = req.body ?? {};
      const result = await projectIntelligenceAggregationService.upsertCalibrationProfile({
        scopeType: body.scopeType,
        scopeId: body.scopeId,
        ecosystemKey: body.ecosystemKey,
        profileKey: body.profileKey,
        thresholdOverrides: body.thresholdOverrides,
        anomalyWeights: body.anomalyWeights,
        seasonalTuning: body.seasonalTuning,
        confidenceTuning: body.confidenceTuning,
        createdBy: req.user?.id,
      });
      return res.json(result);
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }
  });

  app.post("/api/projects/:id/field-evidence", requireAuth, requireRole("verifier", "admin"), upload.single("attachment"), intelligenceLimiter, async (req: AuthRequest, res) => {
    try {
      const metrics = req.body.measuredMetrics ? JSON.parse(String(req.body.measuredMetrics)) : {};
      const objectStorage = new ObjectStorageService();
      const uploadPath = req.file
        ? await objectStorage.uploadToPrivate(
            req.file.originalname,
            req.file.buffer,
            req.file.mimetype
          )
        : null;

      const result = await projectIntelligenceAggregationService.addFieldEvidence({
        projectId: req.params.id,
        monitoringCycleId: req.body.monitoringCycleId ?? null,
        uploadedBy: req.user?.id ?? null,
        evidenceType: req.body.evidenceType ?? "FIELD_OBSERVATION",
        observationDate: req.body.observationDate ?? new Date().toISOString(),
        latitude: req.body.latitude ? Number(req.body.latitude) : undefined,
        longitude: req.body.longitude ? Number(req.body.longitude) : undefined,
        measuredMetrics: metrics,
        notes: req.body.notes,
        attachmentPath: uploadPath ?? undefined,
        metadata: { uploadName: req.file?.originalname ?? null },
      });

      return res.json(result);
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/field-vs-satellite", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req, res) => {
    try {
      const indicator = req.query.indicator ? String(req.query.indicator) : "ndvi";
      const result = await cachedIntelligence.getFieldVsSatelliteComparison(req.params.id, indicator);
      return res.json(result);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/projects/:id/ecological-review-note", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req: AuthRequest, res) => {
    try {
      const body = req.body ?? {};
      const result = await projectIntelligenceAggregationService.addEcologicalReviewNote({
        projectId: req.params.id,
        monitoringCycleId: body.monitoringCycleId ?? null,
        verifierId: req.user?.id ?? null,
        noteType: body.noteType ?? "GENERAL_REVIEW",
        severity: body.severity ?? "INFO",
        note: body.note ?? "",
        tags: body.tags ?? [],
        metadata: body.metadata ?? {},
      });
      return res.json(result);
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }
  });

  app.post("/api/projects/:id/verifier-override-log", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req: AuthRequest, res) => {
    try {
      const body = req.body ?? {};
      const result = await projectIntelligenceAggregationService.addVerifierOverrideLog({
        projectId: req.params.id,
        monitoringCycleId: body.monitoringCycleId ?? null,
        verifierId: req.user?.id ?? null,
        overrideType: body.overrideType ?? "MANUAL_REVIEW_OVERRIDE",
        previousValue: body.previousValue ?? null,
        newValue: body.newValue ?? null,
        reason: body.reason ?? "Verifier override rationale not provided.",
        metadata: body.metadata ?? {},
      });
      return res.json(result);
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/registry", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (req, res) => {
    try {
      const registry = await cachedIntelligence.getAuditReadyRegistryRecord(req.params.id);
      return res.json(registry);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/registry", requireAuth, requireRole("verifier", "admin"), intelligenceLimiter, async (_req, res) => {
    try {
      const rows = await cachedIntelligence.listAuditReadyRegistry(200);
      return res.json(rows);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id/reports", requireAuth, requireRole("verifier", "admin"), async (req, res) => {
    try {
      const reports = await reportFoundationService.listReports(req.params.id);
      console.log(`[REPORT] listReports projectId=${req.params.id} count=${reports.length}`);
      return res.json(reports);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/projects/:id/reports/generate", requireAuth, requireRole("verifier", "admin"), async (req, res) => {
    try {
      const reportType = (req.body.reportType || "MONITORING_PERIODIC") as FoundationReportType;
      console.log(`[REPORT] generate projectId=${req.params.id} type=${reportType}`);
      const generated = await reportFoundationService.generateReport(req.params.id, reportType);
      console.log(`[REPORT] generated id=${generated.id} html=${generated.filePathHtml}`);
      return res.json(generated);
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }
  });

  // View latest HTML report inline (no auth — suitable for browser tab open)
  app.get("/api/projects/:id/reports/latest-view", async (req, res) => {
    try {
      const htmlPath = await reportFoundationService.getLatestHtmlPath(req.params.id);
      console.log(`[VIEWER] latest-view projectId=${req.params.id} path=${htmlPath ?? "none"}`);
      if (!htmlPath) {
        return res.status(404).send("<h2>No report found for this project. Generate a report first.</h2>");
      }
      const fs = await import("fs");
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return fs.createReadStream(htmlPath).pipe(res);
    } catch (error: any) {
      return res.status(500).send(`<h2>Error loading report: ${error.message}</h2>`);
    }
  });

  // View a specific report HTML inline by ID (no auth — browser-navigable)
  app.get("/api/projects/:id/reports/:reportId/view", async (req, res) => {
    try {
      const reports = await reportFoundationService.listReports(req.params.id);
      const report = reports.find((r: any) => r.id === req.params.reportId);
      console.log(`[VIEWER] view reportId=${req.params.reportId} found=${!!report}`);
      if (!report) {
        return res.status(404).send("<h2>Report not found.</h2>");
      }
      const fs = await import("fs");
      const htmlPath = report.filePathHtml;
      if (htmlPath && fs.existsSync(htmlPath)) {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        return fs.createReadStream(htmlPath).pipe(res);
      }
      return res.status(404).send("<h2>Report file not found on disk.</h2>");
    } catch (error: any) {
      return res.status(500).send(`<h2>Error loading report: ${error.message}</h2>`);
    }
  });

  // Download a specific report by ID (PDF if rendered, else HTML fallback)
  app.get("/api/projects/:id/reports/:reportId/download", requireAuth, requireRole("verifier", "admin"), async (req, res) => {
    try {
      const reports = await reportFoundationService.listReports(req.params.id);
      const report = reports.find((r: any) => r.id === req.params.reportId);
      console.log(`[DOWNLOAD] reportId=${req.params.reportId} found=${!!report}`);
      if (!report) return res.status(404).json({ error: "Report not found" });

      const fs = await import("fs");
      const pdfPath = report.filePathPdf;
      if (pdfPath && fs.existsSync(pdfPath)) {
        // Verify it's a real PDF (not the Puppeteer-unavailable placeholder)
        const fd = fs.openSync(pdfPath, "r");
        const header = Buffer.alloc(4);
        fs.readSync(fd, header, 0, 4, 0);
        fs.closeSync(fd);
        if (header.toString() === "%PDF") {
          console.log(`[DOWNLOAD] serving PDF path=${pdfPath}`);
          res.setHeader("Content-Type", "application/pdf");
          res.setHeader("Content-Disposition", `attachment; filename=report_${req.params.reportId}.pdf`);
          return fs.createReadStream(pdfPath).pipe(res);
        }
      }
      const htmlPath = report.filePathHtml;
      if (htmlPath && fs.existsSync(htmlPath)) {
        console.log(`[DOWNLOAD] serving HTML fallback path=${htmlPath}`);
        res.setHeader("Content-Type", "text/html");
        res.setHeader("Content-Disposition", `attachment; filename=report_${req.params.reportId}.html`);
        return fs.createReadStream(htmlPath).pipe(res);
      }
      // Fallback: generate on-the-fly via legacy PDF endpoint
      console.log(`[DOWNLOAD] no file on disk — redirecting to legacy endpoint`);
      return res.redirect(`/api/mrv/report/${req.params.id}`);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/mrv/report/:projectId", async (req, res) => {
    try {
      const { projectId } = req.params;
      const project = await storage.getProject(projectId);
      if (!project) return res.status(404).json({ error: "Not found" });

      const score = await storage.getMrvScore(projectId);
      const measurements = await storage.getNdviMeasurements(projectId);
      const latestNdvi = measurements.length > 0 ? measurements[measurements.length - 1] : null;

      // Dynamic import to avoid esbuild issues with browser-focused packages
      const { jsPDF } = await import("jspdf");
      const doc = new jsPDF();
      
      doc.setFontSize(22);
      doc.text("NEVARA MRV Report", 20, 20);
      
      doc.setFontSize(12);
      doc.text(`Project Name: ${project.name}`, 20, 40);
      doc.text(`Project ID: ${project.id}`, 20, 50);
      doc.text(`Location: ${project.location}`, 20, 60);
      doc.text(`Ecosystem: ${project.ecosystemType}`, 20, 70);
      doc.text(`Area: ${project.area} hectares`, 20, 80);
      
      doc.setFontSize(16);
      doc.text("Vegetation Analysis (NDVI)", 20, 100);
      doc.setFontSize(12);
      doc.text(`Current NDVI: ${latestNdvi?.ndviMean?.toFixed(4) || 'N/A'}`, 20, 110);
      doc.text(`Baseline NDVI: ${score?.baselineNdvi?.toFixed(4) || 'N/A'}`, 20, 120);
      
      if (score) {
        doc.text(`Variance (Delta %): ${score.ndviDeltaPct?.toFixed(2)}%`, 20, 130);
        doc.setFontSize(16);
        doc.text("Ecosystem Trust Score", 20, 150);
        doc.setFontSize(14);
        doc.text(`Score: ${score.trustScore} / 100`, 20, 160);
        doc.text(`Confidence Level: ${score.confidence}`, 20, 170);
      }

      doc.setFontSize(10);
      doc.text(`Generated on: ${new Date().toISOString()}`, 20, 280);

      const pdfBuffer = Buffer.from(doc.output('arraybuffer'));

      console.log(`[MRV] [REPORT] [Report Generated] Successfully generated PDF report for project ${projectId}`);

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename=mrv_report_${projectId}.pdf`);
      return res.send(pdfBuffer);
    } catch (err: any) {
      console.error("[MRV] [REPORT] PDF generation error:", err);
      return res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/mrv/webhook", async (req, res) => {
    try {
      const { projectId, score } = req.body;
      console.log("[MRV Webhook] received for project", projectId);

      // Guard: do not overwrite a user-cancelled job
      const existing = await storage.getProject(projectId);
      if (existing?.mrvStatus?.toUpperCase() === 'CANCELLED') {
        console.log(`[MRV Webhook] Ignoring — project ${projectId} was cancelled.`);
        return res.json({ success: true, ignored: true });
      }

      await storage.updateProjectMrvStatus(projectId, 'COMPLETED');

      if (score) {
        await storage.createMrvScore({
          projectId,
          trustScore: score.trust_score || score.trustScore || 85,
          confidence: score.confidence || 'HIGH',
          baselineNdvi: score.baseline_ndvi || score.baselineNdvi || 0.4,
          currentNdvi: score.current_ndvi || score.currentNdvi || 0.6,
          ndviDeltaPct: score.ndvi_delta_pct || score.ndviDeltaPct || 15.0,
          canopyPct: score.canopy_pct || score.canopyPct || 60.0,
          ecosystemFactor: score.ecosystem_factor || score.ecosystemFactor || 0.8,
          areaHa: score.area_ha || score.areaHa || 10,
        });
      }

      const updated = await storage.getProject(projectId);
      console.log(`[MRV Webhook] Project ${projectId} updated — mrvStatus: ${updated?.mrvStatus}`);
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // ─── Health / Liveness endpoints ─────────────────────────────────────────
  // GET /api/health — fast liveness probe (no DB, suitable for load balancer)
  app.get("/api/health", (_req, res) => {
    res.json(getLivenessResult());
  });

  // GET /api/health/full — readiness probe (checks DB, GEE, queue)
  app.get("/api/health/full", async (_req, res) => {
    try {
      const result = await getFullHealthResult();
      const httpStatus = result.status === "unhealthy" ? 503 : 200;
      res.status(httpStatus).json(result);
    } catch (err: any) {
      res.status(500).json({ status: "error", error: err.message });
    }
  });

  // ─── Admin Operational Panel APIs ─────────────────────────────────────────
  // GET /api/ops/status — full operational status snapshot (admin only)
  app.get("/api/ops/status", requireAuth, requireRole("admin"), async (_req, res) => {
    try {
      const status = await getOpsStatus();
      res.json(status);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/ops/audit-events — query audit event buffer (admin only)
  app.get("/api/ops/audit-events", requireAuth, requireRole("admin"), (req, res) => {
    const limit = Math.min(parseInt(String(req.query.limit ?? "100")), 500);
    const category = req.query.category as any;
    const projectId = req.query.projectId ? String(req.query.projectId) : undefined;
    const since = req.query.since ? new Date(String(req.query.since)) : undefined;
    const events = getRecentEvents(limit, { category, projectId, since });
    res.json({ events, stats: getEventStats() });
  });

  // POST /api/ops/cache/invalidate — manually invalidate project cache (admin only)
  app.post("/api/ops/cache/invalidate", requireAuth, requireRole("admin"), (req, res) => {
    const { projectId } = req.body;
    if (!projectId) return res.status(400).json({ error: "projectId required" });
    cachedIntelligence.invalidate(projectId);
    appendAuditEvent({
      category: "SYSTEM",
      severity: "INFO",
      action: "cache.invalidated",
      detail: `Cache manually invalidated for project ${projectId}`,
      projectId,
    });
    return res.json({ success: true, projectId });
  });

  // ─── Performance Summary ──────────────────────────────────────────────────
  // GET /api/ops/performance — per-route latency histogram (admin)
  app.get("/api/ops/performance", requireAuth, requireRole("admin"), (_req, res) => {
    return res.json({ summary: getPerformanceSummary(), ts: new Date().toISOString() });
  });

  // ─── Asset Cleanup ─────────────────────────────────────────────────────
  // POST /api/ops/cleanup — trigger asset retention cleanup (admin)
  // ?dryRun=false to actually delete (default: dry-run)
  app.post("/api/ops/cleanup", requireAuth, requireRole("admin"), async (req, res) => {
    const dryRun = req.query.dryRun !== "false";
    const results = await runAssetCleanup({ dryRun });
    appendAuditEvent({
      category: "SYSTEM",
      severity: "INFO",
      action: dryRun ? "retention.dryRun.api" : "retention.cleanup.api",
      detail: `Cleanup triggered via API. dryRun=${dryRun}`,
    });
    return res.json({ results, dryRun });
  });

  // ─── SSE Real-time Streaming ───────────────────────────────────────
  // GET /api/sse/mrv-progress?projectId=<id> — project MRV progress stream (verifier/admin)
  app.get("/api/sse/mrv-progress", requireAuth, requireRole("verifier", "admin"), (req, res) => {
    const projectId = req.query.projectId ? String(req.query.projectId) : null;
    if (!projectId) {
      return res.status(400).json({ error: "projectId query parameter required" });
    }
    registerProjectSubscriber(projectId, res);
    appendAuditEvent({
      category: "SYSTEM",
      severity: "INFO",
      action: "sse.subscribed",
      detail: `Verifier SSE subscription started for project ${projectId}`,
      projectId,
    });
  });

  // GET /api/sse/audit — admin audit event stream
  app.get("/api/sse/audit", requireAuth, requireRole("admin"), (req, res) => {
    registerAdminSubscriber(res);
    // Forward future audit events to this SSE stream
    const forwarder = (event: any) => pushAuditEvent(event);
    auditEventEmitter.on("event", forwarder);
    res.on("close", () => {
      auditEventEmitter.off("event", forwarder);
    });
  });

  // ── Evidence Package Endpoints (Phase 1, read-only) ────────────────────────

  // resolveRun — finds a run from DB/memory first, then synthesises from on-disk manifest.
  // Prevents 404s when analysis_runs DB records are missing but evidence files exist.
  async function resolveRun(projectId: string, runId: string) {
    const dbRun = await storage.getAnalysisRun(runId);
    if (dbRun && dbRun.projectId === projectId) return dbRun;
    // Filesystem fallback: synthesise from manifest when DB record is absent
    const manifest = await evidenceService.getManifest(projectId, runId);
    if (!manifest) {
      console.warn(`[resolveRun] no DB record and no manifest for run=${runId} project=${projectId}`);
      return null;
    }
    console.debug(`[resolveRun] DB miss — synthesised run from manifest run=${runId}`);
    const createdAt = manifest.created_at ? new Date(manifest.created_at) : new Date();
    return {
      id: runId,
      runId,
      projectId,
      status: (manifest.status ?? "complete") as any,
      startedAt: createdAt,
      completedAt: manifest.status === "complete" ? createdAt : null,
      evidencePath: evidenceService.getEvidencePath(projectId, runId),
      createdAt,
    };
  }

  // GET /api/evidence/:projectId — list all run metadata for a project
  app.get("/api/evidence/:projectId", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: any, res: any) => {
    const { projectId } = req.params;
    const dbRuns = await storage.getAnalysisRunsByProject(projectId);
    const runIds = await evidenceService.listRunIds(projectId);

    // Merge: use DB records where available; synthesise from FS for any DB-missing runs
    const dbRunIds = new Set(dbRuns.map((r) => r.runId));
    const fsOnlyIds = runIds.filter((id) => !dbRunIds.has(id));
    const fsRuns = (await Promise.all(
      fsOnlyIds.map(async (runId) => {
        const manifest = await evidenceService.getManifest(projectId, runId);
        if (!manifest) return null;
        const createdAt = manifest.created_at ?? new Date().toISOString();
        return {
          runId,
          status: manifest.status ?? "complete",
          startedAt: createdAt,
          completedAt: manifest.status === "complete" ? createdAt : null,
          evidencePath: evidenceService.getEvidencePath(projectId, runId),
        };
      }),
    )).filter(Boolean);

    const allRuns = [
      ...dbRuns.map((r) => ({
        runId: r.runId,
        status: r.status,
        startedAt: r.startedAt,
        completedAt: r.completedAt,
        evidencePath: r.evidencePath,
      })),
      ...fsRuns,
    ].sort((a, b) => {
      const ta = new Date((a as any).startedAt).getTime();
      const tb = new Date((b as any).startedAt).getTime();
      return tb - ta;
    });

    return res.json({
      projectId,
      runCount: allRuns.length,
      runs: allRuns,
      fsRunIds: runIds,
    });
  }));

  // GET /api/evidence/:projectId/:runId/validation — validation summary + inventories
  app.get("/api/evidence/:projectId/:runId/validation", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: any, res: any) => {
    const { projectId, runId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }

    const report = await evidenceService.validateRun(projectId, runId);
    return res.json({
      runId,
      projectId,
      ...report,
    });
  }));

  // GET /api/evidence/:projectId/:runId/summary — evidence viewer metadata
  app.get("/api/evidence/:projectId/:runId/summary", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: any, res: any) => {
    const { projectId, runId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }

    const summary = await evidenceService.getSummary(projectId, runId);
    return res.json(summary);
  }));

  // GET /api/evidence/:projectId/:runId — manifest + metrics summary for a specific run
  app.get("/api/evidence/:projectId/:runId", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: any, res: any) => {
    const { projectId, runId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    const manifest = await evidenceService.getManifest(projectId, runId);
    const metrics = await evidenceService.getMetrics(projectId, runId);
    const evidenceDir = evidenceService.getEvidencePath(projectId, runId);
    const { readJsonFile } = await import("./evidence/evidenceStorage");
    const observations = await readJsonFile(evidenceDir, "observations.json");
    return res.json({
      run: {
        runId: run.runId,
        status: run.status,
        startedAt: run.startedAt,
        completedAt: run.completedAt,
        evidencePath: run.evidencePath,
      },
      manifest,
      metrics,
      observations,
    });
  }));

  // GET /api/evidence/:projectId/:runId/asset/:filename — serve evidence PNG asset
  app.get("/api/evidence/:projectId/:runId/asset/:filename", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: any, res: any) => {
    const { projectId, runId, filename } = req.params;
    if (!String(filename).endsWith(".png") || String(filename).includes("/") || String(filename).includes("\\")) {
      return res.status(400).json({ error: "Invalid asset filename" });
    }
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    const manifest = await evidenceService.getManifest(projectId, runId);
    const evidenceDir = evidenceService.getEvidencePath(projectId, runId);
    const fs = await import("fs");
    const path = await import("path");
    const candidates = [
      manifest?.asset_exports?.find((asset) => asset.filename === filename)?.localPath,
      path.join(evidenceDir, "assets", filename),
      manifest?.assets?.find((asset) => asset.filename === filename)?.path,
      path.join(evidenceDir, filename),
    ].filter(Boolean) as string[];
    const resolvedBase = path.resolve(evidenceDir);
    const assetPath = candidates.find((candidate) => {
      const resolved = path.resolve(candidate);
      return resolved.startsWith(resolvedBase) && fs.existsSync(resolved);
    });
    if (!assetPath) {
      console.warn(`[evidence-asset] missing ${filename} run=${runId} candidates=[${candidates.join(", ")}]`);
      return res.status(404).json({ error: "Evidence asset not found" });
    }
    console.debug(`[evidence-asset] serving ${filename} from ${assetPath} run=${runId}`);
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "public, max-age=3600, immutable");
    return fs.createReadStream(assetPath).pipe(res);
  }));

  // GET /api/evidence/:projectId/:runId/assets — image asset metadata for a specific run
  app.get("/api/evidence/:projectId/:runId/assets", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: any, res: any) => {
    const { projectId, runId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    const manifest = await evidenceService.getManifest(projectId, runId);
    if (!manifest) {
      return res.status(404).json({ error: "Evidence manifest not found for this run" });
    }
    const assetPipeline = await evidenceExportService.materializeAssets({
      projectId,
      runId,
      attemptRemoteExports: req.query.refresh === "true",
      retries: 1,
    });
    const refreshedManifest = await evidenceService.getManifest(projectId, runId);
    const imageAssets = Array.from(
      new Map(
        (refreshedManifest ?? manifest).assets
          .filter((a) => a.filename.endsWith(".png"))
          .map((asset) => [asset.filename, asset]),
      ).values(),
    );
    return res.json({
      runId,
      projectId,
      imageCount: imageAssets.length,
      images: imageAssets.map((a) => ({
        filename: a.filename,
        size_bytes: a.size_bytes,
        checksum_sha256: a.checksum_sha256,
          generated_at: a.generated_at,
        })),
      assetDirectory: assetPipeline.assetsDir,
      requiredAssets: assetPipeline.requiredAssets,
      optionalAssets: assetPipeline.optionalAssets,
      assets: assetPipeline.assets.map((asset) => ({
        filename: asset.filename,
        type: asset.assetType,
        source: asset.assetSource,
        status: asset.status,
        generated_at: asset.generatedAt,
        gee_dataset: asset.geeDataset,
        export_method: asset.exportMethod,
        generation_duration_ms: asset.generationDurationMs,
        local_path: asset.localPath,
        source_path: asset.sourcePath,
      })),
      exportMetadata: refreshedManifest?.export_assets ?? manifest.export_assets ?? [],
    });
  }));

  // ── Evidence Report Builder Endpoints (Phase 4A, DOCX draft only) ─────────

  // GET /api/reports/:projectId/:runId/build — build editable DOCX draft on demand
  app.get("/api/reports/:projectId/:runId/build", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: any, res: any) => {
    const { projectId, runId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    const result = await evidenceReportBuilderService.buildDraftReport(projectId, runId);
    if (result.status === "blocked") {
      return res.status(409).json(result);
    }
    return res.json(result);
  }));

  // GET /api/reports/:projectId/:runId/download — download or build the DOCX draft
  app.get("/api/reports/:projectId/:runId/download", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: any, res: any) => {
    const { projectId, runId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    const result = await evidenceReportBuilderService.getOrBuildDraftReport(projectId, runId);
    if (result.status === "blocked") {
      return res.status(409).json(result);
    }
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    res.setHeader("Content-Disposition", `attachment; filename="${result.filename}"`);
    return res.download(result.reportPath, result.filename);
  }));

  // ── Report Review Workflow Endpoints (Phase 4C) ───────────────────────────

  app.get("/api/reports/:projectId/:runId/review", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: any, res: any) => {
    const { projectId, runId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    const review = await reportReviewService.getReview(projectId, runId);
    return res.json({ projectId, runId, review });
  }));

  app.post("/api/reports/:projectId/:runId/review/start", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: AuthRequest, res: any) => {
    const { projectId, runId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    try {
      const review = await reportReviewService.startReview(projectId, runId, req.user?.id ?? null, req.body?.review_notes ?? req.body?.reviewNotes ?? null);
      return res.json({ projectId, runId, review });
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }
  }));

  app.post("/api/reports/:projectId/:runId/review/request-changes", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: AuthRequest, res: any) => {
    const { projectId, runId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    try {
      const review = await reportReviewService.requestChanges(projectId, runId, req.user?.id ?? null, req.body?.review_notes ?? req.body?.reviewNotes ?? null);
      return res.json({ projectId, runId, review });
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }
  }));

  app.post("/api/reports/:projectId/:runId/review/approve", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: AuthRequest, res: any) => {
    const { projectId, runId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    try {
      const review = await reportReviewService.approve(projectId, runId, req.user?.id ?? null, req.body?.review_notes ?? req.body?.reviewNotes ?? null);
      return res.json({ projectId, runId, review });
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }
  }));

  app.post("/api/reports/:projectId/:runId/review/publish", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: AuthRequest, res: any) => {
    const { projectId, runId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    try {
      const review = await reportReviewService.publish(projectId, runId, req.user?.id ?? null, req.body?.review_notes ?? req.body?.reviewNotes ?? null);
      return res.json({ projectId, runId, review });
    } catch (error: any) {
      return res.status(409).json({ error: error.message });
    }
  }));

  // ── Report Release & Audit System (Phase Release Audit) ─────────────────

  // GET /api/reports/:projectId/:runId/releases — list all release records
  app.get("/api/reports/:projectId/:runId/releases", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: any, res: any) => {
    const { projectId, runId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    await reportReleaseService.syncReviewAuditEvents(projectId, runId);
    const releases = await reportReleaseService.getReleases(projectId, runId);
    const latest = releases.filter((r) => r.isLatest)[0] ?? null;
    return res.json({ projectId, runId, releases, latest, releaseCount: releases.length });
  }));

  // GET /api/reports/:projectId/:runId/releases/latest — latest release record
  app.get("/api/reports/:projectId/:runId/releases/latest", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: any, res: any) => {
    const { projectId, runId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    const latest = await reportReleaseService.getLatestRelease(projectId, runId);
    return res.json({ projectId, runId, release: latest });
  }));

  // GET /api/reports/:projectId/:runId/audit — chronological audit event log
  app.get("/api/reports/:projectId/:runId/audit", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: any, res: any) => {
    const { projectId, runId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    await reportReleaseService.syncReviewAuditEvents(projectId, runId);
    const events = await reportReleaseService.getAuditEvents(projectId, runId);
    return res.json({ projectId, runId, events, eventCount: events.length });
  }));

  // POST /api/reports/:projectId/:runId/release — create a new release
  app.post("/api/reports/:projectId/:runId/release", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: AuthRequest, res: any) => {
    const { projectId, runId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    try {
      const release = await reportReleaseService.createRelease({
        projectId,
        runId,
        actor: req.user?.id ?? null,
        releaseNotes: req.body?.releaseNotes ?? req.body?.release_notes ?? null,
        reportPath: run.evidencePath ?? null,
      });
      return res.json({ projectId, runId, release });
    } catch (error: any) {
      return res.status(409).json({ error: error.message });
    }
  }));

  // ── Organization Release Workflow (Feature 8) ────────────────────────────

  // GET /api/reports/:projectId/:runId/release/eligibility — pre-flight eligibility check
  app.get("/api/reports/:projectId/:runId/release/eligibility", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: any, res: any) => {
    const { projectId, runId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    const eligibility = await organizationReleaseService.checkEligibility(projectId, runId);
    return res.json({ projectId, runId, eligibility });
  }));

  // GET /api/reports/:projectId/:runId/release/latest — latest org release record (singular path)
  app.get("/api/reports/:projectId/:runId/release/latest", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: any, res: any) => {
    const { projectId, runId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    const release = await organizationReleaseService.getLatestRelease(projectId, runId);
    const history = await organizationReleaseService.getReleaseHistory(projectId, runId);
    return res.json({ projectId, runId, release, history });
  }));

  // GET /api/reports/:projectId/:runId/release/summary — hub-facing release visibility
  app.get("/api/reports/:projectId/:runId/release/summary", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: any, res: any) => {
    const { projectId, runId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    const summary = await organizationReleaseService.getReleaseSummary(projectId, runId);
    return res.json({ projectId, runId, ...summary });
  }));

  // POST /api/reports/:projectId/:runId/org-release — create a new org release (draft)
  // Distinct path from /release (which creates internal releases via reportReleaseService)
  app.post("/api/reports/:projectId/:runId/org-release", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: AuthRequest, res: any) => {
    const { projectId, runId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    try {
      const result = await organizationReleaseService.createRelease({
        projectId,
        runId,
        organizationId: req.body?.organization_id ?? null,
        actor: req.user?.id ?? null,
        notes: req.body?.notes ?? null,
      });
      return res.status(201).json({ projectId, runId, ...result });
    } catch (error: any) {
      return res.status(409).json({ error: error.message });
    }
  }));

  // POST /api/reports/:projectId/:runId/org-release/:releaseId/approve — approve draft
  app.post("/api/reports/:projectId/:runId/org-release/:releaseId/approve", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: AuthRequest, res: any) => {
    const { projectId, runId, releaseId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    try {
      const release = await organizationReleaseService.approveRelease({
        projectId, runId, releaseId,
        actor: req.user?.id ?? null,
        notes: req.body?.notes ?? null,
      });
      return res.json({ projectId, runId, release });
    } catch (error: any) {
      return res.status(409).json({ error: error.message });
    }
  }));

  // POST /api/reports/:projectId/:runId/org-release/:releaseId/publish — publish (release to org)
  app.post("/api/reports/:projectId/:runId/org-release/:releaseId/publish", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: AuthRequest, res: any) => {
    const { projectId, runId, releaseId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    try {
      const release = await organizationReleaseService.publishRelease({
        projectId, runId, releaseId,
        actor: req.user?.id ?? null,
        notes: req.body?.notes ?? null,
      });
      return res.json({ projectId, runId, release });
    } catch (error: any) {
      return res.status(409).json({ error: error.message });
    }
  }));

  // POST /api/reports/:projectId/:runId/org-release/:releaseId/archive — archive (terminal)
  app.post("/api/reports/:projectId/:runId/org-release/:releaseId/archive", requireAuth, requireRole("verifier", "admin"), asyncHandler(async (req: AuthRequest, res: any) => {
    const { projectId, runId, releaseId } = req.params;
    const run = await resolveRun(projectId, runId);
    if (!run) {
      return res.status(404).json({ error: "Evidence run not found" });
    }
    try {
      const release = await organizationReleaseService.archiveRelease({
        projectId, runId, releaseId,
        actor: req.user?.id ?? null,
        notes: req.body?.notes ?? null,
      });
      return res.json({ projectId, runId, release });
    } catch (error: any) {
      return res.status(409).json({ error: error.message });
    }
  }));

  const httpServer = createServer(app);
  return httpServer;
}
