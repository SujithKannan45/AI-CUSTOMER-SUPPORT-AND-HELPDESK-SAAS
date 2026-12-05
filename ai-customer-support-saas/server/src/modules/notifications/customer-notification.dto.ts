import type {
  NotificationDocument,
  NotificationEntityType,
  StoredNotificationType,
} from './notification.types.js';

/**
 * Customer-portal notification read models (Prompt 28).
 *
 * Exposure law: a customer receives the content-safe title/body, the type, the
 * entity reference (their own ticket) and the read state. Never: the workspace
 * id, the recipient id, `eventKey` (idempotency internals), the email delivery
 * ledger, preference rows of anyone else, or — by construction — anything
 * derived from an internal note.
 */
export interface CustomerNotificationDto {
  readonly id: string;
  readonly type: StoredNotificationType;
  readonly title: string;
  readonly body: string;
  readonly entityType: NotificationEntityType;
  readonly entityId: string;
  /** null = unread. */
  readonly readAt: string | null;
  readonly createdAt: string;
}

export function toCustomerNotificationDto(
  document: NotificationDocument,
): CustomerNotificationDto {
  return {
    id: document._id.toHexString(),
    type: document.type,
    title: document.title,
    body: document.body,
    entityType: document.entityType,
    entityId: document.entityId.toHexString(),
    readAt: document.readAt === null ? null : document.readAt.toISOString(),
    createdAt: document.createdAt.toISOString(),
  };
}

export interface CustomerNotificationListDto {
  readonly items: readonly CustomerNotificationDto[];
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly hasMore: boolean;
  /** Unread count for the same recipient, so the badge needs no second call. */
  readonly unreadCount: number;
}

export interface CustomerNotificationUnreadCountDto {
  readonly unreadCount: number;
}

export interface CustomerNotificationReadDto {
  readonly notification: CustomerNotificationDto;
}

export interface CustomerNotificationReadAllDto {
  /** Number of notifications that transitioned to read in this call. */
  readonly markedRead: number;
}

/**
 * Customer preference read model. Two channel switches and nothing else — the
 * page states in plain words what each one controls and that account-security
 * email is exempt.
 */
export interface CustomerNotificationPreferencesDto {
  readonly inAppEnabled: boolean;
  readonly emailEnabled: boolean;
}

export interface CustomerNotificationPreferencesPayload {
  readonly preferences: CustomerNotificationPreferencesDto;
}
