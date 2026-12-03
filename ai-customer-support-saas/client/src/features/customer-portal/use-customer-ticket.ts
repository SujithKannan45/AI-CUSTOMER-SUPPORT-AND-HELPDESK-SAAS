import { useCallback, useEffect, useRef, useState } from 'react';
import { HttpApiError } from '@/services/http-client.service';
import { customerTicketService } from './customer-ticket.service';
import {
  CUSTOMER_MESSAGE_PAGE_SIZE,
  type CustomerMessage,
  type CustomerTicketDetail,
} from './types';

export type CustomerTicketStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface CustomerTicketState {
  readonly status: CustomerTicketStatus;
  readonly ticket: CustomerTicketDetail | null;
  readonly messages: readonly CustomerMessage[];
  readonly page: number;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly error: string | null;
  readonly notFound: boolean;
  readonly refresh: () => void;
  readonly loadMore: () => Promise<void>;
  readonly appendMessage: (message: CustomerMessage) => void;
}

interface InternalState {
  status: CustomerTicketStatus;
  ticket: CustomerTicketDetail | null;
  messages: CustomerMessage[];
  page: number;
  hasMore: boolean;
  error: string | null;
  notFound: boolean;
}

const INITIAL: InternalState = {
  status: 'idle',
  ticket: null,
  messages: [],
  page: 1,
  hasMore: false,
  error: null,
  notFound: false,
};

/**
 * Loads ONE own ticket plus its customer-visible thread (page 1).
 *
 * The server enforces ownership and PUBLIC-only visibility; this hook only
 * pages through what it is given. A 404 (foreign/archived ticket) is surfaced
 * as `notFound` so the page can show the same "not available" state in both
 * cases — the API deliberately cannot distinguish them.
 */
export function useCustomerTicket(slug: string, ticketId: string | undefined): CustomerTicketState {
  const [reloadToken, setReloadToken] = useState(0);
  const [state, setState] = useState<InternalState>(INITIAL);
  const [loadingMore, setLoadingMore] = useState(false);
  const requestSeq = useRef(0);

  const refresh = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  useEffect(() => {
    if (slug.length === 0 || ticketId === undefined || ticketId.length === 0) {
      setState({ ...INITIAL, status: 'idle' });
      return;
    }

    const seq = ++requestSeq.current;
    const controller = new AbortController();
    setState({ ...INITIAL, status: 'loading' });

    void (async () => {
      try {
        const ticket = await customerTicketService.get(slug, ticketId, controller.signal);
        const thread = await customerTicketService.listMessages(
          slug,
          ticketId,
          1,
          CUSTOMER_MESSAGE_PAGE_SIZE,
          controller.signal,
        );
        if (seq !== requestSeq.current || controller.signal.aborted) return;
        setState({
          status: 'ready',
          ticket,
          messages: [...thread.items],
          page: thread.page,
          hasMore: thread.hasMore,
          error: null,
          notFound: false,
        });
      } catch (error) {
        if (seq !== requestSeq.current || controller.signal.aborted) return;
        const apiError = error instanceof HttpApiError ? error : null;
        setState({
          status: 'error',
          ticket: null,
          messages: [],
          page: 1,
          hasMore: false,
          error: apiError?.message ?? 'This request could not be loaded.',
          notFound: apiError?.isNotFound === true,
        });
      }
    })();

    return () => controller.abort();
  }, [slug, ticketId, reloadToken]);

  const loadMore = useCallback(async (): Promise<void> => {
    if (ticketId === undefined || !state.hasMore || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await customerTicketService.listMessages(
        slug,
        ticketId,
        state.page + 1,
        CUSTOMER_MESSAGE_PAGE_SIZE,
      );
      setState((current) => ({
        ...current,
        messages: [...current.messages, ...next.items],
        page: next.page,
        hasMore: next.hasMore,
      }));
    } catch {
      // Leave the thread as-is; the page-level refresh stays available.
    } finally {
      setLoadingMore(false);
    }
  }, [slug, ticketId, state.page, state.hasMore, loadingMore]);

  const appendMessage = useCallback((message: CustomerMessage) => {
    setState((current) => ({ ...current, messages: [...current.messages, message] }));
  }, []);

  return {
    status: state.status,
    ticket: state.ticket,
    messages: state.messages,
    page: state.page,
    hasMore: state.hasMore,
    loadingMore,
    error: state.error,
    notFound: state.notFound,
    refresh,
    loadMore,
    appendMessage,
  };
}
