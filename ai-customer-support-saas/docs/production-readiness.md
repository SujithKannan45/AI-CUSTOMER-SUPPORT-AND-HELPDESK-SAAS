# Production Readiness

This document is the operational companion to the application: what is deployed,
what must be configured, how to verify it, and what remains an external
dependency. It describes the repository as it actually is — nothing here is a
claim about a service that has not been exercised.

> Status summary: **deployment-ready with external dependencies**. The code,
> security controls, tests and builds are verified. Object storage, email, AI
> provider, Atlas Vector Search and a real MongoDB/Atlas deployment require
> credentials and a verified environment (see the checklist at the end).

---

## 1. Application shape

| Layer | Implementation |
| --- | --- |
| API | Node.js 22, Express 5, TypeScript (strict), Zod validation |
| Database | MongoDB 7 via Mongoose 8 (Atlas or self-hosted) |
| Frontend | React 19 SPA, Vite 7, React Router 7, Tailwind CSS 4, Framer Motion, Zustand |
| Auth | JWT access tokens + rotating HttpOnly refresh-token cookies |
| Tenancy | `Workspace` is the tenant; every collection carries `workspaceId`; membership is checked per request |
| RBAC | owner / admin / agent / viewer permission registry (server) with a client mirror for UI gating |
| Files | `StorageService` with local-disk (dev) and S3 (prod) drivers |
| AI | Provider-agnostic chat + embedding interfaces; `openai` adapters; deterministic `mock` (tests/dev only) |
| Vector search | `atlas` (production) or `inmemory` (tests/dev only), selected by `RAG_VECTOR_SEARCH` |
| Email | `log` outbox (dev) or SMTP/SES adapters with persisted delivery rows and retry bookkeeping |
| Background jobs | **Not implemented** — `server/src/jobs/README.md` documents the plan; no Redis/BullMQ dependency exists |

Two processes serve traffic: the API (`server/dist/server.js`) and the static
SPA (nginx container or CloudFront). There is no separate worker process.

Public entry: `/` (Prompt 31) offers staff sign-in and the customer portal; it
is the only page an anonymous visitor needs to know.

Staff routes: `/login`, `/reset-password`, `/workspaces/select`, `/dashboard`,
`/customers`, `/customers/:id`, `/tickets`, `/tickets/:id`, `/inbox`,
`/knowledge-base`, `/ai`.

Customer portal routes (a separate, slug-addressed identity — Prompts 26–29):
`/customer/:workspaceSlug/login`, `/register`, `/verify-email`, `/forgot-password`,
`/reset-password`, `/dashboard`, `/tickets`, `/tickets/:ticketId`,
`/notifications`, `/profile`.

Settings and standalone analytics/escalations pages are not implemented; those
capabilities exist as authenticated API surfaces. Escalations are created and
managed through the API (manual and AI-triggered), not a page.

---

## 2. Environment configuration

All runtime configuration flows through `server/src/config/env.config.ts`
(Zod-validated; nothing else reads `process.env`). The API refuses to boot on
invalid configuration and prints the exact field errors.

### Required in production

| Variable | Notes |
| --- | --- |
| `NODE_ENV=production` | Enables every production guard below |
| `MONGODB_URI` | Atlas connection string (`mongodb+srv://…`) or self-hosted |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | ≥32 chars each, distinct, from Secrets Manager |
| `CORS_ALLOWED_ORIGINS` | Exact `https://` SPA origins, comma-separated — **no localhost, no `*`** |
| `CLIENT_URL` | `https://` SPA URL used for email links |
| `EMAIL_PROVIDER` + provider settings | `smtp` or `ses`; must not be `log` |
| `EMAIL_FROM_ADDRESS` | Required whenever `EMAIL_PROVIDER` is not `log` |
| `STORAGE_PROVIDER=s3` + `AWS_*`, `S3_BUCKET_DOCUMENTS` | Or an explicit `STORAGE_ALLOW_LOCAL_PRODUCTION=true` opt-in (not recommended) |
| `AI_PROVIDER=openai` + `OPENAI_API_KEY` | When the support agent should answer |
| `RAG_EMBEDDING_PROVIDER=openai` + `OPENAI_API_KEY` | When documents should be indexed |
| `RAG_VECTOR_SEARCH=atlas` | Production retrieval; `none` disables answering, `inmemory` performs an O(n) scan |

`COOKIE_SECURE=auto` marks the refresh cookie `Secure` in production;
`COOKIE_SAMESITE=lax` is the default (use `none` + HTTPS when the API and SPA are
on different sites). `COOKIE_DOMAIN` is optional.

