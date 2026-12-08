# Customer Portal & Customer Authentication

Prompts 26–28 add a **second, independent identity system** to the application:
people who receive support from a workspace can register, verify their email,
sign in, recover their password and use a customer portal that shows only their
own requests. Workspace authentication (owners, admins, agents) is unchanged and
neither system can satisfy the other's guards.

```
workspace staff ── /api/v1/auth/* + /api/v1/workspaces/:id/...
                   cookie `refresh_token`     · JWT aud `access`      · User + WorkspaceMember

customer        ── /api/v1/customer-portal/:workspaceSlug/* + /auth/*
                   cookie `customer_refresh_token` · JWT aud `customer-portal` · Customer
                   UI: /customer/:workspaceSlug/{login,register,verify-email,
                                                forgot-password,reset-password,
                                                dashboard,tickets,notifications,profile}
```

## 1. Identity model

A customer identity lives on the **existing `Customer` document** rather than in a
duplicate profile collection, because tickets, conversations and messages already
reference `Customer._id` and that history must survive the customer signing up.

| Field | Notes |
| --- | --- |
| `passwordHash` | bcrypt, `select: false` — never leaves the repository layer |
| `emailVerified` | `false` on registration/claim; `true` only after the emailed link is consumed. **Login is refused until then.** |
| `credentialVersion` | Monotonic counter embedded in portal access tokens (`cv` claim); bumped by a password reset so every previously issued access token is rejected immediately |
| `lastLoginAt` | set on successful login only (registration no longer counts as a login) |
| `status` | `active` / `blocked`; blocked customers are refused at login and on every request |
| `workspaceId` | server-owned; the portal never accepts a workspace id from a client |

Customer email uniqueness is **per workspace** (`{ workspaceId, email }`), which is
what the existing model already enforced. The same human can therefore have a
separate account in two workspaces, with separate history, and cannot see across
tenants.

### Claiming a staff-managed record

Support teams can create customers before those customers ever sign in. On
registration the server looks up the email **inside the resolved workspace**:

- record exists, no credential → it is **claimed**: name kept, `passwordHash` set,
  history (tickets/conversations) preserved, the record starts **unverified**, and
  the response is `201` with no session;
