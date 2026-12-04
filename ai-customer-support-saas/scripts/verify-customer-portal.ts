/**
 * Customer Portal verification driver (Prompt 26) — HTTP-level, real flows.
 *
 * Boots its own in-memory mongod + the REAL Express app on an ephemeral port,
 * creates workspaces through the real workspace API, registers customers
 * through the real portal endpoints, and exercises the whole surface:
 *
 *   1.  Portal identity by slug (active / unknown / malformed)
 *   2.  Registration: new account, duplicate, weak password, mass-assignment,
 *       claiming a staff-managed customer record (same id, history kept)
 *   3.  Login: success, wrong password, unknown email (identical generic 401),
 *       blocked account (403), no credential leakage in any body
 *   4.  Cookie: HttpOnly, path-scoped to the portal, SameSite, no JSON token
 *   5.  Session: /me, profile update, email immutability, unknown-field reject
 *   6.  Token separation: workspace token rejected by portal routes, customer
 *       token rejected by every staff route (workspace, analytics, AI, KB)
 *   7.  Tenant isolation: the same customer cannot use another workspace's
 *       slug; a second tenant's ticket is 404; cross-customer tickets are 404
 *   8.  Tickets: create (server-derived customer + status), list own only,
 *       detail, internal fields absent from every customer DTO
 *   9.  Messages: customer reply is PUBLIC/CUSTOMER, staff PUBLIC reply and
 *       INTERNAL note are written through the STAFF API, the customer thread
 *       returns only PUBLIC messages and never the internal body
 *  10.  Dashboard: real per-status counts, recent list
 *  11.  Refresh rotation, reuse detection (family revoked), logout invalidation
 *  12.  Archive behavior: archived ticket reads as 404 across portal paths
 *  13.  Audit trail: customer actions recorded with actorType CUSTOMER
 *  14.  Regressions: existing workspace auth/customer/ticket flows still work
 *
 * Server code is imported DYNAMICALLY inside main() AFTER MONGODB_URI is set
 * (env.config.ts freezes process.env at module-evaluation time).
 */
import type { Server } from 'node:http';

import { MongoMemoryServer } from 'mongodb-memory-server';

interface Check {
  name: string;
  pass: boolean;
}

const checks: Check[] = [];