### Production boot guards (fail-fast, all verified by code inspection)

- `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` missing → refuse to boot.
- `EMAIL_PROVIDER=log` in production → refuse (development-only outbox).
- `EMAIL_FROM_ADDRESS` missing for a real provider → refuse.
- `STORAGE_PROVIDER=s3` with missing `AWS_REGION` / keys / bucket → refuse.
- `STORAGE_PROVIDER=local` without explicit opt-in → refuse.
- `AI_PROVIDER=openai` or `RAG_EMBEDDING_PROVIDER=openai` without `OPENAI_API_KEY` → refuse.
- `RAG_EMBEDDING_PROVIDER=mock` → refuse (deterministic test provider).
- `RAG_VECTOR_SEARCH=inmemory` without explicit opt-in → refuse (o(N) scan).
- `CORS_ALLOWED_ORIGINS` empty, wildcard, or containing localhost → refuse.
- `CLIENT_URL` not `https://` → refuse.

---

## 3. Database operations

### Index provisioning (required in production)

`server/src/database/database.ts` sets `autoIndex: false` in production, so no
index is built implicitly. Run the idempotent provisioning step as part of every
deployment (after migrations are not needed, before traffic shifts):

```bash
MONGODB_URI="mongodb+srv://…" npm run db:indexes
```

It calls `createIndexes()` for every model in its registry — 21 collections at
this revision, the last two being the customer-session and customer-token models
— **it adds indexes and never drops any**, and prints the target host/database
with credentials stripped. (The ticket number counter is a separate collection
that creates its own unique index on first use.) Verify the result in Atlas
(Search Indexes are separate, see §6).

### Connection behaviour

- `serverSelectionTimeoutMS: 10s`, `socketTimeoutMS: 45s`, pool `min 2 / max 20`.
- Boot fails (and the process exits non-zero) if the database is unreachable, so
  an orchestrator restarts the task instead of serving half-alive.
- Shutdown closes the HTTP listener first, then the Mongo connection, with a
  10-second force-exit ceiling.
- Readiness (`/health/ready`) performs an **active `ping`** with a 750 ms bound,
  not a cached `readyState` flag.

### Consistency

The development environment is standalone MongoDB (no transactions), so
operations spanning several collections are composed as single-document writes
plus compensating work — for example document extraction → chunk indexing derives
chunks from the stored source and is idempotent per source hash. Multi-collection
responses (analytics) are **not** cross-collection snapshots; each aggregation is
independent. Do not introduce `session.withTransaction` code: the supported
development topology would fail.

### Backups

Atlas: enable cloud backup with point-in-time recovery; the app needs no special
support. Self-hosted: `mongodump --uri` on a schedule plus oplog/`--oplog` for
consistency. Backups must be tested by restoring into a separate database and
running `npm run db:indexes` plus the verification drivers against a staging API.

---

## 4. Object storage

| Driver | When | Behaviour |
| --- | --- | --- |
| `local` | Development | Writes under `STORAGE_DATA_DIR` (`./data/files`), outside `client/` |
| `s3` | Production | `PutObject` with SSE-KMS (`aws:kms`) in production, `GetObject`, idempotent `DeleteObject`, presigned download (300 s default) |

Object keys are `workspaces/<workspaceId>/files/<fileName>`; downloads always go
through an authenticated workspace-scoped route, never a public bucket URL.
Bucket policy: private, block public access, versioning optional, lifecycle rule
for abandoned multipart uploads.

**Unverified**: the S3 path has not been exercised with real AWS credentials in
this repository. The local driver is exercised by `npm run verify:files`.

---

## 5. Email delivery

- `log` — development outbox (writes to the logger, never sends).
- `smtp` — nodemailer SMTP.
- `ses` — Amazon SES **SMTP endpoint** through the same SMTP transport.

Delivery rows are persisted (`email_deliveries`) with attempt counts, next-attempt
timestamps and terminal FAILED status. Retries advance only when
`sweepEmailDeliveries()` is invoked; **no worker or scheduler runs it
automatically yet**. For production, invoke it from a scheduled job (ECS scheduled
task, Lambda, or an external cron) and monitor FAILED rows.

**Unverified**: no real SMTP/SES message has been sent from this repository.

---

## 6. AI, RAG and vector search

1. `RAG_EMBEDDING_PROVIDER=openai` embeds chunks at upload/processing time (or on
   `POST …/rag/documents/:id/index`).
