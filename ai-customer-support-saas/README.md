# AI Customer Support & Helpdesk SaaS

A multi-tenant, AI-powered customer support platform: workspaces with support
agents, customers, tickets, real-time conversations, a knowledge base, and an AI
agent that answers from the workspace's own documents — with human handoff when
the evidence is insufficient.

The implementation roadmap (29 stages: foundation → auth/tenancy → RBAC →
customers → tickets → conversations → real-time foundation (the transport is
not implemented — see *Known limitations*) → knowledge base → documents →
RAG → agent → escalations → notifications/email → search → analytics → the
frontend design system and screens → the customer portal and customer
authentication → customer email verification and password recovery → customer
notifications → customer ticket attachments) is complete, and Prompt 30 added
the final audit, polish and documentation pass described in
[`docs/production-readiness.md` §14](docs/production-readiness.md). This README
describes the final state; operations and deployment live in
[`docs/production-readiness.md`](docs/production-readiness.md).

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, TypeScript, Vite 7, React Router 7, Tailwind CSS 4, Framer Motion, Zustand, Vitest + Testing Library |
| Backend | Node.js 22, Express 5, TypeScript (strict), Zod validation, pino logging |
| Database | MongoDB 7 via Mongoose 8 (Atlas or self-hosted) |
| Auth | JWT access tokens + rotating HttpOnly refresh-token cookies, verify/reset tokens |
| Files | `StorageService` with local-disk (dev) and S3 (prod) drivers |
| AI | Provider-agnostic chat/embedding interfaces (OpenAI-compatible adapters, deterministic mock for tests) |
| Vector search | MongoDB Atlas Vector Search (`atlas`) or in-memory (tests/dev only) |
| Real-time | Socket.IO on the same HTTP listener, workspace rooms |
| DevOps | Docker multi-stage builds, Docker Compose for MongoDB, GitHub Actions CI, pino JSON logs |

The frontend uses typed service modules plus custom hooks (with request
sequence guards and `AbortController`) rather than React Query; this is the
project's established convention.

## Feature overview

- **Authentication & tenancy** — register/login, email verification, password
  reset, refresh-token rotation with reuse detection, workspace creation,
  membership invitations, workspace switching.
- **RBAC** — owner / admin / agent / viewer registry enforced by
  `requirePermission` middleware, with an audited denial trail and a client
  mirror used only to hide/disable UI.
- **Support desk** — customers, tickets (numbering, priorities, assignment,
  statuses, archive), conversations and public/internal messages, real-time
  delivery, workspace search.
- **Knowledge base** — categories, articles with revisions, publish/archive,
  public read-only article surface, document upload with text extraction
  (PDF/DOCX/TXT/Markdown/CSV/JSON).
- **AI** — chunking and embeddings, retrieval over workspace knowledge, grounded
  answers with citations, abstention on insufficient evidence, and escalation to
  humans (manual + AI-triggered rules).
- **Notifications & email** — a two-audience notification inbox (staff and
  customers in one collection, discriminated by recipient type), unread counts,
  read/read-all, per-user channel preferences, email delivery rows with bounded
  retries, a dev `log` outbox and SMTP/SES adapters. Internal notes never notify
  or email customers.
- **Ticket attachments** — customers attach PDF, PNG, JPEG, TXT, CSV or DOCX files when
  opening a request or replying, in a staged-upload flow (own-staged-only, 24 h expiry,
  claimed exactly once, tenant- and owner-scoped) with content-sniffed validation,
  streamed downloads and internal-note confidentiality; staff read the same files per
  ticket and inside conversations, and attachments never appear as knowledge documents.
- **Customer portal** — a second, independent identity (own JWT audience, cookie and
  routes): registration with email verification, sign-in gated on verification,
  password recovery that revokes every customer session, a portal showing only the
  customer's own requests and public replies, and a notification inbox with
  preferences for public-reply notifications (in-app + email).