- record exists, already has a credential → `409` (generic "an account already
  exists" message), never a silent overwrite;
- no record → a new customer is created in that workspace.

This avoids duplicate customer rows while never letting a stranger take over a
credentialed account.

## 2. Workspace association

The tenant is selected by the **workspace slug in the URL path**, which the server
resolves against `Workspace` (archived workspaces are treated as not found, `404`).

- Every credential and recovery endpoint is addressed as
  `/api/v1/customer-portal/:workspaceSlug/auth/*`.
- `GET /api/v1/customer-portal/:workspaceSlug` is public and returns only
  `{ name, slug }` so the login screen can say which team it belongs to.
- The customer's **stored** `workspaceId` must equal the slug's workspace on every
  authenticated request (`requireCustomerAuth`); a token minted for workspace A is
  rejected with `401` under workspace B's slug.
- One-time tokens carry `workspaceId` and every lookup includes it, so a
  verification or reset link minted in workspace A is **invalid** under workspace
  B's slug (never merely "forbidden").
- No endpoint accepts a `workspaceId`, `customerId`, `role`, `status` or token
  hash from the client; extra keys are rejected by `.strict()` Zod schemas (`422`).

## 3. Tokens, cookies and CSRF

| | Staff | Customer |
| --- | --- | --- |
| Access token | JWT, `aud: 'access'` | JWT, `aud: 'customer-portal'`, `type: 'customer_access'`, `cv` |
| Secret | `JWT_ACCESS_SECRET` | `CUSTOMER_JWT_ACCESS_SECRET` or derived `customer-portal:<JWT_ACCESS_SECRET>` |
| Refresh token | `refresh_tokens` collection | `customer_sessions` collection |
| Refresh cookie | `refresh_token`, path `/api/v1/auth` | `customer_refresh_token`, path `/api/v1/customer-portal` |
| Cookie flags | `HttpOnly`, `SameSite=Strict`, `Secure` in production | identical |
| Rotation | rotate on every use + reuse detection | identical (reuse revokes the family) |
| Body token | access token only | access token only — refresh token is cookie-only |

Properties that matter:

- `verifyAccessToken` and `verifyCustomerAccessToken` use different secrets **and**
  different audiences, and each checks its own `type` claim (`cv` is required on
  customer tokens). A customer token on a staff route is `401`, and a staff token
  on a portal route is `401` (covered by both customer drivers).
- Refresh tokens are stored only as SHA-256 hashes, with a session family id; a
  replayed token revokes the family. A refresh is additionally refused when the
  account is unverified, blocked or its `credentialVersion` changed.
- The portal cookie is scoped to `/api/v1/customer-portal`, so the browser does not
  send it to workspace APIs and vice versa.
- **CSRF**: like the workspace session, the refresh cookie is `SameSite=Strict`, and
  the access token lives only in page memory (never `localStorage`), so state-changing
  requests require a token the browser will not attach cross-site. The portal adds no
  new cross-site cookie surface.
- Sensitive endpoints (register, login, refresh, verify, resend, forgot, reset) use
  the existing `sensitiveRouteLimiter` (20 requests / 15 min per IP) plus a
  **per-account email cooldown** (`CUSTOMER_AUTH_EMAIL_COOLDOWN_SECONDS`, default
  60 s) on the two mail-triggering flows.

## 4. API surface

All paths are relative to `/api/v1/customer-portal/:workspaceSlug`.

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/` | public | workspace display identity `{ name, slug }` |
| `POST` | `/auth/register` | public | create/claim an **unverified** account, email a link; **no session** |
| `POST` | `/auth/verify-email` | public | consume a verification token → `emailVerified: true` |
| `POST` | `/auth/resend-verification` | public | replace the link and email it (generic `202`) |
| `POST` | `/auth/login` | public | credentials → profile + access token (cookie set) |
| `POST` | `/auth/forgot-password` | public | request a reset link (generic `202`) |
| `POST` | `/auth/reset-password` | public | consume a reset token, set the new password, revoke sessions |
| `POST` | `/auth/refresh` | refresh cookie | rotate session, new access token |
| `POST` | `/auth/logout` | cookie | revoke session, clear cookie |
| `GET` | `/auth/me` | customer | session probe (customer + workspace) |
| `PATCH` | `/auth/profile` | customer | update `name` / `phone` only |
| `GET` | `/dashboard` | customer | own counts + 5 recent tickets |
| `GET` | `/tickets` | customer | own tickets; `page`, `limit`, `status`, `search` |
| `POST` | `/tickets` | customer | create a request (`subject`, `description`, optional `attachments: [id]`) |
| `GET` | `/tickets/:id` | customer | one own ticket |
| `GET` | `/tickets/:id/messages` | customer | PUBLIC messages only, paginated |
| `POST` | `/tickets/:id/messages` | customer | reply; forced `PUBLIC`, sender = customer; optional `attachments: [id]` |
| `POST` | `/attachments` | customer | stage uploads (multipart field `files`, ≤5); returns safe metadata only |
| `GET` | `/attachments/:attachmentId/download` | customer | reauthorized streamed download (own ticket, PUBLIC content only) |
| `DELETE` | `/attachments/:attachmentId` | customer | discard a **staged** upload (409 once attached) |

Response envelopes use the existing `sendSuccess` shape (`{ success, data, meta }`).
Portal ticket/message payloads are the DTO itself (staff routes wrap in
`{ ticket }` / `{ message }`).

`POST /auth/register` answers `201 { customer, workspace, emailVerificationRequired: true,
verificationEmailAccepted }` — deliberately **without tokens**. `verificationEmailAccepted`
reports the provider's acceptance honestly; it is `false` when delivery failed.

The portal DTOs **omit** assignee, priority, tags, SLA/due dates, resolution notes,
archival state, internal notes, conversation ids, workspace ids and agent ids.
`createdById` is the customer's own id; the portal never exposes staff ids.

## 5. Email verification (Prompt 27)

```
register ── create/claim unverified ── issue token ── email link ── 201 (no session)
                                                    │
customer opens /customer/:slug/verify-email?token=…│
   └─ POST /auth/verify-email ─ consume atomically ─ emailVerified = true ─ 200
login ─ credentials ok ─ emailVerified? ── no → 403 EMAIL_VERIFICATION_REQUIRED (no session)
                                        └─ yes → session + access token
```

- **Token storage** (`customer_auth_tokens`): one row per
  `(workspaceId, customerId, purpose)`, SHA-256 hash only (`select: false`), explicit
  `expiresAt`, `consumedAt`, `revokedAt`, `lastIssuedAt`. The raw token exists only
  in the rendered email.
- **Single use + race safety**: consumption is one atomic
  `findOneAndUpdate` matching `tokenHash`, `purpose`, `workspaceId`,
  `consumedAt: null`, `revokedAt: null` and `expiresAt > now`. Two simultaneous
  requests cannot both succeed (asserted by the driver).
- **Expiry** is validated in the query; a TTL index (`expiresAt`, `expireAfterSeconds:
  0`) only performs housekeeping, so an expired-but-present row still fails.
- **Resend** replaces the previous link (same unique row), so the older email stops
  working immediately, and is throttled per account by the cooldown. The response is
  always the same generic `202`, no matter whether the email is unknown, verified,
  blocked or recently emailed.
- **Login enforcement**: correct credentials on an unverified account return
  `403 { code: 'EMAIL_VERIFICATION_REQUIRED' }` **before** any session or refresh
  token exists. `requireCustomerAuth` also refuses unverified customers, so a token
  from an old deployment cannot be used after the policy change.
- **Prompt 26 migration**: existing credentialed customers are `emailVerified:
  false`. They must NOT be auto-verified (that would make verification theatre);
  instead login tells them to verify and `resend-verification` issues a fresh link
  without registering again. In local development, the log provider's captured link
  (see §7) is the way to complete it.

## 6. Password recovery (Prompt 27)

```
POST /auth/forgot-password ─ resolve workspace from slug ─ find verified, credentialed,
                              active account ─ issue reset token ─ email link ─ 202 generic
customer opens /customer/:slug/reset-password?token=…
   └─ POST /auth/reset-password { token, password }
        consume atomically → validate policy → bcrypt hash → credentialVersion += 1
        → revoke ALL customer sessions → invalidate other reset links → 200
```

- Only a **verified** credentialed account receives a reset email; unverified
  accounts use verification instead, so a reset link can never double as a
  verification bypass. Every request answers the identical generic `202`.
- Reset tokens use the same hashed, single-use, workspace-scoped store with purpose
  `password_reset`; a new request replaces the previous outstanding link.
- **Session revocation** is complete:
  - refresh sessions are revoked in `customer_sessions` (the cookie stops working
    immediately);
  - `credentialVersion` is incremented in the same single-document write, so every
    **access token** issued before the reset is rejected by the middleware;
  - other outstanding reset tokens are invalidated;
  - workspace (staff) sessions and other customers' sessions are untouched
    (asserted by the driver).
- A best-effort "your password was changed" email is sent after a successful reset.
  It carries no link or token and never blocks the reset.
- Single use and concurrency are enforced by the same atomic consume; a replay is
  `400` with a generic message.

## 7. Email templates and delivery integration

There is **one** email system: the `EmailAdapter`/provider factory and the
`email_deliveries` ledger from Prompt 16 are reused (no second queue, no second
provider path).

- Three customer templates are rendered in
  `customer-portal/customer-auth.emails.ts`: verification, password reset and the
  optional password-changed confirmation. Each has a subject, workspace identity,
  the action link, expiry and "if you did not request this" guidance, plus a
  plain-text alternative. Every dynamic value is HTML-escaped and subjects are
  collapsed to one line.
- Links are built from the configured `CLIENT_URL` and the workspace slug; a
  request's `Host` header or a client-supplied redirect is never used.
- Delivery rows are written by `deliverCustomerAuthEmail` through the same
  repository primitives (`createEmailDeliveryIfAbsent`, `claimEmailDelivery`,
  `markEmailDeliverySent/Unsuccessful`) with `recipientType: 'CUSTOMER'`. One row
  per **issued link** (the event key includes the issuance timestamp), so repeated
  requests cannot silently suppress a needed email, and a retried request cannot
  duplicate one.
- The rendered body (which contains the one-time token) is **never persisted**:
  the ledger stores only a content-safe title/body, and therefore these sends are
  single-attempt. A failure is recorded `FAILED` with a stable error code and
  reported as `verificationEmailAccepted: false`; the customer requests a new link.
  Nothing claims "delivered" — `SENT` means the provider accepted the message.
- Notification mail is unaffected: `NON-CUSTOMER` rows keep their retry/backoff
  behaviour, and the sweep refuses to retry customer-auth rows (it cannot rebuild a
  token it never stored).

### Development mail capture

`EMAIL_PROVIDER=log` (the development default) accepts messages and writes
subject/recipient to the log — never the body. To open real links locally, set:

```bash
DEV_EMAIL_OUTBOX_DIR=./data/dev-outbox
```

Each accepted message (including customer account-service links) is appended as one
JSON line to `<dir>/outbox.jsonl`. This capture is development-only: the `log`
provider refuses to run in production, and the capture is ignored when
`NODE_ENV=production`.

### Real provider status

SMTP/SES adapters exist and are selected by configuration, but **no real
SMTP/SES delivery has been verified in this repository** (no credentials/verified
sender were available). Production requires `EMAIL_PROVIDER=smtp|ses`,
`EMAIL_FROM_ADDRESS`, `SMTP_*`, and a verified sending domain; delivery webhooks and
bounce handling do not exist yet.

## 8. Authorization boundaries

- **Ownership**: every ticket/message query includes `customerId: <token customer>`
  and `workspaceId`. A foreign ticket id is `404` — indistinguishable from a missing
  one, so ids cannot be probed.
- **Internal notes**: the customer message query passes `publicOnly: true`, so
  `visibility: 'INTERNAL'` documents never leave MongoDB. The client has no
  internal-note branch at all.
- **No lifecycle control**: no portal route changes status, assignment, priority,
  escalation or archival. Archived tickets read as `404`.
- **No workspace surfaces**: portal tokens are rejected (`401`) on analytics,
  escalations, AI agent, knowledge base, customers and ticket-status routes.
- **Account security is self-scoped**: verification/reset tokens are consumed by
  hash + workspace only; there is no route that accepts a customer id, so a
  customer cannot verify or reset another customer's account, and reset revokes
  only the authenticated account's sessions.
- **Notifications**: customer ids are never resolved as staff notification
  recipients (`notification.mapping.ts`), so a portal reply cannot address a
  workspace user record.

Ticket creation from the portal sets `createdByType: 'CUSTOMER'` with
`createdById = customer id`. The field defaults to `'USER'` so all existing tickets
and staff flows are unchanged; the staff ticket DTO includes it, and the staff
ticket detail labels these as "Customer (self-service portal)".

## 9. Frontend

- Routes (all lazy chunks): `/customer/:workspaceSlug/login`, `/register`,
  `/verify-email`, `/forgot-password`, `/reset-password`, `/dashboard`, `/tickets`,
  `/tickets/:ticketId`, `/profile`. `/customer/:workspaceSlug` redirects to its
  dashboard.
- `RequireCustomerAuth` resolves the customer session (cookie → access token →
  `/auth/me`), shows explicit loading/error states, redirects anonymous visitors to
  **that portal's** login and remembers the target. It never consults the workspace
  session. The account-security screens are public by necessity (they arrive from an
  email and have no session).
- `customer-http-client.service.ts` owns the customer access token in memory and the
  customer refresh flow (single-flight, one retry, then session end). It never calls
  the staff refresh route. `customer-session.store.ts` is separate from
  `features/auth/auth.store.ts`.
- **Registration** ends on a verification-required screen: check-your-email copy,
  an honest "could not be sent" variant when the provider refused, a resend action
  and a link back to sign-in. It never starts a session or navigates to the
  dashboard.
- **Login** distinguishes `401` (generic bad credentials) from
  `403 EMAIL_VERIFICATION_REQUIRED` (verification notice + resend, still no session)
  and links "Forgot password?".
- **Verification** page submits the URL token exactly once, shows loading, success
  or invalid/expired states, and never persists the token.
- **Forgot password** shows the server's generic wording (never "we sent it to your
  address"), with a rate-limit message and no account-existence hints.
- **Reset password** validates the new password + confirmation client-side, handles
  expired/invalid links with a "request a new link" action, and returns to sign-in
  with a success notice on completion.
- The portal layout is deliberately different from the staff `AppLayout`: horizontal
  section tabs, no sidebar, no admin navigation, no notification centre.
- Portal pages render Framer Motion through the existing `PageTransition` /
  `messageVariants` and honour `prefers-reduced-motion`; all portal code lives in
  lazy route chunks, so none of it (or Framer Motion) is added to the entry bundle.

## 10. Notifications (Prompt 28)

The portal has a real notification inbox for **public staff replies** and two
channel switches. It reuses the existing notification collection, email delivery
ledger and provider adapter — there is no second notification or email system.

### What triggers what

| Event | Staff audience | Customer audience |
| --- | --- | --- |
| Customer opens a ticket | Staff with `ticket.assign` (owner/admin), or the assignee | none (their own action) |
| Customer public reply | Assigned agent; if unassigned, staff with `conversation.reply` | none (their own reply) |
| Agent public reply | Existing staff audience (assignee + staff creator) | the ticket's customer (`customer.public_reply`) |
| Internal note | none (Prompt 16 policy) | **never** — no in-app row, no email, no preview |

A customer notification carries the ticket number + subject in its title and
`<agent display name>: <PUBLIC reply preview>` (≤500 chars, preview ≤200) in its
body, and points at `entityType: 'ticket'` / the ticket id. The email is rendered
from the delivery ledger (`title`, `body`, `linkPath`) and contains the
workspace name, ticket reference + subject, the agent name and preview, a
`View your ticket` CTA (`CLIENT_URL/customer/<slug>/tickets/<id>`) and a
plain-text alternative. Every dynamic value is HTML-escaped.

### Content law (internal notes)

The dispatcher re-reads the PERSISTED message and requires its stored
`visibility === 'PUBLIC'` before composing any preview, so a buggy or forged
PUBLIC event for an internal note still produces nothing. Internal note text
never enters a notification row, a delivery ledger row, an email body or the
portal thread (the driver asserts all four).

### Preferences

`GET/PATCH /notifications/preferences` returns `{ inAppEnabled, emailEnabled }`
(defaults `true`, stored inside the customer document). `inAppEnabled` controls
portal inbox rows for public staff replies; `emailEnabled` controls the reply
email. **Account-security email is never gated**: with both switches off, a
password reset still sends (asserted in `verify:customer-notifications`).

### API (all self-scoped by the portal token)

```
GET    /:workspaceSlug/notifications                  page, limit (≤50), newest first, + unreadCount
GET    /:workspaceSlug/notifications/unread-count
GET    /:workspaceSlug/notifications/preferences
PATCH  /:workspaceSlug/notifications/preferences      { inAppEnabled?, emailEnabled? } (≥1, strict)
POST   /:workspaceSlug/notifications/read-all
POST   /:workspaceSlug/notifications/:notificationId/read
```

A foreign customer's notification id and an unknown id both answer `404`. The
staff token is rejected with `401`, and a customer token is rejected by the
staff notification routes with `401`. There is no route that accepts a customer
or workspace id, so cross-customer/cross-tenant access is unrepresentable.

### Delivery honesty

The email is attempted inline through the existing ledger (bounded retries, same
backoff). A provider failure leaves the message and the in-app notification
intact and records `RETRY_PENDING` with a stable error code; progress requires
the documented `sweepEmailDeliveries()` entry point (no queue/worker). `SENT`
means provider acceptance, not inbox delivery; bounce handling is not
implemented by the provider seam.

### Frontend

A `Notifications` tab with a server-backed unread badge, the inbox page
(`/notifications`) with unread styling, per-item and bulk mark-as-read, `View
request` links, loading/empty/error states, and the two preference switches with
their security-email exemption stated in copy.

## 11. Local development and testing

```bash
# backend (needs MONGODB_URI; see server/.env / npm run db:memory)
PORT=8000 npm run dev:server           # http://localhost:8000

# optional: capture account-service emails as JSON lines
DEV_EMAIL_OUTBOX_DIR=./data/dev-outbox PORT=8000 npm run dev:server

# frontend
npm run dev:client                     # http://localhost:5173 (Vite picks the next free port)
```

Open `http://localhost:5173/customer/<workspace-slug>/login` (seeded workspaces use
`acme-support`, `globex-helpdesk`). Registering a new email creates a portal account
in that workspace; registering an email that already exists as a staff-managed
customer claims that record and its ticket history. Then read the verification link
from `data/dev-outbox/outbox.jsonl` and open it.

