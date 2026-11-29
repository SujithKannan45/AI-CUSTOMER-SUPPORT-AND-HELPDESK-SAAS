import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { ToastProvider } from '@/app/providers/toast.provider';
import { kbArticleService } from '@/features/knowledge-base/article.service';
import { documentService } from '@/features/knowledge-base/document.service';
import type {
  DocumentListPayload,
  DocumentListQuery,
} from '@/features/knowledge-base/types';
import { ragService } from '@/features/ai/rag.service';
import { useSessionStore } from '@/features/auth/auth.store';
import { useWorkspaceStore } from '@/features/workspace/workspace.store';
import { HttpApiError } from '@/services/http-client.service';
import {
  makeDocument,
  makeDocumentList,
  makeWorkspace,
  resetAuthStores,
  TEST_ARTICLE_ID,
  TEST_DOCUMENT_ID,
  TEST_SECOND_DOCUMENT_ID,
  TEST_USER,
} from '@/test/fixtures';
import { KnowledgeBasePage } from './knowledge-base.page';

let list: MockInstance<typeof documentService.list>;
let get: MockInstance<typeof documentService.get>;
let upload: MockInstance<typeof documentService.upload>;
let reprocess: MockInstance<typeof documentService.reprocess>;
let remove: MockInstance<typeof documentService.remove>;
let download: MockInstance<typeof documentService.download>;
let indexDocument: MockInstance<typeof ragService.indexDocument>;
let getArticle: MockInstance<typeof kbArticleService.get>;

function renderPage(): void {
  render(
    <ToastProvider>
      <MemoryRouter>
        <KnowledgeBasePage />
      </MemoryRouter>
    </ToastProvider>,
  );
}

/** Table reads only — the overview issues `limit=1` count reads. */
function tableListCalls(): unknown[][] {
  return list.mock.calls.filter(([, query]) => query?.limit === 20);
}

/** Deterministic list responses: complete counts for the overview, rows for the table. */
function listResult(workspaceId: string, query: DocumentListQuery = {}): DocumentListPayload {
  if (query.limit === 1) {
    const totals: Record<string, number> = {
      PENDING: 1,
      PROCESSING: 0,
      COMPLETED: 1,
      FAILED: 1,
    };
    return makeDocumentList([], {
      total: query.status === undefined ? 3 : (totals[query.status] ?? 0),
      limit: 1,
    });
  }
  if (workspaceId === 'ws-2') {
    return makeDocumentList([
      makeDocument({ id: TEST_SECOND_DOCUMENT_ID, originalFilename: 'second.pdf' }),
    ]);
  }
  return makeDocumentList();
}

