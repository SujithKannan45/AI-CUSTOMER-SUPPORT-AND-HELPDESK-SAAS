import { describe, expect, it, vi } from 'vitest';
import { httpClient } from '@/services/http-client.service';
import { makeDocument, makeDocumentList, TEST_DOCUMENT_ID } from '@/test/fixtures';
import { documentService } from './document.service';

describe('document service', () => {
  it('builds a filtered, paginated list request under the workspace', async () => {
    const get = vi.spyOn(httpClient, 'get').mockResolvedValue(makeDocumentList());

    await documentService.list('ws-1', {
      page: 2,
      limit: 20,
      status: 'FAILED',
      extractionStatus: 'FAILED',
      search: '  policy  ',
    });

    expect(get).toHaveBeenCalledWith(
      '/api/v1/workspaces/ws-1/files?page=2&limit=20&status=FAILED&extractionStatus=FAILED&search=policy',
      {},
    );
  });

  it('omits an empty search so the server never sees an empty term', async () => {
    const get = vi.spyOn(httpClient, 'get').mockResolvedValue(makeDocumentList());

    await documentService.list('ws-1', { page: 1, limit: 20, search: '   ' });

    expect(get).toHaveBeenCalledWith('/api/v1/workspaces/ws-1/files?page=1&limit=20', {});
  });

  it('encodes ids instead of interpolating them raw', async () => {
    const get = vi.spyOn(httpClient, 'get').mockResolvedValue({ document: makeDocument() });

    await documentService.get('ws/../other', 'id/../x');

    expect(get).toHaveBeenCalledWith(
      '/api/v1/workspaces/ws%2F..%2Fother/files/id%2F..%2Fx',
      {},
    );
  });

  it('uploads multipart FormData under the "file" field', async () => {
    const postForm = vi
      .spyOn(httpClient, 'postForm')
      .mockResolvedValue({ document: makeDocument() });
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });

    await documentService.upload('ws-1', { file });

    expect(postForm).toHaveBeenCalledTimes(1);
    const [path, formData] = postForm.mock.calls[0] ?? [];
    expect(path).toBe('/api/v1/workspaces/ws-1/files');
    expect(formData).toBeInstanceOf(FormData);
    expect(formData.get('file')).toBeInstanceOf(File);
    expect((formData.get('file') as File).name).toBe('notes.txt');
    expect(formData.get('articleId')).toBeNull();
  });

  it('sends the optional article attach-point when present', async () => {
    const postForm = vi
      .spyOn(httpClient, 'postForm')
      .mockResolvedValue({ document: makeDocument() });

    await documentService.upload('ws-1', {
      file: new File(['x'], 'notes.md', { type: 'text/markdown' }),
      articleId: 'article-1',
    });

    const [, formData] = postForm.mock.calls[0] ?? [];
    expect(formData.get('articleId')).toBe('article-1');
  });

  it('uses the dedicated reprocess, download and delete routes', async () => {
    const post = vi.spyOn(httpClient, 'post').mockResolvedValue({ document: makeDocument() });
    const remove = vi.spyOn(httpClient, 'delete').mockResolvedValue({ id: TEST_DOCUMENT_ID });
    const download = vi.spyOn(httpClient, 'download').mockResolvedValue(new Blob(['x']));

    await documentService.reprocess('ws-1', TEST_DOCUMENT_ID);
    await documentService.remove('ws-1', TEST_DOCUMENT_ID);
    await documentService.download('ws-1', TEST_DOCUMENT_ID);

    expect(post).toHaveBeenCalledWith(`/api/v1/workspaces/ws-1/files/${TEST_DOCUMENT_ID}/reprocess`);
    expect(remove).toHaveBeenCalledWith(`/api/v1/workspaces/ws-1/files/${TEST_DOCUMENT_ID}`);
    expect(download).toHaveBeenCalledWith(
      `/api/v1/workspaces/ws-1/files/${TEST_DOCUMENT_ID}/download`,
    );
  });

  it('forwards the abort signal so an unmounted page cancels its read', async () => {
    const get = vi.spyOn(httpClient, 'get').mockResolvedValue(makeDocumentList());
    const controller = new AbortController();

    await documentService.list('ws-1', { page: 1 }, controller.signal);

    expect(get).toHaveBeenCalledWith('/api/v1/workspaces/ws-1/files?page=1', {
      signal: controller.signal,
    });
  });
});
