import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '@/app/providers/toast.provider';
import { customerTicketService } from '@/features/customer-portal/customer-ticket.service';
import type { CustomerMessage, CustomerTicketDetail } from '@/features/customer-portal/types';
import { HttpApiError } from '@/services/http-client.service';
import { CustomerTicketDetailPage } from './customer-ticket-detail.page';

const TICKET: CustomerTicketDetail = {
  id: 'ticket-1',
  number: 'TCK-1042',
  subject: 'Invoice copy',
  status: 'OPEN',
  description: 'Please resend the January invoice.',
  createdAt: '2026-03-01T09:00:00.000Z',
  updatedAt: '2026-03-02T09:00:00.000Z',
  resolvedAt: null,
  closedAt: null,
};

const CUSTOMER_MESSAGE: CustomerMessage = {
  id: 'message-1',
  body: 'We are looking into it.',
  senderType: 'AGENT',
  authorName: 'Abe Agent',
  createdAt: '2026-03-02T09:00:00.000Z',
};

function renderPage(): void {
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={['/customer/acme/tickets/ticket-1']}>
        <Routes>
          <Route path="/customer/:workspaceSlug/tickets/:ticketId" element={<CustomerTicketDetailPage />} />
          <Route path="/customer/:workspaceSlug/tickets" element={<p>All requests page</p>} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  );
}

function messagesPage(items: readonly CustomerMessage[], hasMore = false) {
  return { items, page: 1, limit: 50, total: items.length, hasMore };
}

describe('CustomerTicketDetailPage', () => {
  beforeEach(() => {
    vi.spyOn(customerTicketService, 'get').mockResolvedValue(TICKET);
    vi.spyOn(customerTicketService, 'listMessages').mockResolvedValue(messagesPage([CUSTOMER_MESSAGE]));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the request and its customer-visible messages', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Invoice copy' })).toBeInTheDocument();
    expect(screen.getAllByText('TCK-1042').length).toBeGreaterThan(0);
    expect(screen.getByText('Please resend the January invoice.')).toBeInTheDocument();
    expect(await screen.findByText('We are looking into it.')).toBeInTheDocument();
    expect(screen.getByText('Abe Agent')).toBeInTheDocument();
  });

  it('sends a reply and shows it in the thread', async () => {
    const sendMessage = vi.spyOn(customerTicketService, 'sendMessage').mockResolvedValue({
      id: 'message-2',
      body: 'Thanks for the update.',
      senderType: 'CUSTOMER',
      authorName: 'Ivan Petrov',
      createdAt: '2026-03-02T10:00:00.000Z',
    });

    renderPage();

    await screen.findByText('We are looking into it.');
    await userEvent.type(screen.getByLabelText('Reply to the support team'), 'Thanks for the update.');
    await userEvent.click(screen.getByRole('button', { name: /Send reply/i }));

    expect(await screen.findByText('Thanks for the update.')).toBeInTheDocument();
    expect(sendMessage).toHaveBeenCalledWith('acme', 'ticket-1', 'Thanks for the update.');
    expect(screen.getByText(/Visible to you and the support team/)).toBeInTheDocument();
  });

  it('does not send an empty reply', async () => {
    const sendMessage = vi.spyOn(customerTicketService, 'sendMessage');
    renderPage();

    await screen.findByText('We are looking into it.');
    await userEvent.click(screen.getByRole('button', { name: /Send reply/i }));

    expect(await screen.findByText('Write a message before sending.')).toBeInTheDocument();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('shows the same unavailable state for a foreign or archived request', async () => {
    vi.spyOn(customerTicketService, 'get').mockRejectedValue(
      new HttpApiError('Ticket not found', { status: 404, code: 'NOT_FOUND' }),
    );

    renderPage();

    expect(await screen.findByText('Request not available')).toBeInTheDocument();
    expect(screen.queryByText('Please resend the January invoice.')).not.toBeInTheDocument();
  });

  it('reports a failed reply without losing the draft', async () => {
    vi.spyOn(customerTicketService, 'sendMessage').mockRejectedValue(
      new HttpApiError('Ticket not found', { status: 404, code: 'NOT_FOUND' }),
    );

    renderPage();

    await screen.findByText('We are looking into it.');
    await userEvent.type(screen.getByLabelText('Reply to the support team'), 'Any news?');
    await userEvent.click(screen.getByRole('button', { name: /Send reply/i }));

    expect(await screen.findByText('This request is no longer available.')).toBeInTheDocument();
    expect(screen.getByLabelText('Reply to the support team')).toHaveValue('Any news?');
  });
});
