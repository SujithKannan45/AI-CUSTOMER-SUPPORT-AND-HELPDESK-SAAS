# Frontend architecture, design system, auth UI, dashboard, inbox, knowledge base & AI (Prompts 19–24)

This document describes the React application as it exists today. It is a
maintainer's guide, not a roadmap: every path, token and behaviour named here is
implemented in `client/`. Prompt 20 added the real sign-in, password-recovery,
session, sign-out and workspace-selection surfaces on top of the Prompt 19
foundation. Prompt 21 replaced the dashboard placeholder with a live workspace
analytics dashboard built on the Prompt 18 API.

The frontend is a **React 19 + TypeScript (strict) SPA** built with Vite,
routed by React Router 7's data router, styled with Tailwind CSS 4 design
tokens, with Zustand for the few genuinely global pieces of state and Vitest +
Testing Library for tests.

---

## 1. Principles

1. **Feature-first modules.** Domain code lives in `src/features/<domain>`;
   shared presentation lives in `src/components`. A feature may import
   `components/`, `hooks/`, `services/`, `utils/` — never another feature's
   internals.
2. **The API is the authority.** The client never decides authorization. A
   workspace id in a URL is a *routing* input; the server resolves membership
   from the database for every request.
3. **Two kinds of state, kept apart.** Server data is fetched per surface
   through typed services; only UI/session/tenant-selection state is global.
4. **Tokens, not colours.** Components reference semantic tokens
   (`bg-surface`, `text-muted`, `border-border`); primitives (`brand-*`,
   `ink-*`) exist for the token layer, not for ad-hoc use.
5. **Accessibility is part of "done".** Labelled controls, keyboard paths,
   visible focus, `aria-live` for async feedback, reduced-motion support.
6. **No fake data, no fake sessions.** Placeholders are labelled as such; the
   shell renders only what the API actually returned.

---

## 2. Directory structure

```
client/
├── index.html                  # theme bootstrap (no flash), meta, root element
├── vite.config.ts              # dev proxy /api + /health, '@' alias
├── vitest.config.ts            # jsdom + setup file (test-only config)
└── src/
    ├── app/
    │   ├── App.tsx             # ErrorBoundary → providers → router
    │   ├── router.tsx          # route table, lazy page splitting
    │   ├── providers/          # app-providers, theme.provider, toast.provider
    │   ├── guards/             # require-auth (session), require-workspace (tenant)
    │   └── routes/             # route-paths (single source for path strings)
    ├── components/
    │   ├── ui/                 # design system (see §4)
    │   ├── common/             # page-header, page-transition, motion presets
    │   ├── navigation/         # breadcrumbs
    │   └── feedback/           # states, spinner, error-boundary
    ├── config/env.config.ts    # the only reader of import.meta.env
    ├── features/
    │   ├── auth/               # session store, validation, errors, sign-out hook,
    │   │                       # sign-in/forgot-password/auth-shell components
    │   ├── workspace/          # types, service, store, hooks, create dialog
    │   ├── analytics/          # Prompt 21 types, service, date model, hook, charts
    │   ├── customers/          # Prompt 22 types, service, form model, hooks, components
    │   ├── tickets/            # Prompt 22 types, service, hooks, components
    │   ├── inbox/              # Prompt 23 conversations/messages: types, service,
    │   │                       # realtime-status seam, hooks, list/panel/composer
    │   ├── access/             # UI-only mirror of the RBAC registry (affordances)
    │   ├── shared/             # cross-feature error copy + field-error mapping
    │   ├── dashboard/          # foundation-only dashboard components
    │   └── notifications/      # unread-count service
    ├── hooks/                  # use-debounce, use-media-query, use-theme, use-toast
    ├── layouts/                # app-layout + sidebar/header/workspace-switcher/…
    ├── pages/                  # login, reset-password, workspace picker, dashboard,
    │                           # customers/customer detail, tickets/ticket detail,
    │                           # inbox, 404
    ├── services/               # http-client, auth-token store, health
    ├── store/                  # ui.store (sidebar + theme preference)
    ├── styles/global.css       # design tokens, base layer, z-index utilities
    ├── test/setup.ts           # jest-dom, cleanup, jsdom gaps
    ├── types/                  # shared API envelopes and health contracts
    └── utils/                  # cn, storage, theme helpers
```

Rules of thumb:

- A file over ~250 lines is a signal to split, not to keep growing.
- `pages/` holds route entry points only; page-specific pieces go in
  `features/<domain>/components/`.
- Pure helpers go in `utils/` and stay framework-free so they can be unit
  tested without React.

---

## 3. Design tokens and theming

Tokens live in `src/styles/global.css`. Two layers:

**Primitives (`@theme`)** — fixed values that never change with the theme:

| Group | Tokens |
| --- | --- |
| Brand | `--color-brand-50 … 900` (indigo) |
| Neutral | `--color-ink-50 … 950` |
| Typography | `--font-sans`, `--font-mono` |
| Spacing | `--spacing: 0.25rem` (every spacing utility is a 4px multiple) |
| Radius | `--radius-sm 4px`, `md 6px`, `lg 8px`, `xl 12px`, `2xl 16px` |
| Motion | `--ease-standard`, `--ease-emphasized` |
| Elevation | `--shadow-card`, `--shadow-popover`, `--shadow-modal` |

**Semantics (`@theme inline` → CSS variables)** — the tokens components
consume, declared once per theme:

| Token | Utility examples | Meaning |
| --- | --- | --- |
| `background` | `bg-background` | page canvas |
| `surface`, `surface-subtle`, `surface-hover` | `bg-surface` | cards, panels, hover states |
| `border`, `border-strong` | `border-border` | hairline vs. control borders |
| `foreground`, `muted` | `text-foreground`, `text-muted` | primary vs. secondary text |
| `primary`, `primary-hover`, `primary-soft`, `primary-foreground` | `bg-primary` | brand actions |
| `success`, `warning`, `danger`, `info` (+ `-soft`, `-strong`, `danger-foreground`) | `text-danger`, `bg-warning-soft` | status language |
| `ring` | `ring-ring` | focus ring |
| `overlay` | `bg-overlay` | modal/drawer scrim |

`@theme inline` keeps the generated utility pointing at `var(--surface)`, so
swapping one attribute repaints the whole app.

**Theme switching.** `data-theme="light|dark"` on `<html>`:

1. `index.html` runs a tiny inline script before first paint, reading the
   stored preference (`localStorage['ui-theme']`) and the OS setting, so
   dark-mode users never see a white flash.
2. `ThemeProvider` (`app/providers/theme.provider.tsx`) keeps `data-theme` and
   `color-scheme` in sync using `useTheme()`, which resolves the stored
   preference against `prefers-color-scheme`.
3. `ThemeToggle` in the header flips light/dark; `'system'` remains the stored
   default and is available through `useTheme().setTheme`.

**Z-index layers** are tokens too (`--z-base`, `-sticky 20`, `-overlay 30`,
`-drawer 40`, `-modal 50`, `-toast 60`, `-tooltip 70`) exposed as `z-sticky`,
`z-drawer`, `z-modal`, `z-toast`, `z-tooltip` utilities. Never write a raw
`z-[…]`.

**Motion.** Two easings and three shadows, no more. Global CSS disables
transition/animation duration under `prefers-reduced-motion: reduce`, and
`PageTransition` skips its animation entirely when the user asks for reduced
motion.

---

## 4. Component foundation (`components/ui`)

All components are typed with explicit props, forward refs where a consumer may
need the DOM node, and accept `className` that is merged (not replaced) through
`cn()` (`clsx` + `tailwind-merge`).

| Component | Notes |
| --- | --- |
| `Button`, `ButtonLink` | `variant` (primary/secondary/outline/ghost/danger), `size` (sm/md/lg/icon), `isLoading` (spinner + disabled + `aria-busy`). `ButtonLink` renders a real anchor with button styling. |
| `Input`, `Textarea`, `Select` | `invalid` prop sets `aria-invalid` and danger styling; `Select` is the native control (mobile pickers, screen readers) with a decorative chevron. |
| `Checkbox`, `Switch` | Associated labels; `Switch` is `role="switch"` with `aria-checked` and Space/Enter support. |
| `Field` + `FieldLabel`, `FieldDescription`, `FieldError` | Label/description/error composition. Use `fieldDescribedBy(id, {…})` from `field-ids.ts` for `aria-describedby`. |
| `Badge` | `tone` (neutral/brand/success/warning/danger/info) × `appearance` (soft/solid/outline), optional `dot`. Always carries text, so colour is never the only signal. |
| `Alert` | Inline form-level feedback: `tone` (error/success/warning/info), optional title, `role="alert"` for errors and `role="status"` otherwise. |
| `Avatar` | Initials fallback, `onError` fallback, sizes xs–lg, decorative unless `label` is given. |
| `Tooltip` | Hover + keyboard focus, Escape dismisses, linked with `aria-describedby`. Short hints only. |
| `Dropdown` | WAI-ARIA menu button: Arrow/Home/End navigation, Escape restores focus, outside click closes, `header` slot for identity. |
| `Modal`, `ConfirmDialog` | Portal, `aria-modal`, labelled by title, focus moved in and restored, Tab trapped, Escape closes, body scroll locked. `ConfirmDialog` is the required path for destructive actions. |
| `Card` (+ `CardHeader`, `CardBody`, `CardFooter`, `CardTitle`, `CardDescription`) | The one surface primitive. |
| `Separator` | Horizontal (optional label) or vertical; `role="separator"`. |
| `Tabs` | Controlled or uncontrolled, roving tabindex, Arrow/Home/End, labelled panels. |
| `Table` (+ header/body/row/head/cell/`TableMessageRow`) | Scrollable container so wide tables never break the page; `TableMessageRow` for empty/loading rows. |
| `Pagination` | Bounded page window, `aria-current="page"`, disabled edges, "Showing x–y of z" live summary. Server-side pagination only. |
| `SearchInput` | `role="search"` form, labelled input, clear button, `onSubmit` for explicit search. Pair with `useDebounce` for live typing. |
| `Skeleton`, `SkeletonText`, `SkeletonTable` | Decorative placeholders (`aria-hidden`); the containing region announces loading. |
| `ToastViewport` + `ToastProvider` + `useToast()` | Queue of max 4, auto-dismiss timers cleared on unmount, `aria-live="polite"`, per-toast dismiss. |

Feedback states (`components/feedback`): `LoadingState`, `ErrorState` (with
retry), `EmptyState`, `Spinner`, and the root `ErrorBoundary`.

