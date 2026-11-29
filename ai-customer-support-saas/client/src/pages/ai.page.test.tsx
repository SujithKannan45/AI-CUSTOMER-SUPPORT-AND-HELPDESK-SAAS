import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { ToastProvider } from '@/app/providers/toast.provider';
import { analyticsService } from '@/features/analytics/analytics.service';
import { agentService } from '@/features/ai/agent.service';
import { ragService } from '@/features/ai/rag.service';
import type { AgentAnswer } from '@/features/ai/types';
import { useSessionStore } from '@/features/auth/auth.store';
import { useWorkspaceStore } from '@/features/workspace/workspace.store';
import { HttpApiError } from '@/services/http-client.service';
import {
  makeAgentAbstention,
  makeAgentAnswer,
  makeDashboardAnalytics,
  makeRagChunkList,
  makeRagStatus,
  makeWorkspace,
  resetAuthStores,
  TEST_DOCUMENT_ID,
  TEST_USER,
} from '@/test/fixtures';
import { AiPage } from './ai.page';

let getStatus: MockInstance<typeof ragService.getStatus>;
let listChunks: MockInstance<typeof ragService.listChunks>;
let purgeSource: MockInstance<typeof ragService.purgeSource>;
let ask: MockInstance<typeof agentService.ask>;
let getOverview: MockInstance<typeof analyticsService.getOverview>;

function renderPage(): void {
  render(
    <ToastProvider>
      <MemoryRouter>
        <AiPage />
      </MemoryRouter>
    </ToastProvider>,
  );
}

function useRole(role: 'owner' | 'agent' | 'viewer'): void {
  useWorkspaceStore.setState({
    status: 'ready',
    items: [makeWorkspace('ws-1', 'Acme', role)],
    activeWorkspaceId: 'ws-1',
    error: null,
  });
}

