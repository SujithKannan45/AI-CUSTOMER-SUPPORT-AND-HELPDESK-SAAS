import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { describeReadError } from '@/features/shared/errors';
import { ragService } from './rag.service';
import type {
  RagChunkListPayload,
  RagChunkListQuery,
  RagChunkSourceType,
  RagEmbeddingStatus,
} from './types';

export type RagChunkListStatus = 'idle' | 'loading' | 'refreshing' | 'ready' | 'error';

export interface RagChunkFilters {
  readonly sourceType: RagChunkSourceType | '';
  readonly embeddingStatus: RagEmbeddingStatus | '';
  readonly page: number;
  readonly limit: number;
}

export interface RagChunkListState {
  readonly status: RagChunkListStatus;
  readonly data: RagChunkListPayload | null;
  readonly error: string | null;
  readonly forbidden: boolean;
  readonly refresh: () => void;
}

/**
 * Reads one page of the workspace chunk inventory.
 *
 * Same tenant-safety law as the document list: the query is server-side
 * (`page`/`limit`/`sourceType`/`embeddingStatus`), a workspace or filter change
 * clears the previous rows synchronously, and a sequence guard rejects any
 * response that is no longer the latest.
 */
export function useRagChunks({
  workspaceId,
  enabled,
  filters,
  refreshToken = 0,
}: {
  readonly workspaceId: string | null;
  readonly enabled: boolean;
  readonly filters: RagChunkFilters;
  readonly refreshToken?: number;
}): RagChunkListState {
  const { sourceType, embeddingStatus, page, limit } = filters;
  const query = useMemo<RagChunkListQuery>(
    () => ({
      page,
      limit,
      ...(sourceType !== '' ? { sourceType } : {}),
      ...(embeddingStatus !== '' ? { embeddingStatus } : {}),
    }),
    [sourceType, embeddingStatus, page, limit],
  );
  const queryKey = JSON.stringify(query);

  const [reloadToken, setReloadToken] = useState(0);
  const [state, setState] = useState<{
    status: RagChunkListStatus;
    data: RagChunkListPayload | null;
    error: string | null;
    forbidden: boolean;
  }>({ status: 'idle', data: null, error: null, forbidden: false });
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

    setState((previous) => {
      if (previous.data !== null && previous.status === 'ready') {
        return { ...previous, status: 'refreshing', error: null, forbidden: false };
      }
      return { status: 'loading', data: null, error: null, forbidden: false };
    });

    void (async () => {
      try {
        const payload = await ragService.listChunks(workspaceId, query, controller.signal);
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
  }, [workspaceId, enabled, query, queryKey, reloadToken, refreshToken]);

  return { ...state, refresh };
}