2. `RAG_VECTOR_SEARCH=atlas` must point at an **Atlas Search vector index created
   manually** on `rag_chunks`:

```json
{
  "fields": [
    { "type": "vector", "path": "embedding", "numDimensions": 1536, "similarity": "cosine" },
    { "type": "filter", "path": "workspaceId" }
  ]
}
```

Index name must equal `RAG_ATLAS_VECTOR_INDEX` (default `rag_chunks_vector`).
`RAG_EMBEDDING_DIMENSIONS` must match `numDimensions`.
3. `AI_PROVIDER=openai` enables grounded answers through `/agent/ask`.
4. `GET …/rag/status` reports provider/model/dimensions, a **`null` vector store
   when none is configured**, and passage counts — use it as the operational probe.

Without vector search the agent returns `503 RAG_VECTOR_SEARCH_NOT_CONFIGURED`;
with the mock provider it refuses to boot in production. Neither external service
has been exercised with real credentials here; only the configured
"not configured" and error paths are verified.

---

## 7. Background jobs and Redis

Not implemented. There is no BullMQ dependency, no queue, no worker and no
scheduler. Work currently runs in-process (document extraction/chunking kicks off
after upload; notification fan-out subscribes to module events). Consequences to
plan for:

- A process restart during document processing leaves the document in its
  persisted state; reprocessing is available per document.
- Notification email retries need an external scheduler (see §5).
- No Redis/ElastiCache is required by the current architecture — do not provision
  it until a queue actually exists.

---

## 8. Containers

| File | Purpose |
| --- | --- |
| `docker/server.Dockerfile` | Multi-stage: `npm ci --workspace server` → `tsc` → production-only `node_modules` → non-root `app` user → `node server/dist/server.js`, healthcheck on `/health` |
| `docker/client.Dockerfile` | `vite build` → nginx `1.27-alpine` serving `client/dist`, healthcheck on `/` |
| `docker/nginx/nginx.conf` | SPA history fallback, immutable asset caching and security headers (no `/api` proxy — serve the API from its own origin) |
| `docker-compose.yml` | Local MongoDB 7 with a persistent volume and `mongosh` ping healthcheck (Redis commented out; no app services) |

Build and run:

```bash
docker build -f docker/server.Dockerfile -t ai-support-api .
docker build -f docker/client.Dockerfile -t ai-support-web .
```

**Unverified**: Docker is not installed in the environment where this repository
was hardened, so the images were not built here. The Dockerfiles are reviewed for
multi-stage builds, non-root execution and healthchecks; treat the first build as
a deployment task.

---

## 9. AWS reference architecture

```
Route 53 ── ACM (TLS) ── ALB
                          ├── ECS Fargate service: API (2+ tasks, /health/ready target group)
                          └── S3 + CloudFront: SPA (or nginx task behind the same ALB)

API task ── MongoDB Atlas (M10+, VPC peering / IP allow-list)
         ── S3 bucket (documents, SSE-KMS, private)
         ── Secrets Manager (JWT secrets, Mongo URI, OpenAI key, SMTP creds)
         ── CloudWatch Logs (pino JSON) + alarms
         ── OpenAI-compatible API (egress; NAT gateway or VPC endpoint)
```

- **No RDS**: the data model is document-oriented; MongoDB Atlas (or DocumentDB
  only with a deliberate compatibility review) is the database.
- **No ElastiCache** until a queue exists (§7).
- ALB target group health check: `/health/ready`, matcher `200`, interval 15 s,
  timeout 5 s, unhealthy threshold 3. Liveness (`/health`) is for container-level
  restarts.
- Security groups: ALB → API only on the container port; API egress to Atlas,
  S3 (gateway endpoint recommended), and the AI provider.
- Task role for S3 instead of static keys is preferable; the current driver reads
  `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` from the environment, so either inject
  short-lived credentials or extend `S3StorageService` to use the default provider
  chain before relying on task roles.
- Secrets: never bake into images or `.env` files in the repository. Use Secrets
  Manager / SSM Parameter Store injected as task environment variables.

---

## 10. HTTPS, cookies and CORS

- Terminate TLS at the ALB (ACM certificate). Redirect HTTP → HTTPS at the listener.
- Set `CLIENT_URL=https://app.example.com` and
  `CORS_ALLOWED_ORIGINS=https://app.example.com` (exact, no trailing slash).
