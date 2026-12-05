import type { Request } from 'express';
import { Types } from 'mongoose';

import { AppError } from '../../core/errors/app-error.js';
import {
  CUSTOMER_PORTAL_AUDIT_ACTIONS,
  recordCustomerPortalAudit,
} from '../customer-portal/customer-portal.audit.js';
import { updateCustomerNotificationPreferences as persistPreferences } from '../customers/customer.repository.js';
import type { CustomerDocument } from '../customers/customer.types.js';

import {
  toCustomerNotificationDto,
  type CustomerNotificationListDto,
  type CustomerNotificationPreferencesPayload,
  type CustomerNotificationReadAllDto,
  type CustomerNotificationReadDto,
  type CustomerNotificationUnreadCountDto,
} from './customer-notification.dto.js';
import type {
  CustomerNotificationListQuery,
  CustomerNotificationPreferencesInput,
} from './customer-notification.validation.js';
import { resolveCustomerPreferenceValues } from './notification.preferences.js';
import {
  countUnreadNotifications,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from './notification.repository.js';

/**
 * Customer-portal notification flows (Prompt 28).
 *
 * Self-service law, identical to the staff inbox: every operation is scoped to
 * `{ workspaceId (validated portal workspace), recipientType: 'CUSTOMER',
 * recipientId = authenticated customer }`. No input can name a recipient, so
 * "read another customer's notification" is not a rejected request — it is
 * unrepresentable. A foreign/unknown/archived id returns the same 404 as a
 * missing one (no existence oracle).
 *
 * The customer document comes from `requireCustomerAuth()` (loaded from the
 * database on every request), so preferences are read from the CURRENT row and
 * a stale token cannot resurrect old settings.
 */

export interface CustomerNotificationContext {
  /** The portal workspace resolved from the slug (never a client id). */
  readonly workspaceId: Types.ObjectId;
  /** The authenticated customer (never a payload field). */
  readonly customer: CustomerDocument;
}

const NOTIFICATION_NOT_FOUND = 'Notification not found';

export async function listCustomerNotificationsFlow(
  context: CustomerNotificationContext,
  query: CustomerNotificationListQuery,
): Promise<CustomerNotificationListDto> {
  const [result, unreadCount] = await Promise.all([
    listNotifications({
      workspaceId: context.workspaceId,
      recipientType: 'CUSTOMER',
      recipientId: context.customer._id,
      page: query.page,
      limit: query.limit,
      unreadOnly: false,
    }),
    countUnreadNotifications(context.workspaceId, context.customer._id, 'CUSTOMER'),
  ]);

  return {
    items: result.items.map((document) => toCustomerNotificationDto(document)),
    page: query.page,
    limit: query.limit,
    total: result.total,
    hasMore: result.hasMore,
    unreadCount,
  };
}

export async function unreadCustomerNotificationCountFlow(
  context: CustomerNotificationContext,
): Promise<CustomerNotificationUnreadCountDto> {
  const unreadCount = await countUnreadNotifications(
    context.workspaceId,
    context.customer._id,
    'CUSTOMER',
  );
  return { unreadCount };
}

export async function markCustomerNotificationReadFlow(
  context: CustomerNotificationContext,
  notificationId: string,
): Promise<CustomerNotificationReadDto> {
  const document = await markNotificationRead(
    context.workspaceId,
    context.customer._id,
    new Types.ObjectId(notificationId),
    'CUSTOMER',
  );
  if (document === null) throw AppError.notFound(NOTIFICATION_NOT_FOUND);
  return { notification: toCustomerNotificationDto(document) };
}

export async function markAllCustomerNotificationsReadFlow(
  context: CustomerNotificationContext,
): Promise<CustomerNotificationReadAllDto> {
  const markedRead = await markAllNotificationsRead(
    context.workspaceId,
    context.customer._id,
    'CUSTOMER',
  );
  return { markedRead };
}

export function getCustomerNotificationPreferencesFlow(
  context: CustomerNotificationContext,
): CustomerNotificationPreferencesPayload {
  return {
    // Defaults are resolved on READ: a customer created before this prompt (or
    // by staff) has no stored subdocument and must still see "both enabled".
    preferences: resolveCustomerPreferenceValues(context.customer.notificationPreferences),
  };
}

export async function updateCustomerNotificationPreferencesFlow(
  context: CustomerNotificationContext,
  input: CustomerNotificationPreferencesInput,
  request?: Request,
): Promise<CustomerNotificationPreferencesPayload> {
  // `undefined` keys are dropped so a partial patch never resets the other
  // channel (the schema validates booleans only).
  const updates = Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  ) as CustomerNotificationPreferencesInput;

  const updated = await persistPreferences(
    context.workspaceId,
    context.customer._id,
    updates,
  );
  if (updated === null) {
    // Soft-deleted between authentication and this write: the portal session is
    // effectively over, and the resource is gone from the customer's view.
    throw AppError.notFound('Customer account not found');
  }

  recordCustomerPortalAudit({
    action: CUSTOMER_PORTAL_AUDIT_ACTIONS.notificationPreferencesUpdated,
    workspaceId: context.workspaceId,
    actorId: context.customer._id,
    resourceType: 'notification_preferences',
    resourceId: context.customer._id.toHexString(),
    // Field NAMES only — never values, never anything addressable.
    metadata: { fields: Object.keys(updates), scope: 'CUSTOMER' },
    ...(request !== undefined ? { request } : {}),
  });

  return {
    preferences: resolveCustomerPreferenceValues(updated.notificationPreferences),
  };
}
