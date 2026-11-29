import { httpClient } from '@/services/http-client.service';
import type { KbArticleDetailPayload } from './types';

/**
 * Knowledge Base article reads (backend: `server/src/modules/knowledge-base`).
 *
 * Only the single-article read is used by Prompt 24: a document can be
 * attached to one article, and the detail dialog resolves that title instead of
 * showing a raw id. Article authoring stays outside this prompt's scope.
 */
function articlePath(workspaceId: string, articleId: string): string {
  return `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/knowledge-base/articles/${encodeURIComponent(articleId)}`;
}

export const kbArticleService = {
  /** GET …/knowledge-base/articles/:articleId — requires `kb.view` (all roles). */
  get(workspaceId: string, articleId: string, signal?: AbortSignal): Promise<KbArticleDetailPayload> {
    return httpClient.get<KbArticleDetailPayload>(
      articlePath(workspaceId, articleId),
      signal !== undefined ? { signal } : {},
    );
  },
};
