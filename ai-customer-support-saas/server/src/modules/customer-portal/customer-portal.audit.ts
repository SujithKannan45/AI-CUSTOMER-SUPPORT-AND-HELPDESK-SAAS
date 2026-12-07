import type { Request } from 'express';
import type { Types } from 'mongoose';

import { AuditLogModel } from '../audit-logs/audit-log.model.js';

/**
 * Audit helper for customer-portal actions.
 *
 * The trail composes on the existing append-only AuditLog collection with the
 * project-wide fire-and-forget convention (a failed append never breaks the
 * customer's flow). `actorId` holds a CUSTOMER id — the field is an ObjectId
 * without referential enforcement, and `metadata.actorType` records the
 * distinction explicitly so a customer action can never be read as a staff
 * action.
 *
 * NEVER recorded: passwords, tokens, message bodies, ticket descriptions or
 * any other customer content — actions, reference ids and field names only.
 */
export const CUSTOMER_PORTAL_AUDIT_ACTIONS = {
  registered: 'customer.registered',
  login: 'customer.login',
  loginFailed: 'customer.login_failed',
  logout: 'customer.logout',
  verificationEmailSent: 'customer.verification_email_sent',
  emailVerified: 'customer.email_verified',
  passwordResetRequested: 'customer.password_reset_requested',
  passwordReset: 'customer.password_reset',
  profileUpdated: 'customer.profile_updated',
  ticketCreated: 'customer.ticket_created',
  messageSent: 'customer.message_sent',
  conversationStarted: 'customer.conversation_started',
  attachmentUploaded: 'customer.attachment_uploaded',
  attachmentDeleted: 'customer.attachment_deleted',
  notificationPreferencesUpdated: 'customer.notification_preferences_updated',
} as const;

export type CustomerPortalAuditAction =
  (typeof CUSTOMER_PORTAL_AUDIT_ACTIONS)[keyof typeof CUSTOMER_PORTAL_AUDIT_ACTIONS];

export interface CustomerPortalAuditInput {
  readonly action: CustomerPortalAuditAction;
  readonly workspaceId: Types.ObjectId;
  /** Always the authenticated CUSTOMER id (never a staff user). */
  readonly actorId: Types.ObjectId;
  readonly resourceType:
    | 'customer'
    | 'ticket'
    | 'conversation'
    | 'message'
    | 'attachment'
    | 'notification_preferences';
  readonly resourceId?: string;
  readonly metadata?: Record<string, unknown>;
  readonly request?: Request;
}

export function recordCustomerPortalAudit(input: CustomerPortalAuditInput): void {
  void AuditLogModel.create({
    workspaceId: input.workspaceId,
    actorId: input.actorId,
    action: input.action,
    resourceType: input.resourceType,
    ...(input.resourceId !== undefined ? { resourceId: input.resourceId } : {}),
    metadata: { actorType: 'CUSTOMER', ...input.metadata },
    ...(input.request !== undefined
      ? {
          ip: input.request.ip,
          userAgent:
            typeof input.request.headers['user-agent'] === 'string'
              ? input.request.headers['user-agent'].slice(0, 512)
              : undefined,
        }
      : {}),
  }).catch((error: unknown) => {
    // eslint-disable-next-line no-console -- terminal failure path (same rationale as ticket-audit)
    console.error('[customer-portal-audit] failed to append audit entry', error);
  });
}