Automated checks:

```bash
npm run typecheck && npm run lint
npm run test --workspace client
npm run build
npm run verify:customer-portal          # Prompt 26 surface, verification-first
npm run verify:customer-email-auth      # Prompt 27 account security
```

`verify:customer-portal` (port 4022) asserts identity/login/session/ticket/message
behaviour, token separation, tenant isolation, refresh rotation, blocked accounts,
storage invariants and staff regressions. Registration assertions now reflect the
verification-first contract: unverified, no session, then verify → login.

`verify:customer-email-auth` (port 4023, 63 checks) covers registration/delivery/
token-storage invariants, the unverified login gate, verification (valid, invalid,
malformed, expired, replayed, cross-workspace, concurrent), resend replacement and
generic responses, forgot-password genericity and eligibility, reset success/old-
password rejection/single use/concurrency/expiry/cross-workspace, full session and
access-token revocation, unaffected other customers/staff, delivery-failure honesty,
rate limiting and audit content.

Frontend tests live next to the code:

- `features/customer-portal/validation.test.ts` — form rules incl. reset confirmation;
- `services/customer-http-client.service.test.ts` — token isolation and refresh;
- `app/guards/require-customer-auth.test.tsx` — loading/anonymous/error paths;
- `pages/customer/customer-login.page.test.tsx` — generic 401, verification-required,
  forgot link, success, unknown portal;
