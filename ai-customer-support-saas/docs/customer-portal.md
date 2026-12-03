# Customer Portal & Customer Authentication

Prompt 26 adds a **second, independent identity system** to the application: people
who receive support from a workspace can register, sign in and use a customer
portal that shows only their own requests. Workspace authentication (owners,
admins, agents) is unchanged and neither system can satisfy the other's
guards.

```
workspace staff ── /api/v1/auth/* + /api/v1/tickets, /customers, /analytics …
                   cookie `refresh_token`     · JWT aud `access`      · User + WorkspaceMember

customer        ── /api/v1/customer-portal/:workspaceSlug/* + /auth/*
                   cookie `customer_refresh_token` · JWT aud `customer-portal` · Customer
                   UI: /customer/:workspaceSlug/{login,register,dashboard,tickets,profile}
```

## 1. Identity model

A customer identity lives on the **existing `Customer` document** rather than in a
duplicate profile collection, because tickets, conversations and messages already
reference `Customer._id` and that history must survive the customer signing up.

| Field | Notes |
| --- | --- |
| `passwordHash` | bcrypt, `select: false` — never leaves the repository layer |
| `emailVerified` | `false`; no customer verification flow exists yet (see §8) |
| `lastLoginAt` | set on successful login/registration |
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
  history (tickets/conversations) preserved, response is `201`;
- record exists, already has a credential → `409 CUSTOMER_EXISTS` (generic
  "an account already exists" message), never a silent overwrite;
- no record → a new customer is created in that workspace.

This avoids duplicate customer rows while never letting a stranger take over a
credentialed account.

## 2. Workspace association

The tenant is selected by the **workspace slug in the URL path**, which the server
resolves against `Workspace` (archived workspaces are treated as not found, `404`).

- Registration/login are addressed as `/api/v1/customer-portal/:workspaceSlug/auth/*`.
- `GET /api/v1/customer-portal/:workspaceSlug` is public and returns only
  `{ name, slug }` so the login screen can say which team it belongs to.
- The customer's **stored** `workspaceId` must equal the slug's workspace on every
  authenticated request (`requireCustomerAuth`); a token minted for workspace A is
  rejected with `401` under workspace B's slug.
- No endpoint accepts a `workspaceId`, `customerId`, `role` or `status` from the
  client; extra keys are rejected by `.strict()` Zod schemas (`422`).

## 3. Tokens, cookies and CSRF

| | Staff | Customer |
| --- | --- | --- |
| Access token | JWT, `aud: 'access'` | JWT, `aud: 'customer-portal'`, `type: 'customer_access'` |
| Secret | `JWT_ACCESS_SECRET` | `CUSTOMER_JWT_ACCESS_SECRET` or derived `customer-portal:<JWT_ACCESS_SECRET>` |
| Refresh token | `refresh_tokens` collection | `customer_sessions` collection |
| Refresh cookie | `refresh_token`, path `/api/v1/auth` | `customer_refresh_token`, path `/api/v1/customer-portal` |
| Cookie flags | `HttpOnly`, `SameSite=Strict`, `Secure` in production | identical |
| Rotation | rotate on every use + reuse detection | identical (reuse revokes the family) |
| Body token | access token only | access token only — refresh token is cookie-only |

Properties that matter:

- `verifyAccessToken` and `verifyCustomerAccessToken` use different secrets **and**
  different audiences, and each checks its own `type` claim. A customer token on a
  staff route is `401`, and a staff token on a portal route is `401` (both covered
  by `verify:customer-portal`).
- Refresh tokens are stored only as SHA-256 hashes, with a session family id; a
  replayed token revokes the family.
- The portal cookie is scoped to `/api/v1/customer-portal`, so the browser does not
  send it to workspace APIs and vice versa.
- **CSRF**: like the workspace session, the refresh cookie is `SameSite=Strict`, and
  the access token lives only in page memory (never `localStorage`), so state-changing
  requests require a token the browser will not attach cross-site. The portal adds no
  new cross-site cookie surface. Registration/login rate limiting and generic errors
  apply on top.
- Login and registration use the existing `sensitiveRouteLimiter` (20 requests /
  15 min per IP). Auth errors are generic: unknown email and wrong password return
  the identical `401` body (verified by the driver), and duplicate registration
  returns a generic `409`.

## 4. API surface

