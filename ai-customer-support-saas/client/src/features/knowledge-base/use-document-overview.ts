import { useEffect, useRef, useState } from 'react';
import { documentService } from './document.service';

export type DocumentOverviewStatus = 'unavailable' | 'loading' | 'ready' | 'error';

export interface DocumentOverviewCounts {
  readonly total: number;
  readonly completed: number;
  readonly processing: number;
  readonly pending: number;
  readonly failed: number;
}

export interface DocumentOverviewState {
  readonly status: DocumentOverviewStatus;
  readonly counts: DocumentOverviewCounts | null;
}

/**
 * Document counts for the knowledge-base overview.
 *
 * The documents API has no aggregate endpoint, but its list response carries an
 * exact server-side `total` for the applied filter (counted over every document
 * in the workspace, not just the returned page). The five figures below are
 * therefore five filtered reads with `limit=1`: the totals are complete, and
 * nothing is inferred from the rows the table happens to display.
 *
 * The hook runs only when the caller's role can read documents; otherwise it
 * reports `unavailable` and fires no request.
 */
export function useDocumentOverview({
  workspaceId,
  enabled,
  refreshToken = 0,
}: {
  readonly workspaceId: string | null;
  readonly enabled: boolean;
  readonly refreshToken?: number;
}): DocumentOverviewState {
  const [state, setState] = useState<DocumentOverviewState>({
    status: 'unavailable',
    counts: null,
  });
  const requestSeq = useRef(0);

  useEffect(() => {
    if (workspaceId === null || !enabled) {
      requestSeq.current += 1;
      setState({ status: 'unavailable', counts: null });
      return;
    }

    const seq = ++requestSeq.current;
    const controller = new AbortController();
    const options = { page: 1, limit: 1 } as const;

    setState({ status: 'loading', counts: null });

    void (async () => {
      try {
        const [total, completed, processing, pending, failed] = await Promise.all([
          documentService.list(workspaceId, options, controller.signal),
          documentService.list(workspaceId, { ...options, status: 'COMPLETED' }, controller.signal),
          documentService.list(workspaceId, { ...options, status: 'PROCESSING' }, controller.signal),
          documentService.list(workspaceId, { ...options, status: 'PENDING' }, controller.signal),
          documentService.list(workspaceId, { ...options, status: 'FAILED' }, controller.signal),
        ]);
        if (seq !== requestSeq.current || controller.signal.aborted) return;

        setState({
          status: 'ready',
          counts: {
            total: total.total,
            completed: completed.total,
            processing: processing.total,
            pending: pending.total,
            failed: failed.total,
          },
        });
      } catch {
        if (seq !== requestSeq.current || controller.signal.aborted) return;

        // A partial set of counts would understate the workspace, so a failure
        // reports "unavailable" instead of rendering some of the numbers.
        setState({ status: 'error', counts: null });
      }
    })();

    return () => {
      controller.abort();
    };
  }, [workspaceId, enabled, refreshToken]);

  return state;
}