- `pages/customer/customer-register.page.test.tsx` — verification-required screen,
  honest delivery failure, single resend;
- `pages/customer/customer-verify-email.page.test.tsx` — success, altered token,
  rejected token;
- `pages/customer/customer-forgot-password.page.test.tsx` — validation, generic
  response, rate limit;
- `pages/customer/customer-reset-password.page.test.tsx` — invalid link, password
  rules, mismatch, success redirect, server rejection;
- `pages/customer/customer-ticket-detail.page.test.tsx` — thread, replies, 404.

## 12. Configuration

| Variable | Purpose |
| --- | --- |
| `CLIENT_URL` | SPA origin; all email links are built from it (production must be `https`) |
| `AUTH_VERIFY_EMAIL_TTL` | verification link lifetime (default `24h`) — shared with workspace auth |
| `AUTH_PASSWORD_RESET_TTL` | reset link lifetime (default `1h`) — shared with workspace auth |
| `CUSTOMER_AUTH_EMAIL_COOLDOWN_SECONDS` | per-account minimum between two account-service emails (default `60`, `0` disables) |
| `CUSTOMER_JWT_ACCESS_SECRET` | optional independent portal signing key (derived from `JWT_ACCESS_SECRET` when unset) |
| `DEV_EMAIL_OUTBOX_DIR` | development-only JSON-lines mail capture; ignored in production |
| `EMAIL_PROVIDER`, `EMAIL_FROM_ADDRESS`, `SMTP_*` | shared provider configuration (see §7) |

