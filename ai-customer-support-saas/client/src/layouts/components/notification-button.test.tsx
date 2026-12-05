import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { notificationService } from '@/features/notifications/notification.service';
import type {
  StaffNotification,
  StaffNotificationList,
} from '@/features/notifications/types';
import { useWorkspaceStore } from '@/features/workspace/workspace.store';
import { HttpApiError } from '@/services/http-client.service';
import { makeWorkspace, resetAuthStores } from '@/test/fixtures';
import { NotificationButton } from './notification-button';

const UNREAD_TICKET: StaffNotification = {
  id: 'n1',
  workspaceId: 'ws-1',
  type: 'ticket.assigned',
  title: 'You were assigned TKT-000123',
  body: 'Invoice copy request',
  entityType: 'ticket',
  entityId: 'ticket-1',
  readAt: null,
  createdAt: '2026-03-02T10:00:00.000Z',
};

const READ_CONVERSATION: StaffNotification = {
  id: 'n2',
  workspaceId: 'ws-1',
  type: 'conversation.public_message',
  title: 'New reply on TKT-000122',
  body: 'Customer asked for an update',
  entityType: 'conversation',
  entityId: 'conversation-1',
  readAt: '2026-03-01T09:00:00.000Z',
  createdAt: '2026-03-01T08:00:00.000Z',
};

function listOf(items: readonly StaffNotification[]): StaffNotificationList {
  return { items, page: 1, limit: 10, total: items.length, hasMore: false };
}

function renderButton(): void {
  render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <Routes>
        <Route path="/dashboard" element={<NotificationButton />} />
        <Route path="/tickets/:ticketId" element={<p>Ticket detail page</p>} />
        <Route path="/inbox" element={<p>Inbox page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('NotificationButton', () => {
  beforeEach(() => {
    resetAuthStores();
    useWorkspaceStore.setState({
      status: 'ready',
      items: [makeWorkspace('ws-1', 'Acme')],
      activeWorkspaceId: 'ws-1',
    });
    vi.spyOn(notificationService, 'getUnreadCount').mockResolvedValue({ unreadCount: 2 });
    vi.spyOn(notificationService, 'list').mockResolvedValue(listOf([UNREAD_TICKET, READ_CONVERSATION]));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the real unread count from the server', async () => {
    renderButton();

    const trigger = await screen.findByRole('button', { name: 'Notifications: 2 unread' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('loads the inbox when opened and marks unread vs read entries', async () => {
    const list = vi.spyOn(notificationService, 'list');
    renderButton();

    await userEvent.click(await screen.findByRole('button', { name: 'Notifications: 2 unread' }));

    expect(await screen.findByText('You were assigned TKT-000123')).toBeInTheDocument();
    expect(screen.getByText('New reply on TKT-000122')).toBeInTheDocument();
    expect(screen.getByText(/Unread$/)).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Notifications' })).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith(
      'ws-1',
      { limit: 10 },
      expect.objectContaining({ signal: expect.anything() as AbortSignal }),
    );
  });

  it('marks one notification as read through the API', async () => {
    const markRead = vi.spyOn(notificationService, 'markRead').mockResolvedValue({
      notification: { ...UNREAD_TICKET, readAt: '2026-03-02T11:00:00.000Z' },
    });

    renderButton();
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications: 2 unread' }));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Mark You were assigned TKT-000123 as read' }),
    );

    await waitFor(() => {
      expect(markRead).toHaveBeenCalledWith('ws-1', 'n1');
    });
    expect(await screen.findByText('1 unread')).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'Notifications: 1 unread' }),
    ).toBeInTheDocument();
  });

  it('marks everything read and clears the badge', async () => {
    const markAllRead = vi.spyOn(notificationService, 'markAllRead').mockResolvedValue({
      markedRead: 2,
    });

    renderButton();
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications: 2 unread' }));
    await userEvent.click(await screen.findByRole('button', { name: /Mark all read/i }));

    await waitFor(() => {
      expect(markAllRead).toHaveBeenCalledWith('ws-1');
    });
    expect(await screen.findByRole('button', { name: 'Notifications: none unread' })).toBeInTheDocument();
  });

  it('navigates to the ticket the notification points at', async () => {
    vi.spyOn(notificationService, 'markRead').mockResolvedValue({
      notification: { ...UNREAD_TICKET, readAt: '2026-03-02T11:00:00.000Z' },
    });

    renderButton();
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications: 2 unread' }));
    await userEvent.click(await screen.findByText('You were assigned TKT-000123'));

    expect(await screen.findByText('Ticket detail page')).toBeInTheDocument();
  });

  it('shows an honest empty state when nothing is pending', async () => {
    vi.spyOn(notificationService, 'getUnreadCount').mockResolvedValue({ unreadCount: 0 });
    vi.spyOn(notificationService, 'list').mockResolvedValue(listOf([]));

    renderButton();
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications: none unread' }));

    expect(await screen.findByText('No notifications yet')).toBeInTheDocument();
  });

  it('surfaces a load failure with a retry', async () => {
    const list = vi.spyOn(notificationService, 'list').mockRejectedValue(
      new HttpApiError('Notifications are unavailable right now.', {
        status: 500,
        code: 'INTERNAL_ERROR',
      }),
    );

    renderButton();
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications: 2 unread' }));

    expect(await screen.findByText('Notifications unavailable')).toBeInTheDocument();
    list.mockResolvedValue(listOf([UNREAD_TICKET]));
    await userEvent.click(screen.getByRole('button', { name: /Try again/i }));
    expect(await screen.findByText('You were assigned TKT-000123')).toBeInTheDocument();
  });
});
