import { useCallback, useEffect, useRef, useState } from 'react';
import { HttpApiError } from '@/services/http-client.service';
import { customerTicketService } from './customer-ticket.service';
import type { CustomerDashboardPayload } from './types';

export type CustomerDashboardStatus = 'idle' | 'loading' | 'refreshing' | 'ready' | 'error';

export interface CustomerDashboardState {
  readonly status: CustomerDashboardStatus;
  readonly data: CustomerDashboardPayload | null;
  readonly error: string | null;
  readonly refresh: () => void;
}

/**
 * Loads one portal dashboard read (`GET …/dashboard`). Counts and recent
 * requests come from the same response — no client-side arithmetic and no
 * hardcoded statistics.
 */
export function useCustomerDashboard(slug: string): CustomerDashboardState {
  const [reloadToken, setReloadToken] = useState(0);
  const [state, setState] = useState<{
    status: CustomerDashboardStatus;
    data: CustomerDashboardPayload | null;
    error: string | null;
    slug: string;
  }>({ status: 'idle', data: null, error: null, slug: '' });
  const requestSeq = useRef(0);

  const refresh = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  useEffect(() => {
    if (slug.length === 0) {
      setState({ status: 'idle', data: null, error: null, slug: '' });
      return;
    }

    const seq = ++requestSeq.current;
    const controller = new AbortController();
    setState((previous) => ({
      status: previous.slug === slug && previous.data !== null ? 'refreshing' : 'loading',
      data: previous.slug === slug ? previous.data : null,
      error: null,
      slug,
    }));

    void (async () => {
      try {
        const payload = await customerTicketService.dashboard(slug, controller.signal);
        if (seq !== requestSeq.current || controller.signal.aborted) return;
        setState({ status: 'ready', data: payload, error: null, slug });
      } catch (error) {
        if (seq !== requestSeq.current || controller.signal.aborted) return;
        setState({
          status: 'error',
          data: null,
          error:
            error instanceof HttpApiError
              ? error.message
              : 'Your dashboard could not be loaded.',
          slug,
        });
      }
    })();

    return () => controller.abort();
  }, [slug, reloadToken]);

  return {
    status: state.slug === slug ? state.status : 'loading',
    data: state.slug === slug ? state.data : null,
    error: state.slug === slug ? state.error : null,
    refresh,
  };
}
