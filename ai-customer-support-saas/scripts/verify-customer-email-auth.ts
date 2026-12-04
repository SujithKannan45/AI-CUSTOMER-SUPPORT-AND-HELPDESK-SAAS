/**
 * Customer email verification & password recovery verification driver
 * (Prompt 27) — HTTP-level, real flows against the real Express app.
 *
 * Boots an in-memory mongod + the REAL server on port 4023, then exercises:
 *
 *   1.  Registration: unverified account, no session, no token in the response
 *   2.  Delivery: verification email rendered with the configured portal link,
 *       recorded SENT on the shared `email_deliveries` ledger (CUSTOMER)
 *   3.  Token storage: SHA-256 hash only, per (workspace, customer, purpose)
 *   4.  Login gate: structured 403 for unverified, generic 401 for bad password
 *   5.  Verification: valid/invalid/malformed/replayed/expired/cross-workspace,
 *       concurrent double consumption
 *   6.  Resend: new link invalidates the old one, generic response for unknown
 *       and already-verified addresses, no duplicate email
 *   7.  Forgot password: generic response for every address, reset email only
 *       for verified credentialed accounts, hashed token, no token in ledger
 *   8.  Reset: weak-password rejection, single use, concurrency, expiry,
 *       cross-workspace rejection, new password works, old one fails
 *   9.  Session invalidation: access token (`cv` claim), refresh cookie, and
 *       all customer sessions die; other customers and staff are untouched
 *  10.  Delivery honesty: provider failure is recorded FAILED and reported as
 *       `verificationEmailAccepted: false` (never a fake success)
 *  11.  Rate limits on sensitive customer endpoints
 *  12.  Audit trail: actorType CUSTOMER, no token/password in metadata
 *  13.  Staff authentication regression
 *
 * Server code is imported DYNAMICALLY inside main() AFTER process.env is set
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
  setCookies: string[];
  text: string;
}

async function http(
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  options: { body?: unknown; token?: string; cookie?: string; ip?: string } = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (options.token !== undefined) headers['authorization'] = `Bearer ${options.token}`;
  if (options.cookie !== undefined) headers['cookie'] = options.cookie;
  // Unique IP per request defeats cross-check rate-limit coupling (the rate
  // limit test opts into a fixed IP on purpose).
  headers['x-forwarded-for'] =
    options.ip ?? `10.27.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;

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
  return { status: response.status, body, setCookies, text };
}

function assert(condition: boolean, message = 'assertion failed inside test setup'): void {
  if (!condition) throw new Error(message);
}

function cookieValue(setCookies: string[], name: string): string | undefined {
  const line = setCookies.find((cookie) => cookie.startsWith(`${name}=`));
  if (line === undefined) return undefined;
  return line.slice(name.length + 1).split(';')[0];
}

function dataOf(result: HttpResult): Record<string, unknown> {
  return (result.body['data'] as Record<string, unknown> | undefined) ?? {};
}

function customerOf(result: HttpResult): { id?: string; email?: string; emailVerified?: boolean } {
  return (dataOf(result)['customer'] as { id?: string; email?: string; emailVerified?: boolean } | undefined) ?? {};
}

function errorCode(result: HttpResult): string | undefined {
  return (result.body['error'] as { code?: string } | undefined)?.code;
}

function itemsOf(result: HttpResult): Array<Record<string, unknown>> {
  const items = dataOf(result)['items'];
  return Array.isArray(items) ? (items as Array<Record<string, unknown>>) : [];
}

async function main(): Promise<void> {
  const memoryServer = await MongoMemoryServer.create({
    instance: { ip: '127.0.0.1', port: 0, dbName: 'verify_customer_email_auth' },
  });

  const expectedUri = memoryServer.getUri('verify_customer_email_auth');
  process.env['MONGODB_URI'] = expectedUri;
  process.env['RATE_LIMIT_MAX_REQUESTS'] = '10000';
  process.env['EMAIL_PROVIDER'] = 'log';
  // The driver issues several links per account in seconds; the per-account
  // cooldown (production default 60s) is disabled so replacement semantics can
  // be asserted. The cooldown itself is covered by the service code + docs.
  process.env['CUSTOMER_AUTH_EMAIL_COOLDOWN_SECONDS'] = '0';
  process.env['LOG_LEVEL'] = 'error';
  const port = 4023;
  process.env['PORT'] = String(port);

  let httpServer: Server | undefined;
  const { startServer } = await import('../server/src/server.js');
  const { env } = await import('../server/src/config/env.config.js');
  if (env.MONGODB_URI !== expectedUri) {
    throw new Error('env.MONGODB_URI mismatch — aborting to protect foreign databases');
  }

  httpServer = await startServer();
  const api = (path: string): string => `http://127.0.0.1:${port}/api/v1${path}`;

  const { CustomerModel } = await import('../server/src/modules/customers/customer.model.js');
  const { CustomerAuthTokenModel } = await import(
    '../server/src/modules/customer-portal/customer-auth-token.model.js'
  );
  const { CustomerSessionModel } = await import(
    '../server/src/modules/customer-portal/customer-session.model.js'
  );
  const { EmailDeliveryModel } = await import(
    '../server/src/modules/notifications/email/email-delivery.model.js'
  );
  const { AuditLogModel } = await import('../server/src/modules/audit-logs/audit-log.model.js');
  const { logEmailProvider } = await import(
    '../server/src/modules/notifications/email/log-email.provider.js'
  );
  const { setEmailProvider } = await import(
    '../server/src/modules/notifications/email/email.factory.js'
  );
  const { EmailProviderError } = await import(
    '../server/src/modules/notifications/email/email.types.js'
  );

  const PASSWORD = 'PortalPass123';
  const NEW_PASSWORD = 'PortalPass456';
  const REFRESH_COOKIE = 'customer_refresh_token';
  const SLUG = 'acme-verify-27';
  const RIVAL_SLUG = 'rival-verify-27';
  const TOKEN_PATTERN = /token=([a-f0-9]{64})/;

  function emailsTo(address: string): Array<{ subject: string; text: string }> {
    return logEmailProvider
      .sentMessages()
      .filter((message) => message.to === address)
      .map((message) => ({ subject: message.subject, text: message.text }));
  }

  function latestToken(address: string): string {
    const messages = emailsTo(address);
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const match = TOKEN_PATTERN.exec(messages[index]?.text ?? '');
      if (match?.[1] !== undefined) return match[1];
    }
    throw new Error(`No account-service email with a token was captured for ${address}`);
  }

  async function newUser(name: string, email: string): Promise<string> {
    const reg = await http('POST', api('/auth/register'), {
      body: { name, email, password: PASSWORD },
    });
    assert(reg.status === 201, `staff registration failed (${reg.status})`);
    const login = await http('POST', api('/auth/login'), {
      body: { email, password: PASSWORD },
    });
    assert(login.status === 200, `staff login failed (${login.status})`);
    const token = (login.body['data'] as { tokens?: { accessToken?: string } } | undefined)?.tokens
      ?.accessToken;
    assert(typeof token === 'string', 'staff login returned no access token');
    return token;
  }

  async function newWorkspace(token: string, name: string, slug: string): Promise<string> {
    const created = await http('POST', api('/workspaces'), { token, body: { name, slug } });
    assert(created.status === 201, `workspace creation failed (${created.status})`);
    const workspace = (created.body['data'] as { workspace?: { id?: string } } | undefined)?.workspace;
    assert(typeof workspace?.id === 'string', 'workspace creation returned no id');
    return workspace.id;
  }

  try {
    // ── Tenants & staff actors ─────────────────────────────────────────────
    const ownerEmail = 'owner27@acme.example';
    const ownerToken = await newUser('Olive Owner', ownerEmail);
    const acmeId = await newWorkspace(ownerToken, 'Acme Verify 27', SLUG);
    const rivalToken = await newUser('Rita Rival', 'owner27@rival.example');
    await newWorkspace(rivalToken, 'Rival Verify 27', RIVAL_SLUG);

    const portal = (path: string): string => api(`/customer-portal/${SLUG}${path}`);
    const rivalPortal = (path: string): string => api(`/customer-portal/${RIVAL_SLUG}${path}`);

    async function register(email: string, name: string): Promise<HttpResult> {
      return http('POST', portal('/auth/register'), { body: { name, email, password: PASSWORD } });
    }
    async function login(
      email: string,
      password: string = PASSWORD,
    ): Promise<HttpResult> {
      return http('POST', portal('/auth/login'), { body: { email, password } });
    }
    async function verify(
      email: string,
      token: string,
      target: (path: string) => string = portal,
    ): Promise<HttpResult> {
      return http('POST', target('/auth/verify-email'), { body: { token } });
    }
    async function forgot(email: string): Promise<HttpResult> {
      return http('POST', portal('/auth/forgot-password'), { body: { email } });
    }
    async function reset(token: string, password: string = NEW_PASSWORD): Promise<HttpResult> {
      return http('POST', portal('/auth/reset-password'), { body: { token, password } });
    }
    interface Session {
      readonly accessToken: string;
      readonly cookie: string;
      readonly customerId: string;
    }
    async function loginSession(email: string): Promise<Session> {
      const signedIn = await login(email);
      assert(signedIn.status === 200, `login failed for ${email} (${signedIn.status})`);
      const accessToken = (dataOf(signedIn)['tokens'] as { accessToken?: string } | undefined)
        ?.accessToken;
      const cookie = cookieValue(signedIn.setCookies, REFRESH_COOKIE);
      const customerId = customerOf(signedIn).id;
      assert(typeof accessToken === 'string', `no access token for ${email}`);
      assert(typeof cookie === 'string', `no refresh cookie for ${email}`);
      assert(typeof customerId === 'string', `no customer id for ${email}`);
      return { accessToken, cookie: `${REFRESH_COOKIE}=${cookie}`, customerId };
    }
    async function verifyAndLogin(email: string): Promise<Session> {
      const verified = await verify(email, latestToken(email));
      assert(verified.status === 200, `verification failed for ${email} (${verified.status})`);
      return loginSession(email);
    }

    // ── 1. Registration: unverified, no session, no token leaked ──────────
    const EMAIL_A = 'vera27@customer.example';
    const reg = await register(EMAIL_A, 'Vera Verify');
    const vera = customerOf(reg);
    record(
      'register: new portal account is created unverified (201)',
      reg.status === 201 && vera.email === EMAIL_A && vera.emailVerified === false && typeof vera.id === 'string',
    );
    record(
      'register: verification is required and NO session/refresh cookie is issued',
      dataOf(reg)['emailVerificationRequired'] === true &&
        dataOf(reg)['tokens'] === undefined &&
        cookieValue(reg.setCookies, REFRESH_COOKIE) === undefined,
    );
    record(
      'register: response carries no raw token, token hash or password hash',
      !TOKEN_PATTERN.test(reg.text) && !reg.text.includes('tokenHash') && !reg.text.includes('passwordHash'),
    );
    record(
      'session: no customer session exists before verification',
      (await CustomerSessionModel.countDocuments({ customerId: vera.id })) === 0,
    );

    // ── 2. Verification email + delivery ledger ───────────────────────────
    const verificationToken = latestToken(EMAIL_A);
    const verificationEmail = emailsTo(EMAIL_A).at(-1);
    record(
      'email: verification message is accepted by the configured provider',
      verificationEmail !== undefined,
    );
    record(
      'email: the link targets the configured portal URL for THIS workspace',
      verificationEmail !== undefined &&
        verificationEmail.text.includes(
          `${env.CLIENT_URL.replace(/\/+$/, '')}/customer/${SLUG}/verify-email?token=${verificationToken}`,
        ),
    );
    record(
      'email: template explains expiry and what to do if it was not requested',
      verificationEmail !== undefined &&
        /expires in/i.test(verificationEmail.text) &&
        /did not/i.test(verificationEmail.text) &&
        verificationEmail.subject.toLowerCase().includes('verify'),
    );

    const verificationLedger = await EmailDeliveryModel.findOne({
      workspaceId: acmeId,
      recipientType: 'CUSTOMER',
      templateKey: 'customer.auth.verify_email',
    }).sort({ createdAt: -1 });
    record(
      'email: delivery ledger row is SENT for the CUSTOMER recipient via the shared provider',
      verificationLedger !== null &&
        verificationLedger.status === 'SENT' &&
        verificationLedger.recipientId.toHexString() === vera.id &&
        verificationLedger.provider === 'log' &&
        verificationLedger.acceptedAt !== null,
    );
    record(
      'email: ledger content never contains the one-time token or its link',
      verificationLedger !== null &&
        !JSON.stringify(verificationLedger.toObject()).includes(verificationToken),
    );

    // ── 3. Token storage invariants ───────────────────────────────────────
    const verificationRow = await CustomerAuthTokenModel.findOne({
      workspaceId: acmeId,
      email: EMAIL_A,
      purpose: 'verify_email',
    }).select('+tokenHash');
    record(
      'token storage: only a SHA-256 hash is persisted for the verification token',
      verificationRow !== null &&
        /^[a-f0-9]{64}$/.test(verificationRow.tokenHash) &&
        verificationRow.tokenHash !== verificationToken &&
        verificationRow.consumedAt === null &&
        verificationRow.expiresAt.getTime() > Date.now(),
    );

    // ── 4. Login gate for unverified accounts ─────────────────────────────
    const unverifiedLogin = await login(EMAIL_A);
    record(
      'login: unverified account is refused with a structured 403 before any session',
      unverifiedLogin.status === 403 && errorCode(unverifiedLogin) === 'EMAIL_VERIFICATION_REQUIRED',
    );
    record(
      'login: the refusal returns no access token and no refresh cookie',
      !unverifiedLogin.text.includes('accessToken') &&
        cookieValue(unverifiedLogin.setCookies, REFRESH_COOKIE) === undefined,
    );
    const wrongPasswordOnUnverified = await login(EMAIL_A, 'WrongPass123');
    record(
      'login: a wrong password on an unverified account stays the generic 401',
      wrongPasswordOnUnverified.status === 401 &&
        errorCode(wrongPasswordOnUnverified) !== 'EMAIL_VERIFICATION_REQUIRED' &&
        wrongPasswordOnUnverified.text.includes('Invalid email or password'),
    );
    record(
      'login: no session was created by any refused attempt',
      (await CustomerSessionModel.countDocuments({ customerId: vera.id })) === 0,
    );

    // ── 5. Verification behaviour ─────────────────────────────────────────
    record('verify: malformed token is rejected by validation (422)', (await verify(EMAIL_A, 'not-a-token')).status === 422);
    record(
      'verify: unknown 64-hex token is rejected (400, no oracle)',
      (await verify(EMAIL_A, 'a'.repeat(64))).status === 400,
    );
    record(
      'verify: a workspace-A token is rejected under workspace B’s slug',
      (await verify(EMAIL_A, verificationToken, rivalPortal)).status === 400,
    );
    const verified = await verify(EMAIL_A, verificationToken);
    record(
      'verify: the valid token verifies the account (200, emailVerified true)',
      verified.status === 200 && customerOf(verified).emailVerified === true,
    );
    record(
      'verify: the token is single use (replay is 400)',
      (await verify(EMAIL_A, verificationToken)).status === 400,
    );
    const veraDoc = await CustomerModel.findOne({ workspaceId: acmeId, email: EMAIL_A });
    record(
      'verify: verification is persisted on the Customer record',
      veraDoc !== null && veraDoc.emailVerified === true,
    );
    record(
      'verify: the consumed token row is marked consumed, never deleted silently',
      (await CustomerAuthTokenModel.findOne({ workspaceId: acmeId, email: EMAIL_A, purpose: 'verify_email' }))
        ?.consumedAt !== null,
    );

    const veraSession = await loginSession(EMAIL_A);
    record(
      'login: the verified account can sign in and use the portal (200)',
      (await http('GET', portal('/auth/me'), { token: veraSession.accessToken })).status === 200,
    );

    const verifiedAudit = await AuditLogModel.findOne({
      workspaceId: acmeId,
      action: 'customer.email_verified',
    });
    record(
      'audit: verification is recorded with actorType CUSTOMER and no token',
      verifiedAudit !== null &&
        (verifiedAudit.metadata as Map<string, unknown>).get('actorType') === 'CUSTOMER' &&
        !JSON.stringify(verifiedAudit.toObject()).includes(verificationToken),
    );

    // ── 6. Resend: replacement + generic response ─────────────────────────
    const EMAIL_B = 'wes27@customer.example';
    assert((await register(EMAIL_B, 'Wes Resend')).status === 201);
    const firstLinkB = latestToken(EMAIL_B);
    const resendKnown = await http('POST', portal('/auth/resend-verification'), {
      body: { email: EMAIL_B },
    });
    const secondLinkB = latestToken(EMAIL_B);
    record(
      'resend: a fresh link is issued for an unverified account (202)',
      resendKnown.status === 202 && secondLinkB !== firstLinkB,
    );
    record(
      'resend: the previous link stops working immediately',
      (await verify(EMAIL_B, firstLinkB)).status === 400,
    );
    record(
      'resend: the newest link verifies the account',
      (await verify(EMAIL_B, secondLinkB)).status === 200,
    );
    const resendUnknown = await http('POST', portal('/auth/resend-verification'), {
      body: { email: 'ghost27@customer.example' },
    });
    record(
      'resend: unknown email returns the IDENTICAL generic response',
      resendUnknown.status === resendKnown.status &&
        JSON.stringify(resendUnknown.body['data']) === JSON.stringify(resendKnown.body['data']),
    );
    const emailsBeforeVerifiedResend = emailsTo(EMAIL_B).length;
    const resendVerified = await http('POST', portal('/auth/resend-verification'), {
      body: { email: EMAIL_B },
    });
    record(
      'resend: an already-verified account is not emailed again (generic 202)',
      resendVerified.status === 202 && emailsTo(EMAIL_B).length === emailsBeforeVerifiedResend,
    );

    // ── 7. Concurrent verification ────────────────────────────────────────
    const EMAIL_C = 'cleo27@customer.example';
    assert((await register(EMAIL_C, 'Cleo Concurrent')).status === 201);
    const concurrentToken = latestToken(EMAIL_C);
    const [concurrentA, concurrentB] = await Promise.all([
      verify(EMAIL_C, concurrentToken),
      verify(EMAIL_C, concurrentToken),
    ]);
    const concurrentStatuses = [concurrentA.status, concurrentB.status].sort((a, b) => a - b);
    record(
      'verify: two simultaneous requests cannot consume the same token twice',
      concurrentStatuses[0] === 200 && concurrentStatuses[1] === 400,
    );

    // ── 8. Expired verification token ─────────────────────────────────────
    const EMAIL_D = 'dana27@customer.example';
    assert((await register(EMAIL_D, 'Dana Expired')).status === 201);
    const expiredVerification = latestToken(EMAIL_D);
    await CustomerAuthTokenModel.updateOne(
      { workspaceId: acmeId, email: EMAIL_D, purpose: 'verify_email' },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    record(
      'verify: an expired token is rejected even if the row still exists',
      (await verify(EMAIL_D, expiredVerification)).status === 400,
    );

    // ── 9. Forgot password: generic responses ─────────────────────────────
    const EMAIL_E = 'erin27@customer.example';
    assert((await register(EMAIL_E, 'Erin Reset')).status === 201);
    const erinSession = await verifyAndLogin(EMAIL_E);

    const forgotUnknown = await forgot('nobody27@customer.example');
    const forgotKnown = await forgot(EMAIL_E);
    record(
      'forgot: unknown email receives the generic 202 response',
      forgotUnknown.status === 202 && dataOf(forgotUnknown)['requested'] === true,
    );
    record(
      'forgot: known email receives the IDENTICAL response (no enumeration)',
      forgotKnown.status === forgotUnknown.status &&
        JSON.stringify(forgotKnown.body['data']) === JSON.stringify(forgotUnknown.body['data']),
    );

    const resetToken = latestToken(EMAIL_E);
    const resetEmail = emailsTo(EMAIL_E).at(-1);
    record(
      'forgot: the reset email targets the configured portal reset route',
      resetEmail !== undefined &&
        resetEmail.text.includes(`/customer/${SLUG}/reset-password?token=${resetToken}`),
    );
    const resetLedger = await EmailDeliveryModel.findOne({
      workspaceId: acmeId,
      recipientType: 'CUSTOMER',
      templateKey: 'customer.auth.password_reset',
    }).sort({ createdAt: -1 });
    record(
      'email: the reset delivery is recorded SENT on the shared ledger',
      resetLedger !== null && resetLedger.status === 'SENT',
    );
    record(
      'email: the reset ledger row stores no token or link',
      resetLedger !== null && !JSON.stringify(resetLedger.toObject()).includes(resetToken),
    );
    const resetRow = await CustomerAuthTokenModel.findOne({
      workspaceId: acmeId,
      email: EMAIL_E,
      purpose: 'password_reset',
    }).select('+tokenHash');
    record(
      'token storage: the reset token is stored as a SHA-256 hash only',
      resetRow !== null &&
        /^[a-f0-9]{64}$/.test(resetRow.tokenHash) &&
        resetRow.tokenHash !== resetToken,
    );

    const EMAIL_F = 'frank27@customer.example';
    assert((await register(EMAIL_F, 'Frank Unverified')).status === 201);
    const emailsBeforeUnverifiedForgot = emailsTo(EMAIL_F).length;
    const forgotUnverified = await forgot(EMAIL_F);
    record(
      'forgot: an unverified account gets the same generic response and no reset mail',
      forgotUnverified.status === 202 && emailsTo(EMAIL_F).length === emailsBeforeUnverifiedForgot,
    );

    // ── 10. Reset validation failures ─────────────────────────────────────
    record(
      'reset: a weak new password is rejected by the shared policy (422)',
      (await reset(resetToken, 'password')).status === 422,
    );
    record(
      'reset: an unknown token is rejected (400, no oracle)',
      (await reset('b'.repeat(64))).status === 400,
    );
    record(
      'reset: a workspace-A token is rejected under workspace B’s slug',
      (
        await http('POST', rivalPortal('/auth/reset-password'), {
          body: { token: resetToken, password: NEW_PASSWORD },
        })
      ).status === 400,
    );

    // Expired reset token.
    const EMAIL_G = 'gina27@customer.example';
    assert((await register(EMAIL_G, 'Gina Expired')).status === 201);
    await verifyAndLogin(EMAIL_G);
    await forgot(EMAIL_G);
    const expiredResetToken = latestToken(EMAIL_G);
    await CustomerAuthTokenModel.updateOne(
      { workspaceId: acmeId, email: EMAIL_G, purpose: 'password_reset' },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    record(
      'reset: an expired reset token is rejected',
      (await reset(expiredResetToken)).status === 400,
    );

    // Concurrent reset.
    const EMAIL_H = 'hana27@customer.example';
    assert((await register(EMAIL_H, 'Hana Concurrent')).status === 201);
    await verifyAndLogin(EMAIL_H);
    await forgot(EMAIL_H);
    const concurrentResetToken = latestToken(EMAIL_H);
    const [resetA, resetB] = await Promise.all([
      reset(concurrentResetToken),
      reset(concurrentResetToken),
    ]);
    const resetStatuses = [resetA.status, resetB.status].sort((a, b) => a - b);
    record(
      'reset: two simultaneous requests cannot consume the same token twice',
      resetStatuses[0] === 200 && resetStatuses[1] === 400,
    );

    // ── 11. Successful reset + session invalidation ───────────────────────
    const resetStartedAt = new Date();
    const resetSuccess = await reset(resetToken);
    record('reset: a valid token updates the password (200)', resetSuccess.status === 200);
    record(
      'reset: the token is single use (replay is 400)',
      (await reset(resetToken)).status === 400,
    );
    const oldPasswordLogin = await login(EMAIL_E, PASSWORD);
    record(
      'reset: the old password no longer works (generic 401)',
      oldPasswordLogin.status === 401 && errorCode(oldPasswordLogin) !== 'EMAIL_VERIFICATION_REQUIRED',
    );
    const newLogin = await login(EMAIL_E, NEW_PASSWORD);
    record(
      'reset: the new password signs in successfully (200)',
      newLogin.status === 200 &&
        typeof (dataOf(newLogin)['tokens'] as { accessToken?: string } | undefined)?.accessToken ===
          'string',
    );
    const storedErin = await CustomerModel.findOne({
      workspaceId: acmeId,
      email: EMAIL_E,
    }).select('+passwordHash');
    record(
      'reset: the stored password is a bcrypt hash (never the plaintext)',
      storedErin !== null &&
        storedErin.passwordHash !== undefined &&
        storedErin.passwordHash.startsWith('$2') &&
        !storedErin.passwordHash.includes(NEW_PASSWORD),
    );
    record(
      'reset: a previously issued access token is rejected immediately (cv claim)',
      (await http('GET', portal('/auth/me'), { token: erinSession.accessToken })).status === 401,
    );
    record(
      'reset: the previously issued refresh cookie is revoked (401)',
      (await http('POST', portal('/auth/refresh'), { cookie: erinSession.cookie })).status === 401,
    );
    const preResetSessions = await CustomerSessionModel.find({
      customerId: erinSession.customerId,
      createdAt: { $lt: resetStartedAt },
    });
    record(
      'reset: every previously live customer session of that account is revoked',
      preResetSessions.length > 0 && preResetSessions.every((session) => session.revokedAt !== null),
    );
    record(
      'reset: another customer’s session is unaffected',
      (await http('GET', portal('/auth/me'), { token: veraSession.accessToken })).status === 200,
    );
    record(
      'reset: workspace staff sessions are unaffected',
      (await http('GET', api(`/workspaces/${acmeId}/tickets`), { token: ownerToken })).status === 200,
    );

    // A new request replaces the previous outstanding reset link.
    const EMAIL_I = 'iris27@customer.example';
    assert((await register(EMAIL_I, 'Iris Replace')).status === 201);
    await verifyAndLogin(EMAIL_I);
    await forgot(EMAIL_I);
    const olderReset = latestToken(EMAIL_I);
    await forgot(EMAIL_I);
    const newerReset = latestToken(EMAIL_I);
    record(
      'reset: requesting a new link invalidates the previous outstanding one',
      olderReset !== newerReset && (await reset(olderReset)).status === 400,
    );
    record(
      'reset: the newest outstanding link still works',
      (await reset(newerReset, 'IrisPass789')).status === 200,
    );

    const resetAudit = await AuditLogModel.findOne({
      workspaceId: acmeId,
      action: 'customer.password_reset',
    });
    record(
      'audit: the password reset is recorded without token or password material',
      resetAudit !== null &&
        !JSON.stringify(resetAudit.toObject()).includes(resetToken) &&
        !JSON.stringify(resetAudit.toObject()).includes(NEW_PASSWORD),
    );

    // ── 12. Delivery honesty on provider failure ──────────────────────────
    setEmailProvider({
      name: 'failing-test-provider',
      send: async () => {
        throw new EmailProviderError('EMAIL_PROVIDER_AUTH_FAILED', 'provider rejected credentials', false);
      },
    });
    const EMAIL_J = 'jade27@customer.example';
    const failingReg = await register(EMAIL_J, 'Jade Failure');
    record(
      'delivery: a provider failure is reported honestly (verificationEmailAccepted false)',
      failingReg.status === 201 && dataOf(failingReg)['verificationEmailAccepted'] === false,
    );
    const failedLedger = await EmailDeliveryModel.findOne({
      workspaceId: acmeId,
      to: EMAIL_J,
      templateKey: 'customer.auth.verify_email',
    });
    record(
      'delivery: the failed attempt is recorded FAILED, never SENT or delivered',
      failedLedger !== null &&
        failedLedger.status === 'FAILED' &&
        failedLedger.lastErrorCode === 'EMAIL_PROVIDER_AUTH_FAILED' &&
        failedLedger.acceptedAt === null,
    );
    setEmailProvider(null);

    // ── 13. Rate limiting on sensitive customer endpoints ─────────────────
    const RATE_IP = '10.27.27.27';
    let limited = false;
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const response = await http('POST', portal('/auth/login'), {
        body: { email: 'ratelimit27@customer.example', password: 'WrongPass123' },
        ip: RATE_IP,
      });
      if (response.status === 429) {
        limited = true;
        break;
      }
    }
    record('rate limit: repeated sensitive customer requests from one IP are throttled (429)', limited);

    // ── 14. Staff authentication regression ───────────────────────────────
    const staffLogin = await http('POST', api('/auth/login'), {
      body: { email: ownerEmail, password: PASSWORD },
    });
    record('regression: workspace staff login is unchanged (200)', staffLogin.status === 200);
    record(
      'regression: customer tokens are still rejected on staff routes (401)',
      (await http('GET', api(`/workspaces/${acmeId}/tickets`), { token: veraSession.accessToken }))
        .status === 401,
    );
    record(
      'regression: staff tokens are still rejected on customer routes (401)',
      (await http('GET', portal('/auth/me'), { token: ownerToken })).status === 401,
    );
    const veraList = await http('GET', portal('/tickets'), { token: veraSession.accessToken });
    record(
      'regression: the verified customer portal surface still works (tickets list 200)',
      veraList.status === 200 && itemsOf(veraList).length === 0,
    );
    record(
      'regression: health probe still reports ready',
      (await http('GET', `http://127.0.0.1:${port}/health/ready`)).status === 200,
    );
  } finally {
    setEmailProvider(null);
    // eslint-disable-next-line no-console -- driver summary
    console.log('\n── Customer email verification & recovery summary ──');
    const failed = checks.filter((check) => !check.pass);
    // eslint-disable-next-line no-console
    console.log(`${checks.length - failed.length}/${checks.length} checks passed`);
    if (failed.length > 0) {
      // eslint-disable-next-line no-console
      console.log('FAILED:', failed.map((check) => check.name).join(' | '));
    }

    // Close keep-alive sockets explicitly: the driver must terminate even if a
    // pooled client connection is still open.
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
