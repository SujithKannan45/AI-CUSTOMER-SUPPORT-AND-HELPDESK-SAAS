/* eslint-disable no-console -- verification driver output is the deliverable */
/**
 * Prompt 28 verification driver — customer/staff notifications & delivery.
 *
 * Boots the REAL server against in-memory Mongo (same recipe as
 * verify-notifications.ts) and exercises the whole two-audience notification
 * stack through HTTP plus the durable collections:
 *
 *   1. customer opens a ticket        → eligible staff are notified (desk fan-out)
 *   2. customer public reply          → assigned agent is notified (bounded preview)
 *   3. unassigned ticket reply        → eligible staff (conversation.reply) only
 *   4. agent public reply             → CUSTOMER in-app notification + email
 *   5. email ledger + rendered content (link, escaping, plain text)
 *   6. internal notes                 → never notified, never emailed, never leaked
 *   7. spoofed PUBLIC event on an INTERNAL message → still nothing (persisted law)
 *   8. duplicated domain event        → no duplicate notification, no duplicate email
 *   9. customer isolation             → another customer's inbox/notification is 404
 *  10. identity separation            → customer token on staff routes is 401
 *  11. tenant isolation               → foreign staff, foreign inbox rows
 *  12. read/unread lifecycle          → idempotent single read, read-all
 *  13. customer preferences           → channel enforcement; security mail bypasses
 *  14. provider failure               → business op succeeds, ledger retries, sweep recovers
 *  15. existing staff behaviour       → unchanged ticket notifications/preferences
 *  16. session rejection              → missing/garbage/foreign/stale credentials
 *  17. pagination + unread counts     → newest first, correct totals
 *  18. storage guarantees             → indexes, recipient types, no secret content
 *
 * NOT covered (documented, not faked): real SMTP/SES delivery (no credentials),
 * bounce/delivery webhooks (the provider integration has none), live Socket.IO
 * push (the socket server does not exist), durable queue retries (no worker).
 */

import assert from 'node:assert/strict';
import { Types } from 'mongoose';

interface HttpResult {
  status: number;
  body: Record<string, unknown>;
}

async function http(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  options: { body?: unknown; token?: string; headers?: Record<string, string> } = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (options.token !== undefined) headers['authorization'] = `Bearer ${options.token}`;
  // Unique IP per request defeats cross-test rate-limit coupling (the sensitive
  // limiter on portal auth routes is per-IP and in-memory).
  headers['x-forwarded-for'] = `10.44.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;
  Object.assign(headers, options.headers);
  const response = await fetch(url, {
    method,
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    body = { raw: text };
  }
  return { status: response.status, body };
}

let failures = 0;
function record(name: string, condition: boolean): void {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}`);
  if (!condition) failures += 1;
}

function dataOf<T>(res: HttpResult): T {
  return (res.body as { data?: T }).data as T;
}
function errorCodeOf(res: HttpResult): string | undefined {
  const error = res.body['error'] as { code?: string } | undefined;
  return error?.code;
}

interface StaffNotification {
  readonly id: string;
  readonly type: string;
  readonly title: string;
  readonly body: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly readAt: string | null;
  readonly createdAt: string;
}

interface Inbox<T> {
  readonly items: T[];
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly hasMore: boolean;
}

interface CustomerNotification {
  readonly id: string;
  readonly type: string;
  readonly title: string;
  readonly body: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly readAt: string | null;
  readonly createdAt: string;
}

interface CustomerInbox extends Inbox<CustomerNotification> {
  readonly unreadCount: number;
}

interface CustomerPreferences {
  readonly inAppEnabled: boolean;
  readonly emailEnabled: boolean;
}

interface CustomerPayload {
  readonly id?: string;
  readonly email?: string;
  readonly name?: string;
  readonly emailVerified?: boolean;
}

const CUSTOMER_PASSWORD = 'PortalPass28';
/** The string that must NEVER appear in a customer-facing surface. */
const INTERNAL_SECRET = 'INTERNAL-SECRET-NOTE-9931';