**When adding a component:** check whether an existing one can take a variant
instead; keep raw colour values out; add keyboard behaviour in the component
(not the page); cover the prop contract with a test.

---

## 5. Forms and validation

No form library and no client validation library was added. The pattern:

```tsx
<Field
  id="email"
  label="Email"
  description="We reply to this address."
  error={errors.email}
  required
>
  <Input
    id="email"
    type="email"
    required
    invalid={errors.email !== undefined}
    aria-describedby={fieldDescribedBy('email', { description: '…', error: errors.email })}
  />
</Field>
```

- The **server is the validation authority** (Zod schemas + 422 field details).
  `HttpApiError.isValidationError` and `error.details` carry them.
  `utils/api-error.util.ts#firstFieldError` reads one field's message (used by
  workspace creation).
- Auth forms additionally mirror only the rules needed to fail fast and focus
  the right control (`features/auth/validation.ts`): email format, required
  password, and the documented reset-password policy. The mirrors must stay in
  step with `server/src/modules/auth/auth.validation.ts`.
- Required fields are marked visually (`*`) and announced (“(required)”).
- Submit buttons use `Button isLoading` so double submits are impossible while
  a request is in flight.

---

## 6. Application layout

`AppLayout` (`layouts/app-layout.tsx`) is the authenticated shell:

- **Desktop (≥1024px):** sticky, full-height 256px sidebar; sticky 56px header;
  content centred in `max-w-7xl`.
- **Tablet:** the sidebar stays static; header utilities collapse first.
- **Mobile:** the sidebar becomes a drawer with a scrim, a labelled close
  control, Escape support, route-change auto-close and proper touch targets
  (36–40px controls).
- **Skip link** to `#main-content` is the first focusable element.
- `Sidebar` shows brand, `WorkspaceSwitcher` (real `GET /workspaces` data,
  persisted selection), grouped navigation from `nav-items.ts` and a build
  footer. Routes that do not exist yet are rendered as `aria-disabled` text —
  the shell never links to a dead route.
- `Header` shows the active workspace, `ThemeToggle`, `NotificationButton`
  (real unread count, non-interactive until the inbox prompt lands) and
  `UserMenu` (identity, role badge, wired sign-out).
- `PageHeader` + `Breadcrumbs` give every page the same title rhythm.

No horizontal overflow: wide content (tables) scrolls inside its own
container.

---

## 7. Routing and guards

`app/routes/route-paths.ts` is the single source of path strings. The router
(`app/router.tsx`):

| Path | Access | Notes |
| --- | --- | --- |
| `/` | public | entry page (Prompt 31): staff workspace or customer portal |
| `/login` | public | real staff sign-in form; authenticated visitors are redirected away |
| `/reset-password?email&token` | public | password-reset form consuming the emailed token |
| `/workspaces/select` | session only | workspace picker / empty-workspace state + creation |
| `/dashboard` | session + workspace | `RequireAuth` → `RequireWorkspace` → `AppLayout` → lazy `DashboardPage` (Prompt 21 analytics dashboard) |
| `/customers` | session + workspace | customer directory (server-side search, status/archive filter, pagination) |
| `/customers/:customerId` | session + workspace | customer detail; a malformed id renders a local invalid-link state without a request |
| `/tickets` | session + workspace | ticket list (server-side search, status/priority filter, pagination) |
| `/tickets/:ticketId` | session + workspace | ticket detail with the supported status/priority/resolve/reopen actions |
| `/inbox` | session + workspace | support inbox: ticket-indexed conversation list + message thread + composer (Prompt 23) |
| `*` | session + workspace | not-found page inside the shell |

### Public entry page (Prompt 31)

The `/` row above is `pages/entry.page.tsx`: a public screen with two doors,
because the product has two audiences with separate sessions. **Staff Sign In**
links to `/login` (unchanged). **Customer Sign In** / **Create Customer Account**
open a "Company workspace" field, then navigate to
`/customer/:workspaceSlug/login` or `/register`.

The page never guesses or hardcodes a workspace, and it never lists
workspaces — the API has no workspace directory (deliberately: a list would be
an enumeration surface). The typed value is format-checked against the same
rules as `customer-auth.validation.ts` (`features/customer-portal/workspace-slug.ts`,
which also accepts a pasted portal link and keeps the segment after
`/customer/`) and then confirmed with the existing public identity read
`GET /api/v1/customer-portal/:slug` — the same call the portal's own login page
makes. Unknown or archived portals show an inline message and no navigation;
a network failure shows a retryable error. The staff subtree is a pathless
layout route, so every staff URL and deep link is unchanged while `/` stays
public. The staff sign-in page carries one quiet link back to the customer step
(`state.customer` opens and focuses the field), and the customer portal keeps
its own footer note that staff sign in separately.

`RequireAuth` (`app/guards/require-auth.tsx`):

1. Runs `session.bootstrap()` once per app load: silent refresh-cookie exchange
   plus `GET /api/v1/auth/me`.
2. Renders `LoadingState` while resolving — never a flash of protected content.
3. Redirects to `/login` (carrying `state.from`) when the session is rejected.
4. Renders a **retryable error** when the API is unreachable — a network
   failure is not treated as “logged out”.
5. Drops the session and redirects when a later request reports the session is
   gone (`subscribeToAuthFailure`).

`RequireWorkspace` (`app/guards/require-workspace.tsx`) runs the workspace load
through `useWorkspaceBootstrap()` and adds a fourth state beyond auth:

- loading → status screen; load error → retryable error (never misreported as
  “no workspaces”);
- ready with no active membership → redirect to `/workspaces/select`;
- ready with an active workspace → render the shell.

`/workspaces/select` deliberately sits **outside** the workspace gate so an
account with zero memberships still has a real, protected destination.

Return-to is stored as router state (`state.from`) by `RequireAuth` and read by
`features/auth/redirect.ts`. Only same-origin absolute paths are accepted and
`/login` itself is rejected, so history state cannot be used as an open
redirect.

To add a route in a later prompt: add the path to `route-paths.ts`, add the
page under `pages/` (or a feature’s pages), insert a child route inside the
`AppLayout` subtree with `lazy()`, then flip the matching `nav-items.ts`
entry to `enabled: true`.

---

## 8. Authentication UI (Prompt 20)

### Routes and components

| Route | Page | Feature components |
| --- | --- | --- |
| `/login` | `pages/login.page.tsx` | `AuthShell`, `SignInForm`, `ForgotPasswordDialog`, `PasswordInput` |
| `/reset-password` | `pages/reset-password.page.tsx` | `AuthShell`, `PasswordInput` |
| — | — | `useSignOut` (shared by user menu and picker) |

`AuthShell` is the balanced two-column public layout: product identity and
three capability statements on the left (desktop), form column on the right;
single column with a compact brand header on mobile. No gradients, no
decorative animation, theme toggle in the form column.

### Sign-in flow

1. The page calls `session.bootstrap()` on mount. While it resolves, the panel
   shows “Checking your session…” instead of a form that could race it.
2. An already-authenticated visitor is redirected to `state.from` or
   `/dashboard` — the login screen is never shown unnecessarily.
3. `SignInForm` trims the email, never trims/rewrites the password, and blocks
   the request when either field is missing or the email is malformed, focusing
   the first invalid field.
4. `POST /api/v1/auth/login` returns `{ user, tokens }`; the access token goes
   to the in-memory token store via `startSession`, never to storage.
5. The form routes to `state.from` or `/dashboard`. `RequireWorkspace` then
   loads the tenant list and sends an account with no active membership to
   `/workspaces/select` — the picker decision lives in one place.
6. A submit guard (ref + `isLoading`/disabled) prevents duplicate requests.

### Validation and errors

`features/auth/validation.ts` mirrors the login contract: required email with
the same `EMAIL_PATTERN` as the server, ≤254 chars; required password ≤128
chars. Passwords are sent unchanged.

`features/auth/auth.errors.ts` maps failures to safe copy and never prints a
response body, stack, URL or token:

| Failure | Copy |
| --- | --- |
| 401 | “Email or password is incorrect.” (uniform, matches server anti-enumeration) |
| 403 | suspended / invitation-not-accepted / no access |
| 422 | “Check your email and password, then try again.” |
| 429 | too many attempts, wait a few minutes |
| 5xx | service temporarily unavailable |
| status 0 | the client's own network/timeout message |

Field errors are wired with `Field` + `fieldDescribedBy`, so `aria-describedby`
links the control to its error and the error is an `alert`. The form-level
failure uses `<Alert tone="error">` (`role="alert"`).

### Password recovery

The backend really implements recovery, so the UI does too:

- `POST /api/v1/auth/forgot-password` via a dialog on the login page. The
  confirmation is deliberately conditional (“If an account exists for …”), the
  same anti-enumeration shape the server returns.
- `POST /api/v1/auth/reset-password` on `/reset-password?email&token`. The page
  first validates the email and the 64-hex token shape, then applies the
  server's password policy (8–128 chars, letter + digit) and confirmation
  match. On success it returns to `/login` with a one-time success notice.
- Registration and email verification screens are **not** part of Prompt 20
  (see §20).

### Session lifecycle

`SessionStatus` is one of `idle | loading | authenticated | anonymous | error`:

- `bootstrap()` skips while loading/authenticated, unblocks the refresh guard,
  and calls `GET /auth/me` (which transparently performs the single-flight
  `POST /auth/refresh` once on 401).
- 401 → `anonymous` (normal logged-out path); token cleared.
- transport/5xx → `error` with a retry action; the user is **not** signed out.
- `startSession` sets the in-memory token and `authenticated`.
- `subscribeToAuthFailure` (fired when a later request loses its session) calls
  `reset()` so protected UI disappears immediately.

There is exactly one session store; the guard and login page both read it.

### Sign-out

`useSignOut()`:

1. calls `POST /api/v1/auth/logout` (which revokes the refresh token and clears
   the HttpOnly cookie);
