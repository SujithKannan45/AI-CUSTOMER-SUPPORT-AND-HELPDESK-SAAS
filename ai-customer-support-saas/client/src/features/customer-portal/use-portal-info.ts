import { useCallback, useEffect, useRef, useState } from 'react';
import { HttpApiError } from '@/services/http-client.service';
import { customerAuthService } from './customer-auth.service';
import type { PortalWorkspace } from './types';

export type PortalInfoStatus = 'idle' | 'loading' | 'ready' | 'not-found' | 'error';

export interface PortalInfoState {
  readonly status: PortalInfoStatus;
  readonly workspace: PortalWorkspace | null;
  readonly error: string | null;
  readonly reload: () => void;
}

/**
 * Resolves `GET /customer-portal/:slug` for the PUBLIC auth screens so they can
 * show the workspace they belong to — and tell an unknown/archived portal apart
 * from a network failure instead of rendering a dead form.
 */
export function usePortalInfo(slug: string): PortalInfoState {
  const [reloadToken, setReloadToken] = useState(0);
  const [state, setState] = useState<{ status: PortalInfoStatus; workspace: PortalWorkspace | null; error: string | null }>({
    status: slug.length === 0 ? 'not-found' : 'loading',
    workspace: null,
    error: null,
  });
  const requestSeq = useRef(0);

  const reload = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  useEffect(() => {
    if (slug.length === 0) {
      setState({ status: 'not-found', workspace: null, error: null });
      return;
    }

    const seq = ++requestSeq.current;
    const controller = new AbortController();
    setState((previous) => ({ status: 'loading', workspace: previous.workspace, error: null }));

    void (async () => {
      try {
        const payload = await customerAuthService.getPortalInfo(slug, controller.signal);
        if (seq !== requestSeq.current || controller.signal.aborted) return;
        setState({ status: 'ready', workspace: payload.workspace, error: null });
      } catch (error) {
        if (seq !== requestSeq.current || controller.signal.aborted) return;
        if (error instanceof HttpApiError && error.isNotFound) {
          setState({ status: 'not-found', workspace: null, error: null });
          return;
        }
        setState({
          status: 'error',
          workspace: null,
          error:
            error instanceof HttpApiError
              ? error.message
              : 'The support portal could not be reached.',
        });
      }
    })();

    return () => controller.abort();
  }, [slug, reloadToken]);

  return { status: state.status, workspace: state.workspace, error: state.error, reload };
}
