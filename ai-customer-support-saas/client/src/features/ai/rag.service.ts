import { httpClient } from '@/services/http-client.service';
import type {
  RagChunkListPayload,
  RagChunkListQuery,
  RagChunkSourceType,
  RagIndexPayload,
  RagPurgePayload,
  RagStatus,
} from './types';

/**
 * RAG management endpoints (backend: `server/src/modules/rag`).
 *
 * The workspace id is a routing input only; the server resolves the caller's
 * membership and the `rag.view` / `rag.index` permissions on every request. All
 * reads and mutations are workspace-scoped by the server, never by a body field.
 */
function ragPath(workspaceId: string, suffix = ''): string {
  return `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/rag${suffix}`;
}

export function chunkListSearch(query: RagChunkListQuery): string {
  const params = new URLSearchParams();
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  if (query.sourceType !== undefined) params.set('sourceType', query.sourceType);
  if (query.sourceId !== undefined && query.sourceId.length > 0) params.set('sourceId', query.sourceId);
  if (query.embeddingStatus !== undefined) params.set('embeddingStatus', query.embeddingStatus);
  return params.toString();
}

export const ragService = {
  /** GET …/rag/status — indexing status and deployment representation facts. */
  getStatus(workspaceId: string, signal?: AbortSignal): Promise<RagStatus> {
    return httpClient.get<RagStatus>(
      ragPath(workspaceId, '/status'),
      signal !== undefined ? { signal } : {},
    );
  },

  /** GET …/rag/chunks — paged chunk inventory (no text, no vectors). */
  listChunks(
    workspaceId: string,
    query: RagChunkListQuery = {},
    signal?: AbortSignal,
  ): Promise<RagChunkListPayload> {
    const search = chunkListSearch(query);
    return httpClient.get<RagChunkListPayload>(
      `${ragPath(workspaceId, '/chunks')}${search.length > 0 ? `?${search}` : ''}`,
      signal !== undefined ? { signal } : {},
    );
  },

  /** POST …/rag/documents/:fileId/index — index or reindex one document. */
  indexDocument(workspaceId: string, documentId: string): Promise<RagIndexPayload> {
    return httpClient.post<RagIndexPayload>(
      ragPath(workspaceId, `/documents/${encodeURIComponent(documentId)}/index`),
    );
  },

  /** DELETE …/rag/sources/:sourceType/:sourceId — purge a source's chunks. */
  purgeSource(
    workspaceId: string,
    sourceType: RagChunkSourceType,
    sourceId: string,
  ): Promise<RagPurgePayload> {
    return httpClient.delete<RagPurgePayload>(
      ragPath(
        workspaceId,
        `/sources/${encodeURIComponent(sourceType)}/${encodeURIComponent(sourceId)}`,
      ),
    );
  },
};