All paths are relative to `/api/v1/customer-portal/:workspaceSlug`.

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/` | public | workspace display identity `{ name, slug }` |
| `POST` | `/auth/register` | public | create/claim account, start session |
| `POST` | `/auth/login` | public | credentials → profile + access token |
| `POST` | `/auth/refresh` | refresh cookie | rotate session, new access token |
| `POST` | `/auth/logout` | cookie | revoke session, clear cookie |
| `GET` | `/auth/me` | customer | session probe (customer + workspace) |
| `PATCH` | `/auth/profile` | customer | update `name` / `phone` only |
| `GET` | `/dashboard` | customer | own counts + 5 recent tickets |
| `GET` | `/tickets` | customer | own tickets; `page`, `limit`, `status`, `search` |
| `POST` | `/tickets` | customer | create a request (`subject`, `description`) |
| `GET` | `/tickets/:id` | customer | one own ticket |
| `GET` | `/tickets/:id/messages` | customer | PUBLIC messages only, paginated |
| `POST` | `/tickets/:id/messages` | customer | reply; forced `PUBLIC`, sender = customer |

Response envelopes use the existing `sendSuccess` shape (`{ success, data, meta }`).
Portal ticket/message payloads are the DTO itself (staff routes wrap in
`{ ticket }` / `{ message }`).

The portal DTOs **omit** assignee, priority, tags, SLA/due dates, resolution notes,
archival state, internal notes, conversation ids, workspace ids and agent ids.
`createdById` is the customer's own id; the portal never exposes staff ids.

## 5. Authorization boundaries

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
- **Workspace changes**: there is no endpoint and no schema field for it; the slug
  must match the stored membership.
- **Notifications**: customer ids are never resolved as staff notification
  recipients (`notification.mapping.ts`), so a portal reply cannot address a
  workspace user record.

Ticket creation from the portal sets `createdByType: 'CUSTOMER'` with
`createdById = customer id`. The field defaults to `'USER'` so all existing tickets
and staff flows are unchanged; the staff ticket DTO now includes it, and the staff
ticket detail labels these as "Customer (self-service portal)".

## 6. Frontend

- Routes: `/customer/:workspaceSlug/login`, `/register`, `/dashboard`, `/tickets`,
  `/tickets/:ticketId`, `/profile` (all lazy chunks). `/customer/:workspaceSlug`
  redirects to its dashboard.
- `RequireCustomerAuth` resolves the customer session (cookie → access token →
  `/auth/me`), shows explicit loading/error states, redirects anonymous visitors to
  **that portal's** login and remembers the target. It never consults the workspace
  session.
- `customer-http-client.service.ts` owns the customer access token in memory and the
  customer refresh flow (single-flight, one retry, then session end). It never calls
  the staff refresh route. `customer-session.store.ts` is separate from
  `features/auth/auth.store.ts`.
- The portal layout is deliberately different from the staff `AppLayout`: horizontal
  section tabs, no sidebar, no admin navigation, no notification centre.
- Dashboard counts come from `GET /dashboard` (live aggregation of the customer's
  tickets); recent requests are the API's five most recent.
- Portal pages render Framer Motion through the existing `PageTransition` /
  `messageVariants` and honour `prefers-reduced-motion`; all portal code lives in
  lazy route chunks, so none of it (or Framer Motion) is added to the entry bundle.
- No real-time claims: messaging is REST with refresh; the UI says so implicitly by
  not promising live updates.

## 7. Local development and testing

```bash
# backend
cd server && npm run dev            # http://localhost:4000
# frontend
cd client && npm run dev            # http://localhost:5175
```

Open `http://localhost:5175/customer/<workspace-slug>/login` (the seeded
workspaces use `acme` and `globex`; `npm run seed` prints the slugs). Registering a
new email creates a portal account in that workspace; registering an email that
already exists as a staff-managed customer claims that record and its ticket
history.

Automated checks:

```bash
npm run typecheck && npm run lint
npm run test --workspace client
npm run build
npm run verify:customer-portal       # real HTTP against an in-memory Mongo
```

`verify:customer-portal` boots the real Express app (port 4022), and asserts
registration (success, duplicate, invalid, claim, injection), login (wrong password
vs unknown email identical), token separation in both directions, tenant isolation,
message/visibility rules (internal notes never reach a customer), archived-ticket
behaviour, refresh rotation + reuse detection, logout revocation, blocked accounts,
storage invariants (hashes only), audit actor type and staff regressions. It is the
authoritative behavioural test for this feature.

Frontend tests live next to the code:

- `features/customer-portal/validation.test.ts` — form rules;
- `services/customer-http-client.service.test.ts` — token isolation, single refresh
  and retry, session end, no staff-refresh usage;
- `app/guards/require-customer-auth.test.tsx` — loading/anonymous/error paths;
- `pages/customer/customer-login.page.test.tsx` — form, validation, generic 401,
  success, unknown portal;
- `pages/customer/customer-ticket-detail.page.test.tsx` — thread rendering, replies,
  empty reply, foreign/archived 404, failed send keeps the draft.

## 8. External configuration still required

- **Email verification is not implemented.** `emailVerified` stays `false` and the
  profile page states that verification is unavailable. Enabling it needs a verified
  sender (SMTP/SES credentials, a verified domain, bounce handling) plus a hashed,
  single-use token collection and rate limiting. The existing `EmailAdapter` has not
  been proven against a real provider in this project, so no "verification email
  sent" UI is shown.
- **Password reset is not implemented** for the same reason. Customers who lose
  access must contact the workspace support team.
- **`CUSTOMER_JWT_ACCESS_SECRET`** is optional. Without it the customer token secret
  is derived from `JWT_ACCESS_SECRET` with a domain separator (`customer-portal:`),
  which keeps tokens separated; set the variable in production if you want
  independent rotation of the two secrets.
- **Rate limiting** uses the existing in-memory store. Multi-instance deployments
  need the shared store the production-readiness document already calls for.
- **No Redis/BullMQ**, so no async email queue exists for either flow.

## 9. Known limitations

- Customer attachments are not supported (the message API has no upload path).
- Customers cannot reopen, close or cancel their own requests; the team manages the
  lifecycle.
- No customer notification email or in-app feed: replies are visible when the
  customer revisits the request.
- A staff-side customer search/impersonation of portal sessions does not exist; staff
  see customer-created tickets in the normal ticket list with the creator marked as a
  customer.
