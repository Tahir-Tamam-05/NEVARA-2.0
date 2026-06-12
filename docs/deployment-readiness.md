# NEVARA 2.0 — Deployment Readiness Checklist

> Generated: PHASE PROD-3  
> Last updated: 2026-06-02

---

## 1. Secrets Management

| Secret | Required | How to supply |
|---|---|---|
| `JWT_SECRET` | **Required** — min 32 chars in production | AWS Secrets Manager / env var — server throws on startup if missing in prod |
| `DATABASE_URL` | Required for persistence | PostgreSQL connection string; set `USE_DATABASE=true` |
| GEE service account key | Required for real satellite imagery | Mount at `server/gee-key.json.json` or set `GEE_SERVICE_URL` for the Python microservice |
| `SENTRY_DSN` | Recommended | Sentry ingest URL for error monitoring |
| `CORS_ORIGINS` | Required in production | Comma-separated allowed origins; defaults to wildcard (dev only) |
| `REDIS_URL` | Optional but recommended | Enables Bull queue for MRV jobs; falls back to in-memory queue |

**Never commit `gee-key.json.json` to source control.** It is already in `.gitignore`. Rotate it periodically.

---

## 2. Database Requirements (PostgreSQL / AWS RDS)

| Requirement | Detail |
|---|---|
| Engine | PostgreSQL 14+ (or Aurora PostgreSQL compatible) |
| Schema | Run `npm run db:push` to create all tables via Drizzle |
| Additional schemas | `eco_monitoring` schema (advanced monitoring tables — `shared/schema.foundation.ts`) |
| Review threads table | `public.review_comments` — must be created as part of `db:push` |
| Connection pooling | Use RDS Proxy or PgBouncer for Lambda/serverless; min 5 / max 20 connections for a single Node instance |
| SSL | Enforce SSL (`?ssl=true` in `DATABASE_URL`) in production |

### In-memory data that will not survive restarts until DB is enabled

- All users, projects, analysis runs (MemStorage)
- Review comments (ReviewRepository in-memory fallback)
- Monitoring cycles (MonitoringCycleRepository in-memory fallback)
- MRV audit log entries (`memAuditLog` — written to disk only if DB is enabled)
- Warning records

### Migration checklist

1. Set `USE_DATABASE=true` and `DATABASE_URL`
2. Run `npm run db:push`
3. Verify all table definitions match via `npx drizzle-kit check`
4. Seed initial admin user: `npx tsx server/seed.ts`
5. Flip traffic; monitor error rate for 5 minutes

---

## 3. Storage Requirements (Evidence Files)

All evidence packages, satellite PNGs, DOCX reports, and `insights.json` are written to the **local filesystem** at runtime:

| Path | Contents | Size estimate |
|---|---|---|
| `evidence/{projectId}/{runId}/` | metrics.json, observations.json, insights.json, *.png (10 images × ~200 KB each) | ~3 MB per run |
| `reports/{projectId}/{runId}/` | draft-report.docx, snapshot.json | ~100 KB per run |
| `reports/portfolio/` | portfolio-report-*.docx | ~50 KB per report |

### S3 / GCS migration plan (DO NOT migrate yet — P0 prerequisite before first real user)

1. Add `AWS_S3_BUCKET` / `GCS_BUCKET` env var
2. Create `server/storage/object-storage-client.ts` wrapping `@aws-sdk/client-s3` or `@google-cloud/storage`
3. Update `server/evidence/evidenceStorage.ts` → replace `fs.promises.writeFile` with `putObject`; replace `fs.promises.readFile` with `getObject`
4. Update `server/evidence/imageExportService.ts` + `server/gee/satellite-image-service.ts` → write through the client
5. Update asset-serving route `/api/evidence/:p/:r/asset/:filename` → redirect to signed URL instead of `createReadStream`
6. Update DOCX report serving similarly
7. Add lifecycle rule: expire evidence runs older than 365 days in S3

