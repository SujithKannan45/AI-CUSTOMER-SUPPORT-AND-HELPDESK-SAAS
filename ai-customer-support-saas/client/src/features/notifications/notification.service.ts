import { httpClient } from '@/services/http-client.service';
import type {
  StaffNotificationList,
  StaffNotificationReadAllPayload,
  StaffNotificationReadPayload,
  StaffNotificationUnreadCount,
} from './types';

/**
 * Staff notification endpoints (`server/src/modules/notifications`).
 *
 * Every call is self-scoped on the server: the recipient is the authenticated
 * staff user of the active workspace, so the client never sends a user id.
 * There is no "fake" local notification store — the panel renders exactly what
 * these endpoints return.
 */
function basePath(workspaceId: string): string {
  return `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/notifications`;
}

function signalOptions(signal?: AbortSignal): { signal?: AbortSignal } {
  return signal !== undefined ? { signal } : {};
}

export const notificationService = {
  /** GET …/notifications/unread-count — the header badge. */
  getUnreadCount(
    workspaceId: string,
    options?: { signal?: AbortSignal },
  ): Promise<StaffNotificationUnreadCount> {
    return httpClient.get<StaffNotificationUnreadCount>(
      `${basePath(workspaceId)}/unread-count`,
      options,
    );
  },

  /** GET …/notifications — newest-first inbox, server-paginated. */
  list(
    workspaceId: string,
    query: { page?: number; limit?: number; unread?: boolean } = {},
    options?: { signal?: AbortSignal },
  ): Promise<StaffNotificationList> {
    const params = new URLSearchParams();
    if (query.page !== undefined) params.set('page', String(query.page));
    if (query.limit !== undefined) params.set('limit', String(query.limit));
    if (query.unread === true) params.set('unread', 'true');
    const search = params.toString();
    return httpClient.get<StaffNotificationList>(
      `${basePath(workspaceId)}${search.length > 0 ? `?${search}` : ''}`,
      signalOptions(options?.signal),
    );
  },

  /** POST …/notifications/:notificationId/read — idempotent single read. */
  markRead(
    workspaceId: string,
    notificationId: string,
  ): Promise<StaffNotificationReadPayload> {
    return httpClient.post<StaffNotificationReadPayload>(
      `${basePath(workspaceId)}/${encodeURIComponent(notificationId)}/read`,
      {},
    );
  },

  /** POST …/notifications/read-all — marks every unread item the caller owns. */
  markAllRead(workspaceId: string): Promise<StaffNotificationReadAllPayload> {
    return httpClient.post<StaffNotificationReadAllPayload>(`${basePath(workspaceId)}/read-all`, {});
  },
};
