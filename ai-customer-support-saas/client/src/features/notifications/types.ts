/**
 * Client mirrors of the staff notification contracts
 * (`server/src/modules/notifications/notification.dto.ts`).
 *
 * Only fields the API actually returns are modelled: no recipient id, no event
 * key, no delivery-ledger data. `entityType`/`entityId` are what the UI uses to
 * resolve its own route.
 */
export const NOTIFICATION_PAGE_SIZE = 10;

export type NotificationEntityType = 'ticket' | 'conversation' | 'escalation';

export interface StaffNotification {
  readonly id: string;
  readonly workspaceId: string;
  readonly type: string;
  readonly title: string;
  readonly body: string;
  readonly entityType: NotificationEntityType;
  readonly entityId: string;
  /** null = unread. */
  readonly readAt: string | null;
  readonly createdAt: string;
}

export interface StaffNotificationList {
  readonly items: readonly StaffNotification[];
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly hasMore: boolean;
}

export interface StaffNotificationUnreadCount {
  readonly unreadCount: number;
}

export interface StaffNotificationReadPayload {
  readonly notification: StaffNotification;
}

export interface StaffNotificationReadAllPayload {
  readonly markedRead: number;
}
