import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { describeReadError } from '@/features/shared/errors';
import { documentService } from './document.service';
import type {
  DocumentExtractionStatus,
  DocumentListPayload,
  DocumentListQuery,
  DocumentStatus,
} from './types';

export type DocumentListStatus = 'idle' | 'loading' | 'refreshing' | 'ready' | 'error';

export interface DocumentListFilters {
  /** Already debounced by the page. */
  readonly search: string;
  readonly status: DocumentStatus | '';
  readonly extractionStatus: DocumentExtractionStatus | '';
  readonly page: number;
  readonly limit: number;
}

export interface DocumentListState {
  readonly status: DocumentListStatus;
  readonly data: DocumentListPayload | null;
  readonly error: string | null;
  readonly forbidden: boolean;
  /** Workspace the rendered data (or failure) belongs to. */
  readonly workspaceId: string | null;
  readonly refresh: () => void;
}

interface InternalState {
  status: DocumentListStatus;
  data: DocumentListPayload | null;
  error: string | null;
  forbidden: boolean;
  workspaceId: string | null;
  queryKey: string | null;
}

const INITIAL_STATE: InternalState = {
  status: 'idle',
  data: null,
  error: null,
  forbidden: false,
  workspaceId: null,
  queryKey: null,
};

/** Query object restricted to the fields the filters actually drive. */
function toQuery(filters: DocumentListFilters): DocumentListQuery {
  return {
    page: filters.page,
    limit: filters.limit,
    ...(filters.search.length > 0 ? { search: filters.search } : {}),
    ...(filters.status !== '' ? { status: filters.status } : {}),
    ...(filters.extractionStatus !== '' ? { extractionStatus: filters.extractionStatus } : {}),
  };
}

function queryKeyOf(query: DocumentListQuery): string {
  return JSON.stringify(query);
}

/**
 * Loads one page of documents for the active workspace.
 *
 * Tenant safety follows the established Prompt 21/22 pattern: the hook is keyed
 * on `workspaceId` + the normalized query, a workspace or filter change clears
 * the previous rows synchronously (so not one frame of another tenant's data can
 * render), and every response is accepted only while its request sequence is
 * still the latest. `AbortController` cancels superseded requests as a
 * best-effort optimization; the sequence guard is the correctness mechanism.
 *
 * Filtering, sorting (newest first) and pagination all happen on the server.
 */
export function useDocuments({
  workspaceId,
  enabled = true,
  filters,
  refreshToken = 0,
}: {
  readonly workspaceId: string | null;
  /** False for roles without `document.view`: no request is attempted. */
  readonly enabled?: boolean;
  readonly filters: DocumentListFilters;
  /** External bump: a mutation in the page that must re-read the list. */
  readonly refreshToken?: number;
}): DocumentListState {
  const { search, status, extractionStatus, page, limit } = filters;
  const query = useMemo(
    () => toQuery({ search, status, extractionStatus, page, limit }),
    [search, status, extractionStatus, page, limit],
  );
  const queryKey = queryKeyOf(query);

  const [reloadToken, setReloadToken] = useState(0);
  const [state, setState] = useState<InternalState>(INITIAL_STATE);
  const requestSeq = useRef(0);

  const refresh = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  useEffect(() => {
    if (workspaceId === null || !enabled) {
      requestSeq.current += 1;
      setState(INITIAL_STATE);
      return;
    }

    const seq = ++requestSeq.current;
    const controller = new AbortController();

    setState((previous) => {
      const sameScope = previous.workspaceId === workspaceId && previous.queryKey === queryKey;

      if (sameScope && previous.data !== null) {
        return { ...previous, status: 'refreshing', error: null, forbidden: false };
      }

      return {
        status: 'loading',
        data: null,
        error: null,
        forbidden: false,
        workspaceId,
        queryKey,
      };
    });

    void (async () => {
      try {
        const payload = await documentService.list(workspaceId, query, controller.signal);
        if (seq !== requestSeq.current || controller.signal.aborted) return;

        setState({
          status: 'ready',
          data: payload,
          error: null,
          forbidden: false,
          workspaceId,
          queryKey,
        });
      } catch (error) {
        if (seq !== requestSeq.current || controller.signal.aborted) return;

        const description = describeReadError(error, 'documents');
        setState({
          status: 'error',
          data: null,
          error: description.message,
          forbidden: description.forbidden,
          workspaceId,
          queryKey,
        });
      }
    })();

    return () => {
      controller.abort();
    };
  }, [workspaceId, enabled, query, queryKey, reloadToken, refreshToken]);

  const scopeIsCurrent =
    workspaceId !== null && state.workspaceId === workspaceId && state.queryKey === queryKey;
  const staleScope = !scopeIsCurrent && (state.data !== null || state.status === 'error');
  const visible: InternalState =
    workspaceId === null || staleScope
      ? {
          ...state,
          status: workspaceId === null ? 'idle' : 'loading',
          data: null,
          error: null,
          forbidden: false,
        }
      : state;

  return {
    status: visible.status,
    data: visible.data,
    error: visible.error,
    forbidden: visible.forbidden,
    workspaceId: visible.workspaceId,
    refresh,
  };
}