---

## 4. Background Workers

### Current state
All long-running jobs run in the same Node.js process using the in-process `MemoryQueue` (or Bull if `REDIS_URL` is set). The MRV pipeline uses `void (async () => { ... })()` fire-and-forget inside the request handler — execution continues after the HTTP response is returned.

### Production recommendation

| Job | Current | Recommended |
|---|---|---|
| MRV pipeline (GEE analysis + evidence + images) | In-process fire-and-forget, ~90–180 s | Separate worker container (AWS ECS task / Lambda) |
| Evidence image export | In-process, part of MRV | Same worker |
| AI-1 insight generation | In-process, non-blocking | Same worker |
| Report auto-generation | In-process fire-and-forget | Same worker or separate report worker |
| AI-2 portfolio build | On-demand HTTP (synchronous) | Cache result + background refresh on run completion |
| Scheduler tick (every 6 h) | `setInterval` in main process | AWS EventBridge + Lambda cron, or a dedicated scheduler container |

### Worker readiness

- Queue structures ready: `analysisQueueService` in `server/mrv/analysis-queue.ts` already supports Bull when `REDIS_URL` is set
- Job retry logic: `DEFAULT_RETRY_LIMIT = 3` with backoff in orchestrator
- Dead-letter handling: after 3 retries the project is marked `FAILED` and an audit entry is written
- Correlation IDs: every MRV job now carries a `correlationId` through all sub-steps (PROD-3)

### To enable Redis/Bull queue

```bash
REDIS_URL=redis://your-redis-host:6379
```

---

## 5. Backup Strategy

### Database (when USE_DATABASE=true)

- Enable automated RDS snapshots (daily, 7-day retention minimum)
- Use the built-in `/api/admin/backup` endpoint (admin-only) for on-demand JSON snapshots
- Evidence files on S3 are protected by S3 versioning + cross-region replication

### Current (MemStorage + local disk)

- No persistence across restarts — **development only**
- Evidence directory: back up `evidence/` and `reports/` regularly if using local disk in staging

---

## 6. Monitoring Requirements

| Signal | Tool | Threshold |
|---|---|---|
| MRV job failure rate | CloudWatch / Datadog | Alert if > 10% over 1 hour |
| Evidence package completion time | `[PROD-3]` structured logs | Alert if p95 > 300 s |
| Insight generation failure | `[PROD-3]` structured logs | Alert on any `insights.failed` |
| JWT secret missing in production | Server throws at startup | Startup health check in deployment pipeline |
| GEE authentication failure | `[MRV] [GEE]` log | Alert on repeated auth failures |
| Database connection pool exhaustion | pg pool events | Alert if waitQueue > 10 |

### Log aggregation

NEVARA emits structured JSON logs in production (`NODE_ENV=production`). Ship to CloudWatch Logs, Datadog, or Loki. Key correlation fields: `correlationId`, `projectId`, `runId`, `operation`.

---

## 7. Scaling Considerations

| Dimension | Current limit | Scale path |
|---|---|---|
| Concurrent MRV jobs | 2 (MRV_MEMORY_QUEUE_CONCURRENCY) | Increase concurrency or add worker containers |
| Evidence storage | Local disk (~10 GB per server) | Migrate to S3 (see §3) |
| Database connections | In-memory / pg pool max 20 | Use RDS Proxy or PgBouncer |
| Rate limiting | 60 req/min for intelligence endpoints, 20/5 min for reports | Fine-tune per tenant in production |
| Session state | JWT stateless — scales horizontally | Add token revocation table for logout/rotation |

---

## 8. Pre-deployment Smoke Tests

Run after every deployment:

```bash
curl /api/health              # Liveness
curl /api/health/full         # DB + queue health
curl /api/projects            # Public project listing
# Log in as verifier, trigger MRV on a test project, confirm evidence package appears
```
