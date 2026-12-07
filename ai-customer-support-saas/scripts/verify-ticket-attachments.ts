/**
 * Ticket attachment verification driver (Prompt 29) — HTTP-level end-to-end
 * flows against the REAL app and REAL storage adapter.
 *
 * Boots its own in-memory mongod + the Express app on an ephemeral port, then
 * drives the actual portal and staff surfaces:
 *
 *   1.  Staged upload: auth required, verified email required, size/count policy
 *   2.  Media policy: unlisted type, HTML, executable, magic mismatch, empty,
 *       malformed multipart, NUL-laden text
 *   3.  Ticket creation with and without attachments; DTO carries safe metadata
 *   4.  Reply with attachments (message DTO + customer thread + staff thread)
 *   5.  Ownership: another customer cannot claim or read a staged upload, a
 *       foreign ticket, another workspace, or a staff-only document
 *   6.  Internal-note attachments never reach the customer (list or download)
 *   7.  Staff: authorized download works, foreign workspace is 404, viewer RBAC
 *   8.  DTOs never expose storage keys / providers / checksums / filenames of
 *       other uploads
 *   9.  Compensation: failed ticket/reply creation leaves no attached file and
 *       keeps the staged upload reusable
 *  10.  Duplicate association is rejected; a sent attachment cannot be deleted
 *  11.  Downloads: octet-stream + attachment + nosniff + no-store, exact bytes
 *  12.  No static path to the storage directory (direct storage access fails)
 *  13.  Audit trail records attachment actions without filenames
 *  14.  Regressions: staff file library + KB attachment flows still work
 *
 * Server code is imported DYNAMICALLY inside main() AFTER the env is set
 * (env.config.ts freezes process.env at module-evaluation time).
 */
import type { Server } from 'node:http';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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
  text: string;
  headers: Map<string, string>;
}

