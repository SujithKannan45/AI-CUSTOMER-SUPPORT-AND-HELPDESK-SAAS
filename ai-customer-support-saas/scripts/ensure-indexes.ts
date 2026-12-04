/* eslint-disable no-console -- operational script output is the deliverable */
/**
 * Index provisioning for deployments where Mongoose `autoIndex` is off.
 *
 * `database.ts` sets `autoIndex: env.NODE_ENV !== 'production'`, so a production
 * process never builds indexes implicitly. Without this step every index in the
 * schemas would be missing in production and tenant-scoped queries would fall
 * back to collection scans.
 *
 * Design decisions:
 * - `createIndexes()` per model, NOT `syncIndexes()`: it only ADDS the indexes
 *   declared in the schemas and never drops an existing index. A deploy cannot
 *   silently remove an index someone added deliberately for a hot query.
 * - Idempotent: MongoDB treats an identical index definition as a no-op.
 * - Safe to run against any explicitly targeted database, including Atlas,
 *   because creating an index is non-destructive. Credentials are never
 *   printed — only the host and database name of the target.
 *
 * Usage:
 *   npm run db:indexes                                  # MONGODB_URI / server/.env
 *   MONGODB_URI="mongodb+srv://…" npm run db:indexes     # production / Atlas
 */
import { existsSync } from 'node:fs';
import path from 'node:path';

import { config as loadEnv } from 'dotenv';

const envPath = path.resolve(process.cwd(), 'server', '.env');
if (existsSync(envPath)) {
  loadEnv({ path: envPath });
}

// env.config.ts freezes process.env at import time and refuses a non-positive
// PORT (a developer .env may set PORT=0 to mean "any"). This script never binds
// a port, so normalise it to the documented dev port before the config loads.
const configuredPort = process.env['PORT'];
if (configuredPort === undefined || !/^\d+$/.test(configuredPort) || Number(configuredPort) <= 0) {
  process.env['PORT'] = '8000';
}

/** Host + database of a Mongo URI, with any credentials stripped. */
function describeTarget(uri: string): string {
  try {
    const url = new URL(uri.replace(/^mongodb(\+srv)?:\/\//, 'http://'));
    const database = url.pathname.replace(/^\//, '') || '(default)';
    return `${url.hostname}/${database}`;
  } catch {
    return '(unparseable MONGODB_URI)';
  }
}

async function main(): Promise<void> {
  const { connectDatabase, disconnectDatabase } = await import(
    '../server/src/database/database.js'
  );
  const { env } = await import('../server/src/config/env.config.js');
  const { UserModel } = await import('../server/src/modules/users/user.model.js');
  const { WorkspaceModel } = await import('../server/src/modules/workspaces/workspace.model.js');
  const { WorkspaceMemberModel } = await import(
    '../server/src/modules/workspaces/workspace-member.model.js'
  );
  const { CustomerModel } = await import('../server/src/modules/customers/customer.model.js');
  const { TicketModel } = await import('../server/src/modules/tickets/ticket.model.js');
  const { ConversationModel, MessageModel } = await import(
    '../server/src/modules/conversations/conversation.model.js'
  );
  const { DocumentFileModel } = await import(
    '../server/src/modules/documents/document.model.js'
  );
  const { KbArticleModel, KbCategoryModel, KbRevisionModel } = await import(
    '../server/src/modules/knowledge-base/kb.model.js'
  );
  const { RagChunkModel } = await import('../server/src/modules/rag/rag.model.js');
  const { EscalationModel } = await import(
    '../server/src/modules/escalations/escalation.model.js'
  );
  const { NotificationModel } = await import(
    '../server/src/modules/notifications/notification.model.js'
  );
  const { NotificationPreferenceModel } = await import(
    '../server/src/modules/notifications/notification-preference.model.js'
  );
  const { EmailDeliveryModel } = await import(
    '../server/src/modules/notifications/email/email-delivery.model.js'
  );
  const { AuditLogModel } = await import('../server/src/modules/audit-logs/audit-log.model.js');
  const { RefreshTokenModel, AuthTokenModel } = await import(
    '../server/src/modules/auth/auth-token.model.js'
  );
  const { CustomerSessionModel } = await import(
    '../server/src/modules/customer-portal/customer-session.model.js'
  );
  const { CustomerAuthTokenModel } = await import(
    '../server/src/modules/customer-portal/customer-auth-token.model.js'
  );

  const models = [
    UserModel,
    WorkspaceModel,
    WorkspaceMemberModel,
    CustomerModel,
    TicketModel,
    ConversationModel,
    MessageModel,
    DocumentFileModel,
    KbArticleModel,
    KbCategoryModel,
    KbRevisionModel,
    RagChunkModel,
    EscalationModel,
    NotificationModel,
    NotificationPreferenceModel,
    EmailDeliveryModel,
    AuditLogModel,
    RefreshTokenModel,
    AuthTokenModel,
    CustomerSessionModel,
    CustomerAuthTokenModel,
  ] as const;

  console.log(`Ensuring indexes on ${describeTarget(env.MONGODB_URI)}`);
  await connectDatabase();

  let total = 0;
  try {
    for (const model of models) {
      // `createIndexes()` is idempotent; its resolved value varies across
      // Mongoose/driver versions, so the authoritative count is read back from
      // the collection after provisioning.
      await model.createIndexes();
      const present = await model.collection.indexes();
      total += present.length;
      console.log(`  ${model.collection.name}: ${present.length} index(es) present`);
    }
  } finally {
    await disconnectDatabase();
  }

  console.log(`Done. ${total} index(es) ensured across ${models.length} collections.`);
}

void main().catch((error: unknown) => {
  // The driver error can contain the connection string; print only its message.
  console.error(`Index provisioning failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exit(1);
});