- Same-site deployment (SPA and API under one site) keeps the refresh cookie
  `SameSite=Lax`; cross-site requires `COOKIE_SAMESITE=none` **and** HTTPS, plus
  `COOKIE_DOMAIN` if sharing a parent domain.
- Security headers are emitted by Helmet (CSP enabled in production); the SPA is
  served with nginx/CloudFront headers for its own assets.

---

## 11. Health checks and monitoring

| Endpoint | Purpose | Semantics |
| --- | --- | --- |
| `GET /health` | Liveness | Always 200 while the process serves; never touches dependencies |
| `GET /health/ready` | Readiness | 200 only when an active Mongo `ping` succeeds; 503 otherwise |

Both are `Cache-Control: no-store` and expose no hosts, versions, connection
strings or stack traces. Verified by `npm run verify:health` and against the
running API.

Recommended alarms (CloudWatch metrics from ALB + logs):

- 5xx rate > 1 % over 5 min; p95 latency > 1 s.
- Unhealthy host count > 0; target response time.
- Log-based metric filters: `"level":50` (error), `"msg":"Database readiness ping failed"`,
  `AGENT_AI_NOT_CONFIGURED`, `RAG_VECTOR_SEARCH_FAILED`, `RATE_LIMITED`.
- Document processing failures: `extractionStatus=FAILED` count via
  `GET …/files?extractionStatus=FAILED&limit=1` (`total`).
- Atlas alerts: connections, CPU, replication lag, disk.

pino emits one JSON line per request with `X-Request-Id` correlation; the same id
is returned in error bodies and on the response header.

---

## 12. CI/CD

`.github/workflows/ci.yml` runs on pushes and pull requests:

1. `npm ci` (lockfile-exact),
2. `npm run typecheck`, `npm run lint`,
3. `npm run test --workspace client` (Vitest, 377 tests),
4. `npm run build` (server `tsc` + client Vite),
5. backend integration drivers against ephemeral MongoDB:
   `verify:health`, `verify:rbac`, `verify:analytics`.

No secrets, cloud credentials or paid services are required. Deployment is not
automated; wire your own release job (build → push images to ECR → update ECS
service) after review. Never deploy from a branch without the CI job passing.

---

## 13. Production readiness checklist

### Implemented and verified here

- TypeScript, ESLint, 377 frontend tests and production builds (see §Final report).
- Auth: bcrypt cost 12, JWT access/refresh rotation with reuse detection, HttpOnly
  cookies, logout invalidation, 401/403/404 concealment.
- Tenant isolation across customers, tickets, conversations, messages, KB,
  documents, RAG, notifications, analytics, escalations, search (verification
  drivers + live browser checks).
- RBAC registry with per-route `requirePermission` gates and audited denials.
- Helmet headers, strict CORS allow-list, global + per-route rate limits, 1 MB
  JSON body limit, Zod validation (`.strict()`), centralized opaque error handler.
- File upload: size/extension/MIME/content checks, tenant-scoped download,
  confirmed deletion. Customer ticket attachments reuse the same collection and
  `StorageService`: staged upload → owner/tenant/TTL-scoped claim → streamed,
  re-authorized download, with internal-note confidentiality covered by
  `verify:ticket-attachments` (87 checks).
- Structured pino logs with redaction of auth headers, cookies, passwords, tokens.
- Health/readiness endpoints incl. active database ping (verified).
- Index-provisioning script for production (`npm run db:indexes`).
- Production environment fail-fast guards incl. CORS/CLIENT_URL validation (verified).
- Multi-stage non-root Dockerfiles and nginx config (reviewed, not built here).
- CI pipeline (authored; not yet executed on GitHub runners from this environment).

### Configuration required (external)

- MongoDB Atlas cluster + connection string; run `db:indexes`; enable backups.
- Secrets Manager entries for JWT secrets, Mongo URI, OpenAI key, SMTP credentials.
- S3 bucket (private, SSE-KMS) + IAM credentials/task role; verify upload/download/delete.
- SMTP or SES credentials + verified sender domain; verify one real email.
- OpenAI (or compatible) API key; verify embeddings, Atlas vector index and one
  grounded agent answer end-to-end.
- Atlas Search vector index on `rag_chunks` matching `RAG_EMBEDDING_DIMENSIONS`.
- DNS, ACM certificate, ALB listener rules, ECS service and autoscaling.
- Scheduled invocation of `sweepEmailDeliveries()` (not automatic).

### Not implemented

- Redis/BullMQ queues, workers and schedulers (documented design only).
- A real-time transport for notifications or conversations (Socket.IO and
  polling both absent; the inbox/customer feeds are REST + explicit refresh).