- **Analytics** — workspace-scoped overview, ticket trends, resolution/first-reply
  durations, AI outcomes and a bounded CSV export (owner/admin).
- **Frontend** — dashboard, customers, tickets, real-time inbox, knowledge base
  and AI management screens, light/dark themes, reduced-motion support,
  route-level code splitting.

## Repository structure

```
ai-customer-support-saas/
├── client/                 # React SPA (features/, pages/, components/, services/)
├── server/                 # Express API (modules/, core/, database/, routes/)
│   └── src/jobs/           # Background-job plan (not implemented — see README there)
├── docker/                 # server + client Dockerfiles, nginx config
├── docs/                   # architecture, data model, frontend, production readiness
├── scripts/                # dev database/seed, index provisioning, verification drivers
├── .github/workflows/ci.yml
└── docker-compose.yml      # local MongoDB (Redis only when a queue exists)
```

## Prerequisites

- Node.js ≥ 22 (`.nvmrc`)
- MongoDB 7 — Docker Compose, a local install, or the in-memory fallback
- Docker only if you want container builds

## Getting started

```bash
npm ci

# Environment (never commit real .env files)
cp .env.example server/.env
cp .env.example client/.env      # optional; defaults work in dev

# Database — either:
npm run db:up                    # MongoDB 7 via Docker Compose
# or, without Docker:
npm run db:memory                # ephemeral MongoDB on 127.0.0.1:27777

# Optional realistic dev data (localhost only; see safety note below)
MONGODB_URI=mongodb://127.0.0.1:27777/ai_support_saas npm run seed:dev

npm run dev                      # API :8000 + SPA :5173
```

Open `http://localhost:5173/` — the entry page offers staff sign-in and the
customer portal. Customers reach their company portal at
`/customer/<workspace-slug>/login` (seeded workspaces include `acme-support`);
the entry page's "Company workspace" field resolves the same route.

Dev logins (throwaway password `dev-password-123`): `ada@acme.test` (owner),
`grant@acme.test` (admin), `abe@acme.test` (agent) in *Acme Support*, and
`nia@globex.test` (owner) in *Globex Helpdesk*.

**Seed safety:** `npm run seed:dev` refuses to run unless the target host is
localhost **and** `NODE_ENV` is not `production`. Every account it writes uses a
publicly known password. It is never a production or staging tool.

Health endpoints: `GET /health` (liveness) and `GET /health/ready` (readiness,
503 when the database cannot be reached; performs an active ping).

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | API + SPA concurrently |
| `npm run dev:server` / `npm run dev:client` | One app each |
| `npm run build` | Server `tsc` + client Vite production build |
| `npm run typecheck` / `npm run lint` | Strict TS and ESLint (zero warnings) across both workspaces |
| `npm test` | Frontend unit/component tests (Vitest) |
| `npm run verify` | typecheck + lint + build |
| `npm run db:up` / `npm run db:down` / `npm run db:memory` | Local MongoDB options |
| `npm run db:indexes` | Idempotent index provisioning (required in production, where `autoIndex` is off) |
| `npm run verify:health` | Liveness/readiness/error-contract checks against the real app |
| `npm run verify:<module>` | Integration driver per module (auth, rbac, customers, tickets, conversations, kb, files, rag, agent, escalations, notifications, search, analytics, seed, models, workspaces, validation) |
| `npm run verify:customer-portal` | Customer portal identity/authorization driver (verification-first flow) |
| `npm run verify:customer-email-auth` | Customer email verification, login gate, password recovery, session revocation and email-honesty driver |
| `npm run verify:customer-notifications` | Customer/staff notification driver: fan-out, isolation, internal-note confidentiality, preferences, email + retries (91 checks) |
| `npm run verify:ticket-attachments` | Customer ticket attachment driver: staged upload, sniffed validation, ownership/tenant/RBAC boundaries, internal-note confidentiality, compensation, headers, staff surfaces (87 checks) |
| `npm run verify:seed` | Runs the seed against an isolated in-memory database |