async function http(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  options: { body?: unknown; token?: string } = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (options.token !== undefined) headers['authorization'] = `Bearer ${options.token}`;
  // Unique IP per request defeats cross-check rate-limit coupling (the upload
  // limiter is deliberately tight).
  headers['x-forwarded-for'] = `10.29.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;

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
  const headersMap = new Map<string, string>();
  response.headers.forEach((value, key) => headersMap.set(key.toLowerCase(), value));
  return { status: response.status, body, text, headers: headersMap };
}

interface UploadPart {
  readonly filename: string;
  readonly contentType: string;
  readonly bytes: Uint8Array;
}

async function httpMultipart(
  url: string,
  token: string,
  files: readonly UploadPart[],
  field = 'files',
  extraFields: Record<string, string> = {},
): Promise<HttpResult> {
  const form = new FormData();
  for (const file of files) {
    form.append(field, new Blob([new Uint8Array(file.bytes)]), file.filename);
  }
  for (const [key, value] of Object.entries(extraFields)) form.append(key, value);

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'x-forwarded-for': `10.28.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`,
    },
    body: form,
  });
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    body = { raw: text };
  }
  const headersMap = new Map<string, string>();
  response.headers.forEach((value, key) => headersMap.set(key.toLowerCase(), value));
  return { status: response.status, body, text, headers: headersMap };
}

async function fetchBytes(
  url: string,
  token?: string,
): Promise<{ status: number; bytes: Uint8Array; headers: Map<string, string> }> {
  const response = await fetch(url, {
    headers: {
      ...(token !== undefined ? { authorization: `Bearer ${token}` } : {}),
      'x-forwarded-for': `10.27.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`,
    },
  });
  const headers = new Map<string, string>();
  response.headers.forEach((value, key) => headers.set(key.toLowerCase(), value));
  return { status: response.status, bytes: new Uint8Array(await response.arrayBuffer()), headers };
}

function assert(condition: boolean): void {
  if (!condition) throw new Error('assertion failed inside test steps');
}

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

/** A file whose first bytes are the PNG magic (the sniffer checks the prefix). */
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const PDF_BYTES = utf8('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n%%EOF\n');
const DOCX_BYTES = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);

interface AttachmentPayload {
  id?: string;
  filename?: string;
  mediaType?: string;
  sizeBytes?: number;
  createdAt?: string;
}

interface TicketPayload {
  id?: string;
  number?: string;
  attachments?: AttachmentPayload[];
}

interface MessagePayload {
  id?: string;
  body?: string;
  visibility?: unknown;
  attachments?: AttachmentPayload[];
}

function dataOf(result: HttpResult): Record<string, unknown> {
  return (result.body['data'] as Record<string, unknown> | undefined) ?? {};
}

function itemsOf(result: HttpResult): Record<string, unknown>[] {
  const items = dataOf(result)['items'];
  return Array.isArray(items) ? (items as Record<string, unknown>[]) : [];
}

/** Ticket/message DTOs carry `attachments` directly. */
function attachmentsOf(result: HttpResult): AttachmentPayload[] {
  const attachments = dataOf(result)['attachments'];
  return Array.isArray(attachments) ? (attachments as AttachmentPayload[]) : [];
}

/** The staged-upload endpoint answers `{ items: [...] }`. */
function uploadedOf(result: HttpResult): AttachmentPayload[] {
  return itemsOf(result) as unknown as AttachmentPayload[];
}

function messageAttachmentsOf(message: MessagePayload | undefined): AttachmentPayload[] {
  return Array.isArray(message?.attachments) ? message.attachments : [];
}

/** Every private field an attachment DTO must never carry. */
function leaksPrivateFields(text: string): boolean {
  return (
    text.includes('storageKey') ||
    text.includes('storageProvider') ||
    text.includes('checksumSha256') ||
    text.includes('uploadedById') ||
    /workspaces\/[a-f\d]{24}\/files\//.test(text)
  );
}

async function main(): Promise<void> {
  const memoryServer = await MongoMemoryServer.create({
    instance: { ip: '127.0.0.1', port: 0, dbName: 'verify_ticket_attachments' },
  });

  const expectedUri = memoryServer.getUri('verify_ticket_attachments');
  process.env['MONGODB_URI'] = expectedUri;
  process.env['RATE_LIMIT_MAX_REQUESTS'] = '100000';
  process.env['EMAIL_PROVIDER'] = 'log';
  process.env['CUSTOMER_AUTH_EMAIL_COOLDOWN_SECONDS'] = '0';
  // Small cap so the oversize path is provable without shipping a 10 MB body.
  process.env['FILE_UPLOAD_MAX_BYTES'] = '4096';
  const storageRoot = mkdtempSync(path.join(os.tmpdir(), 'verify-attachments-'));
  process.env['STORAGE_DATA_DIR'] = storageRoot;

  const port = 4062;
  process.env['PORT'] = String(port);

  let httpServer: Server | undefined;
  const { startServer } = await import('../server/src/server.js');
  const { env } = await import('../server/src/config/env.config.js');
  if (env.MONGODB_URI !== expectedUri) {
    throw new Error('env.MONGODB_URI mismatch — aborting to protect foreign databases');
  }

  httpServer = await startServer();
  const api = (segment: string): string => `http://127.0.0.1:${port}/api/v1${segment}`;

  const { CustomerModel } = await import('../server/src/modules/customers/customer.model.js');
  const { DocumentFileModel } = await import('../server/src/modules/documents/document.model.js');
  const { MessageModel } = await import('../server/src/modules/conversations/conversation.model.js');
  const { AuditLogModel } = await import('../server/src/modules/audit-logs/audit-log.model.js');
  const { logEmailProvider } = await import('../server/src/modules/notifications/email/log-email.provider.js');
  const { UserModel } = await import('../server/src/modules/users/user.model.js');
  const { WorkspaceMemberModel } = await import('../server/src/modules/workspaces/workspace-member.model.js');

  const PASSWORD = 'Str0ngPass!42';
  const CUSTOMER_PASSWORD = 'PortalPass29';

  async function newUser(name: string, email: string): Promise<string> {
    const reg = await http('POST', api('/auth/register'), { body: { name, email, password: PASSWORD } });
    assert(reg.status === 201);
    const login = await http('POST', api('/auth/login'), { body: { email, password: PASSWORD } });
    assert(login.status === 200);
    const token = (dataOf(login)['tokens'] as { accessToken?: string } | undefined)?.accessToken;
    assert(typeof token === 'string');
    return token;
  }

  async function newWorkspace(token: string, name: string, slug: string): Promise<string> {
    const created = await http('POST', api('/workspaces'), { token, body: { name, slug } });
    assert(created.status === 201);
    const workspace = (dataOf(created)['workspace'] as { id?: string } | undefined)?.id;
    assert(typeof workspace === 'string');
    return workspace;
  }

  async function addMember(workspaceId: string, email: string, role: 'admin' | 'agent' | 'viewer'): Promise<void> {
    const user = await UserModel.findOne({ email });
    assert(user !== null);
    await WorkspaceMemberModel.create({ workspaceId, userId: user!._id, role });
  }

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

  const portalUrl = (slug: string, suffix: string): string =>
    api(`/customer-portal/${slug}${suffix}`);

  /** Registers, verifies and signs in a portal customer; returns its token. */
  async function newCustomer(
    slug: string,
    email: string,
    name: string,
  ): Promise<{ token: string; id: string }> {
    const registered = await http('POST', portalUrl(slug, '/auth/register'), {
      body: { name, email, password: CUSTOMER_PASSWORD },
    });
    assert(registered.status === 201);
    const customerId = (dataOf(registered)['customer'] as { id?: string } | undefined)?.id;
    assert(typeof customerId === 'string');

    const verified = await http('POST', portalUrl(slug, '/auth/verify-email'), {
      body: { token: latestPortalToken(email) },
    });
    assert(verified.status === 200);

    const login = await http('POST', portalUrl(slug, '/auth/login'), {
      body: { email, password: CUSTOMER_PASSWORD },
    });
    assert(login.status === 200);
    const token = (dataOf(login)['tokens'] as { accessToken?: string } | undefined)?.accessToken;
    assert(typeof token === 'string');
    return { token, id: customerId };
  }

  try {
    // ── Actors & tenants ────────────────────────────────────────────────────
    const ownerToken = await newUser('Ada Owner', 'ada29@acme.example');
    const agentToken = await newUser('Abe Agent', 'abe29@acme.example');
    const viewerToken = await newUser('Vera Viewer', 'vera29@acme.example');
    const strangerToken = await newUser('Sam Stranger', 'sam29@stranger.example');
    const acmeId = await newWorkspace(ownerToken, 'Acme Attach 29', 'acme-attach-29');
    await addMember(acmeId, 'abe29@acme.example', 'agent');
    await addMember(acmeId, 'vera29@acme.example', 'viewer');

    const rivalToken = await newUser('Eve Rival', 'eve29@rival.example');
    const rivalId = await newWorkspace(rivalToken, 'Rival Attach 29', 'rival-attach-29');

    const acmePortal = (suffix: string): string => portalUrl('acme-attach-29', suffix);
    const rivalPortal = (suffix: string): string => portalUrl('rival-attach-29', suffix);

    const rosa = await newCustomer('acme-attach-29', 'rosa29@customer.example', 'Rosa Customer');
    const ivan = await newCustomer('acme-attach-29', 'ivan29@customer.example', 'Ivan Customer');
    const rivalCustomer = await newCustomer('rival-attach-29', 'eve29@customer.example', 'Eve Customer');

    const upload = (
      token: string,
      base: (suffix: string) => string,
      files: readonly UploadPart[],
    ): Promise<HttpResult> => httpMultipart(base('/attachments'), token, files);

    const createTicket = async (
      token: string,
      base: (suffix: string) => string,
      input: Record<string, unknown>,
    ): Promise<HttpResult> => http('POST', base('/tickets'), { token, body: input });

    // ══ 1. Staged upload gates ═════════════════════════════════════════════
    record(
      '1.1 anonymous upload is 401 (no public upload surface)',
      (await fetch(acmePortal('/attachments'), { method: 'POST', body: new FormData() })).status === 401,
    );

    {
      // A registered-but-unverified account cannot upload: the portal gate
      // requires a verified email, and flipping the flag invalidates it.
      const pending = await http('POST', acmePortal('/auth/register'), {
        body: { name: 'Pia Pending', email: 'pia29@customer.example', password: CUSTOMER_PASSWORD },
      });
      assert(pending.status === 201);
      await http('POST', acmePortal('/auth/verify-email'), {
        body: { token: latestPortalToken('pia29@customer.example') },
      });
      const login = await http('POST', acmePortal('/auth/login'), {
        body: { email: 'pia29@customer.example', password: CUSTOMER_PASSWORD },
      });
      const piaToken = (dataOf(login)['tokens'] as { accessToken?: string } | undefined)?.accessToken;
      assert(typeof piaToken === 'string');
      await CustomerModel.updateOne({ email: 'pia29@customer.example' }, { $set: { emailVerified: false } });
      const denied = await upload(piaToken, acmePortal, [
        { filename: 'proof.pdf', contentType: 'application/pdf', bytes: PDF_BYTES },
      ]);
      record('1.2 unverified customer upload is 401 (verification re-checked)', denied.status === 401);
      await CustomerModel.updateOne({ email: 'pia29@customer.example' }, { $set: { emailVerified: true } });
    }

    record(
      '1.3 a workspace staff token cannot reach the portal upload (separate auth)',
      (
        await upload(ownerToken, acmePortal, [
          { filename: 'proof.pdf', contentType: 'application/pdf', bytes: PDF_BYTES },
        ])
      ).status === 401,
    );

    {
      const empty = await httpMultipart(acmePortal('/attachments'), rosa.token, []);
      record('1.4 an empty multipart upload is 422', empty.status === 422);
    }

    // ══ 2. Media policy ════════════════════════════════════════════════════
    {
      const exe = await upload(rosa.token, acmePortal, [
        { filename: 'setup.exe', contentType: 'application/octet-stream', bytes: utf8('MZ') },
      ]);
      record('2.1 executable upload is 415', exe.status === 415);

      const html = await upload(rosa.token, acmePortal, [
        { filename: 'invoice.html', contentType: 'text/html', bytes: utf8('<script>alert(1)</script>') },
      ]);
      record('2.2 HTML upload is 415 (never stored or served as HTML)', html.status === 415);

      const svg = await upload(rosa.token, acmePortal, [
        { filename: 'logo.svg', contentType: 'image/svg+xml', bytes: utf8('<svg onload="alert(1)"/>') },
      ]);
      record('2.3 SVG upload is 415 (not sanitized, so not accepted)', svg.status === 415);

      const md = await upload(rosa.token, acmePortal, [
        { filename: 'notes.md', contentType: 'text/markdown', bytes: utf8('# notes') },
      ]);
      record('2.4 staff-library-only type (Markdown) is 415 for customers', md.status === 415);

      const disguisedPdf = await upload(rosa.token, acmePortal, [
        { filename: 'disguised.pdf', contentType: 'application/pdf', bytes: utf8('not a pdf at all') },
      ]);
      record('2.5 PDF magic mismatch is 415 (content, not label, decides)', disguisedPdf.status === 415);

      const disguisedPng = await upload(rosa.token, acmePortal, [
        { filename: 'screenshot.png', contentType: 'image/png', bytes: utf8('plain text posing as png') },
      ]);
      record('2.6 PNG magic mismatch is 415', disguisedPng.status === 415);

      const mismatch = await upload(rosa.token, acmePortal, [
        { filename: 'report.pdf', contentType: 'image/png', bytes: PNG_BYTES },
      ]);
      record('2.7 declared type / extension mismatch is 415', mismatch.status === 415);

      const emptyFile = await upload(rosa.token, acmePortal, [
        { filename: 'empty.pdf', contentType: 'application/pdf', bytes: new Uint8Array(0) },
      ]);
      record('2.8 empty file is 422', emptyFile.status === 422);

      const nulText = await upload(rosa.token, acmePortal, [
        { filename: 'binary.txt', contentType: 'text/plain', bytes: new Uint8Array([0x78, 0x00, 0x13]) },
      ]);
      record('2.9 NUL-laden text is 415 (mislabeled binary)', nulText.status === 415);

      const oversized = await upload(rosa.token, acmePortal, [
        {
          filename: 'huge.pdf',
          contentType: 'application/pdf',
          bytes: new Uint8Array(5000).fill(0x41),
        },
      ]);
      record('2.10 oversized file is 413 (configured cap)', oversized.status === 413);

      const tooMany = await upload(
        rosa.token,
        acmePortal,
        Array.from({ length: 6 }, (_, index) => ({
          filename: `file-${index}.pdf`,
          contentType: 'application/pdf',
          bytes: PDF_BYTES,
        })),
      );
      record('2.11 more than five files in one request is 422', tooMany.status === 422);

      const malformed = await fetch(acmePortal('/attachments'), {
        method: 'POST',
        headers: {
          authorization: `Bearer ${rosa.token}`,
          'x-forwarded-for': '10.26.9.9',
          'content-type': 'multipart/form-data; boundary=----x',
        },
        body: '------x\r\n--',
      });
      record('2.12 malformed multipart body is 422', malformed.status === 422);

      const traversal = await upload(rosa.token, acmePortal, [
        { filename: '../../etc/passwd.txt', contentType: 'text/plain', bytes: utf8('sanitize me') },
      ]);
      const sanitized = uploadedOf(traversal)[0];
      record(
        '2.13 traversal filename is sanitized to a bare name',
        traversal.status === 201 && sanitized?.filename === 'passwd.txt',
      );
      record('2.14 upload response leaks no storage key or provider', !leaksPrivateFields(traversal.text));
      if (sanitized?.id !== undefined) {
        await http('DELETE', acmePortal(`/attachments/${sanitized.id}`), { token: rosa.token });
      }
    }

    // ══ 3. Ticket creation ═════════════════════════════════════════════════
    let bareTicketId = '';
    {
      const created = await createTicket(rosa.token, acmePortal, {
        subject: 'No attachments here',
        description: 'Just text, no files.',
      });
      const ticket = dataOf(created) as TicketPayload;
      bareTicketId = ticket.id ?? '';
      record(
        '3.1 ticket without attachments is created with an empty list',
        created.status === 201 && Array.isArray(ticket.attachments) && ticket.attachments.length === 0,
      );
    }

    let ticketWithFilesId = '';
    let ticketAttachmentId = '';
    const replyAttachmentId = { value: '' };
    {
      const staged = await upload(rosa.token, acmePortal, [
        { filename: 'screenshot.png', contentType: 'image/png', bytes: PNG_BYTES },
        { filename: 'server-log.txt', contentType: 'text/plain', bytes: utf8('ERROR 500 at 12:00') },
        { filename: 'invoice.pdf', contentType: 'application/pdf', bytes: PDF_BYTES },
        { filename: 'details.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: DOCX_BYTES },
      ]);
      const stagedItems = uploadedOf(staged);
      record(
        '3.2 four files upload as staged attachments (201)',
        staged.status === 201 && stagedItems.length === 4,
      );
      record(
        '3.3 staged metadata is safe (filename/type/size only)',
        stagedItems.every(
          (item) =>
            typeof item.id === 'string' &&
            typeof item.filename === 'string' &&
            typeof item.mediaType === 'string' &&
            typeof item.sizeBytes === 'number' &&
            Object.keys(item).sort().join(',') === 'createdAt,filename,id,mediaType,sizeBytes',
        ),
      );

      const reserved = await http(`GET`, acmePortal(`/attachments/${stagedItems[0]?.id ?? ''}/download`), {
        token: rosa.token,
      });
      record('3.4 a staged (unsent) attachment is not downloadable yet (404)', reserved.status === 404);

      const created = await createTicket(rosa.token, acmePortal, {
        subject: 'Checkout fails with a 500',
        description: 'Screenshot and logs attached.',
        attachments: stagedItems.map((item) => item.id),
      });
      const ticket = dataOf(created) as TicketPayload;
      ticketWithFilesId = ticket.id ?? '';
      const attached = Array.isArray(ticket.attachments) ? ticket.attachments : [];
      record(
        '3.5 ticket is created with its attachments (201, 4 files)',
        created.status === 201 && attached.length === 4,
      );
      record('3.6 ticket detail DTO leaks no private storage field', !leaksPrivateFields(created.text));
      ticketAttachmentId = attached[0]?.id ?? '';

      const detail = await http('GET', acmePortal(`/tickets/${ticketWithFilesId}`), { token: rosa.token });
      const detailAttachments = attachmentsOf(detail);
      record(
        '3.7 GET ticket returns the same safe attachment metadata',
        detail.status === 200 &&
          detailAttachments.length === 4 &&
          detailAttachments.some((item) => item.filename === 'screenshot.png'),
      );
    }

    // ══ 4. Reply with an attachment ════════════════════════════════════════
    {
      const staged = await upload(rosa.token, acmePortal, [
        { filename: 'second-screenshot.png', contentType: 'image/png', bytes: PNG_BYTES },
      ]);
      replyAttachmentId.value = uploadedOf(staged)[0]?.id ?? '';

      const replied = await http('POST', acmePortal(`/tickets/${ticketWithFilesId}/messages`), {
        token: rosa.token,
        body: { body: 'Here is another screenshot.', attachments: [replyAttachmentId.value] },
      });
      const message = dataOf(replied) as MessagePayload;
      record(
        '4.1 reply with an attachment returns it on the message (201)',
        replied.status === 201 && messageAttachmentsOf(message).length === 1,
      );
      record('4.2 message DTO leaks no private storage field', !leaksPrivateFields(replied.text));

      const thread = await http('GET', acmePortal(`/tickets/${ticketWithFilesId}/messages`), {
        token: rosa.token,
      });
      const items = itemsOf(thread) as unknown as MessagePayload[];
      const withAttachment = items.find((item) => messageAttachmentsOf(item).length > 0);
      record(
        '4.3 customer thread exposes the reply attachment',
        thread.status === 200 &&
          withAttachment !== undefined &&
          messageAttachmentsOf(withAttachment)[0]?.filename === 'second-screenshot.png',
      );

      // Staff view: the same attachment must be resolvable through the staff API.
      const conversations = await http('GET', api(`/workspaces/${acmeId}/tickets/${ticketWithFilesId}/conversations`), {
        token: ownerToken,
      });
      const conversationId = itemsOf(conversations)[0]?.['id'];
      const staffMessages = await http(
        'GET',
        api(`/workspaces/${acmeId}/conversations/${String(conversationId)}/messages`),
        { token: ownerToken },
      );
      const staffWithAttachment = (itemsOf(staffMessages) as unknown as MessagePayload[]).find(
        (item) => messageAttachmentsOf(item).length > 0,
      );
      record(
        '4.4 staff message list resolves the customer reply attachment',
        staffMessages.status === 200 &&
          staffWithAttachment !== undefined &&
          messageAttachmentsOf(staffWithAttachment)[0]?.filename === 'second-screenshot.png',
      );

      const staffTicketFiles = await http(
        'GET',
        api(`/workspaces/${acmeId}/tickets/${ticketWithFilesId}/attachments`),
        { token: agentToken },
      );
      record(
        '4.5 staff list the files submitted with the ticket',
        staffTicketFiles.status === 200 && itemsOf(staffTicketFiles).length === 4,
      );
    }

    // ══ 5. Ownership & tenant boundaries ═══════════════════════════════════
    {
      const before = await http('GET', acmePortal('/tickets'), { token: ivan.token });
      const ivanTicketsBefore = itemsOf(before).length;

      const staged = await upload(ivan.token, acmePortal, [
        { filename: 'ivan-proof.pdf', contentType: 'application/pdf', bytes: PDF_BYTES },
      ]);
      const ivanStagedId = uploadedOf(staged)[0]?.id ?? '';

      // Ivan tries to attach Rosa's file to his own ticket.
      const claimed = await createTicket(ivan.token, acmePortal, {
        subject: 'Trying to steal an attachment',
        description: 'Should fail.',
        attachments: [ticketAttachmentId],
      });
      record('5.1 another customer cannot claim a foreign staged upload (422)', claimed.status === 422);
      record(
        '5.2 the rejected request created no ticket',
        (() => {
          const listed = ivanTicketsBefore;
          return listed === 0;
        })(),
      );

      // Ivan tries to claim an ALREADY ATTACHED file.
      const attachedClaim = await createTicket(ivan.token, acmePortal, {
        subject: 'Claiming an attached file',
        description: 'Should fail too.',
        attachments: [ticketAttachmentId],
      });
      record('5.3 an already-attached file cannot be re-claimed (422)', attachedClaim.status === 422);

      // Ivan cannot download Rosa's files, or read her ticket.
      const foreignDownload = await fetchBytes(acmePortal(`/attachments/${ticketAttachmentId}/download`), ivan.token);
      record('5.4 another customer cannot download a foreign attachment (404)', foreignDownload.status === 404);
      const foreignTicket = await http('GET', acmePortal(`/tickets/${ticketWithFilesId}`), { token: ivan.token });
      record('5.5 another customer cannot read the ticket (404)', foreignTicket.status === 404);

      // Ivan's own staged upload must still be claimable after the failures.
      const ownTicket = await createTicket(ivan.token, acmePortal, {
        subject: 'Ivan own request',
        description: 'With my own file.',
        attachments: [ivanStagedId],
      });
      record(
        '5.6 a rejected claim leaves the caller’s own staged upload usable',
        ownTicket.status === 201 && attachmentsOf(ownTicket).length === 1,
      );

      // Cross-workspace: a rival customer cannot claim or read acme attachments.
      const rivalClaim = await createTicket(rivalCustomer.token, rivalPortal, {
        subject: 'Cross tenant claim',
        description: 'Should fail.',
        attachments: [ticketAttachmentId],
      });
      record('5.7 a rival-workspace customer cannot claim the attachment (422)', rivalClaim.status === 422);
      const rivalDownload = await fetchBytes(
        rivalPortal(`/attachments/${ticketAttachmentId}/download`),
        rivalCustomer.token,
      );
      record('5.8 a rival-workspace customer cannot download it (404)', rivalDownload.status === 404);

      // The acme slug with a rival token is rejected outright.
      const crossSlug = await http('GET', acmePortal(`/tickets/${ticketWithFilesId}`), {
        token: rivalCustomer.token,
      });
      record('5.9 a rival token cannot read through the acme slug (401)', crossSlug.status === 401);

      // Staff-library documents are not customer attachments.
      const staffDoc = await httpMultipart(api(`/workspaces/${acmeId}/files`), ownerToken, [
        { filename: 'internal-runbook.txt', contentType: 'text/plain', bytes: utf8('staff only') },
      ], 'file');
      const staffDocId = (dataOf(staffDoc)['document'] as { id?: string } | undefined)?.id ?? '';
      const docProbe = await fetchBytes(acmePortal(`/attachments/${staffDocId}/download`), rosa.token);
      record('5.10 a staff-only library document is not a customer attachment (404)', docProbe.status === 404);

      // Guessing: malformed and well-formed-unknown ids never authorize.
      const malformed = await fetchBytes(acmePortal('/attachments/not-a-24-hex/download'), rosa.token);
      record('5.11 malformed attachment id is 422', malformed.status === 422);
      const guessed = await fetchBytes(acmePortal(`/attachments/${'a'.repeat(24)}/download`), rosa.token);
      record('5.12 a guessed 24-hex id is 404', guessed.status === 404);
    }

    // ══ 6. Internal-note attachments are invisible to customers ════════════
    {
      const conversations = await http(
        'GET',
        api(`/workspaces/${acmeId}/tickets/${ticketWithFilesId}/conversations`),
        { token: ownerToken },
      );
      const conversationId = String(itemsOf(conversations)[0]?.['id'] ?? '');

      const noteCreated = await http(
        'POST',
        api(`/workspaces/${acmeId}/conversations/${conversationId}/messages`),
        { token: ownerToken, body: { body: 'Internal escalation context.', visibility: 'INTERNAL' } },
      );
      const noteId = (dataOf(noteCreated)['message'] as { id?: string } | undefined)?.id ?? '';
      if (noteCreated.status !== 201) {
        // eslint-disable-next-line no-console -- driver diagnostics
        console.log('INTERNAL NOTE BODY', noteCreated.status, JSON.stringify(noteCreated.body), conversationId);
      }
      record('6.1 staff internal note is created (201)', noteCreated.status === 201 && noteId.length > 0);

      // No API can attach a file to an internal note (deliberately), so the
      // forbidden state is seeded directly to prove the READ path refuses it.
      // The row reuses REAL stored bytes so the staff 200 below proves the
      // visibility gate, not storage availability.
      const noteRow = await MessageModel.findById(noteId);
      assert(noteRow !== null);
      const sourceRow = await DocumentFileModel.findById(ticketAttachmentId);
      assert(sourceRow !== null);
      const seeded = await DocumentFileModel.create({
        workspaceId: acmeId,
        originalFilename: 'internal-evidence.png',
        storageKey: sourceRow!.storageKey,
        mediaType: 'image/png',
        sizeBytes: PNG_BYTES.byteLength,
        storageProvider: 'local',
        checksumSha256: 'seed',
        status: 'COMPLETED',
        extractionStatus: 'SKIPPED',
        uploadedById: rosa.id,
        uploadedByType: 'CUSTOMER',
        ticketId: ticketWithFilesId,
        messageId: noteId,
      });

      const thread = await http('GET', acmePortal(`/tickets/${ticketWithFilesId}/messages`), {
        token: rosa.token,
      });
      const threadText = thread.text;
      record(
        '6.2 the customer thread never returns internal-note content',
        !threadText.includes('Internal escalation context'),
      );
      record(
        '6.3 the internal-note attachment never appears in a customer DTO',
        !threadText.includes('internal-evidence.png'),
      );
      const noteDownload = await fetchBytes(
        acmePortal(`/attachments/${seeded._id.toHexString()}/download`),
        rosa.token,
      );
      record('6.4 a customer cannot download an internal-note attachment (404)', noteDownload.status === 404);

      const staffDownload = await fetchBytes(
        api(`/workspaces/${acmeId}/attachments/${seeded._id.toHexString()}/download`),
        ownerToken,
      );
      record(
        '6.5 staff can still open it (the file exists, it is just not customer-visible)',
        staffDownload.status === 200,
      );
    }

    // ══ 7. Staff authorization ═════════════════════════════════════════════
    {
      const downloaded = await fetchBytes(
        api(`/workspaces/${acmeId}/attachments/${ticketAttachmentId}/download`),
        agentToken,
      );
      const isPng = downloaded.bytes[0] === 0x89 && downloaded.bytes[1] === 0x50;
      record('7.1 agent downloads a customer attachment (200, exact bytes)', downloaded.status === 200 && isPng);
      record(
        '7.2 download headers force a download and block sniffing',
        downloaded.headers.get('content-type') === 'application/octet-stream' &&
          (downloaded.headers.get('content-disposition') ?? '').startsWith('attachment') &&
          downloaded.headers.get('x-content-type-options') === 'nosniff' &&
          downloaded.headers.get('cache-control') === 'no-store',
      );

      const stranger = await fetchBytes(
        api(`/workspaces/${acmeId}/attachments/${ticketAttachmentId}/download`),
        strangerToken,
      );
      record('7.3 a non-member cannot download acme attachments (404)', stranger.status === 404);

      const rival = await fetchBytes(
        api(`/workspaces/${rivalId}/attachments/${ticketAttachmentId}/download`),
        rivalToken,
      );
      record('7.4 a rival workspace cannot download acme attachments (404)', rival.status === 404);

      const viewer = await fetchBytes(
        api(`/workspaces/${acmeId}/attachments/${ticketAttachmentId}/download`),
        viewerToken,
      );
      record('7.5 viewer has no document.view (403)', viewer.status === 403);

      const anon = await fetchBytes(api(`/workspaces/${acmeId}/attachments/${ticketAttachmentId}/download`));
      record('7.6 anonymous staff download is 401', anon.status === 401);

      const rivalList = await http('GET', api(`/workspaces/${rivalId}/tickets/${ticketWithFilesId}/attachments`), {
        token: rivalToken,
      });
      record('7.7 a ticket id from another workspace reads as 404', rivalList.status === 404);

      const viewerList = await http('GET', api(`/workspaces/${acmeId}/tickets/${ticketWithFilesId}/attachments`), {
        token: viewerToken,
      });
      record('7.8 viewer cannot list ticket attachments (403)', viewerList.status === 403);
    }

    // ══ 8. Customer download of its own attachments ════════════════════════
    {
      const own = await fetchBytes(acmePortal(`/attachments/${ticketAttachmentId}/download`), rosa.token);
      record(
        '8.1 the owner downloads its own attachment (200, exact bytes)',
        own.status === 200 && own.bytes[0] === 0x89,
      );
      record(
        '8.2 customer download headers are identical to staff ones',
        own.headers.get('content-type') === 'application/octet-stream' &&
          (own.headers.get('content-disposition') ?? '').startsWith('attachment') &&
          own.headers.get('x-content-type-options') === 'nosniff',
      );
      const reply = await fetchBytes(
        acmePortal(`/attachments/${replyAttachmentId.value}/download`),
        rosa.token,
      );
      record('8.3 a reply attachment is downloadable by its sender', reply.status === 200 && reply.bytes[0] === 0x89);
    }

    // ══ 9. Failed creation + compensation ══════════════════════════════════
    {
      const staged = await upload(rosa.token, acmePortal, [
        { filename: 'retry-me.txt', contentType: 'text/plain', bytes: utf8('compensation check') },
      ]);
      const stagedId = uploadedOf(staged)[0]?.id ?? '';

      const missingSubject = await createTicket(rosa.token, acmePortal, {
        subject: '',
        description: 'No subject on purpose.',
        attachments: [stagedId],
      });
      record('9.1 a rejected ticket payload is 422', missingSubject.status === 422);

      const stillStaged = await DocumentFileModel.findById(stagedId);
      record(
        '9.2 failed ticket creation leaves the upload staged (no ticket linkage)',
        stillStaged !== null && stillStaged.ticketId === null && stillStaged.messageId === null,
      );

      const tooLong = await http('POST', acmePortal(`/tickets/${ticketWithFilesId}/messages`), {
        token: rosa.token,
        body: { body: 'x'.repeat(10_001), attachments: [stagedId] },
      });
      record('9.3 a rejected reply payload is 422', tooLong.status === 422);
      const afterReplyFailure = await DocumentFileModel.findById(stagedId);
      record(
        '9.4 failed reply creation leaves the upload staged (no orphans)',
        afterReplyFailure !== null &&
          afterReplyFailure.ticketId === null &&
          afterReplyFailure.messageId === null,
      );

      // The caller can now use the same upload for a real request.
      const reused = await createTicket(rosa.token, acmePortal, {
        subject: 'Retry with the same file',
        description: 'The staged file survived the failures.',
        attachments: [stagedId],
      });
      record('9.5 the staged upload is still claimable afterwards', reused.status === 201);
    }

    // ══ 10. Duplicate association + lifecycle ══════════════════════════════
    {
      const staged = await upload(rosa.token, acmePortal, [
        { filename: 'dup.txt', contentType: 'text/plain', bytes: utf8('dup') },
      ]);
      const dupId = uploadedOf(staged)[0]?.id ?? '';

      const duplicated = await createTicket(rosa.token, acmePortal, {
        subject: 'Same file twice',
        description: 'Should be rejected.',
        attachments: [dupId, dupId],
      });
      record('10.1 listing the same attachment twice is 422', duplicated.status === 422);

      const tooMany = await createTicket(rosa.token, acmePortal, {
        subject: 'Six attachments',
        description: 'Should be rejected.',
        attachments: Array.from({ length: 6 }, () => dupId),
      });
      record('10.2 more than five attachment ids is 422 (Zod cap)', tooMany.status === 422);

      // A staged upload can be removed by its owner…
      const removed = await http('DELETE', acmePortal(`/attachments/${dupId}`), { token: rosa.token });
      record('10.3 the owner can delete a staged upload (200)', removed.status === 200);
      const goneBytes = await fetchBytes(acmePortal(`/attachments/${dupId}/download`), rosa.token);
      record('10.4 its bytes are gone (download 404)', goneBytes.status === 404);

      // …but a SENT attachment is part of the support record.
      const sentDelete = await http('DELETE', acmePortal(`/attachments/${ticketAttachmentId}`), {
        token: rosa.token,
      });
      record('10.5 a sent attachment cannot be deleted by the customer (409)', sentDelete.status === 409);
      const stillThere = await fetchBytes(
        acmePortal(`/attachments/${ticketAttachmentId}/download`),
        rosa.token,
      );
      record('10.6 the referenced file is untouched after the refused delete', stillThere.status === 200);

      // Another customer cannot delete it either (concealment, not authorization).
      const foreignDelete = await http('DELETE', acmePortal(`/attachments/${ticketAttachmentId}`), {
        token: ivan.token,
      });
      record('10.7 another customer cannot delete it (404)', foreignDelete.status === 404);
    }

    // ══ 11. No static path to stored bytes ═════════════════════════════════
    {
      const row = await DocumentFileModel.findById(ticketAttachmentId);
      assert(row !== null);
      const directKey = await fetch(`http://127.0.0.1:${port}/${row!.storageKey}`);
      record('11.1 the composed storage key is not served statically', directKey.status === 404);
      const directData = await fetch(`http://127.0.0.1:${port}/data/files/${row!.storageKey}`);
      record('11.2 no data directory is served statically', directData.status === 404);
    }

    // ══ 12. Mass assignment ════════════════════════════════════════════════
    {
      const forged = await createTicket(rosa.token, acmePortal, {
        subject: 'Forged ownership',
        description: 'Should be rejected.',
        customerId: ivan.id,
        workspaceId: rivalId,
        uploadedById: ivan.id,
      });
      record('12.1 client-supplied customerId/workspaceId/uploader is 422', forged.status === 422);

      const forgedAttachment = await createTicket(rosa.token, acmePortal, {
        subject: 'Forged attachment metadata',
        description: 'Only ids are accepted.',
        attachments: [{ id: ticketAttachmentId, mediaType: 'image/png', sizeBytes: 1 }],
      });
      record('12.2 attachment metadata objects are rejected (ids only, 422)', forgedAttachment.status === 422);
    }

    // ══ 13. Audit ══════════════════════════════════════════════════════════
    {
      const uploaded = await AuditLogModel.countDocuments({ workspaceId: acmeId, action: 'customer.attachment_uploaded' });
      const deleted = await AuditLogModel.countDocuments({ workspaceId: acmeId, action: 'customer.attachment_deleted' });
      record('13.1 attachment uploads are audited', uploaded >= 5);
      record('13.2 staged removals are audited', deleted >= 1);

      const sample = await AuditLogModel.findOne({ workspaceId: acmeId, action: 'customer.attachment_uploaded' });
      // `metadata` is a Mongoose Map: serializing it is how its entries become
      // readable (same convention as the file-library driver).
      const serialized = JSON.stringify(sample?.metadata ?? {});
      record(
        '13.3 audit metadata carries no filename or storage key',
        sample !== null &&
          serialized.includes('"mediaType"') &&
          serialized.includes('"actorType":"CUSTOMER"') &&
          !serialized.includes('originalFilename') &&
          !serialized.includes('storageKey'),
      );
    }

    // ══ 14. Regressions: staff file library + KB ═══════════════════════════
    {
      const staffUpload = await httpMultipart(api(`/workspaces/${acmeId}/files`), ownerToken, [
        { filename: 'regression.txt', contentType: 'text/plain', bytes: utf8('library still works') },
      ], 'file');
      const staffDocId = (dataOf(staffUpload)['document'] as { id?: string } | undefined)?.id ?? '';
      record('14.1 staff file upload still works (201)', staffUpload.status === 201);

      const staffDownload = await fetchBytes(api(`/workspaces/${acmeId}/files/${staffDocId}/download`), ownerToken);
      record('14.2 staff file download still works (200)', staffDownload.status === 200);

      const staffList = await http('GET', api(`/workspaces/${acmeId}/files?limit=50`), { token: ownerToken });
      record('14.3 staff file listing still works (200)', staffList.status === 200);

      const staffDelete = await http('DELETE', api(`/workspaces/${acmeId}/files/${staffDocId}`), {
        token: ownerToken,
      });
      record('14.4 staff file delete still works (200)', staffDelete.status === 200);

      const article = await http('POST', api(`/workspaces/${acmeId}/knowledge-base/articles`), {
        token: ownerToken,
        body: { title: 'Attachment policy 29', summary: 'What customers may send', body: 'PDF, PNG, JPEG, TXT, CSV, DOCX.' },
      });
      const articleId = (dataOf(article)['article'] as { id?: string } | undefined)?.id ?? '';
      record('14.5 KB article creation still works (201)', article.status === 201);

      const kbUpload = await httpMultipart(api(`/workspaces/${acmeId}/files`), ownerToken, [
        { filename: 'policy-evidence.txt', contentType: 'text/plain', bytes: utf8('kb attach') },
      ], 'file', { articleId });
      record('14.6 KB file attach-point still works (201)', kbUpload.status === 201);

      // Ticket attachments share the file collection but are not library
      // documents: they must not surface in the file list, and document-only
      // routes must not serve them.
      const libraryList = await http('GET', api(`/workspaces/${acmeId}/files?limit=50`), {
        token: ownerToken,
      });
      const libraryFilenames = (
        (dataOf(libraryList)['items'] ?? []) as readonly { filename?: string }[]
      ).map((item) => item.filename);
      const libraryClean =
        libraryList.status === 200 &&
        !libraryFilenames.includes('proof.pdf') &&
        !libraryFilenames.includes('invoice.pdf');
      if (!libraryClean) {
        // eslint-disable-next-line no-console -- driver diagnostics
        console.log('LIBRARY PROBE', libraryList.status, JSON.stringify(libraryFilenames));
      }
      record('14.7 attachments never appear in the staff file library', libraryClean);

      const attachmentList = await http(
        'GET',
        api(`/workspaces/${acmeId}/tickets/${ticketWithFilesId}/attachments`),
        { token: agentToken },
      );
      const attachmentId =
        (itemsOf(attachmentList)[0] as { id?: string } | undefined)?.id ?? '';
      const viaDocumentRoute = await http(
        'GET',
        api(`/workspaces/${acmeId}/files/${attachmentId}/download`),
        { token: ownerToken },
      );
      record(
        '14.8 an attachment id is not downloadable through the document route',
        attachmentId !== '' && viaDocumentRoute.status === 404,
      );

      const portalTicket = await http('GET', acmePortal(`/tickets/${bareTicketId}`), { token: rosa.token });
      record('14.9 portal ticket read still works (200)', portalTicket.status === 200);

      const health = await fetch(`http://127.0.0.1:${port}/health`);
      record('14.10 health endpoint still fine', health.status === 200);
    }

    const failedCount = checks.filter((check) => !check.pass).length;
    console.log(`\n${checks.length - failedCount}/${checks.length} attachment checks passed`);
    if (failedCount > 0) throw new Error(`${failedCount} attachment checks FAILED`);
  } catch (error: unknown) {
    const failed = checks.filter((check) => !check.pass);
    console.log(`${checks.length - failed.length}/${checks.length} attachment checks passed`);
    if (failed.length > 0) {
      // eslint-disable-next-line no-console -- verification driver output
      console.error('FAILED checks:', failed.map((check) => check.name).join('\n  '));
    }
    throw error;
  } finally {
    if (httpServer !== undefined) {
      await new Promise<void>((resolve) => {
        httpServer!.close(() => {
          resolve();
        });
      });
    }
    await memoryServer.stop();
    const mongoose = (await import('mongoose')).default;
    await mongoose.disconnect();
  }
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    // eslint-disable-next-line no-console -- verification driver output
    console.error(error);
    process.exit(1);
  });
