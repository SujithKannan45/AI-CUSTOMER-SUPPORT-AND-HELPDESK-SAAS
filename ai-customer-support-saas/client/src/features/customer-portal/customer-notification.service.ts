import { customerHttpClient } from '@/services/customer-http-client.service';
import type {
  CustomerNotificationListPayload,
  CustomerNotificationPreferencesPayload,
  CustomerNotificationReadAllPayload,
  CustomerNotificationReadPayload,
} from './types';

/**
 * Customer-portal notification endpoints
 * (`server/src/modules/notifications/customer-notification.*`).
 *
 * The recipient is the authenticated portal customer — derived from the portal
 * access token on the server — so nothing here sends a customer id. A foreign or
 * unknown notification id answers 404, which the UI treats as "not available".
 */
function basePath(slug: string, suffix = ''): string {
  return `/api/v1/customer-portal/${encodeURIComponent(slug)}/notifications${suffix}`;
}

function signalOptions(signal?: AbortSignal): { signal?: AbortSignal } {
  return signal !== undefined ? { signal } : {};
}

export const customerNotificationService = {
  /** GET …/notifications — newest first, server-paginated, includes unread count. */
  list(
    slug: string,
    page: number,
    limit: number,
    signal?: AbortSignal,
  ): Promise<CustomerNotificationListPayload> {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    return customerHttpClient.get<CustomerNotificationListPayload>(
      `${basePath(slug)}?${params.toString()}`,
      signalOptions(signal),
    );
  },

  /** GET …/notifications/unread-count — the navigation badge. */
  unreadCount(slug: string, signal?: AbortSignal): Promise<{ unreadCount: number }> {
    return customerHttpClient.get<{ unreadCount: number }>(
      basePath(slug, '/unread-count'),
      signalOptions(signal),
    );
  },

  /** POST …/notifications/:notificationId/read — idempotent single read. */
  markRead(slug: string, notificationId: string): Promise<CustomerNotificationReadPayload> {
    return customerHttpClient.post<CustomerNotificationReadPayload>(
      basePath(slug, `/${encodeURIComponent(notificationId)}/read`),
      {},
    );
  },

  /** POST …/notifications/read-all — marks every unread item this customer owns. */
  markAllRead(slug: string): Promise<CustomerNotificationReadAllPayload> {
    return customerHttpClient.post<CustomerNotificationReadAllPayload>(
      basePath(slug, '/read-all'),
      {},
    );
  },

  /** GET …/notifications/preferences — resolved channel switches. */
  getPreferences(
    slug: string,
    signal?: AbortSignal,
  ): Promise<CustomerNotificationPreferencesPayload> {
    return customerHttpClient.get<CustomerNotificationPreferencesPayload>(
      basePath(slug, '/preferences'),
      signalOptions(signal),
    );
  },

  /** PATCH …/notifications/preferences — partial update (booleans only). */
  updatePreferences(
    slug: string,
    input: { inAppEnabled?: boolean; emailEnabled?: boolean },
  ): Promise<CustomerNotificationPreferencesPayload> {
    return customerHttpClient.patch<CustomerNotificationPreferencesPayload>(
      basePath(slug, '/preferences'),
      input,
    );
  },
};
