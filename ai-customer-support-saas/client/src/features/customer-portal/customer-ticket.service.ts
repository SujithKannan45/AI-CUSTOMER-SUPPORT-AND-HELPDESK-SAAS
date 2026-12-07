import { customerHttpClient } from '@/services/customer-http-client.service';
import type {
  CustomerDashboardPayload,
  CustomerMessage,
  CustomerMessageListPayload,
  CustomerTicketDetail,
  CustomerTicketListPayload,
  CustomerTicketListQuery,
} from './types';

/** Customer-portal ticket + message endpoints. */
function portalPath(slug: string, suffix = ''): string {
  return `/api/v1/customer-portal/${encodeURIComponent(slug)}${suffix}`;
}

function ticketPath(slug: string, ticketId: string, suffix = ''): string {
  return portalPath(slug, `/tickets/${encodeURIComponent(ticketId)}${suffix}`);
}

function signalOptions(signal?: AbortSignal): { signal?: AbortSignal } {
  return signal !== undefined ? { signal } : {};
}

export const customerTicketService = {
  /** GET …/dashboard — real per-status counts + newest requests. */
  dashboard(slug: string, signal?: AbortSignal): Promise<CustomerDashboardPayload> {
    return customerHttpClient.get<CustomerDashboardPayload>(portalPath(slug, '/dashboard'), signalOptions(signal));
  },

  /** GET …/tickets — only the authenticated customer's own live tickets. */
  list(
    slug: string,
    query: CustomerTicketListQuery = {},
    signal?: AbortSignal,
  ): Promise<CustomerTicketListPayload> {
    const params = new URLSearchParams();
    if (query.page !== undefined) params.set('page', String(query.page));
    if (query.limit !== undefined) params.set('limit', String(query.limit));
    if (query.status !== undefined) params.set('status', query.status);
    if (query.search !== undefined && query.search.length > 0) params.set('search', query.search);

    const search = params.toString();
    return customerHttpClient.get<CustomerTicketListPayload>(
      `${portalPath(slug, '/tickets')}${search.length > 0 ? `?${search}` : ''}`,
      signalOptions(signal),
    );
  },

  /**
   * POST …/tickets — opens a request for the authenticated customer.
   *
   * `attachments` carries the ids of files this customer already staged via
   * `POST …/attachments`; the server validates ownership, freshness and
   * tenancy of every id before linking it.
   */
  create(
    slug: string,
    input: { subject: string; description: string; attachments?: readonly string[] },
  ): Promise<CustomerTicketDetail> {
    return customerHttpClient.post<CustomerTicketDetail>(portalPath(slug, '/tickets'), {
      subject: input.subject,
      description: input.description,
      ...(input.attachments !== undefined && input.attachments.length > 0
        ? { attachments: [...input.attachments] }
        : {}),
    });
  },

  /** GET …/tickets/:ticketId — own ticket only (foreign ids are 404). */
  get(slug: string, ticketId: string, signal?: AbortSignal): Promise<CustomerTicketDetail> {
    return customerHttpClient.get<CustomerTicketDetail>(ticketPath(slug, ticketId), signalOptions(signal));
  },

  /** GET …/tickets/:ticketId/messages — PUBLIC messages only (server-enforced). */
  listMessages(
    slug: string,
    ticketId: string,
    page: number,
    limit: number,
    signal?: AbortSignal,
  ): Promise<CustomerMessageListPayload> {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    return customerHttpClient.get<CustomerMessageListPayload>(
      `${ticketPath(slug, ticketId, '/messages')}?${params.toString()}`,
      signalOptions(signal),
    );
  },

  /**
   * POST …/tickets/:ticketId/messages — always a PUBLIC reply. Attachment ids
   * are staged uploads owned by this customer; visibility stays server-derived.
   */
  sendMessage(
    slug: string,
    ticketId: string,
    body: string,
    attachments: readonly string[] = [],
  ): Promise<CustomerMessage> {
    return customerHttpClient.post<CustomerMessage>(ticketPath(slug, ticketId, '/messages'), {
      body,
      ...(attachments.length > 0 ? { attachments: [...attachments] } : {}),
    });
  },
};