describe('KnowledgeBasePage', () => {
  beforeEach(() => {
    resetAuthStores();
    useSessionStore.setState({ status: 'authenticated', user: TEST_USER, error: null });
    useWorkspaceStore.setState({
      status: 'ready',
      items: [makeWorkspace('ws-1', 'Acme')],
      activeWorkspaceId: 'ws-1',
      error: null,
    });

    list = vi
      .spyOn(documentService, 'list')
      .mockImplementation((workspaceId, query = {}) =>
        Promise.resolve(listResult(workspaceId, query)),
      );
    get = vi.spyOn(documentService, 'get').mockResolvedValue({ document: makeDocument() });
    upload = vi
      .spyOn(documentService, 'upload')
      .mockResolvedValue({ document: makeDocument({ originalFilename: 'new-policy.txt' }) });
    reprocess = vi
      .spyOn(documentService, 'reprocess')
      .mockResolvedValue({ document: makeDocument({ status: 'PROCESSING' }) });
    remove = vi.spyOn(documentService, 'remove').mockResolvedValue({ id: TEST_DOCUMENT_ID });
    download = vi.spyOn(documentService, 'download').mockResolvedValue(new Blob(['x']));
    indexDocument = vi.spyOn(ragService, 'indexDocument').mockResolvedValue({
      sourceType: 'DOCUMENT',
      sourceId: TEST_DOCUMENT_ID,
      outcome: 'INDEXED',
      chunksIndexed: 4,
      chunksReused: 0,
      chunksRemoved: 0,
      embeddingFailures: 0,
    });
    getArticle = vi.spyOn(kbArticleService, 'get').mockResolvedValue({
      article: {
        id: TEST_ARTICLE_ID,
        workspaceId: 'ws-1',
        categoryId: null,
        title: 'Refund policy',
        slug: 'refund-policy',
        summary: 'How refunds work',
        tags: ['billing'],
        status: 'PUBLISHED',
        currentRevisionNumber: 1,
        publishedAt: '2026-09-01T00:00:00.000Z',
        archivedAt: null,
        createdById: 'user-1',
        lastEditedById: 'user-1',
        createdAt: '2026-09-01T00:00:00.000Z',
        updatedAt: '2026-09-01T00:00:00.000Z',
        body: '# Refund policy',
      },
    });
  });

  it('renders documents and complete counts returned by the API', async () => {
    renderPage();

    expect(await screen.findByRole('button', { name: 'refund-policy.pdf' })).toBeInTheDocument();
    expect(screen.getByText('1 document')).toBeInTheDocument();

    const table = screen.getByRole('table');
    expect(within(table).getByText('Completed')).toBeInTheDocument();
    expect(within(table).getByText('Text extracted')).toBeInTheDocument();
    expect(within(table).getByText('2.0 KB')).toBeInTheDocument();
    expect(within(table).getByText('PDF')).toBeInTheDocument();

    const stats = screen.getByRole('region', { name: 'Document processing summary' });
    expect(within(stats).getByText('3')).toBeInTheDocument();

    expect(tableListCalls()[0]).toEqual([
      'ws-1',
      { page: 1, limit: 20 },
      expect.any(AbortSignal),
    ]);
  });

  it('shows a loading state before the first page arrives', () => {
    list.mockImplementation(() => new Promise(() => undefined));

    renderPage();

    expect(screen.getByText('Loading documents…')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows an empty state with a real upload action for owners', async () => {
    const user = userEvent.setup();
    list.mockImplementation((_workspaceId, query = {}) =>
      Promise.resolve(makeDocumentList([], { total: 0, limit: query.limit ?? 20 })),
    );

    renderPage();

    expect(await screen.findByText('No documents yet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Upload your first document' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('renders a retryable error and reloads on retry', async () => {
    const user = userEvent.setup();
    list.mockImplementationOnce(() =>
      Promise.reject(new HttpApiError('boom', { status: 500, code: 'INTERNAL' })),
    );

    renderPage();

    expect(await screen.findByText('Documents unavailable')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /try again/i }));

    expect(await screen.findByRole('button', { name: 'refund-policy.pdf' })).toBeInTheDocument();
  });

  it('renders a non-retryable authorization state for a 403', async () => {
    list.mockRejectedValue(new HttpApiError('forbidden detail', { status: 403, code: 'FORBIDDEN' }));

    renderPage();

    expect(await screen.findByText('Document access required')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /try again/i })).toBeNull();
    expect(screen.queryByText(/forbidden detail/)).toBeNull();
  });

  it('does not request documents for a role without document.view', async () => {
    useWorkspaceStore.setState({
      status: 'ready',
      items: [makeWorkspace('ws-1', 'Acme', 'viewer')],
      activeWorkspaceId: 'ws-1',
      error: null,
    });

    renderPage();

    expect(await screen.findByText('Knowledge base access required')).toBeInTheDocument();
    expect(list).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Upload document' })).toBeNull();
  });

  it('sends the debounced filename search and resets to page one', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('button', { name: 'refund-policy.pdf' });

    await user.type(screen.getByRole('searchbox'), 'policy');

    await waitFor(() => {
      expect(list).toHaveBeenLastCalledWith(
        'ws-1',
        expect.objectContaining({ search: 'policy', page: 1 }),
        expect.any(AbortSignal),
      );
    });
  });

  it('sends the server-side processing and extraction filters', async () => {
    renderPage();
    await screen.findByRole('button', { name: 'refund-policy.pdf' });

    fireEvent.change(screen.getByLabelText('Filter by processing status'), {
      target: { value: 'FAILED' },
    });

    await waitFor(() => {
      expect(list).toHaveBeenLastCalledWith(
        'ws-1',
        expect.objectContaining({ status: 'FAILED', page: 1 }),
        expect.any(AbortSignal),
      );
    });

    fireEvent.change(screen.getByLabelText('Filter by text extraction status'), {
      target: { value: 'FAILED' },
    });

    await waitFor(() => {
      expect(list).toHaveBeenLastCalledWith(
        'ws-1',
        expect.objectContaining({ extractionStatus: 'FAILED', page: 1 }),
        expect.any(AbortSignal),
      );
    });
  });

  it('paginates on the server', async () => {
    const user = userEvent.setup();
    list.mockImplementation((_workspaceId, query = {}) =>
      Promise.resolve(
        query.limit === 1
          ? makeDocumentList([], { total: 45, limit: 1 })
          : makeDocumentList([makeDocument()], { total: 45, limit: 20 }),
      ),
    );

    renderPage();
    await screen.findByRole('button', { name: 'refund-policy.pdf' });

    await user.click(screen.getByRole('button', { name: 'Page 2' }));

    await waitFor(() => {
      expect(list).toHaveBeenLastCalledWith(
        'ws-1',
        expect.objectContaining({ page: 2 }),
        expect.any(AbortSignal),
      );
    });
  });

  it('renders failed processing states without inventing a lifecycle', async () => {
    list.mockImplementation((_workspaceId, query = {}) =>
      Promise.resolve(
        query.limit === 1
          ? makeDocumentList([], { total: 1, limit: 1 })
          : makeDocumentList([
              makeDocument({
                status: 'FAILED',
                extractionStatus: 'FAILED',
                extractionError: {
                  code: 'PARSE_FAILED',
                  message: 'The PDF structure could not be read',
                },
              }),
            ]),
      ),
    );

    renderPage();

    const table = await screen.findByRole('table');
    expect(within(table).getByText('Failed')).toBeInTheDocument();
    expect(within(table).getByText('Text extraction failed')).toBeInTheDocument();
    expect(within(table).getByText('The PDF structure could not be read')).toBeInTheDocument();
    expect(within(table).queryByText('Completed')).toBeNull();
  });

  it('rejects an unsupported file before calling the API', async () => {
    // `applyAccept: false` lets the unsupported file reach our own validation
    // instead of being filtered out silently by the file input's accept list.
    const user = userEvent.setup({ applyAccept: false });
    renderPage();
    await screen.findByRole('button', { name: 'refund-policy.pdf' });

    await user.click(screen.getByRole('button', { name: 'Upload document' }));
    const dialog = screen.getByRole('dialog');
    await user.upload(
      within(dialog).getByLabelText(/^File/),
      new File(['x'], 'malware.exe', { type: 'application/octet-stream' }),
    );

    expect(await within(dialog).findByText(/not supported/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Upload file' }));
    expect(upload).not.toHaveBeenCalled();
  });

  it('rejects a file above the upload size limit before calling the API', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('button', { name: 'refund-policy.pdf' });

    await user.click(screen.getByRole('button', { name: 'Upload document' }));
    const dialog = screen.getByRole('dialog');
    const oversized = new File(['x'], 'huge.pdf', { type: 'application/pdf' });
    Object.defineProperty(oversized, 'size', { value: 11 * 1024 * 1024 });
    await user.upload(within(dialog).getByLabelText(/^File/), oversized);

    expect(await within(dialog).findByText(/10 MB or smaller/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Upload file' }));
    expect(upload).not.toHaveBeenCalled();
  });

  it('uploads a valid file and refreshes the list', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('button', { name: 'refund-policy.pdf' });

    await user.click(screen.getByRole('button', { name: 'Upload document' }));
    const dialog = screen.getByRole('dialog');
    const file = new File(['hello'], 'new-policy.txt', { type: 'text/plain' });
    await user.upload(within(dialog).getByLabelText(/^File/), file);
    await user.click(within(dialog).getByRole('button', { name: 'Upload file' }));

    await waitFor(() => {
      expect(upload).toHaveBeenCalledWith('ws-1', { file });
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(await screen.findByText('Document uploaded')).toBeInTheDocument();
    await waitFor(() => {
      expect(tableListCalls().length).toBeGreaterThan(1);
    });
  });

  it('keeps the dialog open and shows a safe message when upload fails', async () => {
    const user = userEvent.setup();
    upload.mockRejectedValue(
      new HttpApiError('File exceeds the 10 MB upload limit', {
        status: 413,
        code: 'FILE_TOO_LARGE',
      }),
    );

    renderPage();
    await screen.findByRole('button', { name: 'refund-policy.pdf' });

    await user.click(screen.getByRole('button', { name: 'Upload document' }));
    const dialog = screen.getByRole('dialog');
    await user.upload(
      within(dialog).getByLabelText(/^File/),
      new File(['hello'], 'notes.txt', { type: 'text/plain' }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Upload file' }));

    expect(await within(dialog).findByText('File exceeds the 10 MB upload limit')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('opens the detail view with the extracted text from the detail endpoint', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'refund-policy.pdf' }));

    const dialog = await screen.findByRole('dialog');
    expect(get).toHaveBeenCalledWith('ws-1', TEST_DOCUMENT_ID, expect.any(AbortSignal));
    expect(
      await within(dialog).findByText('Annual plans can be refunded within 30 days of purchase.'),
    ).toBeInTheDocument();
  });

  it('resolves an attached knowledge-base article title instead of a raw id', async () => {
    const user = userEvent.setup();
    get.mockResolvedValue({ document: makeDocument({ articleId: TEST_ARTICLE_ID }) });

    renderPage();
    await user.click(await screen.findByRole('button', { name: 'refund-policy.pdf' }));

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Refund policy')).toBeInTheDocument();
    expect(getArticle).toHaveBeenCalledWith('ws-1', TEST_ARTICLE_ID, expect.any(AbortSignal));
  });

  it('deletes only after confirmation and refreshes the list', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('button', { name: 'refund-policy.pdf' });

    await user.click(screen.getByRole('button', { name: 'Actions for refund-policy.pdf' }));
    await user.click(screen.getByRole('menuitem', { name: 'Delete document' }));

    const dialog = await screen.findByRole('dialog');
    expect(remove).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Delete document' }));

    await waitFor(() => {
      expect(remove).toHaveBeenCalledWith('ws-1', TEST_DOCUMENT_ID);
    });
    expect(await screen.findByText('Document deleted')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('restarts text extraction through the dedicated endpoint', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('button', { name: 'refund-policy.pdf' });

    await user.click(screen.getByRole('button', { name: 'Actions for refund-policy.pdf' }));
    await user.click(screen.getByRole('menuitem', { name: 'Reprocess text' }));

    await waitFor(() => {
      expect(reprocess).toHaveBeenCalledWith('ws-1', TEST_DOCUMENT_ID);
    });
    expect(await screen.findByText('Extraction restarted')).toBeInTheDocument();
  });

  it('indexes a document for retrieval and reports the server outcome', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('button', { name: 'refund-policy.pdf' });

    await user.click(screen.getByRole('button', { name: 'Actions for refund-policy.pdf' }));
    await user.click(screen.getByRole('menuitem', { name: 'Index for AI' }));

    await waitFor(() => {
      expect(indexDocument).toHaveBeenCalledWith('ws-1', TEST_DOCUMENT_ID);
    });
    expect(await screen.findByText('Indexed for AI')).toBeInTheDocument();
  });

  it('keeps document management for an agent but hides AI indexing', async () => {
    useWorkspaceStore.setState({
      status: 'ready',
      items: [makeWorkspace('ws-1', 'Acme', 'agent')],
      activeWorkspaceId: 'ws-1',
      error: null,
    });

    renderPage();
    expect(await screen.findByRole('button', { name: 'Actions for refund-policy.pdf' })).toBeInTheDocument();
    // `document.manage` includes agents (they attach evidence documents).
    expect(screen.getByRole('button', { name: 'Upload document' })).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Actions for refund-policy.pdf' }));
    expect(screen.getByRole('menuitem', { name: 'Download' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Delete document' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Index for AI' })).toBeNull();
  });

  it('starts a download through the authenticated endpoint', async () => {
    const user = userEvent.setup();
    const createObjectURL = vi.fn(() => 'blob:mock');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });

    renderPage();
    await screen.findByRole('button', { name: 'refund-policy.pdf' });

    await user.click(screen.getByRole('button', { name: 'Actions for refund-policy.pdf' }));
    await user.click(screen.getByRole('menuitem', { name: 'Download' }));

    await waitFor(() => {
      expect(download).toHaveBeenCalledWith('ws-1', TEST_DOCUMENT_ID);
    });
    expect(createObjectURL).toHaveBeenCalled();
  });

  it('drops the previous tenant rows when the active workspace changes', async () => {
    renderPage();
    await screen.findByRole('button', { name: 'refund-policy.pdf' });

    act(() => {
      useWorkspaceStore.setState({
        status: 'ready',
        items: [makeWorkspace('ws-1', 'Acme'), makeWorkspace('ws-2', 'Globex')],
        activeWorkspaceId: 'ws-2',
        error: null,
      });
    });

    expect(await screen.findByRole('button', { name: 'second.pdf' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'refund-policy.pdf' })).toBeNull();
    await waitFor(() => {
      expect(list).toHaveBeenCalledWith('ws-2', expect.objectContaining({ page: 1 }), expect.any(AbortSignal));
    });
  });
});