Each `verify:*` driver boots the real Express app against an ephemeral
MongoDB (`mongodb-memory-server`), exercises real HTTP, and exits non-zero on
failure. No production database or external credential is used.

## Frontend routes

Staff: `/login`, `/reset-password`, `/workspaces/select`, `/dashboard`,
`/customers`, `/customers/:id`, `/tickets`, `/tickets/:id`, `/inbox`,
`/knowledge-base`, `/ai`.

Customer portal (slug-addressed, no staff navigation):
`/customer/:workspaceSlug/login`, `/register`, `/verify-email`, `/forgot-password`,
`/reset-password`, `/dashboard`, `/tickets`, `/tickets/:ticketId`, `/notifications`,
`/profile`.

Settings, a standalone analytics page and an escalations page are **not**
implemented; those capabilities exist as authenticated API surfaces.

## Security posture

- Secrets only via environment variables, validated at boot with production
  fail-fast guards (JWT secrets, real email provider, S3 config, no mock
  embeddings/in-memory vector search, no localhost CORS or http `CLIENT_URL`).
- Helmet security headers (CSP in production), strict CORS allow-list, global and
  per-route rate limiting, 1 MB JSON body limit.
- Centralized error pipeline: opaque 500s in production, field-level 422 details,
  request ids on every response and log line; logs redact auth headers, cookies,
  passwords, tokens and secrets.
- Workspace isolation enforced server-side on every query; foreign resources are
  concealed with 404 rather than 403 where membership is absent.
- Uploads validated by size, extension, MIME and content; downloads only through
  authenticated workspace-scoped routes.

## Known limitations

- Object storage (S3), SMTP/SES email and OpenAI/Atlas Vector Search are
  implemented but **not verified with real credentials** in this repository.
  The AI playground reports `RAG_VECTOR_SEARCH_NOT_CONFIGURED` without a vector
  store.
- No Redis/BullMQ queue or worker: document processing is in-process, email
  retries require an externally scheduled `sweepEmailDeliveries()`.
- Ticket attachments are verified against the **local** storage adapter only. The S3
  adapter keeps working through the same `StorageService` seam but has not been run
  against a real bucket (no credentials here); see `docs/customer-portal.md` §15 for the
  exact configuration still required. Staged uploads that are never attached are
  rejected by the claim queries immediately and are only physically purged by the
  existing sweeper, so an external scheduler is still needed for byte cleanup.
- Customer notifications cover public staff replies only (no status-change or
  resolution notices) and are REST + refresh, not real-time. Provider bounce /
  delivery webhooks are not implemented, so `SENT` means provider acceptance, not
  inbox delivery.
- Customer email verification and password recovery are implemented and tested
  against the development `log` mail adapter (see
  [`docs/customer-portal.md`](docs/customer-portal.md)). Real SMTP/SES delivery is
  **not verified** — no provider credentials or verified sender were available — so
  no behaviour depends on a real inbox.
- Docker images have not been built in this environment (Docker unavailable).
- Multi-collection operations are not transactional (standalone MongoDB
  development topology).

## Documentation

- [`docs/architecture.md`](docs/architecture.md) — system design, tenancy, RBAC, AI/RAG.
- [`docs/data-model.md`](docs/data-model.md) — collections, fields and indexes.
- [`docs/frontend.md`](docs/frontend.md) — design system, routing, motion, screens.
- [`docs/customer-portal.md`](docs/customer-portal.md) — customer identity, portal
  API, tokens/cookies, email verification and password recovery, delivery status,
  authorization boundaries and limitations.
- [`docs/production-readiness.md`](docs/production-readiness.md) — environment
  variables, database/index operations, storage/email/AI configuration, AWS
  architecture, monitoring, backups and the readiness checklist.
