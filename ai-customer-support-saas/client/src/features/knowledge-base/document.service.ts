import { httpClient } from '@/services/http-client.service';
import type {
  DocumentDeletedPayload,
  DocumentDetailPayload,
  DocumentListPayload,
  DocumentListQuery,
  UploadDocumentInput,
} from './types';

/**
 * Document endpoints (backend: `server/src/modules/documents`).
 *
 * The workspace id is a routing input only: `requireWorkspaceContext()`
 * resolves the caller's active membership from the database on every request,
 * so a tampered id reads as 404 and grants nothing. Ids are URL-encoded.
 *
 * The upload is multipart (`field name = "file"`); the shared client sends
 * `FormData` unchanged so the browser owns the boundary header, and the bytes
 * never pass through JSON.
 */
function filesPath(workspaceId: string, suffix = ''): string {
  return `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/files${suffix}`;
}

function documentPath(workspaceId: string, documentId: string, suffix = ''): string {
  return filesPath(workspaceId, `/${encodeURIComponent(documentId)}${suffix}`);
}

/**
 * Query construction limited to the validated server contract. Empty values
 * are omitted (the server trims and defaults), so a cleared filter never sends
 * `search=` and produces a 422.
 */
export function documentListSearch(query: DocumentListQuery): string {
  const params = new URLSearchParams();

  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  if (query.status !== undefined) params.set('status', query.status);
  if (query.extractionStatus !== undefined) params.set('extractionStatus', query.extractionStatus);
  if (query.articleId !== undefined && query.articleId.length > 0) {
    params.set('articleId', query.articleId);
  }
  if (query.search !== undefined && query.search.trim().length > 0) {
    params.set('search', query.search.trim());
  }

  return params.toString();
}

function signalOptions(signal?: AbortSignal): { signal?: AbortSignal } {
  return signal !== undefined ? { signal } : {};
}

export const documentService = {
  /** GET …/files — filtered, paginated metadata listing (no extracted text). */
  list(
    workspaceId: string,
    query: DocumentListQuery = {},
    signal?: AbortSignal,
  ): Promise<DocumentListPayload> {
    const search = documentListSearch(query);
    return httpClient.get<DocumentListPayload>(
      `${filesPath(workspaceId)}${search.length > 0 ? `?${search}` : ''}`,
      signalOptions(signal),
    );
  },

  /** GET …/files/:fileId — metadata plus the bounded extracted text. */
  get(workspaceId: string, documentId: string, signal?: AbortSignal): Promise<DocumentDetailPayload> {
    return httpClient.get<DocumentDetailPayload>(
      documentPath(workspaceId, documentId),
      signalOptions(signal),
    );
  },

  /** POST …/files — multipart upload; requires `document.manage`. */
  upload(workspaceId: string, input: UploadDocumentInput): Promise<DocumentDetailPayload> {
    const formData = new FormData();
    formData.append('file', input.file);
    if (input.articleId !== undefined) formData.append('articleId', input.articleId);
    return httpClient.postForm<DocumentDetailPayload>(filesPath(workspaceId), formData);
  },

  /** GET …/files/:fileId/download — authenticated bytes as a blob. */
  download(workspaceId: string, documentId: string): Promise<Blob> {
    return httpClient.download(documentPath(workspaceId, documentId, '/download'));
  },

  /** POST …/files/:fileId/reprocess — re-arms extraction (202 semantics). */
  reprocess(workspaceId: string, documentId: string): Promise<DocumentDetailPayload> {
    return httpClient.post<DocumentDetailPayload>(documentPath(workspaceId, documentId, '/reprocess'));
  },

  /** DELETE …/files/:fileId — purges the stored bytes; metadata is soft-stamped. */
  remove(workspaceId: string, documentId: string): Promise<DocumentDeletedPayload> {
    return httpClient.delete<DocumentDeletedPayload>(documentPath(workspaceId, documentId));
  },
};