## 13. Status

| Capability | Status |
| --- | --- |
| Customer registration, verification, login gate, resend | **Implemented**; tested with the local `log` adapter (`verify:customer-email-auth`, 63/63) |
| Customer forgot/reset password, session + access-token revocation | **Implemented**; tested with the local adapter |
| Templates, link generation, ledger rows, failure honesty | **Implemented**; rendering/lifecycle asserted by the driver |
| Real SMTP/SES delivery | **Not verified** — requires provider credentials, a verified sender domain and an inbox check |
| Customer notification inbox, preferences, reply email | **Implemented**; `verify:customer-notifications` (91/91) with the local adapter |
| Customer ticket attachments (upload, view, download, discard) | **Implemented**; `verify:ticket-attachments` (87/87) against the local storage adapter |
| S3 storage for attachments | **Not verified** — no credentials/bucket; the same `StorageService` seam is used (see §15) |
| Async email queue/worker | **Not implemented** (no Redis/BullMQ); customer account emails are single-attempt by design, notification mail retries only via `sweepEmailDeliveries()` |
| Cross-surface audit (Prompt 30) | **Verified against the running stack**: portal workflows, staff workflow, notification fan-out, internal-note confidentiality, cross-customer/tenant 404s, unauthenticated 401s, cross-audience 401s and password-reset session revocation (26/27 probe checks, the single miss being a probe field-mapping bug that was corrected and re-checked). See `docs/frontend.md` §23. |