2. always clears the access token and session state, even when the request
   fails; the app-level `SessionSyncProvider` clears the workspace list and the
   persisted workspace selection as soon as the status becomes `anonymous`
   (the auth and workspace features do not import each other's stores);
3. returns `{ remoteRevoked }`; on failure a warning toast says the session
   ended on this device but server-side revocation could not be confirmed —
   the UI never claims the server session was invalidated;
4. navigates to `/login` with `replace`.

## 9. Workspace UI (Prompt 20)

### Workspace picker (`/workspaces/select`)

A protected, standalone screen (brand, user name/email, theme toggle, sign out)
with explicit states: skeleton while loading; retryable error; empty state with
“Create workspace”; and the membership list. Each row shows only real API data:
workspace name, slug, the caller's role and membership join date, with a
“Current” marker. Selecting a row calls `setActive(id)` and navigates to the
dashboard.

### Workspace gate and switcher

- `RequireWorkspace` ensures the shell never renders with an unresolved tenant.
- `WorkspaceSwitcher` lists exactly the memberships returned by the API, shows
  the current role, and adds a real “Create workspace…” action. Switching
  updates `activeWorkspaceId` and persists it as a convenience preference.
- There is no tenant data cache yet; every future tenant-scoped query must key
  its fetch on `activeWorkspaceId` (and reset on change) so a previous
  workspace's rows can never be shown after a switch. Today the dashboard
  derives everything from the store, so the header, role and workspace card
  update atomically.
- `setActive` ignores ids that are not in the caller's own list; the client
  cannot grant itself access, and the server re-checks membership on every
  request regardless.

### Creation

`POST /api/v1/workspaces` is supported by the backend and used by the real
dialog (name 3–100 chars, sent trimmed). The server makes the authenticated
caller the owner; the client never sends an owner id. The new workspace is
added to the list and made active **only after** the response arrives; 409
(name/slug already exists), 422 field details, 429 and 5xx have dedicated copy.

### Invitations / member management

The backend currently exposes only create/list/detail/update workspace routes —
there are no invite or member-management endpoints. No invitation UI, fake
member records or simulated emails were created. That capability needs a
backend phase first.

## 10. Admin dashboard (Prompt 21)

### Route and components

The existing `/dashboard` placeholder is now the real workspace dashboard:

| Piece | Location | Responsibility |
| --- | --- | --- |
| `DashboardPage` | `pages/dashboard.page.tsx` | Owns the date selection and the page-level state switch (loading / error / forbidden / empty / data) |
| `DashboardHeader` | `features/analytics/components/dashboard-header.tsx` | Title, description, current workspace + role, preset/custom range control, refresh |
| `KpiGrid`, `KpiCard` | `…/kpi-grid.tsx` | Six KPI tiles mapped 1:1 to API fields |
| `TicketTrendChart` | `…/ticket-trend-chart.tsx` | Responsive inline-SVG created/resolved trend, hover + keyboard inspection |
| `StatusDistribution` | `…/status-distribution.tsx` | Current ticket mix from `byStatus` |
| `ResolutionPerformance` | `…/resolution-performance.tsx` | Backend duration and backlog metrics |
| `DashboardLoadingState`, `DashboardForbiddenState` | `…/dashboard-states.tsx` | Skeleton and 403 surfaces (reuses `EmptyState`/`ErrorState` elsewhere) |

The Prompt 19 health-probe card (`features/dashboard/components/api-status-card.tsx`)
was never rendered once the dashboard gained product data; the Prompt 30 audit
removed the file (it had no importer and no test) rather than keeping dead UI.

### Analytics endpoints consumed

All calls go through the single HTTP client and the active workspace from the
workspace store. IDs are encoded into the path; the server resolves membership
and the `analytics.view` permission on every request.

| Service method | Endpoint | Query |
| --- | --- | --- |
| `analyticsService.getOverview` | `GET /api/v1/workspaces/:id/analytics/overview` | `range`, and `from`/`to` for custom |
| `analyticsService.getTickets` | `GET …/analytics/tickets` | `range`, optional `bucket`, custom bounds |
| `analyticsService.getPerformance` | `GET …/analytics/performance` | `range`, and custom bounds |

Fields actually rendered: `tickets.total`, `createdInPeriod`, `resolvedInPeriod`,
`byStatus`; `customers.total`, `newInPeriod`; `performance.backlog.totalBacklog`,
`unassigned`; `resolutionTime.averageMs`, `medianMs`, `count`;
`firstStaffReply.averageMs`, `conversations`; the server-resolved `period` for
the window label. AI, escalation, knowledge-base and CSV-report reads are **not**
used by this dashboard (they exist in the API but are outside Prompt 21's scope).

**Scope is stated in the UI, not guessed.** The backend's `overview`/`tickets`
totals and `byStatus` counts cover all live tickets in the workspace (the
aggregation is not date-filtered); `createdInPeriod`, `resolvedInPeriod`,
durations and first-reply metrics are window-scoped. KPI hints and the status
card caption say which is which.

### Data fetching, refresh and tenant safety

`useDashboardAnalytics` (`features/analytics/use-dashboard-analytics.ts`) loads
the three reads with `Promise.all` and has no cache library:

- The hook is keyed on `workspaceId` + normalized filter. A workspace or range
  change immediately clears previously rendered data (a synchronous scope guard
  in the hook return prevents even one frame of the old tenant's numbers).
- Every load increments a request sequence; a response is applied only when its
  sequence is still current. An older workspace/range can therefore never
  overwrite the active one, even if it resolves later. `AbortController` cancels
  the request on cleanup as a best-effort optimization.
- A same-scope refresh keeps the current data visible (`refreshing`) instead of
  flashing skeletons; a scope change shows the loading skeleton.
- `refresh()` refetches all three reads; preset/custom range changes go through
  the same path.
- Errors are mapped by status only (403, 404, 429, network, 5xx); response
  bodies and request ids are never shown.

There is still no React Query: the dashboard is the only server-data surface
with overlapping-request risk today, and the sequence guard plus typed service
covers it without a new dependency. When ticket/inbox lists land, revisit that
decision centrally (see §16).

### Date ranges

Presets are exactly the backend presets: **Last 7 / 30 / 90 days**. **Custom**
is supported by the API, so it is supported here:

- Two calendar-day inputs are validated locally (both present, real dates,
  start ≤ end, ≤ 366 days). Invalid input shows an alert and never calls the
  API.
- Calendar days are converted to UTC half-open bounds: `from` at `00:00Z`,
  `to` **exclusive** at the next UTC midnight. This matches the server's
  convention and avoids boundary double-counting.
- Custom windows > 45 days request `bucket=week`, and > 180 days `bucket=month`
  so axis labels stay readable; presets use `day`. This is presentation only —
  the server still owns bucketing and zero-filling, and the chart formats labels
  with the `bucket` returned in `period`.
- The header shows the server-resolved window (`period.from`/`period.to`) and
  that analytics is UTC.

### Metrics and definitions

- KPIs: total live tickets, active backlog (`OPEN + IN_PROGRESS +
  WAITING_FOR_CUSTOMER`, as defined by the performance endpoint), created in
  period, resolved in period, average resolution time, total customers with a
  new-in-period hint.
- Durations come from the API (`resolvedAt − createdAt`, null/negative excluded
  server-side) and are formatted as `< 1 min`, `45m`, `1h 30m`, `3d 4h`. A
  server `null` renders as `—`, never a fabricated zero.
- The status chart uses the actual enum labels (Open, In progress, Waiting for
  customer, Resolved, Closed) and raw counts; bar length is relative to the
  largest status, a visual aid only.
- First staff reply is labelled as public-reply-only; customer first-response is
  explicitly reported as not measurable in this deployment.

### States and charts

- Loading: skeleton KPI/chart blocks with a `role="status"` announcement.
- Refreshing: existing data stays, header action shows progress and an
  `aria-live` notice.
- Error: retryable `ErrorState`; 403 renders the non-retryable “Analytics access
  required” surface (agents/viewers without `analytics.view`).
- Empty: a workspace with no tickets, customers or conversations shows “No
  analytics yet”; the trend shows “No ticket activity in this period” for an
  all-zero window; the status card shows “No tickets yet” when the total is 0.
- Charts are hand-built SVG (no chart dependency): responsive width via
  `ResizeObserver`, theme colours from semantic CSS variables, dashed grid,
  visible values, hover tooltips, arrow/Home/End inspection and an aria-live
  summary. Zero-filled server buckets are plotted as real zeros.

## 11. Customers & tickets (Prompt 22)

### Routes and pages

| Route | Page | Feature components |
| --- | --- | --- |
| `/customers` | `pages/customers.page.tsx` | `CustomerFilters`, `CustomerTable`, `CustomerFormDialog` |
| `/customers/:customerId` | `pages/customer-detail.page.tsx` | `CustomerProfile`, `CustomerRelatedTickets`, `CustomerFormDialog` |
| `/tickets` | `pages/tickets.page.tsx` | `TicketFilters`, `TicketTable` |
| `/tickets/:ticketId` | `pages/ticket-detail.page.tsx` | `TicketHeader`, `TicketControls`, `TicketDetails`, `TicketResolveDialog` |

Both areas mount inside the existing `RequireAuth → RequireWorkspace → AppLayout`
subtree (no second layout), are lazy-loaded per route, and enable their existing
sidebar entries. `route-paths.ts` also exports `customerPath(id)` / `ticketPath(id)`
builders so links encode ids instead of interpolating them.

### Endpoints consumed

All requests go through the single HTTP client and the workspace id from the
workspace store; the server re-authorizes every call.

| Service method | Endpoint | Notes |
| --- | --- | --- |
| `customerService.list` | `GET /api/v1/workspaces/:id/customers` | `page`, `limit`, `search`, `status`, `archiveState`, plus the fixed `sort=createdAt&order=desc` |
| `customerService.get` | `GET …/customers/:customerId` | live customers only |
| `customerService.create` | `POST …/customers` | `customer.create` (owner/admin) |
| `customerService.update` | `PATCH …/customers/:customerId` | `customer.update`; changed fields only |
| `customerService.archive` | `PATCH …/customers/:customerId/archive` | soft delete |
| `customerService.restore` | `PATCH …/customers/:customerId/restore` | from the archived filter |
| `ticketService.list` | `GET …/tickets` | `page`, `limit`, `search`, `status`, `priority`, and `customerId` for related tickets |
| `ticketService.get` | `GET …/tickets/:ticketId` | live tickets only |
| `ticketService.setStatus` | `PATCH …/tickets/:id/status` | `{ status }` |
| `ticketService.setPriority` | `PATCH …/tickets/:id/priority` | `{ priority }` |
| `ticketService.resolve` | `POST …/tickets/:id/resolve` | optional `{ resolutionNote }` |
| `ticketService.reopen` | `POST …/tickets/:id/reopen` | no body |

**Fields actually rendered.** Customer: `name`, `email`, `phone`, `avatarUrl`,
`status`, `tags`, `metadata`, `lastInteractionAt`, `archivedAt`, `createdAt`,
`updatedAt`, `id`. Ticket: `number`, `subject`, `description`, `status`,
`priority`, `customerId`, `agentId`, `createdById`, `tags`, `category`,
`resolutionNote`, `dueAt`, `resolvedAt`, `closedAt`, `archivedAt`, `createdAt`,
`updatedAt`, `id`. Nothing is invented; a null field renders as an explicit
absence (`—`, “No email on file”, “Unassigned”).

### Search, filtering and pagination

The backend owns all filtering; the UI only maps controls to its parameters.

- Search is debounced (300 ms) and sent as the server's substring search
  (`search` over customer name/email, ticket number/subject). Clearing it omits
  the parameter entirely rather than sending an empty value (which the strict
  schema would reject).
- Customer filters: `status=active|blocked` and `archiveState=live|archived|all`.
  Ticket filters: `status` and `priority` (the real enums). Every filter change
  resets to page 1, and “Reset” restores the default view (live customers / all
  tickets, page 1, no search).
- Pagination is server-side (`page`/`limit`/`total`); the shared `Pagination`
  component only reports intent. Page size is 20 (the backend maximum is 50).
- No client-side filtering substitutes for a server filter, and no list is
  cached between pages.

### Mutations

| Action | When it is offered | Endpoint |
| --- | --- | --- |
| Create customer | `customer.create` (owner/admin) | `POST …/customers` |
| Edit customer | `customer.update` (owner/admin) | `PATCH …/customers/:id` |
| Archive customer | `customer.update`, live customers only | `PATCH …/customers/:id/archive` |
| Restore customer | `customer.update`, archived rows only | `PATCH …/customers/:id/restore` |
| Change status | `ticket.update` **and** the assignment cap | `PATCH …/tickets/:id/status` |
| Change priority | same | `PATCH …/tickets/:id/priority` |
| Resolve (with optional note) | same | `POST …/tickets/:id/resolve` |
| Reopen | same, status ≠ `OPEN` | `POST …/tickets/:id/reopen` |

Rules applied to every mutation: the existing client only, local validation
first, a pending state that disables the control (duplicate submits are also
guarded in the handler), status-only error copy, a success toast, and a server
refetch of the affected record/list. There is **no** optimistic update and no
local mutation of server data.

Status options are exactly `TICKET_STATUS_TRANSITIONS[current]`; `RESOLVED` is
reached through the resolve action so a resolution note can be recorded, and an
invalid move still surfaces as a 409.

### Permissions and assignment

`features/access/workspace-permissions.ts` mirrors the server's RBAC registry
**for affordances only** — it decides which controls render, never what is
authorized. `canModifyTicket` mirrors `evaluateResourceModification(...,
{ allowCreator: true })`: owners/admins triage any ticket, agents only tickets
assigned to them or opened by them, viewers never mutate. The server re-checks
on every request and is what actually enforces it.

**Assignment is display-only.** The ticket DTO carries `agentId` only and this
backend release has no member-directory route (`workspace.members.list` is a
reserved permission with no endpoint), so a picker could not be populated with
valid workspace members. The UI shows “Unassigned” or `Agent #<id suffix>`
(with the full id in the title) and documents the gap instead of inventing
members. `PATCH …/tickets/:id/assignment` exists but is not exposed.

**Internal notes are not implemented.** Conversation/message endpoints exist,
but the support inbox and message composer belong to Prompt 23. No note is
written into a public field, and no conversation data is rendered here.

### Tenant safety and states

`useCustomers` / `useTickets` / `useCustomerDetail` / `useTicketDetail` follow
the Prompt 21 pattern:

- keyed on `workspaceId` plus the normalized query (primitives, so an unchanged
  query keeps a stable identity);
- a workspace or filter change clears the previous rows **synchronously** (a
  scope guard in the hook return prevents one frame of another tenant's data);
- a request sequence accepts a response only while it is still the latest, so a
  slow previous workspace/page can never overwrite the current one;
- superseded requests are aborted (`AbortController`) as an optimization;
- a same-scope refresh keeps the current rows visible; a scope change shows
  skeletons.

Malformed ids are rejected locally (`invalid`) without a request; unknown or
foreign ids resolve to the server's tenant-scoped 404 (`not-found`).

States: skeleton loading, “No customers/tickets yet” vs “No … match” empty
states with a filter reset, retryable `ErrorState`, and a non-retryable
403 surface (“Customers/Tickets access required”). Error copy is status-derived;
response bodies and request ids are never rendered.

### Rendering and motion

Descriptions, resolution notes, names and tags are rendered as text nodes
(`whitespace-pre-wrap`), never as HTML. Motion is CSS: the shared
`PageTransition` (`animate-page-enter`), the dialog scrim/panel
(`animate-dialog-overlay-enter` / `animate-dialog-panel-enter`) and the customer
dialog body all use the keyframes in `styles/global.css`, with CSS hover/focus
transitions elsewhere. The global `prefers-reduced-motion: reduce` rule
collapses those animations to ~0 ms while `animation-fill-mode: both` keeps the
final state, so forms, navigation and focus handling never depend on one.
Framer Motion is loaded only by the inbox route (see §12), which keeps the entry
bundle free of an animation engine.

---

## 12. Support inbox (Prompt 23)

### Routes and components

| Route | Page | Components |
| --- | --- | --- |
| `/inbox` | `pages/inbox.page.tsx` | `InboxFilters`, `ConversationList`, `ConversationPanel` → `ConversationHeader`, `MessageList`, `MessageComposer` |

The sidebar entry **Inbox** (`layouts/components/nav-items.ts`) replaced the
disabled `/conversations` placeholder. Selection is page state (not a route
parameter), cleared synchronously when the workspace changes.

A staff ticket page can hand the inbox a thread: `TicketHeader`'s
**Conversation** action links to `/inbox` with `state.ticketId`, and the page
selects that ticket **only if the authorized list read returned it** — no extra
request, no existence oracle for an id the API did not send. When the handed-over
ticket is not in the current page/filters the panel says so and offers the
default list instead of a blank selection. `ConversationHeader` already links
back with **Ticket**, so the two records are reachable in both directions.

### Backend contract actually consumed

| Call | Endpoint | Used for |
| --- | --- | --- |
| thread index | `GET …/tickets?sort=updatedAt&order=desc&page&limit&search&status&priority` | the conversation list (one conversation per ticket) |
| thread | `GET …/tickets/:ticketId/conversations?page=1&limit=1` | resolving the ticket's single primary conversation |
| start | `POST …/tickets/:ticketId/conversations` (body `{}`) | materialising a conversation for a ticket that has none |
| messages | `GET …/conversations/:id/messages?page&limit` | chronological thread page (server max `limit=50`) |
| send | `POST …/conversations/:id/messages` with `{ body, visibility }` | public reply or internal note |

**There is no workspace-wide conversation listing endpoint.** Conversations are
read per ticket (unique `{workspaceId, ticketId}` index, at most one item), so
the index is built from the workspace's tickets. Consequences, stated in the UI
rather than papered over:

- rows show the ticket's real **subject, number, status, priority, assignee and
  last activity**; the conversation DTO has no message preview, so no preview is
  rendered;
- conversations have **no lifecycle of their own** (no status, assignee, unread
  flag or archive), so none is displayed — the ticket's state is the state of
  the thread, and the ticket page owns those actions;
- deep pagination of "all conversations" is ticket pagination (`page`/`limit`,
  20 per page).

### Counts (tickets vs conversations)

The index paginates **tickets**, and a ticket has at most one conversation and
may have none until one is started, so the list's `total` is a ticket count and
is labelled as such (`Pagination itemLabel="tickets"`). The workspace's real
conversation total is read from the existing analytics overview
(`GET …/analytics/overview?range=30d` → `conversations.total`, computed over
live tickets and not limited to the window) by
`features/inbox/use-conversation-total.ts` and shown beside it, e.g.
`3 tickets · 2 conversations in this workspace`.

That endpoint requires `analytics.view`, which the RBAC registry grants to
owner/admin only. Roles without it see *“Conversation total requires workspace
analytics access”* instead of a number, and a failed request says *“Conversation
total unavailable right now”* — the page never substitutes the ticket count for
a conversation count and never estimates one client-side. The total is re-read
when a conversation is created (after `POST …/tickets/:id/conversations`) or a
message is sent. No conversation-count endpoint was added to the backend.

### Data flow

```
InboxPage ─ useTickets(sort=updatedAt) ─→ GET /tickets
   │ selected ticket id
   └─ ConversationPanel
        ├─ useTicketConversation ─→ GET /tickets/:id/conversations
        ├─ useConversationMessages ─→ GET /conversations/:id/messages
        └─ MessageComposer ─→ POST /conversations/:id/messages
```

`useConversationMessages` reads page 1 only to learn `total`, then requests the
**last** page so a chat opens at its newest messages; "Load earlier messages"
walks backwards a page at a time and prepends. Sent messages are appended from
the server's own `{ message }` payload, id-deduplicated and re-sorted, so a
refresh can never duplicate one.

### Permissions

- Reads: `conversation.view` (all four roles). Sends: `conversation.reply`
  (owner/admin/agent) **plus** the ticket assignment cap — agents may only send
  on tickets assigned to them or opened by them.
- `features/access/workspace-permissions.ts` mirrors that rule
  (`canReplyToConversation`) purely to decide whether the composer renders; the
  server re-evaluates it on every send and answers 403 otherwise.
- A viewer sees the thread with a read-only explanation and no composer. An
  agent outside the cap sees the same, with the assignment reason.
- Internal notes (`visibility: INTERNAL`) are staff-only by construction: the
  server excludes them inside the message query for roles without
  `conversation.reply`, and 403s a direct read. The composer sends the mode the
  agent selected; it never relabels a note as a public reply.

### Real-time status

**Not implemented — the backend has no socket transport.** Verified rather than
assumed: `server/package.json` has no `socket.io`, `server.ts` never creates a
server instance, and `server/src/sockets/` contains only `README.md` (planned
structure). The backend does publish a body-free `conversation.message_created`
event on a module-local bus after persistence, but nothing bridges it to a
socket. The inbox therefore opens no socket, does not poll, and states the
limitation next to the page title with a manual **Refresh** button (page-level
for the list, thread-level for messages). `features/inbox/realtime-status.ts`
is the single seam documenting availability and the backend work outstanding.

### Motion and bundle cost

`components/common/motion.ts` holds the shared presets (`STANDARD_EASE` =
`--ease-standard`, 160–200 ms transitions) and the variants used *only* by this
route: conversation rows stagger in (capped at 8 × 15 ms) and message bubbles
fade/rise with `AnimatePresence` — that presence behaviour is kept, so a message
removed by a refresh still animates out. Every animated component reads
`useReducedMotion()` and renders the static variant when the OS asks for reduced
motion; selection, sending and navigation are never communicated by motion
alone (`aria-current`, text, focus rings carry the meaning).

Framer Motion is imported only inside lazily loaded routes: the two inbox
components that need `AnimatePresence`/variants (`conversation-list.tsx`,
`message-list.tsx`) and the AI playground (`agent-playground.tsx`, Prompt 24).
The shell (`PageTransition`) and every dialog use CSS keyframes instead, so the
library is route-chunk weight rather than entry-bundle weight. After Prompt 24
the production entry chunk is 416.27 kB (131.58 kB gzip; the +1.1 kB over the
415.16 kB Post-23 figure is the multipart/download HTTP-client path), Vite emits
one shared `motion` chunk of 127.40 kB (42.00 kB gzip) that only `/inbox` and
`/ai` load, and both the entry and `knowledge-base.page` source maps contain **0**
framer modules. No animation dependency was added or removed.

### Known gaps (inbox)

- No conversation-level read state, assignment, status or archive exists in the
  backend, so no such control is offered.
- No message preview in the list (no preview field in the DTO).
- No message editing/deletion UI (the backend has a sender-only body edit and no
  delete).
- No attachment upload (the API accepts no attachments; references are rendered
  when present).
- No cross-conversation message search UI (search is conversation-scoped).

---

## 13. Knowledge base UI (Prompt 24)

`/knowledge-base` (`client/src/pages/knowledge-base.page.tsx`) is a lazily
loaded route; the sidebar's "Knowledge base" entry is now enabled. It manages
the workspace's document SOURCES — the files the retrieval pipeline can index.

### Components and data flow

`features/knowledge-base/`:

| File | Role |
| --- | --- |
| `types.ts` | DTO mirrors: status/extraction enums, the six media types, list/detail payloads, upload bounds |
| `document.service.ts` | Every document request (list, detail, multipart upload, download, reprocess, delete) |
| `article.service.ts` | One read: resolve the title of an attached KB article |
| `use-documents.ts` | Sequence-guarded, tenant-keyed list hook (`enabled` avoids doomed reads) |
| `use-document-overview.ts` | Five `limit=1` list reads → exact per-status totals |
| `format.ts` | Status label/tone maps, media labels, byte formatting |
| `components/knowledge-base-stats.tsx` | Overview counts (all-or-nothing, server totals) |
| `components/knowledge-base-filters.tsx` | Search + processing + extraction filters |
| `components/document-table.tsx` | Rows, status badges, supported actions |
| `components/document-upload-dialog.tsx` | Pre-validation, indeterminate upload, safe errors |
| `components/document-detail-dialog.tsx` | Detail read, extracted text, attached-article title |
| `components/document-status-badges.tsx` | Text + colour status pills |

### Endpoints consumed

| Method | Path | Permission | Used for |
| --- | --- | --- | --- |
| GET | `/workspaces/:id/files` | `document.view` | List: `page`, `limit` (default 20, max 50), `status`, `extractionStatus`, `articleId`, `search`; newest first |
| GET | `/workspaces/:id/files/:fileId` | `document.view` | Detail incl. bounded `extractedText` |
| GET | `/workspaces/:id/files/:fileId/download` | `document.view` | Authenticated bytes → blob saved under the original filename |
| POST | `/workspaces/:id/files` | `document.manage` | Multipart upload, field `file` (optional `articleId`) |
| POST | `/workspaces/:id/files/:fileId/reprocess` | `document.manage` | Re-arm text extraction (202 semantics) |
| DELETE | `/workspaces/:id/files/:fileId` | `document.manage` | Purge bytes + extracted text; metadata soft-stamped |
| POST | `/workspaces/:id/rag/documents/:fileId/index` | `rag.index` | Index/reindex this document for retrieval |
| GET | `/workspaces/:id/knowledge-base/articles/:articleId` | `kb.view` | Title of an attached article (never a raw id) |

### Permissions

The UI mirror (`workspace-permissions.ts`) now carries `document.view`,
`document.manage`, `rag.view`, `rag.index` and `agent.ask`, matching the server
registry exactly:

- `document.view` — owner/admin/agent. **Viewer does not hold it**, so the page
  shows an access explanation and fires no request at all.
- `document.manage` — owner/admin/agent: upload, reprocess, delete.
- `rag.index` — owner/admin only: the "Index for AI" action is hidden for
  agents (the RAG endpoints are administration).
- `kb.view` — all roles: only used for the attached-article title lookup.

The server re-authorizes every call; the mirror only decides whether a control
is rendered.

### Counts

There is no aggregate document endpoint. Each overview figure is the documents
API's own `total` for a `limit=1` filtered read (total, COMPLETED, PROCESSING,
PENDING, FAILED), i.e. a complete workspace count rather than a tally of the
visible page. If any of the five reads fails, the panel reports "Document counts
unavailable" and shows no partial figures.

### Upload constraints

- Closed allowlist (server registry): PDF, DOCX, TXT, Markdown, CSV, JSON.
- One file per request; the client mirrors the server's default 10 MiB cap
  (`FILE_UPLOAD_MAX_BYTES`) and shows the server's own 413 message when the
  deployment limit differs.
- The server sniffs the real bytes, so a renamed file is still rejected (415).
- The transport is `fetch` with no upload-progress events, so the dialog shows
  an honest indeterminate "Uploading…" state — never a fabricated percentage.
- Duplicate submission is guarded in-flight and by a disabled button; success
  closes the dialog, toasts, resets to page one and re-reads the list.
- Extraction runs asynchronously server-side, so a new file appears as PENDING.

### Documented limitations of this surface

- The list API has no sort parameter: newest-first is the only order, and no
  sort control is offered.
- Delete is terminal (bytes purged, metadata kept for audit); there is no
  archive/restore endpoint, so none is offered.
- The upload API accepts an optional `articleId`, but there is no article picker
  in this prompt, so the UI uploads standalone documents.
- Knowledge-base ARTICLE authoring (categories, drafts, publish, revisions,
  Prompt 11 APIs) is outside Prompt 24's document-management scope; only the
  single-article title read is used.

---

## 14. AI management UI (Prompt 24)

`/ai` (`client/src/pages/ai.page.tsx`, lazy chunk) is the AI management surface;
the sidebar's "AI assistant" entry is now enabled. It composes only reads the
backend actually exposes.

### Components

`features/ai/`: `types.ts` (RAG + agent DTO mirrors), `rag.service.ts`,
`agent.service.ts`, `use-rag-status.ts`, `use-rag-chunks.ts`,
`use-ai-activity.ts`, and `components/{ai-status-panel, ai-configuration-panel,
ai-activity-panel, chunk-inventory, agent-playground}.tsx`.

### Endpoints consumed

| Method | Path | Permission | Used for |
| --- | --- | --- | --- |
| GET | `/workspaces/:id/rag/status` | `rag.view` | Provider/model/dimensions/store, chunk counts, ineligible sources |
| GET | `/workspaces/:id/rag/chunks` | `rag.view` | Passage inventory (`page`, `limit`, `sourceType`, `embeddingStatus`) — no text, no vectors |
| DELETE | `/workspaces/:id/rag/sources/:sourceType/:sourceId` | `rag.index` | Purge one source's indexed passages (confirmed) |
| POST | `/workspaces/:id/agent/ask` | `agent.ask` | Playground question (`question` only) |
| GET | `/workspaces/:id/analytics/overview?range=30d` | `analytics.view` | AI outcome counts (`ai` block) |

### Visibility by role

- **Owner/admin** — activity metrics, retrieval status, read-only configuration
  facts, passage inventory with purge, and the playground.
- **Agent** — playground plus an explanation that indexing/configuration
  details require workspace administration. No RAG/analytics request is fired
  (`rag.view`/`analytics.view` are owner/admin), and no purge control exists.
- **Viewer** — an access explanation only; no request is fired (viewer holds
  none of `rag.view`, `analytics.view`, `agent.ask`).

### Playground semantics

The request deliberately omits `conversationId`. A knowledge-only ask writes no
message, touches no ticket and evaluates no escalation rules, which is what
makes it a test surface; the UI says so. Both server outcomes are rendered as
returned:

- `ANSWERED` — answer, validated citations (article title/document filename),
  model, top score, retrieved passage count and provider-reported token usage.
- `ABSTAINED` — the machine reason (e.g. `NO_KNOWLEDGE`, `LOW_RELEVANCE`) with an
explanation, plus the same measured signals.

403/429/503 failures use status-derived copy; a failed question is kept in the
composer. Duplicate submission is blocked while a request is in flight.

### AI configuration — backend limitation

There is **no workspace AI configuration model or endpoint**. The agent's system
prompt is fixed in `agent.prompts.ts`; retrieval policy (minimum passages, score
floor, context caps), the chat provider and the embedding provider are
deployment environment values. The UI therefore renders a read-only panel that
states this and shows only the representation facts `/rag/status` already
returns — no editable control pretends to persist anything, and no credential,
hidden prompt or internal reasoning is displayed.

### Documented limitations of this surface

- No prompt/instruction editor, model selection, confidence thresholds or
  escalation settings (no backend contract).
- No dedicated AI usage endpoint: counts come from the analytics overview and
  are window-scoped (last 30 days), which the panel states.
- No article-indexing UI (article authoring is out of scope); documents are
  indexed from `/knowledge-base`.
- No per-conversation AI testing: that would require `conversationId` and could
  evaluate escalation/handoff rules, so it is not repurposed as a playground.
- Chunk text and embedding vectors are not exposed by the API by design.

---

## 15. API client

`services/http-client.service.ts` is the only module that calls `fetch`.

- **Base URL:** `clientEnv.apiOrigin` + path. `apiOrigin` comes from
  `VITE_API_BASE_URL` (empty = same origin, i.e. the Vite dev proxy or nginx).
  A legacy value ending in `/api/v1` is normalised away.
- **Paths:** full and explicit, e.g. `/api/v1/workspaces/:id/tickets`.
- **Auth:** `Authorization: Bearer <accessToken>` when a token is in memory.
  `credentials: 'include'` so the HttpOnly refresh cookie travels to
  `/api/v1/auth` only (its server-side path scope).
- **Timeout:** `AbortSignal` + `VITE_API_TIMEOUT_MS` (default 15s); caller
  signals are merged, so unmounting a page cancels its request.
- **Envelope:** `{ success: true, data, requestId }` is unwrapped to `data`;
  the two health probes (which are un-enveloped) pass through.
- **401 handling:** refresh once (single-flight), retry the original request
  once with the new token. On refresh failure the token is cleared, the
  refresh attempt is blocked for the rest of the session, auth-failure
  listeners fire and an `HttpApiError` is thrown. There is no loop and no
  parallel refresh storm against the rate-limited refresh route.
- **Errors:** every failure is an `HttpApiError` with `status`, `code`,
  `details`, `requestId` and helpers (`isAuthError`, `isNetworkError`,
  `isNotFound`, `isValidationError`). `status: 0` means transport failure.

`services/auth-token.store.ts` holds the access token **in memory only** and
the refresh-block flag. Nothing sensitive is written to storage.

Feature services (`features/*/…service.ts`, `services/health.service.ts`) are
thin typed wrappers; components never build URLs.

---

## 16. State management

| State | Where | Why |
| --- | --- | --- |
| Sidebar open, theme preference | `store/ui.store.ts` (Zustand, theme persisted) | global UI, tiny, changes rarely |
| Session: status, user, bootstrap/startSession/signOut | `features/auth/auth.store.ts` (Zustand) | needed by the guard, header and every page |
| Workspace list, active workspace, create | `features/workspace/workspace.store.ts` (Zustand) | one fetch per session, read by the shell |
| Toasts | React state in `ToastProvider` | transient, owned by one subtree |
| Dashboard analytics, date window, refresh | `useDashboardAnalytics` (component state) | page-scoped, keyed on workspace + range; not global |
| Form input, open/closed UI, fetched page data | local component state | the default; do not globalise it |

Server data is fetched by the surface that needs it through a typed service.
There is **no** React Query today. The analytics dashboard uses the page-scoped
`useDashboardAnalytics` hook because its only cache concern is “never show
another tenant's data”, solved with a sequence guard. When the ticket/inbox
lists (Prompt 22+) need cross-page caching, add TanStack Query in
`AppProviders` and keep the existing services as the fetch layer — the component
API does not change.

---

## 17. Responsive & accessibility conventions

- Mobile-first utility classes; breakpoints used: `sm`, `md`, `lg`.
- Every interactive control is a real `button`/`a`/`input` with an accessible
  name; icon-only buttons always carry `aria-label`.
- Focus is always visible (`:focus-visible` ring token), never removed.
- Dialogs: focus trap, `aria-modal`, Escape, focus restoration.
- Menus/tabs: roving tabindex and arrow keys, as per WAI-ARIA.
- Async feedback: `LoadingState` (`role="status"`), `ErrorState`
  (`role="alert"`), toasts in an `aria-live` region; skeletons are
  `aria-hidden`.
- Status is communicated with text plus colour (badges always have labels).
- `prefers-reduced-motion` disables transitions and page motion.
- No horizontal page scroll at 320px; wide tables scroll within their card.

---

## 18. Tests

```bash
npm run test --workspace client      # vitest run
npm run test:watch --workspace client
```

Configuration: `client/vitest.config.ts` (jsdom, React plugin, `@` alias,
`src/test/setup.ts`). Tests live next to the code as `*.test.ts(x)`.

Covered today (377 tests, 59 files):

- `Button` — label, variants, loading/disabled, click, keyboard activation.
- `Modal` — portal/ARIA, focus in, Escape, close button, Tab containment.
- `Tabs` — default selection, click, arrow/Home/End navigation.
- `Checkbox` / `Switch` — label association, `aria-checked`, keyboard toggle.
- `Pagination` — range summary, `aria-current`, navigation calls, disabled edges.
- `Field` — label/description/error wiring, required marker, invalid input.
- `ToastProvider` — announce, dismiss, auto-dismiss.
- `http-client` — envelope unwrapping, bearer header, error mapping,
  refresh-and-retry, single-flight refresh, no refresh loop, opt-out calls,
  network error mapping.
- `RequireAuth` — authenticated render, redirect, retryable error.
- `RequireWorkspace` — shell render, no-workspace redirect, retryable load error.
- `SessionSyncProvider` — clears workspace context when the session ends and
  leaves it untouched for authenticated profile updates.
- Auth validation — required fields, email format/trim, password not trimmed,
  reset-password policy and confirmation.
- Session store — bootstrap success/401/network, in-memory token only, sign-out
  clearing session + workspace with honest `remoteRevoked`.
- `SignInForm` — labels, required/format validation, password visibility,
  successful login (with return-to/workspace routing), invalid credentials,
  network failure, duplicate-submit guard, no token/password in localStorage.
- `LoginPage` — anonymous form, restored-session redirect, `state.from`.
- `ForgotPasswordDialog` / `ResetPasswordPage` — validation, success copy,
  token contract, failure copy, initial focus.
- Workspace store — stored-selection restore/fallback, error, foreign-id
  no-op, creation activation, reset.
- Workspace picker / create dialog / `UserMenu` — loading, empty, error, list,
  selection, creation validation/conflict, sign-out success and failure.
- Analytics service — preset/custom query construction, bucket parameter, abort
  signal forwarding, workspace-id encoding.
- Dashboard date model/formatting — UTC half-open conversion, 366-day limit,
  bucket coarsening, period/bucket labels, duration formatting.
- `useDashboardAnalytics` — three reads, no-workspace no-op, immediate tenant
  clear, stale-response rejection across workspace switches, custom windows,
  403 mapping, refresh.
- `DashboardPage` — KPI/status/trend rendering, loading, empty workspace,
  retryable error, 403, preset + custom range changes, invalid custom range,
  refresh, workspace switch without stale values.
- `TicketTrendChart` — series/total rendering, all-zero empty state, keyboard
  bucket inspection.
- Customer/ticket services — path + query construction, id encoding, abort
  signal forwarding, nullable patch fields, status/priority/resolve/reopen
  payloads.
- Customer form model — required/format validation, tag parsing and bounds,
  create payload trimming/omission, patch diffing with explicit `null` clears.
- `useCustomers` — first-page query, no-workspace no-op, immediate tenant clear
  and stale-response rejection across a workspace switch, 403 mapping, refresh.
- `CustomersPage` — API rows, loading, empty, retryable error, 403, role-gated
  creation, debounced search, status/archive filters, server pagination,
  restore, creation + refetch.
- `CustomerDetailPage` — profile/metadata/related-ticket rendering, malformed
  id, not found, role-gated actions, changed-fields-only patch + refetch,
  archive confirmation + navigation, retry.
- `TicketsPage` — rows and assignee fallback, loading, empty, retryable error,
  403, debounced search, status/priority filters, reset, pagination, refresh.
- `TicketDetailPage` — ticket + linked customer, allowed transition options,
  status/priority mutations, resolve note, reopen, 409 copy, viewer and
  non-assigned-agent read-only states, assigned-agent controls, malformed id,
  not found.
- Inbox service — ticket-scoped conversation read, get-or-create body, message
  list query (page/limit/search), send payload containing only body +
  visibility, id encoding.
- `useConversationMessages` — newest-page opening for long threads, earlier-page
  prepend with stable ordering, stale rejection across a workspace switch,
  malformed id, 403 mapping, id-deduplicated append.
- `MessageComposer` — empty/whitespace validation, trimmed send, draft kept on
  failure with status-derived copy, 404 copy, duplicate-submit guard, internal
  mode with staff-only banner, Ctrl/⌘+Enter vs Enter, length cap, read-only
  state.
- `MessageList` — sender labels, timestamps, internal-note labelling,
  attachment references, earlier-page control, empty state, reduced-motion
  render.
- `InboxPage` — rows from the API (status/priority/assignee), loading, empty,
  retryable error, 403, conversation selection + thread load, back navigation,
  starting a missing conversation, public reply and internal note against the
  API, failed send keeping the draft, viewer and non-assigned-agent read-only
  states, server-side search/filters, pagination clearing the selection,
  workspace switch dropping the selected thread, header ticket/customer links.
- Document service — list query construction (filters, truncated search,
  encoded ids), multipart `FormData` with the `file` field and optional
  `articleId`, reprocess/download/delete routes, abort-signal forwarding.
- `KnowledgeBasePage` — rows and complete per-status counts, loading, empty,
  retryable error, 403, viewer no-request state, debounced server search,
  processing/extraction filters, server pagination, failed extraction rendering,
  upload type/size validation before any request, successful upload + list
  refresh, upload failure kept in the dialog, detail read with extracted text,
  attached-article title resolution, confirmed delete, reprocess, index outcome,
  agent action visibility, authenticated download, workspace switch without
  stale rows.
- `AiPage` — retrieval/indexing facts, 30-day AI activity from the analytics
  overview, passage inventory with server filters, confirmed purge + status
  refresh, retryable status failure, configuration limitation copy, playground
  answer with citations/model/token evidence, abstention reason, duplicate-submit
  guard, provider-failure copy with the question retained, agent scoping
  (playground only, no RAG/analytics read), viewer access with no requests.
- Theme utilities — resolution and DOM application.

Not covered: pixel-level visual regressions, and automated end-to-end tests of
the logged-in flows (verified manually in the browser against the real API).
Dashboard component tests mock the analytics service; the browser run used the
actual Prompt 18 endpoints and real ticket records.

---

## 19. Extending the frontend (Prompt 25)

1. **Add the route** in `route-paths.ts`, the page in `features/<domain>/pages/`
   and a child route under `AppLayout` (`lazy()`), then enable the nav entry.
2. **Add the service** in `features/<domain>/<domain>.service.ts` with the
   exact backend path and the server’s response types; never build URLs in
   components.
3. **Reuse the design system** — Card/Table/Tabs/Field/Badge/EmptyState cover
   most list and form surfaces; add a variant before adding a component. The
   dashboard's KPI/status/chart pieces are analytics-specific, not generic
   dashboard primitives.
4. **Wire mutations** through `useToast()` for success, `ErrorState`/`Field`
   for failure, and `ConfirmDialog` for anything destructive.
5. **Keep the tenant honest:** read `workspaceId` from the active workspace or
   the route, and let the server authorize it; never send a client-decided
   role or user id.
6. **Test the contract:** render the component with Testing Library and assert
   the accessible behaviour (name, state, keyboard path), not class names.

---

## 20. Known limitations

- **Staff signup and staff email verification screens are not implemented.** The
  backend supports `POST /auth/register` and `POST /auth/verify-email`; no staff
  UI was built (Prompt 20 scoped authentication UI to sign-in, session, sign-out
  and workspace access), and `/verify-email` does not exist for staff. The
  **customer** portal does have registration and `/customer/:slug/verify-email`
  (see §21).
- **Workspace invitations/member management are backend-limited** — no invite
  endpoints exist, so no UI exists (see §9).
- **Password-reset completion was not verified end-to-end in a browser**
  because the development email provider keeps the one-time token in an
  in-process outbox with no HTTP access. The request endpoint, malformed-link
  state and real invalid/expired-token response were verified; a real inbox is
  needed to complete a reset.
- **Dashboard counts have mixed scopes by backend design.** `total`, `byStatus`,
  active backlog and customer totals cover all current workspace records;
  period counts and durations are window-scoped. The UI labels this, but an
  admin should not read the status mix as “status within the selected range”.
- **The dashboard consumes only overview/tickets/performance.** AI analytics
  (`/analytics/ai`) and the CSV ticket report exist but are outside Prompt 21's
  dashboard scope; no report-builder UI was added.
- **Analytics is not available to agents/viewers** (`analytics.view` is
  owner/admin). Those roles see the 403 surface on `/dashboard`; a role-specific
  landing surface is a later product decision.
- **Custom windows are capped at 366 days** and always computed in UTC; the
  workspace timezone string is not used for bucketing (server limitation).
- **Workspace settings/rename UI is not included** (the `PATCH /workspaces/:id`
  backend route exists; settings screens belong to a later prompt).
- **Escalations, settings and a separate analytics report page have no routes
  yet**; their nav entries are `aria-disabled` so nothing 404s. Customers,
  tickets, the conversation inbox, the knowledge base and AI management are live
  at `/customers`, `/tickets`, `/inbox`, `/knowledge-base` and `/ai`; the
  analytics *dashboard* is `/dashboard`.
- **Knowledge-base article authoring has no UI.** The Prompt 11 article and
  category APIs (create/edit/publish/archive/revisions) exist, but Prompt 24
  scopes the knowledge-base surface to document management; only the single
  article read is consumed, to label a document's attach-point.
- **The document list has no sort control** — the API accepts no sort parameter
  and always returns newest first — and deletion is terminal (bytes purged,
  metadata retained) with no archive/restore endpoint.
- **Upload has no byte-level progress** (the transport is `fetch`) and no
  article picker, although the API supports an optional `articleId`. The client
  size check mirrors the server default (10 MiB); the server's 413 remains
  authoritative when a deployment overrides `FILE_UPLOAD_MAX_BYTES`.
- **There is no AI configuration endpoint**, so model selection, workspace
  instructions/prompt editing, confidence thresholds and escalation settings
  are read-only deployment facts (or not exposed at all). The `/ai` page says so
  instead of pretending to save settings.
- **AI usage is windowed.** The only source is
  `analytics/overview?range=30d` → `ai`; there is no lifetime total, and the
  metrics require `analytics.view` (owner/admin).
- **Article indexing has no UI** and per-conversation AI testing is not exposed:
  `agent/ask` with a `conversationId` can evaluate escalation/handoff rules, so
  the playground stays knowledge-only.
- **No ticket-creation form.** `POST …/tickets` exists and is permitted for
  owner/admin/agent, but Prompt 22 scopes the ticket UI to listing, detail and
  the status/priority/resolve/reopen actions. Ticket editing (subject,
  description, category, tags, due date) is likewise not exposed although
  `PATCH …/tickets/:id` supports it.
- **Ticket assignment is not editable.** No member-directory endpoint exists to
  populate valid assignees, so the UI only displays the assignee reference.
- **No ticket history/audit timeline.** Audit entries are written by the
  backend, but no read endpoint exposes them; inventing events is not an option
  and reading internal audit data would bypass permission boundaries.
- **Customer deletion is archival.** The backend has no hard delete; “Archive”
  is a soft delete with a restore path, and archived customers are reachable
  through the archive filter rather than the detail route (which 404s them).
- **Customer `metadata` is read-only.** The API accepts a key/value bag, but an
  arbitrary metadata editor is outside Prompt 22's scope; the detail page shows
  the stored keys.
- **Ticket screens send no messages.** Messaging lives in the inbox (§12); the
  ticket detail links there instead of duplicating the composer.
- **Related tickets are capped** at the five most recent with the API's total
  shown; the ticket list itself has no customer column because the DTO carries
  only `customerId` and there is no batch customer lookup.
- **The notification bell is read-only** — it shows the caller’s real unread
  count; there is no notification-centre route yet (the `/inbox` route is the
  conversation inbox, not the notification feed).
- **No React Query / server cache**; each surface fetches what it renders.
- **No real-time messaging.** The backend ships no Socket.IO server (verified:
  no dependency, no server instance, `sockets/` is a README), so the inbox uses
  REST only, states the limitation in the UI and offers manual refresh instead
  of polling. See §12 and `docs/architecture.md`.
- **Single-pane inbox below `lg`.** On mobile/tablet the list and the selected
  thread swap (with a back control) instead of sitting side by side; that is the
  intended responsive behaviour, not a missing feature.
- **Conversation-level actions do not exist in the backend** — no read state,
  assignment, status or archive per conversation, so the inbox shows the
  ticket's state and links to the ticket page for lifecycle actions.
- **No message preview in the conversation list** (the DTO has no preview
  field), no message editing/deletion UI, no attachment upload, and message
  search is conversation-scoped only.
- **Viewer/agent read-only inbox states were unit-tested, not browser-tested** —
  the development seed contains no viewer account, so the 403 and read-only
  browser paths stay unverified.
- **No visual/browser regression tests**; verification is typecheck, lint,
  unit tests and a production build.
- `workspace.settings.timezone` is a free-form server string, so the UI shows
  it as-is instead of formatting dates per workspace timezone.

## 20. Customer portal (Prompt 26)

A second, independent experience for the people who receive support. It shares the
component library and tokens but **not** the session, the HTTP client, the guard or
the layout.

### Routes (`app/router.tsx`, all lazy)

| Path | Guard | Screen |
| --- | --- | --- |
| `/customer/:workspaceSlug/login` | none | `CustomerLoginPage` |
| `/customer/:workspaceSlug/register` | none | `CustomerRegisterPage` (ends on verification-required) |
| `/customer/:workspaceSlug/verify-email` | none | `CustomerVerifyEmailPage` (email link) |
| `/customer/:workspaceSlug/forgot-password` | none | `CustomerForgotPasswordPage` |
| `/customer/:workspaceSlug/reset-password` | none | `CustomerResetPasswordPage` (email link) |
| `/customer/:workspaceSlug` | `RequireCustomerAuth` → dashboard | redirect |
| `/customer/:workspaceSlug/dashboard` | `RequireCustomerAuth` | `CustomerDashboardPage` |
| `/customer/:workspaceSlug/tickets` | `RequireCustomerAuth` | `CustomerTicketsPage` |
| `/customer/:workspaceSlug/tickets/:ticketId` | `RequireCustomerAuth` | `CustomerTicketDetailPage` |
| `/customer/:workspaceSlug/profile` | `RequireCustomerAuth` | `CustomerProfilePage` |

`RequireAuth` never wraps these paths, and `RequireCustomerAuth` never wraps a
workspace path. Each guard resolves its own session (staff `authService.getCurrentUser`,
customer `customerAuthService.me`) against its own token store.

### Session and transport

- `services/customer-http-client.service.ts` — customer-only transport: in-memory
  access token, `credentials: 'include'` for the `customer_refresh_token` cookie,
  single-flight refresh at `…/auth/refresh`, **one** retry after a `401`, then
  session end + listener notification. It never calls `/api/v1/auth/refresh`.
- `features/customer-portal/customer-session.store.ts` — zustand store with
  `bootstrap(slug)` (cookie → access token → `/me`), `startSession`, `updateProfile`,
  `signOut`, `reset`. `status` distinguishes `loading` / `anonymous` / `error` so the
  guard can show a spinner or a retryable failure instead of a false logout.
- `usePortalInfo(slug)` resolves the public workspace identity before rendering a
  form, so an unknown portal shows "Portal not found" rather than a form that can
  only fail.

### Screens

- **Auth** (`CustomerAuthShell`): workspace name, one focused task, theme toggle.
  Sign-in links to registration and password recovery; an unverified login shows a
  verification notice with a resend action and still creates no session.
- **Account security** (`CustomerAuthShell`, public): the verification page submits
  the URL token once and renders loading/success/invalid states; the forgot-password
  page shows the server's generic wording; the reset page validates password +
  confirmation, handles expired links with "request a new link", and returns to
  sign-in with a success notice. Tokens are never written to storage.
- **Dashboard**: four counts (total/open/in-progress/resolved+closed) and five
  recent requests, all from `GET …/dashboard`; empty state opens the new-request
  dialog.
- **Requests**: server-side search + status filter + pagination, card rows showing
  number, subject, status and updated time. "New request" is a two-field dialog
  (`NewRequestDialog`); on success it navigates to the new request.
- **Request detail**: original description, `TicketThread` (public messages only —
  the client has no internal-note branch), `ReplyComposer` (PUBLIC by definition,
  draft preserved on failure, duplicate submit blocked), and a details card with
  status/reference timestamps. A foreign or archived id renders one
  "Request not available" state, matching the API's indistinguishable `404`.
- **Profile**: `name` and `phone` editable, email read-only (verified at
  activation), workspace and account dates, and a note that password-reset links
  are sent to that address.

### Motion, responsiveness, accessibility

- Framer Motion is used only through existing primitives (`PageTransition`,
  `messageVariants`) inside lazy customer chunks, so it adds nothing to the staff
  entry bundle; `useReducedMotion()` collapses message animation.
- One-column phone layout with horizontal section tabs (no drawer); dialog and
  cards are full-width and stack below `sm`.
- Every input has an associated label (or `sr-only` label), errors are wired through
  `aria-describedby`/`aria-invalid`, the thread is an `aria-live` log, loading states
  announce via `role="status"`, and the layout has a skip link.

### Limitations

- No attachments, no customer-side status changes, no real-time updates (REST +
  refresh), no customer reply notifications. Account-security email exists, but
  real SMTP/SES delivery is unverified in this repository.
- The staff ticket detail labels portal-opened tickets "Customer (self-service
  portal)" using `TicketDto.createdByType`; the staff list has no such column.
- Browser verification of the portal was limited to the flows described in the
  Prompt 26 report; there are no visual regression tests.

## 21. Notifications UI (Prompt 28)

### Staff header centre

`layouts/components/notification-button.tsx` replaced the Prompt 19 status-only
bell with a real notification centre. It is still a single header control, so
nothing else in the shell changed:

- the badge reads `GET /notifications/unread-count` on mount and on workspace
  change (failures hide the count rather than invent one);
- opening the panel loads `GET /notifications?limit=10` (newest first) and
  re-reads the count; the panel is a labelled `role="dialog"` with a disclosure
  trigger (`aria-expanded`/`aria-controls`), Escape close and outside-click
  dismiss;
- unread rows get a filled dot, a tint and a `Mark … as read` button; the footer
  action calls `POST /notifications/read-all` and disables itself at zero unread;
- activating a ticket row navigates to `/tickets/:id` (conversations open
  `/inbox`); escalations have no staff detail route, so they only mark read — no
  dead link is fabricated;
- loading, empty (“No notifications yet”) and error-with-retry states are real
  states of the request, never placeholders.

### Customer portal

- The portal navigation gains a `Notifications` tab with a server-backed unread
  badge (`features/customer-portal/customer-notification.store.ts` re-reads the
  count after every portal navigation — never a local increment).
- `pages/customer/customer-notifications.page.tsx` (own lazy chunk, `/customer/:workspaceSlug/notifications`) lists
  the customer's notifications newest first with unread/read styling, `View
  request` links to the related ticket, per-item mark-as-read, mark-all-read, a
  `Load older notifications` control for server pagination, and loading/empty/
  error/retry states.
- The preferences card uses the existing `Switch` primitive for the two channel
  switches, shows a `Preferences saved.` status, surfaces save failures inline,
  and states in copy that account-security email is always sent.
- No new animation library and no extra global bundle: the page is its own
  chunk (~9.9 kB gzip 3.5 kB) and reuses `PageTransition`, `Switch`, `Alert`,
  `Card`, `Skeleton`, `EmptyState` and `ErrorState`. `prefers-reduced-motion`
  continues to apply through the existing CSS/`useReducedMotion` setup.

### Tests

- `layouts/components/notification-button.test.tsx` — real badge, inbox load,
  single read, mark-all, ticket navigation, empty and error/retry states.
- `pages/customer/customer-notifications.page.test.tsx` — list + ticket links,
  empty, error/retry, single read, mark-all, preference update, security-email
  copy, preference save failure and preference load failure.

The suite is 377 tests (`npm test`), all passing.

## 22. Ticket attachment UI (Prompt 29)

### Customer portal

| Piece | Location | Responsibility |
| --- | --- | --- |
| `AttachmentPicker` | `features/customer-portal/components/attachment-picker.tsx` | File input + drag-and-drop, selected-file list with name/type/size, per-file remove, policy copy (`PDF, PNG, JPEG, TXT, CSV or DOCX · up to 10 MB each · up to 5 files`), `n/5` counter, inline validation |
| `attachment-selection.ts` | `features/customer-portal/attachment-selection.ts` | Pure merge/validate rules (extension, empty, size ceiling, duplicates, count) — unit-tested without a DOM |
| `attachment.service.ts` | `features/customer-portal/attachment.service.ts` | `FormData` upload, bounded `discardStagedUploads`, download |
| `AttachmentList` | `features/shared/attachment-list.tsx` | Read-only display used by customer and staff surfaces: icon, safe filename, `PDF · 2.0 KB`, download button with per-file busy/error state |
| `ReplyComposer` | `features/customer-portal/components/reply-composer.tsx` | Owns picker + text, sends `body` **plus** `attachmentIds`; the picker resets only after a successful send |
| `NewRequestDialog` | `features/customer-portal/components/new-request-dialog.tsx` | Uploads staged files first, then submits the ticket with the returned ids; discarded if the ticket fails |

- Uploads happen in one multipart request per submission (no fake progress bar: the state is
  `idle → uploading → done/error`, because the platform `fetch` exposes no byte progress).
  A disabled control prevents duplicate submissions.
- Selecting an unsupported, empty or oversized file keeps the previous selection intact and
  shows the exact reason (the same rules the server enforces).
- The ticket detail page renders “Attachments” for the request itself and inside each
  message; downloads stream through the authenticated endpoint and save via the shared
  `downloadBlob` helper, with an inline error if the request fails.
- Accessibility: the file input is labelled `Attachments`, the drop zone is keyboard
  reachable, remove buttons carry `Remove <filename>` labels, and the list is a `<ul>` with
  real text (no colour-only status).
- Mobile: the picker and attachment rows wrap within the existing card; the portal has no
  horizontal overflow at 390 px (verified).
- Motion stays on the existing `PageTransition`/`messageVariants` setup; nothing new was
  added to the entry bundle.

### Staff

- `use-ticket-attachments.ts` loads `GET /workspaces/:id/tickets/:ticketId/attachments`;
  the conversation panel shows a “Files submitted with TKT-######” strip above the thread.
- `MessageList` renders each message's `attachments` (server-resolved DTOs) through the same
  shared `AttachmentList`, so staff and customers see identical, storage-key-free metadata.
- `inbox.service.ts` gained `listTicketAttachments` and `downloadAttachment`; no new staff
  upload path was introduced (staff still attach library files through the existing flows).

### Tests

- `attachment-picker.test.tsx` (9) — selection, multiple files, drag-and-drop, invalid
  extension, oversized, empty, duplicate, remove, count ceiling.
- `attachment-list.test.tsx` (4) — metadata rendering, download success, download failure,
  empty state.
- `message-list.test.tsx` (6) — message attachments, visibility labels, download wiring.
- `customer-ticket-detail.page.test.tsx` — ticket-level attachment card, reply with
  attachment, download failure.

## 23. Final audit and polish (Prompt 30)

This pass changed no architecture, no service boundary and no dependency. What it
fixed, and what it verified:

- **Undefined utility removed.** The customer portal header used `z-header`, a
  class that does not exist in the token layer (`global.css` defines `z-sticky`,
  `z-drawer`, `z-modal`, `z-toast`, `z-tooltip`). It now uses `z-sticky`, so the
  sticky header participates in the documented stacking order instead of
  relying on DOM order.
- **Reciprocal ticket ⇄ inbox navigation.** A staff member opening a ticket had
  no path to its conversation (the conversation lives in the inbox). The ticket
  header now offers **Conversation**, and the inbox opens the handed-over thread
  when it is in the authorized list; when it is not, it says so explicitly.
  Covered by two inbox tests and two ticket-detail tests.
- **Dead code removed.** `features/dashboard/components/api-status-card.tsx` had
  no importer and no test (the dashboard reads analytics, not a health probe).
  The `features/dashboard/` directory is gone.
- **Validation driver made runnable.** `scripts/verify-validation.ts` statically
  imported the app, so it read `process.env` before it could set `PORT` and
  failed at boot. It now sets a port and imports the server modules dynamically
  (the pattern the other drivers use), and is exposed as
  `npm run verify:validation`.
- **Documentation corrected.** The customer portal is no longer described as
  "not implemented", the test counts are the real ones (377 tests / 59 files),
  the index script's collection count matches the registry (21) and the honest
  external-dependency status lives in `docs/production-readiness.md` §14.
- **Verified as-is (no change needed):** design tokens and spacing rhythm across
  the portal pages, shared `Field`/`Alert`/`EmptyState`/`ErrorState` usage,
  focus-visible rings, dialog focus trap and Escape handling, `aria-live`
  loading/status announcements, reduced-motion handling in `TicketThread` and
  `MessageList`, and the lazy route split (the portal pages, the inbox and the AI
  playground are separate chunks; Framer Motion stays in the shared `motion`
  chunk and is absent from the entry bundle).
- **Bundle after the audit:** entry `437.26 kB` (`137.40 kB` gzip), `motion`
  `127.40 kB` (`42.00 kB` gzip) loaded only by `/inbox` and `/ai`. Removing dead
  code did not change the entry size (it was never imported).
- **Not changed on purpose:** no new animation library, no React Query, no
  optimistic UI, no client-side filtering, no new endpoint. The ticket detail
  page still does not embed the conversation — duplicating the inbox thread was
  rejected as unnecessary surface.

### Browser verification performed for this audit

Real stack (MongoDB 27777, API 8000, Vite 5173, seeded dev data), driven through
the packaged browser:

- **Customer** — registered a customer, verified through the dev outbox link,
  signed in, loaded the dashboard, opened a request with a PNG + PDF, downloaded
  a stored attachment (authorized `200`), replied with a TXT attachment (staged
  `201`, message `201`), toggled an email preference (“Preferences saved.”),
  updated the phone number (`PATCH … 200`), signed out and confirmed a protected
  URL redirects to the portal login.
- **Staff** — signed in, saw the customer-created ticket in the list with the
  creator marked *Customer (self-service portal)*, used the new **Conversation**
  action (thread opened, “Files submitted with TKT-000001” strip present),
  downloaded the customer's PDF (`200`), sent a public reply, added an internal
  note (labelled *Internal note · staff only*), and saw exactly two staff
  notifications (new ticket, new customer reply).
- **Confidentiality** — as the customer again: the public reply and its
  attachment were visible, the internal note was absent, one unread notification
  matched the reply only, and marking it read returned “You have no unread
  notifications.”
- **Responsive** — 360×760, 390×844, 768×1024, 1024×800 and 1440×900 on the
  portal dashboard/requests/ticket detail/notifications/profile and the staff
  tickets/ticket detail/inbox: `scrollWidth − clientWidth = 0` and no element
  extending past the viewport at every size. The staff mobile drawer was
  verified by state (open → scrim + `translate-x-0`, Escape → closed); its
  animated geometry cannot be measured in a hidden background tab because CSS
  transitions are frozen there.
- **Accessibility (measured)** — every control on the portal ticket page has an
  accessible name, decorative SVGs are `aria-hidden`, and the dialog exposes
  `aria-modal`, a labelled title/description, moves focus inside and locks body
  scroll, and Escape closes it (restoring the scroll lock). Tab traversal and
  focus-ring rendering could not be exercised because key events are not
  delivered to a hidden tab; the focus-visible utilities and the modal focus
  trap are covered by the component tests instead.
- **Not moved:** card titles remain `h3` under the page `h1` (valid HTML; the
  heading-order best-practice nit would require changing the shared `CardTitle`
  across every screen, which this audit deliberately avoided).