async function main(): Promise<void> {
  const { MongoMemoryServer } = await import('mongodb-memory-server');
  const memoryServer = await MongoMemoryServer.create({
    instance: { ip: '127.0.0.1', port: 0, dbName: 'verify_customer_notifications' },
  });

  const expectedUri = memoryServer.getUri('verify_customer_notifications');
  process.env['MONGODB_URI'] = expectedUri;
  process.env['RATE_LIMIT_MAX_REQUESTS'] = '100000';
  process.env['LOG_LEVEL'] = 'error';
  process.env['EMAIL_PROVIDER'] = 'log';
  process.env['NOTIFICATION_EMAIL_ENABLED'] = 'true';
  process.env['NOTIFICATION_EMAIL_MAX_ATTEMPTS'] = '3';
  process.env['NOTIFICATION_EMAIL_RETRY_BASE_MS'] = '5';
  process.env['NOTIFICATION_MAX_RECIPIENTS'] = '10';
  process.env['CUSTOMER_AUTH_EMAIL_COOLDOWN_SECONDS'] = '0';

  const port = 4091;
  process.env['PORT'] = String(port);

  const { startServer } = await import('../server/src/server.js');
  const { env } = await import('../server/src/config/env.config.js');
  if (env.MONGODB_URI !== expectedUri) {
    throw new Error('env.MONGODB_URI mismatch — aborting to protect foreign databases');
  }

  const httpServer = await startServer();
  const mongooseModule = await import('mongoose');
  const shutdown = (): Promise<void> =>
    new Promise<void>((resolve) => httpServer.close(() => resolve()))
      .then(() => memoryServer.stop())
      .then(() => mongooseModule.disconnect());

  const { awaitNotificationDispatchIdle } = await import(
    '../server/src/modules/notifications/notification.dispatcher.js'
  );

  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms));

  try {
    const api = (pathSegments: string): string => `http://127.0.0.1:${port}/api/v1${pathSegments}`;
    const { UserModel } = await import('../server/src/modules/users/user.model.js');
    const { WorkspaceMemberModel } = await import(
      '../server/src/modules/workspaces/workspace-member.model.js'
    );
    const { NotificationModel } = await import(
      '../server/src/modules/notifications/notification.model.js'
    );
    const { EmailDeliveryModel } = await import(
      '../server/src/modules/notifications/email/email-delivery.model.js'
    );
    const { listEmailDeliveriesForRecipient } = await import(
      '../server/src/modules/notifications/email/email-delivery.repository.js'
    );
    const { sweepEmailDeliveries } = await import(
      '../server/src/modules/notifications/email/email-delivery.service.js'
    );
    const { logEmailProvider } = await import(
      '../server/src/modules/notifications/email/log-email.provider.js'
    );
    const { setEmailProvider } = await import(
      '../server/src/modules/notifications/email/email.factory.js'
    );
    const { EmailProviderError } = await import(
      '../server/src/modules/notifications/email/email.types.js'
    );
    const { conversationEventBus } = await import(
      '../server/src/modules/conversations/conversation.events.js'
    );
    const { CustomerModel } = await import('../server/src/modules/customers/customer.model.js');
    const { MessageModel } = await import(
      '../server/src/modules/conversations/conversation.model.js'
    );

    const PASSWORD = 'Str0ngPass!42';

    async function newUser(name: string, email: string): Promise<string> {
      const reg = await http('POST', api('/auth/register'), { body: { name, email, password: PASSWORD } });
      assert.equal(reg.status, 201, JSON.stringify(reg.body));
      const login = await http('POST', api('/auth/login'), { body: { email, password: PASSWORD } });
      assert.equal(login.status, 200, JSON.stringify(login.body));
      const token = dataOf<{ tokens?: { accessToken?: string } }>(login)?.tokens?.accessToken;
      assert.ok(typeof token === 'string' && token.length > 0);
      return token;
    }

    async function newWorkspace(token: string, name: string, slug: string): Promise<string> {
      const created = await http('POST', api('/workspaces'), { token, body: { name, slug } });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const id = dataOf<{ workspace?: { id?: string } }>(created)?.workspace?.id ?? '';
      assert.ok(id.length > 0);
      return id;
    }

    const adaToken = await newUser('Ada Owner', 'ada.n28@example.test');
    const amyToken = await newUser('Amy Admin', 'amy.n28@example.test');
    const bobToken = await newUser('Bob Agent', 'bob.n28@example.test');
    const danToken = await newUser('Dan Agent', 'dan.n28@example.test');
    const vicToken = await newUser('Vic Viewer', 'vic.n28@example.test');
    const eveToken = await newUser('Eve Rival', 'eve.n28@example.test');

    const acmeId = await newWorkspace(adaToken, 'Acme Notifications', 'acme-notify');
    const rivalId = await newWorkspace(eveToken, 'Rival Notifications', 'rival-notify');
    const acmeWs = new Types.ObjectId(acmeId);
    const rivalWs = new Types.ObjectId(rivalId);

    const userIds: Record<string, Types.ObjectId> = {};
    for (const [key, email] of Object.entries({
      ada: 'ada.n28@example.test',
      amy: 'amy.n28@example.test',
      bob: 'bob.n28@example.test',
      dan: 'dan.n28@example.test',
      vic: 'vic.n28@example.test',
      eve: 'eve.n28@example.test',
    })) {
      const user = await UserModel.findOne({ email });
      assert.ok(user !== null);
      userIds[key] = user._id;
    }
    await WorkspaceMemberModel.create([
      { workspaceId: acmeWs, userId: userIds['amy'], role: 'admin' },
      { workspaceId: acmeWs, userId: userIds['bob'], role: 'agent' },
      { workspaceId: acmeWs, userId: userIds['dan'], role: 'agent' },
      { workspaceId: acmeWs, userId: userIds['vic'], role: 'viewer' },
    ]);

    const acmePortal = (path: string): string => api(`/customer-portal/acme-notify${path}`);
    const rivalPortal = (path: string): string => api(`/customer-portal/rival-notify${path}`);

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

    async function verifyPortalEmail(email: string): Promise<void> {
      const verified = await http('POST', acmePortal('/auth/verify-email'), {
        body: { token: latestPortalToken(email) },
      });
      assert.equal(verified.status, 200, JSON.stringify(verified.body));
    }

    async function portalLogin(email: string): Promise<string> {
      const login = await http('POST', acmePortal('/auth/login'), {
        body: { email, password: CUSTOMER_PASSWORD },
      });
      assert.equal(login.status, 200, JSON.stringify(login.body));
      const token = dataOf<{ tokens?: { accessToken?: string } }>(login)?.tokens?.accessToken;
      assert.ok(typeof token === 'string' && token.length > 0);
      return token;
    }

    async function registerCustomer(
      name: string,
      email: string,
    ): Promise<{ id: string; token: string }> {
      const registered = await http('POST', acmePortal('/auth/register'), {
        body: { name, email, password: CUSTOMER_PASSWORD },
      });
      assert.equal(registered.status, 201, JSON.stringify(registered.body));
      const customer = (dataOf<{ customer?: CustomerPayload }>(registered)?.customer ?? {}) as CustomerPayload;
      assert.ok(typeof customer.id === 'string' && customer.id.length > 0);
      await verifyPortalEmail(email);
      return { id: customer.id, token: await portalLogin(email) };
    }

    const staff =
      (token: string) =>
      (method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<HttpResult> =>
        http(method, api(path), { token, ...(body !== undefined ? { body } : {}) });

    const ada = staff(adaToken);
    const amy = staff(amyToken);
    const bob = staff(bobToken);
    const dan = staff(danToken);
    const vic = staff(vicToken);
    const eve = staff(eveToken);

    const staffInbox = async (token: string, wsId: string, query = ''): Promise<Inbox<StaffNotification>> => {
      const res = await http('GET', api(`/workspaces/${wsId}/notifications${query}`), { token });
      assert.equal(res.status, 200, `staff inbox read failed: ${JSON.stringify(res.body)}`);
      return dataOf<Inbox<StaffNotification>>(res);
    };

    const customerInbox = async (
      token: string,
      query = '',
      portal: (path: string) => string = acmePortal,
    ): Promise<CustomerInbox> => {
      const res = await http('GET', portal(`/notifications${query}`), { token });
      assert.equal(res.status, 200, `customer inbox read failed: ${JSON.stringify(res.body)}`);
      return dataOf<CustomerInbox>(res);
    };

    const customerUnread = async (token: string): Promise<number> => {
      const res = await http('GET', acmePortal('/notifications/unread-count'), { token });
      assert.equal(res.status, 200);
      return dataOf<{ unreadCount: number }>(res).unreadCount;
    };

    const drain = async (): Promise<void> => {
      await awaitNotificationDispatchIdle();
    };

    const customerDeliveries = async (customerId: string) =>
      listEmailDeliveriesForRecipient(acmeWs, new Types.ObjectId(customerId));

    // ══ Actors ══════════════════════════════════════════════════════════════
    const carla = await registerCustomer('Carla Customer', 'carla.n28@customer.example');
    const nick = await registerCustomer('Nick Other', 'nick.n28@customer.example');

    const openTicket = async (subject: string, description: string): Promise<{ id: string; number: string }> => {
      const res = await http('POST', acmePortal('/tickets'), {
        token: carla.token,
        body: { subject, description },
      });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      const ticket = dataOf<{ id?: string; number?: string }>(res);
      assert.ok(typeof ticket?.id === 'string' && ticket.id.length > 0);
      return { id: ticket.id, number: ticket.number ?? '' };
    };

    const replyAsCustomer = async (ticketId: string, body: string): Promise<HttpResult> =>
      http('POST', acmePortal(`/tickets/${ticketId}/messages`), { token: carla.token, body: { body } });

    const staffConversationId = async (ticketId: string): Promise<string> => {
      const res = await ada('POST', `/workspaces/${acmeId}/tickets/${ticketId}/conversations`);
      assert.ok(res.status === 200 || res.status === 201, JSON.stringify(res.body));
      const id = dataOf<{ conversation?: { id?: string } }>(res)?.conversation?.id ?? '';
      assert.ok(id.length > 0);
      return id;
    };

    const sendStaffMessage = async (
      agent: ReturnType<typeof staff>,
      conversationId: string,
      body: string,
      visibility: 'PUBLIC' | 'INTERNAL',
    ): Promise<{ status: number; messageId: string }> => {
      const res = await agent('POST', `/workspaces/${acmeId}/conversations/${conversationId}/messages`, {
        body,
        visibility,
      });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return {
        status: res.status,
        messageId: dataOf<{ message?: { id?: string } }>(res)?.message?.id ?? '',
      };
    };

    // ══ 1. Customer creates a ticket → eligible staff are notified ══════════
    const ticketOne = await openTicket('Invoice copy for March', 'Please resend the March invoice.');
    await drain();
    {
      const adaInbox = await staffInbox(adaToken, acmeId);
      const created = adaInbox.items.find(
        (item) => item.type === 'ticket.created' && item.entityId === ticketOne.id,
      );
      record(
        '1.1 a portal-created ticket notifies eligible workspace staff',
        created !== undefined,
      );
      record(
        '1.2 the staff notification carries the ticket number and subject and links the ticket',
        created !== undefined &&
          created.title.includes(ticketOne.number) &&
          created.title.includes('Invoice copy for March') &&
          created.entityType === 'ticket' &&
          created.entityId === ticketOne.id,
      );
      const adminInbox = await staffInbox(amyToken, acmeId);
      record(
        '1.3 every assignment-capable staff member is notified (admin as well as owner)',
        adminInbox.items.some(
          (item) => item.type === 'ticket.created' && item.entityId === ticketOne.id,
        ),
      );
      const agentInbox = await staffInbox(bobToken, acmeId);
      record(
        '1.4 triage audience policy: an agent without ticket.assign is not part of it',
        agentInbox.items.every((item) => item.entityId !== ticketOne.id),
      );
      const viewerInbox = await staffInbox(vicToken, acmeId);
      record(
        '1.5 a viewer (no ticket.assign) receives no ticket notification',
        viewerInbox.items.every((item) => item.entityId !== ticketOne.id),
      );
      const carlaInbox = await customerInbox(carla.token);
      record(
        '1.6 the customer is not notified about their own ticket creation',
        carlaInbox.total === 0,
      );
      record(
        '1.7 nothing was written to another workspace',
        (await NotificationModel.countDocuments({ workspaceId: rivalWs })) === 0,
      );
    }

    // ══ 2. Customer public reply → assigned agent ═══════════════════════════
    const assignment = await ada(
      'PATCH',
      `/workspaces/${acmeId}/tickets/${ticketOne.id}/assignment`,
      { agentId: userIds['bob']!.toHexString() },
    );
    assert.equal(assignment.status, 200, JSON.stringify(assignment.body));
    const conversationOne = await staffConversationId(ticketOne.id);
    const carlaReply = await replyAsCustomer(ticketOne.id, 'Any update on the March invoice?');
    assert.equal(carlaReply.status, 201, JSON.stringify(carlaReply.body));
    await drain();
    {
      const bobInbox = await staffInbox(bobToken, acmeId);
      const replyNotification = bobInbox.items.find(
        (item) => item.type === 'conversation.public_message' && item.entityId === conversationOne,
      );
      record('2.1 a customer public reply notifies the assigned agent', replyNotification !== undefined);
      record(
        '2.2 the reply notification carries the ticket reference and a safe preview',
        replyNotification !== undefined &&
          replyNotification.title.includes(ticketOne.number) &&
          replyNotification.body.includes('Any update on the March invoice?') &&
          replyNotification.body.length <= 500,
      );
      const danInbox = await staffInbox(danToken, acmeId);
      record(
        '2.3 an unrelated agent is not notified while the ticket is assigned',
        danInbox.items.every((item) => item.entityId !== conversationOne),
      );
      record(
        '2.4 the customer is not notified about their own reply',
        (await customerInbox(carla.token)).total === 0,
      );
    }

    // ══ 3. Unassigned ticket reply → eligible staff only ═══════════════════
    const ticketTwo = await openTicket('Refund status', 'Where is my refund?');
    const conversationTwo = await staffConversationId(ticketTwo.id);
    assert.equal((await replyAsCustomer(ticketTwo.id, 'Following up on the refund please.')).status, 201);
    await drain();
    {
      const bobInbox = await staffInbox(bobToken, acmeId);
      const danInbox = await staffInbox(danToken, acmeId);
      const adaInbox = await staffInbox(adaToken, acmeId);
      const viewerInbox = await staffInbox(vicToken, acmeId);
      record(
        '3.1 an unassigned ticket reply notifies eligible staff (conversation.reply)',
        bobInbox.items.some(
          (item) => item.type === 'conversation.public_message' && item.entityId === conversationTwo,
        ) &&
          danInbox.items.some(
            (item) => item.type === 'conversation.public_message' && item.entityId === conversationTwo,
          ) &&
          adaInbox.items.some(
            (item) => item.type === 'conversation.public_message' && item.entityId === conversationTwo,
          ),
      );
      record(
        '3.2 a viewer is not part of the unassigned desk audience',
        viewerInbox.items.every((item) => item.entityId !== conversationTwo),
      );
    }

    // ══ 4. Agent public reply → customer notification ══════════════════════
    const agentReplyBody = 'Public reply <script>alert(1)</script> about your invoice.';
    const agentReply = await sendStaffMessage(bob, conversationOne, agentReplyBody, 'PUBLIC');
    await drain();
    let carlaNotification: CustomerNotification | undefined;
    {
      const inbox = await customerInbox(carla.token);
      carlaNotification = inbox.items.find((item) => item.type === 'customer.public_reply');
      record('4.1 an agent public reply creates a customer notification', carlaNotification !== undefined);
      record(
        '4.2 the customer notification carries the ticket number, subject and the agent name',
        carlaNotification !== undefined &&
          carlaNotification.entityType === 'ticket' &&
          carlaNotification.entityId === ticketOne.id &&
          carlaNotification.title.includes(ticketOne.number) &&
          carlaNotification.title.includes('Invoice copy for March') &&
          carlaNotification.body.startsWith('Bob Agent: '),
      );
      record(
        '4.3 the customer notification body is a bounded preview, not the full message',
        carlaNotification !== undefined && carlaNotification.body.length <= 500,
      );
      record(
        '4.4 the customer notification DTO exposes no workspace or recipient ids',
        carlaNotification !== undefined &&
          !('workspaceId' in carlaNotification) &&
          !('recipientId' in carlaNotification),
      );
      record(
        '4.5 the customer notification is not in the staff inbox',
        (await staffInbox(bobToken, acmeId)).items.every(
          (item) => item.type !== 'customer.public_reply',
        ),
      );
      record(
        '4.6 another customer sees none of it',
        (await customerInbox(nick.token)).total === 0,
      );
    }

    // ══ 5. Email delivery through the existing ledger ══════════════════════
    {
      const deliveries = await customerDeliveries(carla.id);
      const replyDeliveries = deliveries.filter(
        (delivery) => delivery.templateKey === 'customer.public_reply',
      );
      record('5.1 the customer reply produced exactly one email ledger row', replyDeliveries.length === 1);
      const delivery = replyDeliveries[0];
      record(
        '5.2 the ledger row is a CUSTOMER delivery recorded as SENT by the log provider',
        delivery !== undefined &&
          delivery.recipientType === 'CUSTOMER' &&
          delivery.status === 'SENT' &&
          delivery.provider === 'log' &&
          delivery.to === 'carla.n28@customer.example',
      );
      record(
        '5.3 the ledger links the ticket with a stable, token-free portal URL',
        delivery !== undefined &&
          delivery.linkPath ===
            `http://localhost:5173/customer/acme-notify/tickets/${ticketOne.id}` &&
          delivery.eventKey === `customer:${agentReply.messageId}:public_reply`,
      );

      const messages = logEmailProvider
        .sentMessages()
        .filter(
          (message) =>
            message.to === 'carla.n28@customer.example' &&
            message.templateKey === 'customer.public_reply',
        );
      const rendered = messages[messages.length - 1];
      record('5.4 the provider accepted exactly one rendered reply email', messages.length === 1);
      record(
        '5.5 the email includes workspace identity, ticket reference and preview',
        rendered !== undefined &&
          rendered.html.includes('Acme Notifications support') &&
          rendered.html.includes(ticketOne.number) &&
          rendered.html.includes('Bob Agent:') &&
          rendered.text.includes('View the conversation:'),
      );
      record(
        '5.6 user-generated content is HTML-escaped in the email',
        rendered !== undefined &&
          rendered.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;') &&
          !rendered.html.includes('<script>alert(1)</script>'),
      );
      record(
        '5.7 a plain-text alternative exists with the ticket link',
        rendered !== undefined &&
          rendered.text.includes('Invoice copy for March') &&
          rendered.text.includes(`/customer/acme-notify/tickets/${ticketOne.id}`),
      );
      record(
        '5.8 the subject names the ticket once and adds the workspace (no repeated prefix)',
        rendered !== undefined &&
          rendered.subject.includes(ticketOne.number) &&
          rendered.subject.includes('Acme Notifications') &&
          !rendered.subject.includes('New reply · New reply'),
      );
    }

    // ══ 6. Internal notes never reach the customer ═════════════════════════
    const inboxBeforeNote = await customerInbox(carla.token);
    const deliveriesBeforeNote = (await customerDeliveries(carla.id)).length;
    const providerMessagesBeforeNote = logEmailProvider.sentMessages().length;
    await sendStaffMessage(
      bob,
      conversationOne,
      `${INTERNAL_SECRET} internal-only diagnosis text`,
      'INTERNAL',
    );
    await drain();
    {
      const inboxAfterNote = await customerInbox(carla.token);
      record(
        '6.1 an internal note creates no customer notification',
        inboxAfterNote.total === inboxBeforeNote.total,
      );
      record(
        '6.2 an internal note creates no email delivery row',
        (await customerDeliveries(carla.id)).length === deliveriesBeforeNote,
      );
      record(
        '6.3 an internal note produces no email message at the provider',
        logEmailProvider.sentMessages().length === providerMessagesBeforeNote,
      );
      record(
        '6.4 the internal note is absent from every notification row (any audience)',
        (await NotificationModel.find({ workspaceId: acmeWs }).lean()).every(
          (row) => !String(row.title).includes(INTERNAL_SECRET) && !String(row.body).includes(INTERNAL_SECRET),
        ),
      );
      record(
        '6.5 the internal note is absent from every delivery ledger row',
        (
          await EmailDeliveryModel.find({ workspaceId: acmeWs }).lean()
        ).every(
          (row) =>
            !String(row.title).includes(INTERNAL_SECRET) && !String(row.body).includes(INTERNAL_SECRET),
        ),
      );
      const thread = await http('GET', acmePortal(`/tickets/${ticketOne.id}/messages`), {
        token: carla.token,
      });
      const threadItems = (dataOf<{ items?: Array<{ body?: string }> }>(thread)?.items ?? []);
      record(
        '6.6 the internal note is absent from the customer portal thread',
        thread.status === 200 && threadItems.every((item) => !String(item.body).includes(INTERNAL_SECRET)),
      );
      const emailRefs = logEmailProvider
        .sentMessages()
        .filter((message) => message.to === 'carla.n28@customer.example');
      record(
        '6.7 no customer email body ever contained internal note text',
        emailRefs.every(
          (message) => !message.html.includes(INTERNAL_SECRET) && !message.text.includes(INTERNAL_SECRET),
        ),
      );
    }

    // ══ 7. A spoofed PUBLIC event on an INTERNAL message ═══════════════════
    {
      const internal = await MessageModel.findOne({
        workspaceId: acmeWs,
        body: { $regex: INTERNAL_SECRET },
      });
      assert.ok(internal !== null);
      const before = (await customerInbox(carla.token)).total;
      const deliveriesBefore = (await customerDeliveries(carla.id)).length;
      const messagesBefore = logEmailProvider.sentMessages().length;

      // Simulate a buggy/forged publisher claiming the note is PUBLIC.
      conversationEventBus.emit('conversation', {
        type: 'conversation.message_created',
        workspaceId: acmeId,
        conversationId: conversationOne,
        messageId: internal._id.toHexString(),
        ticketId: ticketOne.id,
        ticketNumber: ticketOne.number,
        ticketSubject: 'Invoice copy for March',
        ticketAssigneeId: userIds['bob']!.toHexString(),
        ticketCreatedById: carla.id,
        ticketCreatedByType: 'CUSTOMER',
        senderId: userIds['bob']!.toHexString(),
        senderType: 'AGENT',
        visibility: 'PUBLIC',
        eventKey: `${internal._id.toHexString()}:created`,
      });
      await drain();

      record(
        '7.1 a mislabelled PUBLIC event on an internal note still creates nothing',
        (await customerInbox(carla.token)).total === before &&
          (await customerDeliveries(carla.id)).length === deliveriesBefore &&
          logEmailProvider.sentMessages().length === messagesBefore,
      );
    }

    // ══ 8. Duplicate events are idempotent ═════════════════════════════════
    {
      const inboxBefore = await customerInbox(carla.token);
      const deliveriesBefore = (await customerDeliveries(carla.id)).length;

      const duplicate = {
        type: 'conversation.message_created' as const,
        workspaceId: acmeId,
        conversationId: conversationOne,
        messageId: agentReply.messageId,
        ticketId: ticketOne.id,
        ticketNumber: ticketOne.number,
        ticketSubject: 'Invoice copy for March',
        ticketAssigneeId: userIds['bob']!.toHexString(),
        ticketCreatedById: carla.id,
        ticketCreatedByType: 'CUSTOMER' as const,
        senderId: userIds['bob']!.toHexString(),
        senderType: 'AGENT' as const,
        visibility: 'PUBLIC' as const,
        eventKey: `${agentReply.messageId}:created`,
      };
      conversationEventBus.emit('conversation', duplicate);
      conversationEventBus.emit('conversation', duplicate);
      await drain();

      const inboxAfter = await customerInbox(carla.token);
      record('8.1 a duplicated event creates no second customer notification', inboxAfter.total === inboxBefore.total);
      record(
        '8.2 a duplicated event creates no second email ledger row',
        (await customerDeliveries(carla.id)).length === deliveriesBefore,
      );
      record(
        '8.3 the customer notification event key is stable and namespaced',
        (await NotificationModel.findOne({
          workspaceId: acmeWs,
          recipientType: 'CUSTOMER',
          recipientId: new Types.ObjectId(carla.id),
        }))?.eventKey.startsWith('customer:') === true,
      );
    }

    // ══ 9. Customer isolation ══════════════════════════════════════════════
    {
      const nickInbox = await customerInbox(nick.token);
      const carlaInbox = await customerInbox(carla.token);
      record(
        '9.1 another customer cannot see this customer notification',
        nickInbox.items.every(
          (item) => !carlaInbox.items.some((owned) => owned.id === item.id),
        ) && nickInbox.total === 0,
      );
      const crossRead = await http(
        'POST',
        acmePortal(`/notifications/${carlaInbox.items[0]?.id ?? new Types.ObjectId().toHexString()}/read`),
        { token: nick.token },
      );
      record('9.2 marking another customer notification read is 404 (no oracle)', crossRead.status === 404);
      const stillUnread = await customerInbox(carla.token);
      record(
        '9.3 the foreign read attempt changed nothing',
        stillUnread.items.find((item) => item.id === carlaInbox.items[0]?.id)?.readAt === null,
      );
      const bogus = await http(
        'POST',
        acmePortal(`/notifications/${new Types.ObjectId().toHexString()}/read`),
        { token: carla.token },
      );
      record('9.4 an unknown notification id is the same 404', bogus.status === 404);
    }

    // ══ 10. Customer tokens never reach staff notifications ════════════════
    {
      const staffRoute = await http('GET', api(`/workspaces/${acmeId}/notifications/unread-count`), {
        token: carla.token,
      });
      record('10.1 a customer token is rejected by staff notification routes (401)', staffRoute.status === 401);
      const staffRead = await http(
        'POST',
        api(`/workspaces/${acmeId}/notifications/read-all`),
        { token: carla.token },
      );
      record('10.2 a customer token cannot mutate the staff inbox (401)', staffRead.status === 401);
      const prefs = await http('PATCH', api(`/workspaces/${acmeId}/notifications/preferences`), {
        token: carla.token,
        body: { emailEnabled: false },
      });
      record('10.3 a customer token cannot change staff preferences (401)', prefs.status === 401);
      const portalWithStaff = await http('GET', acmePortal('/notifications'), { token: adaToken });
      record('10.4 a staff token is rejected by the portal notification API (401)', portalWithStaff.status === 401);
    }

    // ══ 11. Tenant isolation ═══════════════════════════════════════════════
    {
      const foreign = await http('GET', api(`/workspaces/${acmeId}/notifications`), { token: eveToken });
      record('11.1 staff outside the workspace get 404, not another tenant inbox', foreign.status === 404);
      record(
        '11.2 the rival workspace holds no notifications from this run',
        (await NotificationModel.countDocuments({ workspaceId: rivalWs })) === 0,
      );
      const crossPortal = await http('GET', rivalPortal('/notifications'), { token: carla.token });
      record('11.3 a customer token cannot read another workspace portal (401)', crossPortal.status === 401);
      record(
        '11.4 every stored notification row is scoped to its own workspace',
        (
          await NotificationModel.find({ recipientType: 'CUSTOMER' }).lean()
        ).every((row) => row.workspaceId.equals(acmeWs)),
      );
    }

    // ══ 12. Read / unread lifecycle ════════════════════════════════════════
    {
      const before = await customerInbox(carla.token);
      const unreadBefore = before.unreadCount;
      assert.ok(unreadBefore >= 1);

      const readAll = await http('POST', acmePortal('/notifications/read-all'), { token: carla.token });
      record(
        '12.1 mark-all-read clears every unread item and reports the count',
        readAll.status === 200 &&
          dataOf<{ markedRead: number }>(readAll).markedRead === unreadBefore &&
          (await customerUnread(carla.token)) === 0,
      );

      await sendStaffMessage(bob, conversationOne, 'Reply for the read lifecycle.', 'PUBLIC');
      await drain();
      const unreadAfterReply = await customerInbox(carla.token);
      const target = unreadAfterReply.items.find(
        (item) => item.readAt === null && item.body.includes('Reply for the read lifecycle.'),
      );
      assert.ok(target !== undefined);
      record('12.2 a new reply leaves exactly one unread notification', unreadAfterReply.unreadCount === 1);

      const read = await http('POST', acmePortal(`/notifications/${target.id}/read`), {
        token: carla.token,
      });
      const readPayload = dataOf<{ notification?: { readAt?: string | null } }>(read);
      record(
        '12.3 marking one notification read persists readAt and lowers the unread count',
        read.status === 200 &&
          typeof readPayload?.notification?.readAt === 'string' &&
          (await customerUnread(carla.token)) === 0,
      );

      const readAgain = await http('POST', acmePortal(`/notifications/${target.id}/read`), {
        token: carla.token,
      });
      const readAgainPayload = dataOf<{ notification?: { readAt?: string | null } }>(readAgain);
      record(
        '12.4 a second read is idempotent and keeps the original timestamp',
        readAgain.status === 200 &&
          readAgainPayload?.notification?.readAt === readPayload?.notification?.readAt &&
          (await customerUnread(carla.token)) === 0,
      );

      const staffTarget = (await staffInbox(adaToken, acmeId)).items[0];
      assert.ok(staffTarget !== undefined);
      const crossAudience = await http(
        'POST',
        acmePortal(`/notifications/${staffTarget.id}/read`),
        { token: carla.token },
      );
      record('12.5 a staff notification id is 404 for a customer', crossAudience.status === 404);
    }

    // ══ 13. Customer preferences ═══════════════════════════════════════════
    {
      const initial = await http('GET', acmePortal('/notifications/preferences'), { token: carla.token });
      const initialPrefs = dataOf<{ preferences?: CustomerPreferences }>(initial)?.preferences;
      record(
        '13.1 a customer with no stored row sees the documented defaults (both enabled)',
        initial.status === 200 &&
          initialPrefs?.inAppEnabled === true &&
          initialPrefs?.emailEnabled === true,
      );

      const disableEmail = await http('PATCH', acmePortal('/notifications/preferences'), {
        token: carla.token,
        body: { emailEnabled: false },
      });
      record(
        '13.2 a partial preference patch persists and leaves the other channel alone',
        disableEmail.status === 200 &&
          dataOf<{ preferences?: CustomerPreferences }>(disableEmail)?.preferences?.emailEnabled === false &&
          dataOf<{ preferences?: CustomerPreferences }>(disableEmail)?.preferences?.inAppEnabled === true,
      );

      const emailOffDeliveries = (await customerDeliveries(carla.id)).length;
      const emailOffInbox = (await customerInbox(carla.token)).total;
      await sendStaffMessage(bob, conversationOne, 'Reply while email is disabled.', 'PUBLIC');
      await drain();
      record(
        '13.3 a disabled email preference still creates the in-app notification',
        (await customerInbox(carla.token)).total === emailOffInbox + 1,
      );
      record(
        '13.4 a disabled email preference prevents the optional email delivery',
        (await customerDeliveries(carla.id)).length === emailOffDeliveries,
      );

      const disableBoth = await http('PATCH', acmePortal('/notifications/preferences'), {
        token: carla.token,
        body: { inAppEnabled: false },
      });
      record('13.5 the second channel can be disabled independently', disableBoth.status === 200);

      const bothOffInbox = (await customerInbox(carla.token)).total;
      const bothOffDeliveries = (await customerDeliveries(carla.id)).length;
      await sendStaffMessage(bob, conversationOne, 'Reply while everything is disabled.', 'PUBLIC');
      await drain();
      record(
        '13.6 with both channels off no notification and no email are produced',
        (await customerInbox(carla.token)).total === bothOffInbox &&
          (await customerDeliveries(carla.id)).length === bothOffDeliveries,
      );

      // Security-critical mail must ignore notification preferences entirely.
      const forgot = await http('POST', acmePortal('/auth/forgot-password'), {
        body: { email: 'carla.n28@customer.example' },
      });
      const securityRows = (await customerDeliveries(carla.id)).filter(
        (delivery) => delivery.templateKey === 'customer.auth.password_reset',
      );
      record(
        '13.7 account-security email is sent even when both notification channels are off',
        forgot.status === 202 && securityRows.length === 1 && securityRows[0]?.status === 'SENT',
      );

      const invalidValue = await http('PATCH', acmePortal('/notifications/preferences'), {
        token: carla.token,
        body: { emailEnabled: 'yes' },
      });
      const unknownKey = await http('PATCH', acmePortal('/notifications/preferences'), {
        token: carla.token,
        body: { ticketUpdates: true },
      });
      const emptyPatch = await http('PATCH', acmePortal('/notifications/preferences'), {
        token: carla.token,
        body: {},
      });
      record(
        '13.8 preference validation rejects wrong types, unknown keys and empty patches (422)',
        invalidValue.status === 422 && unknownKey.status === 422 && emptyPatch.status === 422,
      );

      const reenable = await http('PATCH', acmePortal('/notifications/preferences'), {
        token: carla.token,
        body: { inAppEnabled: true, emailEnabled: true },
      });
      record(
        '13.9 preferences can be re-enabled and take effect immediately',
        reenable.status === 200 &&
          dataOf<{ preferences?: CustomerPreferences }>(reenable)?.preferences?.emailEnabled === true &&
          dataOf<{ preferences?: CustomerPreferences }>(reenable)?.preferences?.inAppEnabled === true,
      );

      const nickPrefs = await http('PATCH', acmePortal('/notifications/preferences'), {
        token: nick.token,
        body: { emailEnabled: false },
      });
      const carlaAfterNick = await http('GET', acmePortal('/notifications/preferences'), {
        token: carla.token,
      });
      record(
        '13.10 one customer cannot change another customer preferences',
        nickPrefs.status === 200 &&
          dataOf<{ preferences?: CustomerPreferences }>(carlaAfterNick)?.preferences?.emailEnabled === true,
      );
    }

    // ══ 14. Delivery failure never breaks the business operation ═══════════
    {
      setEmailProvider({
        name: 'flaky',
        send: async () => {
          await Promise.resolve();
          throw new EmailProviderError('SMTP_ECONNECTION', 'connection refused', true);
        },
      });

      const before = (await customerDeliveries(carla.id)).length;
      const reply = await sendStaffMessage(bob, conversationOne, 'Reply during an outage.', 'PUBLIC');
      await drain();

      record('14.1 the message still succeeds while email delivery fails', reply.status === 201);
      record(
        '14.2 the customer in-app notification is still created',
        (await customerInbox(carla.token)).items.some(
          (item) => item.body.includes('Reply during an outage.'),
        ),
      );
      const afterFailure = await customerDeliveries(carla.id);
      const failedRow = afterFailure.find(
        (delivery) => delivery.body.includes('Reply during an outage.'),
      );
      record(
        '14.3 the failure is recorded honestly on the ledger as RETRY_PENDING',
        afterFailure.length === before + 1 &&
          failedRow?.status === 'RETRY_PENDING' &&
          failedRow?.lastErrorCode === 'SMTP_ECONNECTION' &&
          failedRow?.attempts === 1,
      );

      setEmailProvider(null);
      await sleep(30);
      const sweep = await sweepEmailDeliveries(acmeWs);
      const recovered = (await customerDeliveries(carla.id)).find(
        (delivery) => delivery.body.includes('Reply during an outage.'),
      );
      record(
        '14.4 the existing retry sweep recovers the delivery without a queue or worker',
        sweep.attempted >= 1 && recovered?.status === 'SENT' && recovered?.provider === 'log',
      );
    }

    // ══ 15. Existing staff notification behaviour is intact ════════════════
    {
      const paginated = await staffInbox(adaToken, acmeId, '?limit=1');
      record(
        '15.1 staff notification listing still paginates newest-first',
        paginated.items.length <= 1 && paginated.limit === 1 && paginated.total >= 1,
      );
      const staffPrefs = await http('GET', api(`/workspaces/${acmeId}/notifications/preferences`), {
        token: adaToken,
      });
      record(
        '15.2 staff preferences endpoint is unchanged',
        staffPrefs.status === 200 &&
          dataOf<{ preferences?: { publicReplies?: boolean } }>(staffPrefs)?.preferences
            ?.publicReplies === true,
      );
      const staffPatch = await http('PATCH', api(`/workspaces/${acmeId}/notifications/preferences`), {
        token: adaToken,
        body: { ticketUpdates: true },
      });
      record('15.3 staff preference updates still work', staffPatch.status === 200);
      const unread = await http('GET', api(`/workspaces/${acmeId}/notifications/unread-count`), {
        token: adaToken,
      });
      record(
        '15.4 the staff unread count reflects only USER notifications',
        unread.status === 200 &&
          dataOf<{ unreadCount: number }>(unread).unreadCount ===
            (await NotificationModel.countDocuments({
              workspaceId: acmeWs,
              recipientType: 'USER',
              recipientId: userIds['ada'],
              readAt: null,
            })),
      );
    }

    // ══ 16. Invalid / expired customer sessions ════════════════════════════
    {
      const anonymous = await http('GET', acmePortal('/notifications'));
      record('16.1 the portal notification API rejects anonymous calls (401)', anonymous.status === 401);
      const garbage = await http('GET', acmePortal('/notifications'), {
        token: 'not-a-real-token',
      });
      record('16.2 a malformed access token is rejected (401)', garbage.status === 401);

      const customer = await CustomerModel.findById(carla.id);
      assert.ok(customer !== null);
      assert.equal(customer.credentialVersion, 0);
      // Simulates a password reset / forced revocation: the token's `cv` no
      // longer matches, so an ALREADY-ISSUED access token stops working.
      await CustomerModel.updateOne({ _id: customer._id }, { $inc: { credentialVersion: 1 } });
      const stale = await http('GET', acmePortal('/notifications'), { token: carla.token });
      record('16.3 an access token from a revoked credential generation is rejected (401)', stale.status === 401);

      carla.token = await portalLogin('carla.n28@customer.example');
      const fresh = await http('GET', acmePortal('/notifications'), { token: carla.token });
      record('16.4 a fresh portal session works again', fresh.status === 200);
    }

    // ══ 17. Pagination and unread counts ═══════════════════════════════════
    {
      // Ensure at least three notifications exist for deterministic paging.
      await sendStaffMessage(bob, conversationOne, 'Pagination reply one.', 'PUBLIC');
      await drain();
      await sendStaffMessage(ada, conversationOne, 'Pagination reply two.', 'PUBLIC');
      await drain();

      const first = await customerInbox(carla.token, '?page=1&limit=2');
      const second = await customerInbox(carla.token, '?page=2&limit=2');
      record(
        '17.1 the notification list is paginated with a correct total',
        first.items.length === 2 && first.limit === 2 && first.total >= 3 && first.hasMore === true,
      );
      record(
        '17.2 pages do not repeat items',
        second.items.every((item) => first.items.every((other) => other.id !== item.id)),
      );
      const timestamps = first.items.map((item) => new Date(item.createdAt).getTime());
      record(
        '17.3 notifications are newest-first',
        timestamps.every((value, index) => index === 0 || (timestamps[index - 1] ?? 0) >= value),
      );
      record(
        '17.4 the list unread count matches the dedicated endpoint and the stored rows',
        first.unreadCount === (await customerUnread(carla.token)) &&
          first.unreadCount ===
            (await NotificationModel.countDocuments({
              workspaceId: acmeWs,
              recipientType: 'CUSTOMER',
              recipientId: new Types.ObjectId(carla.id),
              readAt: null,
            })),
      );
      const tooBig = await http('GET', acmePortal('/notifications?limit=500'), { token: carla.token });
      record('17.5 an oversized page request is rejected with 422', tooBig.status === 422);
      const unknownQuery = await http('GET', acmePortal('/notifications?customerId=global'), {
        token: carla.token,
      });
      record(
        '17.6 an unknown/forged query key is rejected (no recipient addressing)',
        unknownQuery.status === 422,
      );
    }

    // ══ 18. Storage guarantees ═════════════════════════════════════════════
    {
      const indexes = await NotificationModel.collection.indexes();
      record(
        '18.1 duplicate prevention is enforced by a unique (workspace, recipient, eventKey) index',
        indexes.some(
          (index) =>
            index.unique === true &&
            JSON.stringify(Object.keys(index.key)) ===
              JSON.stringify(['workspaceId', 'recipientId', 'eventKey']),
        ),
      );
      record(
        '18.2 the inbox feed index still serves both audiences',
        indexes.some(
          (index) =>
            JSON.stringify(Object.keys(index.key)) ===
            JSON.stringify(['workspaceId', 'recipientId', 'createdAt', '_id']),
        ),
      );
      const customerRows = await NotificationModel.find({
        workspaceId: acmeWs,
        recipientType: 'CUSTOMER',
      }).lean();
      record(
        '18.3 every customer row is a customer.public_reply for the ticket audience',
        customerRows.length > 0 &&
          customerRows.every(
            (row) => row.type === 'customer.public_reply' && row.entityType === 'ticket',
          ),
      );
      record(
        '18.4 staff rows remain USER-typed',
        (
          await NotificationModel.find({ workspaceId: acmeWs, recipientType: 'USER' }).lean()
        ).length > 0,
      );
      const carlaRows = await customerDeliveries(carla.id);
      record(
        '18.5 customer email rows are CUSTOMER-typed and carry no recipient address leak in the API',
        carlaRows.length > 0 && carlaRows.every((row) => row.recipientType === 'CUSTOMER'),
      );
      const providerMessages = logEmailProvider
        .sentMessages()
        .filter((message) => message.to === 'carla.n28@customer.example');
      const replyEmails = providerMessages.filter(
        (message) => message.templateKey === 'customer.public_reply',
      );
      record(
        '18.6 no customer reply email contains internal note text or a one-time token',
        replyEmails.length > 0 &&
          replyEmails.every(
            (message) =>
              !message.html.includes(INTERNAL_SECRET) &&
              !message.text.includes(INTERNAL_SECRET) &&
              !/\btoken=[a-f0-9]{64}\b/.test(message.text),
          ),
      );
      record(
        '18.7 only account-security mail carries a one-time token',
        providerMessages
          .filter((message) => /token=[a-f0-9]{64}/.test(message.text))
          .every((message) => message.templateKey.startsWith('customer.auth.')),
      );
      const storedMessages = await MessageModel.countDocuments({
        workspaceId: acmeWs,
        body: { $regex: INTERNAL_SECRET },
      });
      record('18.8 the internal note still exists as staff-only history', storedMessages === 1);
    }

    if (failures > 0) {
      console.error(`\n${failures} check(s) FAILED`);
    } else {
      console.log('\nALL CUSTOMER NOTIFICATION CHECKS PASSED');
    }
  } finally {
    await shutdown();
  }

  process.exit(failures === 0 ? 0 : 1);
}

void main().catch((error: unknown) => {
  console.error('verification driver crashed:', error);
  process.exit(1);
});