## 14. Known limitations

- Customers cannot reopen, close or cancel their own requests; the team manages the
  lifecycle.
- Notifications cover public staff replies only: status changes, resolution and
  assignments do not notify customers, and there is no real-time push (the feed is
  REST + refresh). Real SMTP/SES delivery of the reply email is unverified.
- Password-change confirmation is best effort; a failure is recorded on the ledger
  and does not affect the reset.
- Email verification / reset links cannot be revoked by an admin through a UI;
  issuing a new link supersedes the old one.
- Rate limiting uses the in-memory store, so multi-instance deployments need a
  shared store (see `docs/production-readiness.md`).
- A staff-side customer search/impersonation of portal sessions does not exist; staff
  see customer-created tickets in the normal ticket list with the creator marked as a
  customer.

## 15. Ticket attachments (Prompt 29)

Customers attach files when opening a request and when replying. The feature extends the
Prompt 12 file infrastructure — same `file_assets` collection, same `StorageService`
seam, same `document.*` validation and download headers — and adds **no** second upload
service, model or storage adapter.

### Flow (staged upload → association)

```
POST /attachments (multipart `files`, ≤5)      → staged rows (ticketId/messageId null,
                                                 uploadedByType CUSTOMER, created COMPLETED/SKIPPED)
POST /tickets            { attachments: [id] } → create ticket → claim rows (one scoped updateMany)
POST /tickets/:id/messages { attachments: [id] } → claim rows → create message → stamp messageId
GET  /attachments/:id/download                 → reauthorize → stream bytes
DELETE /attachments/:id                        → staged only (409 once attached)
```