- Settings, standalone analytics and escalations pages in the SPA.
- Customer-initiated password change / email change inside the portal (only
  forgot-password reset exists), customer self-service ticket closure.
- Automated AWS deployment (Terraform/CDK), E2E browser suite, load tests.
- Task-role-based S3 credentials (driver reads explicit env keys today).

### Blocked by external dependencies (this environment)

- Real S3, SMTP/SES and OpenAI calls were never executed here.
- The AI playground reports `RAG_VECTOR_SEARCH_NOT_CONFIGURED`; no successful
  grounded answer has been observed in this repository's environment.

---

## 14. Honest status of the remaining production work (Prompt 30 audit)

Each item below was inspected in the source and, where possible, executed. The
classification is deliberately conservative: "verified" means a real request
against a real service, not a unit test with a mock.

| # | Item | Status | Evidence / what is missing |
| --- | --- | --- | --- |
| 1 | MongoDB Atlas configuration and production index provisioning | **Implemented, not verified against Atlas** | `npm run db:indexes` is idempotent and covers 21 collections; it ran here against the in-memory/standalone MongoDB used by the drivers, never against an Atlas cluster. Atlas also needs the vector-search index (§6). |
| 2 | Real SMTP/SES email delivery | **Implemented, not verified** | Both adapters exist behind one interface with a `log` outbox for development; every customer-auth and notification test uses `EMAIL_PROVIDER=log`. No message has been accepted by a real provider from this repository. |
| 3 | Email bounce handling and provider webhooks | **Not implemented** | There is no webhook route, no SNS/SES event ingestion and no suppression list. `SENT` means the provider accepted the message; delivery/bounce/complaint states are persisted fields with no external source. |
| 4 | S3 storage integration and real bucket | **Implemented, not verified** | `S3StorageService` is wired through `StorageService` with SSE-KMS, private keys and presigned/streamed downloads, and production boot refuses an incomplete S3 config. Ticket attachments were verified against the **local** driver only; no credentials or bucket were available here. |
| 5 | External scheduling for email-delivery retries | **Partially implemented** | Delivery rows persist attempts/next-attempt/terminal FAILED and `sweepEmailDeliveries()` advances them, but nothing calls it on a schedule (no worker, no cron, no scheduled task). |
| 6 | Cleanup scheduling for orphaned staged files | **Partially implemented** | Staged attachments expire after 24 h logically (claim queries reject them) and are purged by the existing storage sweeper; an external scheduler is still required to actually delete the bytes of never-claimed uploads. |
| 7 | Shared rate-limit storage for multi-instance deployments | **Partially implemented** | Global and per-route limits use the in-memory store, which is correct for one API task. Multiple ECS tasks would each hold their own counters, so an abuse limit is per-instance until a shared store is added. |
| 8 | Docker build and runtime verification | **Requires deployment configuration** | Multi-stage non-root Dockerfiles and the nginx config are reviewed but were never built or run here (Docker is unavailable in this environment). |
| 9 | AWS deployment | **Not implemented** | §9 is a reference architecture; there is no Terraform/CDK, no ECS service, no ALB/ACM/DNS and no CI deploy job. |
| 10 | Live AI/RAG with real provider and vector store | **Implemented, not verified** | Provider-agnostic adapters, chunking, embeddings and grounded answers exist; with no `OPENAI_API_KEY`/Atlas index the agent answers `503 RAG_VECTOR_SEARCH_NOT_CONFIGURED`. Only that path plus mock-provider behaviour is verified. |
| 11 | Production end-to-end security and load testing | **Partially implemented** | Tenant isolation, RBAC, attachment confidentiality and session revocation are covered by 20+ HTTP drivers and browser checks; there is no load test, no penetration test, and no scan against a deployed environment. |
| 12 | Real-time notification delivery | **Not implemented** | No Socket.IO server, no polling, no push. Customer and staff notification surfaces are REST reads with manual refresh (`features/inbox/realtime-status.ts` states this in the UI). |
| 13 | Missing notification events (assignment, status change, resolution) | **Not implemented** | Customer notifications cover public staff replies only; staff notifications cover new tickets, customer replies and escalations. Assignment/status/resolution do not notify anyone by design in this release. |

Two further limits worth stating plainly: Docker images were not built in this
environment, and multi-collection writes are compensating rather than
transactional (standalone MongoDB). Neither is a defect in the code; both are
deployment work.