describe('AiPage', () => {
  beforeEach(() => {
    resetAuthStores();
    useSessionStore.setState({ status: 'authenticated', user: TEST_USER, error: null });
    useRole('owner');

    getStatus = vi.spyOn(ragService, 'getStatus').mockResolvedValue(makeRagStatus());
    listChunks = vi.spyOn(ragService, 'listChunks').mockResolvedValue(makeRagChunkList());
    purgeSource = vi.spyOn(ragService, 'purgeSource').mockResolvedValue({
      sourceType: 'DOCUMENT',
      sourceId: TEST_DOCUMENT_ID,
      chunksRemoved: 3,
    });
    ask = vi.spyOn(agentService, 'ask').mockResolvedValue(makeAgentAnswer());
    getOverview = vi.spyOn(analyticsService, 'getOverview').mockResolvedValue(
      makeDashboardAnalytics({
        ai: {
          requests: 24,
          answered: 18,
          abstained: 4,
          failed: 2,
          citationBackedAnswers: 15,
          aiEscalations: 2,
          humanHandoffs: 1,
        },
      }).overview,
    );
  });

  it('renders retrieval and indexing facts returned by the status endpoint', async () => {
    renderPage();

    expect(await screen.findByText(/11 retrievable/)).toBeInTheDocument();
    expect(screen.getAllByText('mock-embed-3').length).toBeGreaterThan(0);
    // Shown by both the status panel and the (read-only) configuration panel.
    expect(screen.getAllByText('In-memory (development)').length).toBe(2);
    expect(getStatus).toHaveBeenCalledWith('ws-1', expect.any(AbortSignal));
  });

  it('renders AI activity from the analytics overview for the 30-day window', async () => {
    renderPage();

    expect(await screen.findByText('24')).toBeInTheDocument();
    expect(screen.getByText('18')).toBeInTheDocument();
    expect(screen.getByText('Citation-backed answers')).toBeInTheDocument();
    expect(screen.getByText(/2 AI-triggered escalations/)).toBeInTheDocument();
    expect(getOverview).toHaveBeenCalledWith('ws-1', { range: '30d' }, expect.any(AbortSignal));
  });

  it('lists indexed passages with server-side filters and pagination', async () => {
    renderPage();

    expect(await screen.findByText('#439061')).toBeInTheDocument();
    expect(screen.getByText(/480 chars/)).toBeInTheDocument();
    expect(listChunks).toHaveBeenCalledWith(
      'ws-1',
      { page: 1, limit: 20 },
      expect.any(AbortSignal),
    );

    fireEvent.change(screen.getByLabelText('Filter indexed passages by source type'), {
      target: { value: 'KB_ARTICLE' },
    });

    await waitFor(() => {
      expect(listChunks).toHaveBeenLastCalledWith(
        'ws-1',
        expect.objectContaining({ sourceType: 'KB_ARTICLE', page: 1 }),
        expect.any(AbortSignal),
      );
    });
  });

  it('purges one source from the index after confirmation and refreshes status', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(
      await screen.findByRole('button', { name: 'Remove indexed passages for this document' }),
    );

    const dialog = await screen.findByRole('dialog');
    expect(purgeSource).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Remove passages' }));

    await waitFor(() => {
      expect(purgeSource).toHaveBeenCalledWith('ws-1', 'DOCUMENT', TEST_DOCUMENT_ID);
    });
    expect(await screen.findByText('Removed from the AI index')).toBeInTheDocument();
    await waitFor(() => {
      expect(getStatus).toHaveBeenCalledTimes(2);
    });
  });

  it('shows a retryable error when indexing status fails', async () => {
    const user = userEvent.setup();
    getStatus
      .mockRejectedValueOnce(new HttpApiError('boom', { status: 500, code: 'INTERNAL' }))
      .mockResolvedValue(makeRagStatus());

    renderPage();

    expect(await screen.findByText('Indexing status unavailable')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText(/11 retrievable/)).toBeInTheDocument();
  });

  it('states the configuration limitation instead of offering fake settings', async () => {
    renderPage();

    expect(
      await screen.findByText(/No workspace AI settings endpoint exists/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
  });

  it('answers a playground question with citations and model evidence', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(/11 retrievable/);

    await user.type(screen.getByLabelText('Test question'), 'What is the refund window?');
    await user.click(screen.getByRole('button', { name: /ask ai/i }));

    await waitFor(() => {
      expect(ask).toHaveBeenCalledWith('ws-1', 'What is the refund window?');
    });
    expect(await screen.findByText('AI answer (test)')).toBeInTheDocument();
    expect(
      screen.getByText('Annual plans can be refunded within 30 days of purchase.'),
    ).toBeInTheDocument();
    expect(screen.getByText('refund-policy.pdf')).toBeInTheDocument();
    expect(screen.getByText(/Model mock-chat/)).toBeInTheDocument();
    expect(screen.getByText(/120 in \/ 40 out tokens/)).toBeInTheDocument();
    expect(screen.getByLabelText('Test question')).toHaveValue('');
  });

  it('renders an abstention with its machine reason', async () => {
    const user = userEvent.setup();
    ask.mockResolvedValue(makeAgentAbstention());

    renderPage();
    await screen.findByText(/11 retrievable/);

    await user.type(screen.getByLabelText('Test question'), 'What is the meaning of life?');
    await user.click(screen.getByRole('button', { name: /ask ai/i }));

    expect(
      await screen.findByText(/The assistant abstained: No knowledge/),
    ).toBeInTheDocument();
    expect(screen.getByText(/No indexed passage matched this question/)).toBeInTheDocument();
  });

  it('blocks a duplicate question while one request is in flight', async () => {
    const user = userEvent.setup();
    let resolveAsk: (answer: AgentAnswer) => void = () => undefined;
    ask.mockReturnValue(
      new Promise<AgentAnswer>((resolve) => {
        resolveAsk = resolve;
      }),
    );

    renderPage();
    await screen.findByText(/11 retrievable/);

    await user.type(screen.getByLabelText('Test question'), 'Refund window?');
    const submit = screen.getByRole('button', { name: /ask ai/i });
    await user.click(submit);
    await user.click(submit);
    expect(ask).toHaveBeenCalledTimes(1);

    act(() => {
      resolveAsk(makeAgentAnswer());
    });
  });

  it('keeps the question and shows safe copy when the provider fails', async () => {
    const user = userEvent.setup();
    ask.mockRejectedValue(
      new HttpApiError('The AI provider is temporarily unavailable', {
        status: 503,
        code: 'AGENT_AI_PROVIDER_FAILED',
      }),
    );

    renderPage();
    await screen.findByText(/11 retrievable/);

    await user.type(screen.getByLabelText('Test question'), 'Refund window?');
    await user.click(screen.getByRole('button', { name: /ask ai/i }));

    expect(
      await screen.findByText('The AI provider is temporarily unavailable'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Test question')).toHaveValue('Refund window?');
  });

  it('limits an agent to the playground and never requests indexing data', async () => {
    useRole('agent');

    renderPage();

    expect(
      await screen.findByText('Workspace administration access required'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Test question')).toBeInTheDocument();
    expect(getStatus).not.toHaveBeenCalled();
    expect(listChunks).not.toHaveBeenCalled();
    expect(getOverview).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Remove indexed passages/ })).toBeNull();
  });

  it('shows an access explanation to a viewer and requests nothing', async () => {
    useRole('viewer');

    renderPage();

    expect(await screen.findByText('AI management access required')).toBeInTheDocument();
    expect(screen.queryByLabelText('Test question')).toBeNull();
    expect(getStatus).not.toHaveBeenCalled();
    expect(listChunks).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
  });
});