Why staged uploads: the existing library already uploads bytes first and stores metadata
afterwards, the portal client needs a bounded multipart request separate from JSON ticket
payloads, and it keeps ticket/reply creation fast and retryable. The ticket and message
bodies carry **ids only** — a client can never inject a filename, MIME type, size or
storage key.

### Staged-upload rules

- A staged row is owned by `(workspaceId, uploadedByType: CUSTOMER, uploadedById: customer)`
  and is inert: it is not listable, not downloadable and not claimable by anyone else.
- Staged rows expire **24 h** after upload (`ATTACHMENT_STAGED_TTL_MS`). The claim filter
  includes `createdAt >= now - TTL`, so an expired upload is refused with a validation
  error and the customer is told to upload again.
- Claiming is one `updateMany` scoped by `_id in ids`, `workspaceId`, `ticketId: null`,
  the owner triple and the TTL window, so it is idempotent-safe: a duplicate submission or
  a lost race modifies fewer rows than requested and the request fails cleanly instead of
  double-attaching.
- No MongoDB transactions are used. Compensation is explicit and idempotent:
  ticket creation failure purges the claimed files (byte + metadata) and archives the
  ticket; message creation failure releases the claims back to staged so the customer can
  retry; the `messageId` stamp is best-effort (a failure logs a warning and leaves the
  files attached to the ticket, never unreachable).

