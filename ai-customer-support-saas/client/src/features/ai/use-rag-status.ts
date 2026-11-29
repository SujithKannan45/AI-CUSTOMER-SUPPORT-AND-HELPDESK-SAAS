import { useCallback, useEffect, useRef, useState } from 'react';
import { describeReadError } from '@/features/shared/errors';
import { ragService } from './rag.service';
import type { RagStatus } from './types';

export type RagStatusLoadState = 'idle' | 'loading' | 'ready' | 'error';

export interface RagStatusState {
  readonly status: RagStatusLoadState;
  readonly data: RagStatus | null;
  readonly error: string | null;
  readonly forbidden: boolean;
  readonly refresh: () => void;
}

/**
 * Reads `GET …/rag/status` for the active workspace.
 *
 * The caller passes `enabled` from the UI permission mirror (`rag.view` is
 * owner/admin only) so a role that cannot read indexing status never fires a
 * doomed request. Responses are sequence-guarded: a workspace switch clears the
 * previous tenant's report immediately and an older response is discarded.
 */
export function useRagStatus({
  workspaceId,
  enabled,
  refreshToken = 0,
}: {
  readonly workspaceId: string | null;
  readonly enabled: boolean;
  readonly refreshToken?: number;
}): RagStatusState {
  const [state, setState] = useState<{
    status: RagStatusLoadState;
    data: RagStatus | null;
    error: string | null;
    forbidden: boolean;
  }>({ status: 'idle', data: null, error: null, forbidden: false });
  const [reloadToken, setReloadToken] = useState(0);
  const requestSeq = useRef(0);

  const refresh = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  useEffect(() => {
    if (workspaceId === null || !enabled) {
      requestSeq.current += 1;
      setState({ status: 'idle', data: null, error: null, forbidden: false });
      return;
    }

    const seq = ++requestSeq.current;
    const controller = new AbortController();

    // A new scope must not keep showing the previous workspace's report.
    setState({ status: 'loading', data: null, error: null, forbidden: false });

    void (async () => {
      try {
        const payload = await ragService.getStatus(workspaceId, controller.signal);
        if (seq !== requestSeq.current || controller.signal.aborted) return;

        setState({ status: 'ready', data: payload, error: null, forbidden: false });
      } catch (error) {
        if (seq !== requestSeq.current || controller.signal.aborted) return;

        const description = describeReadError(error, 'aiIndex');
        setState({
          status: 'error',
          data: null,
          error: description.message,
          forbidden: description.forbidden,
        });
      }
    })();

    return () => {
      controller.abort();
    };
  }, [workspaceId, enabled, refreshToken, reloadToken]);

  return { ...state, refresh };
}