function record(name: string, pass: boolean): void {
  checks.push({ name, pass });
  // eslint-disable-next-line no-console -- verification driver output
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`);
}

interface HttpResult {
  status: number;
  body: Record<string, unknown>;
  headers: Map<string, string>;
  setCookies: string[];
  text: string;
}

async function http(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  options: { body?: unknown; token?: string; cookie?: string } = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (options.token !== undefined) headers['authorization'] = `Bearer ${options.token}`;
  if (options.cookie !== undefined) headers['cookie'] = options.cookie;
  // Unique IP per request defeats cross-check rate-limit coupling.
  headers['x-forwarded-for'] = `10.26.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;

  const response = await fetch(url, {
    method,
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const setCookies: string[] =
    typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    body = { raw: text };
  }
  const headersMap = new Map<string, string>();
  response.headers.forEach((value, key) => headersMap.set(key.toLowerCase(), value));
  return { status: response.status, body, headers: headersMap, setCookies, text };
}

function assert(condition: boolean): void {
  if (!condition) throw new Error('assertion failed inside test steps');
}

function cookieValue(setCookies: string[], name: string): string | undefined {
  const line = setCookies.find((cookie) => cookie.startsWith(`${name}=`));
  if (line === undefined) return undefined;
  return line.slice(name.length + 1).split(';')[0];
}

function cookieLine(setCookies: string[], name: string): string {
  return setCookies.find((cookie) => cookie.startsWith(`${name}=`)) ?? '';
}

interface CustomerPayload {
  id?: string;
  name?: string;
  email?: string;
  phone?: string | null;
  status?: string;
  emailVerified?: boolean;
}

interface TicketPayload {
  id?: string;
  number?: string;
  subject?: string;
  description?: string;
  status?: string;
  agentId?: unknown;
  createdById?: unknown;
  resolutionNote?: unknown;
  tags?: unknown;
  priority?: unknown;
  createdAt?: string;
  resolvedAt?: string | null;
  closedAt?: string | null;
}

interface MessagePayload {
  id?: string;
  body?: string;
  senderType?: string;
  authorName?: string;
  visibility?: unknown;
  senderId?: unknown;
  conversationId?: unknown;
}

function dataOf(result: HttpResult): Record<string, unknown> {
  return (result.body['data'] as Record<string, unknown> | undefined) ?? {};
}

function customerOf(result: HttpResult): CustomerPayload {
  return (dataOf(result)['customer'] as CustomerPayload | undefined) ?? {};
}

/**
 * Customer-ticket endpoints return the ticket DTO directly as `data` (no
 * `{ ticket }` wrapper — that is the STAFF contract), so read `data` itself.
 */
function ticketOf(result: HttpResult): TicketPayload {
  return dataOf(result) as TicketPayload;
}

function itemsOf(result: HttpResult): TicketPayload[] {
  const items = dataOf(result)['items'];
  return Array.isArray(items) ? (items as TicketPayload[]) : [];
}

function messageItemsOf(result: HttpResult): MessagePayload[] {
  const items = dataOf(result)['items'];
  return Array.isArray(items) ? (items as MessagePayload[]) : [];
}

async function main(): Promise<void> {
  const memoryServer = await MongoMemoryServer.create({
    instance: { ip: '127.0.0.1', port: 0, dbName: 'verify_customer_portal' },
  });

  const expectedUri = memoryServer.getUri('verify_customer_portal');
  process.env['MONGODB_URI'] = expectedUri;
  process.env['RATE_LIMIT_MAX_REQUESTS'] = '10000';
  const port = 4022;
  process.env['PORT'] = String(port);
  // Prompt 27: portal accounts must verify their email before signing in, so
  // this driver reads the real links from the dev mail-capture provider and
  // allows several links per account inside one run.
  process.env['EMAIL_PROVIDER'] = 'log';
  process.env['CUSTOMER_AUTH_EMAIL_COOLDOWN_SECONDS'] = '0';

  let httpServer: Server | undefined;
  const { startServer } = await import('../server/src/server.js');
  const { env } = await import('../server/src/config/env.config.js');
  if (env.MONGODB_URI !== expectedUri) {
    throw new Error('env.MONGODB_URI mismatch — aborting to protect foreign databases');
  }

  httpServer = await startServer();
  const api = (path: string): string => `http://127.0.0.1:${port}/api/v1${path}`;

  const { CustomerModel } = await import('../server/src/modules/customers/customer.model.js');
  const { TicketModel } = await import('../server/src/modules/tickets/ticket.model.js');
  const { MessageModel, ConversationModel } = await import(
    '../server/src/modules/conversations/conversation.model.js'
  );
  const { CustomerSessionModel } = await import(
    '../server/src/modules/customer-portal/customer-session.model.js'
  );
  const { AuditLogModel } = await import('../server/src/modules/audit-logs/audit-log.model.js');
  const { logEmailProvider } = await import(
    '../server/src/modules/notifications/email/log-email.provider.js'
  );

  const PASSWORD = 'Str0ngPass!42';
  const CUSTOMER_PASSWORD = 'PortalPass123';
  const REFRESH_COOKIE = 'customer_refresh_token';

  async function newUser(name: string, email: string): Promise<string> {
    const reg = await http('POST', api('/auth/register'), {
      body: { name, email, password: PASSWORD },
    });
    assert(reg.status === 201);
    const login = await http('POST', api('/auth/login'), {
      body: { email, password: PASSWORD },
    });
    assert(login.status === 200);
    const token = (login.body['data'] as { tokens?: { accessToken?: string } } | undefined)?.tokens
      ?.accessToken;
    assert(typeof token === 'string');
    return token;
  }

  async function newWorkspace(token: string, name: string, slug: string): Promise<string> {
    const created = await http('POST', api('/workspaces'), { token, body: { name, slug } });
    if (created.status !== 201) {
      // eslint-disable-next-line no-console
      console.log('WORKSPACE CREATE FAILED', created.status, JSON.stringify(created.body));
    }
    assert(created.status === 201);
    const workspace = (created.body['data'] as { workspace?: { id?: string } } | undefined)?.workspace;
    assert(typeof workspace?.id === 'string');
    return workspace.id;
  }

  async function staffTicket(
    token: string,
    workspaceId: string,
    customerId: string,
    subject: string,
  ): Promise<string> {
    const created = await http('POST', api(`/workspaces/${workspaceId}/tickets`), {
      token,
      body: { customerId, subject, description: 'Staff-opened ticket for portal verification.' },
    });
    assert(created.status === 201);
    // STAFF ticket responses wrap the DTO in `{ ticket }` (the portal contract
    // returns the DTO directly — see ticketOf).
    const id = (dataOf(created)['ticket'] as TicketPayload | undefined)?.id;
    assert(typeof id === 'string');
    return id;
  }

  function bearer(token: string) {
    return (method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<HttpResult> =>
      http(method, api(path), { token, ...(body !== undefined ? { body } : {}) });
  }

  /** Latest one-time token captured by the dev provider for an address. */
  function latestPortalToken(email: string): string {
    const messages = logEmailProvider.sentMessages();
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message !== undefined && message.to === email) {
        const match = /token=([a-f0-9]{64})/.exec(message.text);
        if (match?.[1] !== undefined) return match[1];
      }
    }
    throw new Error(`No portal account email captured for ${email}`);
  }

  /** Completes the Prompt 27 verification step for a freshly registered account. */
  async function verifyPortalEmail(portal: (path: string) => string, email: string): Promise<void> {
    const verified = await http('POST', portal('/auth/verify-email'), {
      body: { token: latestPortalToken(email) },
    });
    assert(verified.status === 200);
  }

  /** Signs in a verified portal account and returns its access token. */
  async function portalLogin(portal: (path: string) => string, email: string): Promise<string> {
    const login = await http('POST', portal('/auth/login'), {
      body: { email, password: CUSTOMER_PASSWORD },
    });
    assert(login.status === 200);
    const token = (dataOf(login)['tokens'] as { accessToken?: string } | undefined)?.accessToken;
    assert(typeof token === 'string');
    return token;
  }

  try {
    // ── Actors & tenants ──────────────────────────────────────────────────
    const ownerToken = await newUser('Ada Acme', 'ada26@acme.example');
    const acmeId = await newWorkspace(ownerToken, 'Acme Portal 26', 'acme-portal-26');
    const rivalToken = await newUser('Eve Rival', 'eve26@rival.example');
    const rivalId = await newWorkspace(rivalToken, 'Rival Portal 26', 'rival-portal-26');
    const staff = bearer(ownerToken);

    const acmePortal = (path: string): string => api(`/customer-portal/acme-portal-26${path}`);
    const rivalPortal = (path: string): string => api(`/customer-portal/rival-portal-26${path}`);

    // ── 1. Portal identity ────────────────────────────────────────────────
    const info = await http('GET', acmePortal(''));
    record(
      'portal: active workspace slug resolves to its display identity (200)',
      info.status === 200 &&
        (dataOf(info)['workspace'] as { name?: string; slug?: string } | undefined)?.slug ===
          'acme-portal-26' &&
        (dataOf(info)['workspace'] as { name?: string } | undefined)?.name === 'Acme Portal 26',
    );
    record('portal: unknown slug is 404', (await http('GET', api('/customer-portal/no-such-tenant'))).status === 404);
    record(
      'portal: malformed slug is 404 (no 500, no oracle)',
      (await http('GET', api('/customer-portal/Bad_Slug!'))).status === 404,
    );

    // ── 2. Registration ───────────────────────────────────────────────────
    const EMAIL_A = 'rosa26@customer.example';
    const registered = await http('POST', acmePortal('/auth/register'), {
      body: { name: 'Rosa Customer', email: EMAIL_A, password: CUSTOMER_PASSWORD },
    });
    const rosa = customerOf(registered);
    record(
      'register: new customer account created unverified, no session (201)',
      registered.status === 201 &&
        rosa.email === EMAIL_A &&
        rosa.status === 'active' &&
        rosa.emailVerified === false &&
        dataOf(registered)['emailVerificationRequired'] === true &&
        dataOf(registered)['verificationEmailAccepted'] === true,
    );
    record(
      'register: no access token or refresh cookie is issued before verification',
      dataOf(registered)['tokens'] === undefined &&
        cookieValue(registered.setCookies, REFRESH_COOKIE) === undefined &&
        !registered.text.includes('accessToken'),
    );
    record(
      'register: response never contains a password hash, refresh token or session id',
      !registered.text.includes('passwordHash') &&
        !registered.text.includes('refreshToken') &&
        !registered.text.includes('tokenHash'),
    );

    await verifyPortalEmail(acmePortal, EMAIL_A);
    const rosaToken = await portalLogin(acmePortal, EMAIL_A);
    record(
      'verification: the emailed link verifies the account and sign-in works',
      typeof rosaToken === 'string',
    );

    const rosaLogin = await http('POST', acmePortal('/auth/login'), {
      body: { email: EMAIL_A, password: CUSTOMER_PASSWORD },
    });
    const cookie = cookieValue(rosaLogin.setCookies, REFRESH_COOKIE);
    const rawCookie = cookieLine(rosaLogin.setCookies, REFRESH_COOKIE);
    record(
      'login: refresh token is an HttpOnly, portal-path-scoped cookie',
      typeof cookie === 'string' &&
        rawCookie.toLowerCase().includes('httponly') &&
        rawCookie.toLowerCase().includes('path=/api/v1/customer-portal') &&
        rawCookie.toLowerCase().includes('samesite=lax'),
    );
    record(
      'login: refresh token is NOT returned in the JSON body',
      !rosaLogin.text.includes(cookie ?? '__missing__'),
    );

    const duplicate = await http('POST', acmePortal('/auth/register'), {
      body: { name: 'Rosa Again', email: EMAIL_A, password: CUSTOMER_PASSWORD },
    });
    record('register: duplicate email is 409', duplicate.status === 409);
    record(
      'register: weak password is 422',
      (
        await http('POST', acmePortal('/auth/register'), {
          body: { name: 'Weak', email: 'weak26@customer.example', password: 'password' },
        })
      ).status === 422,
    );
    record(
      'register: client-supplied workspaceId/status/passwordHash rejected (422)',
      (
        await http('POST', acmePortal('/auth/register'), {
          body: {
            name: 'Sneaky',
            email: 'sneaky26@customer.example',
            password: CUSTOMER_PASSWORD,
            workspaceId: rivalId,
            status: 'active',
            passwordHash: 'x',
          },
        })
      ).status === 422,
    );

    // Claim an existing staff-managed record, preserving its history.
    const claimEmail = 'ivan26@customer.example';
    const staffCreatedCustomer = await CustomerModel.create({
      workspaceId: acmeId,
      name: 'Ivan Pre-created',
      email: claimEmail,
    });
    const staffCreatedTicket = await staffTicket(
      ownerToken,
      acmeId,
      staffCreatedCustomer._id.toHexString(),
      'Existing staff ticket for claim verification',
    );
    const claimed = await http('POST', acmePortal('/auth/register'), {
      body: { name: 'Ivan Claimed', email: claimEmail, password: CUSTOMER_PASSWORD },
    });
    const ivan = customerOf(claimed);
    record(
      'register: staff-managed record is claimed (same customer id, 201)',
      claimed.status === 201 && ivan.id === staffCreatedCustomer._id.toHexString(),
    );
    record(
      'register: claimed record keeps its existing display name',
      ivan.name === 'Ivan Pre-created',
    );
    record(
      'register: claimed record starts unverified and gets no session',
      claimed.status === 201 && ivan.emailVerified === false && dataOf(claimed)['tokens'] === undefined,
    );
    await verifyPortalEmail(acmePortal, claimEmail);
    const ivanToken = await portalLogin(acmePortal, claimEmail);
    record(
      'register: the claimed account verifies and signs in to its existing history',
      typeof ivanToken === 'string',
    );
    const ivanTickets = await http('GET', acmePortal('/tickets'), { token: ivanToken });
    record(
      'register: claimed customer sees the pre-existing staff-opened ticket',
      ivanTickets.status === 200 && itemsOf(ivanTickets).some((t) => t.id === staffCreatedTicket),
    );

    // ── 3. Login ──────────────────────────────────────────────────────────
    const wrongPassword = await http('POST', acmePortal('/auth/login'), {
      body: { email: EMAIL_A, password: 'WrongPass123' },
    });
    const unknownEmail = await http('POST', acmePortal('/auth/login'), {
      body: { email: 'nobody26@customer.example', password: 'WrongPass123' },
    });
    const errorMessage = (result: HttpResult): string =>
      ((result.body['error'] as { message?: string } | undefined)?.message ?? '').toString();
    record(
      'login: wrong password → 401 with the generic credential message',
      wrongPassword.status === 401 && errorMessage(wrongPassword) === 'Invalid email or password',
    );
    record(
      'login: unknown email returns the IDENTICAL response (no enumeration)',
      unknownEmail.status === 401 && errorMessage(unknownEmail) === errorMessage(wrongPassword),
    );

    const login = await http('POST', acmePortal('/auth/login'), {
      body: { email: EMAIL_A, password: CUSTOMER_PASSWORD },
    });
    const loginToken = (dataOf(login)['tokens'] as { accessToken?: string } | undefined)
      ?.accessToken;
    record(
      'login: valid credentials return an access token + profile (200)',
      login.status === 200 && typeof loginToken === 'string' && customerOf(login).email === EMAIL_A,
    );
    record(
      'login: the customer token is rejected by workspace routes (401)',
      typeof loginToken === 'string' &&
        (await bearer(loginToken)('GET', '/workspaces')).status === 401,
    );

    // ── 4. Session & profile ──────────────────────────────────────────────
    const rosaApi = bearer(rosaToken ?? '');
    const me = await rosaApi('GET', '/customer-portal/acme-portal-26/auth/me');
    record(
      'session: /me returns the authenticated customer and workspace (200)',
      me.status === 200 &&
        customerOf(me).email === EMAIL_A &&
        (dataOf(me)['workspace'] as { slug?: string } | undefined)?.slug === 'acme-portal-26',
    );
    record('session: /me without a token is 401', (await http('GET', acmePortal('/auth/me'))).status === 401);
    record(
      'session: a workspace bearer token is rejected on portal routes (401)',
      (await http('GET', acmePortal('/auth/me'), { token: ownerToken })).status === 401,
    );

    const updatedProfile = await rosaApi('PATCH', '/customer-portal/acme-portal-26/auth/profile', {
      name: 'Rosa Updated',
      phone: '+1 555 0100',
    });
    record(
      'profile: name and phone are editable (200)',
      updatedProfile.status === 200 &&
        customerOf(updatedProfile).name === 'Rosa Updated' &&
        customerOf(updatedProfile).phone === '+1 555 0100',
    );
    record(
      'profile: email is not editable through the profile schema (422)',
      (
        await rosaApi('PATCH', '/customer-portal/acme-portal-26/auth/profile', {
          email: 'other26@customer.example',
        })
      ).status === 422,
    );

    // ── 5. Tenant isolation of the identity ───────────────────────────────
    record(
      'isolation: a customer token cannot be used under another workspace slug (401)',
      (await http('GET', rivalPortal('/auth/me'), { token: rosaToken })).status === 401,
    );
    record(
      'isolation: a customer token cannot read another tenant portal dashboard (401)',
      (await http('GET', rivalPortal('/dashboard'), { token: rosaToken })).status === 401,
    );

    // ── 6. Tickets: create / list / detail ────────────────────────────────
    const createdTicket = await rosaApi('POST', '/customer-portal/acme-portal-26/tickets', {
      subject: 'Cannot reset my password',
      description: 'The reset link in my email does not work.',
    });
    const ticket = dataOf(createdTicket) as TicketPayload;
    record(
      'tickets: customer creates a request (201, OPEN, numbered)',
      createdTicket.status === 201 && ticket.status === 'OPEN' && typeof ticket.number === 'string',
    );
    record(
      'tickets: internal fields are absent from the customer DTO',
      'agentId' in ticket === false &&
        'createdById' in ticket === false &&
        'resolutionNote' in ticket === false &&
        'tags' in ticket === false &&
        'priority' in ticket === false,
    );
    record(
      'tickets: client cannot set customerId/status/priority/agentId (422)',
      (
        await rosaApi('POST', '/customer-portal/acme-portal-26/tickets', {
          subject: 'Spoofed',
          description: 'Spoofed',
          customerId: '507f1f77bcf86cd799439011',
          status: 'CLOSED',
          priority: 'URGENT',
          agentId: '507f1f77bcf86cd799439012',
        })
      ).status === 422,
    );

    const rosaList = await rosaApi('GET', '/customer-portal/acme-portal-26/tickets');
    record(
      'tickets: list returns only the caller’s own tickets',
      rosaList.status === 200 &&
        itemsOf(rosaList).length === 1 &&
        itemsOf(rosaList)[0]?.id === ticket.id,
    );

    const detail = await rosaApi('GET', `/customer-portal/acme-portal-26/tickets/${ticket.id}`);
    record(
      'tickets: detail returns the description (200)',
      detail.status === 200 && ticketOf(detail).description === 'The reset link in my email does not work.',
    );

    const dashboard = await rosaApi('GET', '/customer-portal/acme-portal-26/dashboard');
    const counts = dataOf(dashboard)['counts'] as
      | { total?: number; open?: number; resolved?: number }
      | undefined;
    record(
      'dashboard: counts come from the database (total 1, open 1)',
      dashboard.status === 200 && counts?.total === 1 && counts?.open === 1,
    );
    record(
      'dashboard: recent list contains the created request',
      (dataOf(dashboard)['recent'] as TicketPayload[] | undefined)?.[0]?.id === ticket.id,
    );

    // ── 7. A second customer cannot see the first one's data ──────────────
    const EMAIL_B = 'sam26@customer.example';
    const registeredB = await http('POST', acmePortal('/auth/register'), {
      body: { name: 'Sam Other', email: EMAIL_B, password: CUSTOMER_PASSWORD },
    });
    assert(registeredB.status === 201);
    await verifyPortalEmail(acmePortal, EMAIL_B);
    const samToken = await portalLogin(acmePortal, EMAIL_B);
    const samApi = bearer(samToken);
    record(
      'isolation: customer B cannot open customer A’s ticket (404)',
      (await samApi('GET', `/customer-portal/acme-portal-26/tickets/${ticket.id}`)).status === 404,
    );
    record(
      'isolation: customer B cannot read customer A’s messages (404)',
      (await samApi('GET', `/customer-portal/acme-portal-26/tickets/${ticket.id}/messages`)).status ===
        404,
    );
    record(
      'isolation: customer B cannot post into customer A’s ticket (404)',
      (
        await samApi('POST', `/customer-portal/acme-portal-26/tickets/${ticket.id}/messages`, {
          body: 'Intruding',
        })
      ).status === 404,
    );
    const samList = await samApi('GET', '/customer-portal/acme-portal-26/tickets');
    record(
      'isolation: customer B’s list is empty',
      samList.status === 200 && itemsOf(samList).length === 0,
    );

    // ── 8. Messages: public-only visibility ───────────────────────────────
    const sent = await rosaApi(
      'POST',
      `/customer-portal/acme-portal-26/tickets/${ticket.id}/messages`,
      { body: 'Adding detail: the link expires immediately.' },
    );
    const sentMessage = dataOf(sent) as MessagePayload;
    record(
      'messages: customer reply persisted as CUSTOMER/PUBLIC (201)',
      sent.status === 201 &&
        sentMessage.senderType === 'CUSTOMER' &&
        sentMessage.authorName === 'Rosa Updated',
    );
    record(
      'messages: visibility is not accepted from the customer (422)',
      (
        await rosaApi('POST', `/customer-portal/acme-portal-26/tickets/${ticket.id}/messages`, {
          body: 'Internal?',
          visibility: 'INTERNAL',
          senderType: 'AGENT',
        })
      ).status === 422,
    );

    // Staff reply + internal note through the STAFF API.
    await http('POST', api(`/workspaces/${acmeId}/tickets/${ticket.id}/conversations`), {
      token: ownerToken,
      body: {},
    });
    const conversation = await ConversationModel.findOne({
      workspaceId: acmeId,
      ticketId: ticket.id,
    });
    assert(conversation !== null);
    const staffReply = await staff(
      'POST',
      `/workspaces/${acmeId}/conversations/${conversation!._id.toHexString()}/messages`,
      { body: 'We have re-sent the link — please try again.', visibility: 'PUBLIC' },
    );
    const internalNote = await staff(
      'POST',
      `/workspaces/${acmeId}/conversations/${conversation!._id.toHexString()}/messages`,
      { body: 'INTERNAL-SECRET-NOTE do not show the customer.', visibility: 'INTERNAL' },
    );
    record(
      'messages: staff public reply and internal note both persist (201)',
      staffReply.status === 201 && internalNote.status === 201,
    );

    const thread = await rosaApi(
      'GET',
      `/customer-portal/acme-portal-26/tickets/${ticket.id}/messages?limit=50`,
    );
    const threadItems = messageItemsOf(thread);
    record(
      'messages: the customer thread returns PUBLIC messages only (2 of 3)',
      thread.status === 200 &&
        threadItems.length === 2 &&
        threadItems.every((message) => message.senderType === 'CUSTOMER' || message.senderType === 'AGENT'),
    );
    record(
      'messages: the INTERNAL note body never reaches the customer response',
      !thread.text.includes('INTERNAL-SECRET-NOTE'),
    );
    record(
      'messages: staff messages carry a resolved author name, never an id',
      threadItems.some((message) => message.senderType === 'AGENT' && message.authorName === 'Ada Acme') &&
        threadItems.every((message) => 'senderId' in message === false),
    );
    record(
      'messages: message DTOs expose no visibility/conversation internals',
      threadItems.every(
        (message) => 'visibility' in message === false && 'conversationId' in message === false,
      ),
    );

    const staffSeesCustomerMessage = await staff(
      'GET',
      `/workspaces/${acmeId}/conversations/${conversation!._id.toHexString()}/messages`,
    );
    record(
      'messages: staff see the customer-authored message in the same thread',
      staffSeesCustomerMessage.status === 200 &&
        (dataOf(staffSeesCustomerMessage)['items'] as MessagePayload[]).some(
          (message) =>
            message.senderType === 'CUSTOMER' && message.body === 'Adding detail: the link expires immediately.',
        ),
    );
    const storedCustomerMessage = await MessageModel.findOne({
      workspaceId: acmeId,
      senderType: 'CUSTOMER',
    });
    record(
      'messages: persisted customer message is PUBLIC and owned by the customer id',
      storedCustomerMessage !== null &&
        storedCustomerMessage!.visibility === 'PUBLIC' &&
        storedCustomerMessage!.senderId.toHexString() === rosa.id,
    );

    // ── 9. No staff capability through a customer token ───────────────────
    record(
      'authz: customer token rejected on workspace ticket routes (401)',
      (
        await rosaApi('GET', `/workspaces/${acmeId}/tickets`)
      ).status === 401,
    );
    record(
      'authz: customer token rejected on ticket status changes (401)',
      (
        await rosaApi('PATCH', `/workspaces/${acmeId}/tickets/${ticket.id}/status`, {
          status: 'CLOSED',
        })
      ).status === 401,
    );
    record(
      'authz: customer token rejected on analytics (401)',
      (await rosaApi('GET', `/workspaces/${acmeId}/analytics/overview`)).status === 401,
    );
    record(
      'authz: customer token rejected on the AI agent (401)',
      (await rosaApi('POST', `/workspaces/${acmeId}/agent/ask`, { question: 'hi' })).status === 401,
    );
    record(
      'authz: customer token rejected on escalations (401)',
      (await rosaApi('GET', `/workspaces/${acmeId}/escalations`)).status === 401,
    );
    record(
      'authz: customer token rejected on knowledge-base management (401)',
      (await rosaApi('GET', `/workspaces/${acmeId}/knowledge-base/categories`)).status === 401,
    );
    record(
      'authz: no customer-portal route exists for ticket assignment (404)',
      (
        await rosaApi('PATCH', `/customer-portal/acme-portal-26/tickets/${ticket.id}/assignment`, {
          agentId: null,
        })
      ).status === 404,
    );

    // ── 10. Archive behavior ──────────────────────────────────────────────
    const archival = await staff(
      'POST',
      `/workspaces/${acmeId}/tickets/${staffCreatedTicket}/archive`,
    );
    record('archive: staff can archive a ticket (200)', archival.status === 200);
    record(
      'archive: an archived ticket reads as 404 in the portal',
      (
        await http('GET', acmePortal(`/tickets/${staffCreatedTicket}`), {
          token: ivanToken,
        })
      ).status === 404,
    );
    const archivedMessages = await http(
      'GET',
      acmePortal(`/tickets/${staffCreatedTicket}/messages`),
      { token: ivanToken },
    );
    record('archive: archived ticket messages are 404 too', archivedMessages.status === 404);

    // ── 11. Refresh rotation, reuse detection, logout ─────────────────────
    const REFRESH_EMAIL = 'nina26@customer.example';
    const ninaReg = await http('POST', acmePortal('/auth/register'), {
      body: { name: 'Nina Refresh', email: REFRESH_EMAIL, password: CUSTOMER_PASSWORD },
    });
    assert(ninaReg.status === 201);
    await verifyPortalEmail(acmePortal, REFRESH_EMAIL);
    const ninaLogin = await http('POST', acmePortal('/auth/login'), {
      body: { email: REFRESH_EMAIL, password: CUSTOMER_PASSWORD },
    });
    assert(ninaLogin.status === 200);
    const firstCookie = cookieValue(ninaLogin.setCookies, REFRESH_COOKIE);
    assert(typeof firstCookie === 'string');
    const cookieOne = `${REFRESH_COOKIE}=${firstCookie}`;

    const refreshed = await http('POST', acmePortal('/auth/refresh'), { cookie: cookieOne });
    const refreshedToken = (dataOf(refreshed)['accessToken'] as string | undefined) ?? '';
    const secondCookie = cookieValue(refreshed.setCookies, REFRESH_COOKIE);
    record(
      'refresh: cookie exchange returns a new access token and rotates the cookie (200)',
      refreshed.status === 200 &&
        refreshedToken.length > 0 &&
        typeof secondCookie === 'string' &&
        secondCookie !== firstCookie,
    );
    record(
      'refresh: rotated access token works on /me',
      (
        await http('GET', acmePortal('/auth/me'), { token: refreshedToken })
      ).status === 200,
    );

    const replayed = await http('POST', acmePortal('/auth/refresh'), { cookie: cookieOne });
    record('refresh: replaying the consumed cookie is 401', replayed.status === 401);
    const afterReuse = await http('POST', acmePortal('/auth/refresh'), {
      cookie: `${REFRESH_COOKIE}=${secondCookie ?? ''}`,
    });
    record(
      'refresh: reuse detection revokes the whole session family (401)',
      afterReuse.status === 401,
    );

    const logoutCookie = `${
      REFRESH_COOKIE
    }=${cookieValue(
      (
        await http('POST', acmePortal('/auth/login'), {
          body: { email: REFRESH_EMAIL, password: CUSTOMER_PASSWORD },
        })
      ).setCookies,
      REFRESH_COOKIE,
    ) ?? ''}`;
    const logout = await http('POST', acmePortal('/auth/logout'), { cookie: logoutCookie });
    record(
      'logout: returns 200 and clears the portal cookie',
      logout.status === 200 && cookieLine(logout.setCookies, REFRESH_COOKIE) !== '',
    );
    record(
      'logout: the revoked refresh session no longer works (401)',
      (await http('POST', acmePortal('/auth/refresh'), { cookie: logoutCookie })).status === 401,
    );

    // ── 12. Blocked account ───────────────────────────────────────────────
    await CustomerModel.updateOne(
      { workspaceId: acmeId, email: EMAIL_B },
      { $set: { status: 'blocked' } },
    );
    const blockedLogin = await http('POST', acmePortal('/auth/login'), {
      body: { email: EMAIL_B, password: CUSTOMER_PASSWORD },
    });
    record('blocked: login is refused (403)', blockedLogin.status === 403);
    record(
      'blocked: an existing access token stops working (401)',
      (await samApi('GET', '/customer-portal/acme-portal-26/dashboard')).status === 401,
    );

    // ── 13. Storage invariants ────────────────────────────────────────────
    const sessionDoc = await CustomerSessionModel.findOne({
      customerId: rosa.id,
    }).select('+tokenHash');
    record(
      'storage: only a SHA-256 hash is stored for customer refresh sessions',
      sessionDoc !== null && /^[a-f0-9]{64}$/.test(sessionDoc!.tokenHash),
    );
    record(
      'storage: the customer credential hash is not selected by default',
      (await CustomerModel.findOne({ email: EMAIL_A }))?.passwordHash === undefined,
    );
    const portalTicketDoc = await TicketModel.findOne({ _id: ticket.id });
    record(
      'storage: portal ticket creator is the customer id with createdByType CUSTOMER',
      portalTicketDoc !== null &&
        portalTicketDoc!.createdByType === 'CUSTOMER' &&
        portalTicketDoc!.createdById.toHexString() === rosa.id,
    );
    const auditEntry = await AuditLogModel.findOne({
      workspaceId: acmeId,
      action: 'customer.ticket_created',
    });
    record(
      'audit: customer ticket creation is recorded with actorType CUSTOMER',
      auditEntry !== null &&
        (auditEntry!.metadata as Map<string, unknown>).get('actorType') === 'CUSTOMER',
    );

    // ── 14. Regressions: workspace experience unchanged ───────────────────
    const staffCustomers = await staff('GET', `/workspaces/${acmeId}/customers`);
    record(
      'regression: staff customer list still works (200)',
      staffCustomers.status === 200,
    );
    record(
      'regression: staff ticket list still works (200)',
      (await staff('GET', `/workspaces/${acmeId}/tickets`)).status === 200,
    );
    record(
      'regression: workspace auth still rejects an anonymous request (401)',
      (await http('GET', api(`/workspaces/${acmeId}/tickets`))).status === 401,
    );
    const rivalList = await http('GET', api(`/workspaces/${rivalId}/tickets`), {
      token: ownerToken,
    });
    record(
      'regression: tenant isolation for staff is unchanged (foreign workspace 404)',
      rivalList.status === 404,
    );
    record(
      'regression: health probe still reports ready',
      (await http('GET', `http://127.0.0.1:${port}/health/ready`)).status === 200,
    );
  } finally {
    // eslint-disable-next-line no-console -- driver summary
    console.log('\n── Customer Portal verification summary ──');
    const failed = checks.filter((check) => !check.pass);
    // eslint-disable-next-line no-console
    console.log(`${checks.length - failed.length}/${checks.length} checks passed`);
    if (failed.length > 0) {
      // eslint-disable-next-line no-console
      console.log('FAILED:', failed.map((check) => check.name).join(' | '));
    }

    // Close keep-alive sockets explicitly so the driver always terminates.
    httpServer?.closeAllConnections?.();
    httpServer?.close();
    await memoryServer.stop();
    process.exit(failed.length === 0 ? 0 : 1);
  }
}

void main().catch((error: unknown) => {
  // eslint-disable-next-line no-console
  console.error('Verification driver crashed', error);
  process.exitCode = 1;
});