### Validation policy (customer-specific, narrower than the library)

| Rule | Value |
| --- | --- |
| Allowed types | PDF, PNG, JPEG, TXT, CSV, DOCX (`CUSTOMER_ATTACHMENT_MEDIA_TYPES`) |
| Content detection | magic bytes on the stored buffer; the browser `Content-Type` is never trusted |
| Extension | checked independently and must agree with the detected type |
| Filenames | sanitized (path separators, control chars, double extensions); the stored key is server-generated |
| Size | `FILE_UPLOAD_MAX_BYTES` (default 10 MB) per file |
| Count | ≤5 attachments per ticket/reply, ≤5 files per multipart request |
| Rejected | executables, scripts, HTML, SVG, archives, empty files, mismatched type/extension, binary payloads posing as `.txt`, malformed multipart |
| Errors | `415` unsupported type, `422` capacity/ownership, `400` malformed body — messages never echo server paths |

Limits are defined once in `server/src/modules/documents/document.types.ts` and mirrored
for UI copy in `client/src/features/customer-portal/types.ts`; the server is authoritative.

### Authorization

| Actor | Allowed |
| --- | --- |
| Customer | list/download attachments of **own** tickets; download a message attachment only when the stored message `visibility === 'PUBLIC'`; discard own **staged** uploads |
| Customer (denied) | other customers' attachments (404, indistinguishable from “missing”), other workspaces (404), internal-note or staff-only files (404), claiming someone else's staged upload (422), guessing ids (404) |
| Staff | list/download the attachments of a ticket in **their** workspace (`GET /workspaces/:id/tickets/:ticketId/attachments`, `GET /workspaces/:id/attachments/:attachmentId/download`), gated by the existing `document.view` permission |
| Staff (denied) | another workspace's attachments (404 via tenant filter) |

Every download re-reads the row and re-checks ownership, tenancy and (for customers) the
message visibility at request time — the frontend never decides access. Bytes are streamed
by the backend with `Content-Disposition: attachment` and `X-Content-Type-Options:
nosniff`; there are no public or signed URLs, and storage keys never leave the server.

### Lifecycle and cleanup

- Staged → attached is a claim; attached files are never deleted by the customer path
  (409) and are only removed by confirmed document deletion or workspace teardown.
- Failed ticket/message creation compensates as described above; every purge is
  idempotent and checks the row is still unattached before deleting bytes.
- A staged row that is never claimed stays inert and unreachable. Its **bytes** are only
  reclaimed by a periodic purge (the existing sweeper); there is no new background worker
  and no in-process timer, so production needs the documented external scheduler.

### Staff surfaces

- Ticket attachments appear as a “Files submitted with TKT-######” strip in the inbox
  conversation panel and per message inside the thread; both stream through the staff
  attachment endpoint.
- Attachments are **not** knowledge documents: the library lists only `ticketId: null`
  rows, and document get/download/reprocess/delete resolve only library documents, so
  attachment bytes are never extracted, indexed or served through the document API.

### Storage status

Verified end-to-end against the **local** adapter (files written under `STORAGE_DATA_DIR`,
outside any static-served directory, and unreachable by URL). S3 is **not verified**: no
credentials or bucket were available. The adapter is unchanged and remains compatible —
a real deployment needs `STORAGE_PROVIDER=s3`, `AWS_REGION`, `AWS_S3_BUCKET`,
`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` (or an instance role) and a **private** bucket
with `s3:PutObject`, `s3:GetObject` and `s3:DeleteObject` on the prefix. Attachments then
flow through the same streaming download path; no public bucket or signed URL is required.

### Tests

- `scripts/verify-ticket-attachments.ts` (`npm run verify:ticket-attachments`) — 87
  checks: upload success/validation matrix, staged ownership, claim idempotency,
  compensation, cross-customer/cross-workspace isolation, internal-note confidentiality,
  RBAC, response headers, static-path probing, library isolation and staff regressions.
- Client: `attachment-picker.test.tsx`, `attachment-list.test.tsx`,
  `message-list.test.tsx`, `customer-ticket-detail.page.test.tsx`.
