import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HttpApiError } from '@/services/http-client.service';
import { customerTicketService } from './customer-ticket.service';
import type { CustomerTicketListPayload, CustomerTicketListQuery } from './types';
import type { TicketStatus } from '@/features/tickets/types';

export type CustomerTicketListStatus = 'idle' | 'loading' | 'refreshing' | 'ready' | 'error';

export interface CustomerTicketFilters {
  readonly search: string;
  readonly status: TicketStatus | '';
  readonly page: number;
  readonly limit: number;
}

export interface CustomerTicketListState {
  readonly status: CustomerTicketListStatus;
  readonly data: CustomerTicketListPayload | null;
  readonly error: string | null;
  readonly refresh: () => void;
}

function toQuery(filters: CustomerTicketFilters): CustomerTicketListQuery {
  return {
    page: filters.page,
    limit: filters.limit,
    ...(filters.search.length > 0 ? { search: filters.search } : {}),
    ...(filters.status !== '' ? { status: filters.status } : {}),
  };
}

/**
 * One page of the authenticated customer's own tickets. The server filters by
 * the access token's customer id — there is no customer id in the query — so
 * the hook cannot widen the scope by accident.
 */
export function useCustomerTickets({
  slug,
  filters,
}: {
  readonly slug: string;
  readonly filters: CustomerTicketFilters;
}): CustomerTicketListState {
  const { search, status, page, limit } = filters;
  const query = useMemo(
    () => toQuery({ search, status, page, limit }),
    [search, status, page, limit],
  );
  const queryKey = JSON.stringify(query);

  const [reloadToken, setReloadToken] = useState(0);
  const [state, setState] = useState<{
    status: CustomerTicketListStatus;
    data: CustomerTicketListPayload | null;
    error: string | null;
    key: string | null;
  }>({ status: 'idle', data: null, error: null, key: null });
  const requestSeq = useRef(0);

  const refresh = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  useEffect(() => {
    if (slug.length === 0) return;

    const seq = ++requestSeq.current;
    const controller = new AbortController();
    const key = `${slug}:${queryKey}`;

    setState((previous) => ({
      status: previous.key === key && previous.data !== null ? 'refreshing' : 'loading',
      data: previous.key === key ? previous.data : null,
      error: null,
      key,
    }));

    void (async () => {
      try {
        const payload = await customerTicketService.list(slug, query, controller.signal);
        if (seq !== requestSeq.current || controller.signal.aborted) return;
        setState({ status: 'ready', data: payload, error: null, key });
      } catch (error) {
        if (seq !== requestSeq.current || controller.signal.aborted) return;
        setState({
          status: 'error',
          data: null,
          error:
            error instanceof HttpApiError ? error.message : 'Your requests could not be loaded.',
          key,
        });
      }
    })();

    return () => controller.abort();
  }, [slug, query, queryKey, reloadToken]);

  return {
    status: state.status,
    data: state.data,
    error: state.error,
    refresh,
  };
}
