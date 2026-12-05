import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { customerNotificationService } from '@/features/customer-portal/customer-notification.service';
import { useCustomerNotificationStore } from '@/features/customer-portal/customer-notification.store';
import type {
  CustomerNotification,
  CustomerNotificationListPayload,
  CustomerNotificationPreferences,
} from '@/features/customer-portal/types';
import { HttpApiError } from '@/services/http-client.service';
import { CustomerNotificationsPage } from './customer-notifications.page';

const UNREAD: CustomerNotification = {
  id: 'notification-1',
  type: 'customer.public_reply',
  title: 'New reply on TKT-000123: Invoice copy',
  body: 'Bob Agent: We have resent the invoice to your address.',
  entityType: 'ticket',
  entityId: 'ticket-1',
  readAt: null,
  createdAt: '2026-03-02T10:00:00.000Z',
};

const READ: CustomerNotification = {
  id: 'notification-2',
  type: 'customer.public_reply',
  title: 'New reply on TKT-000122: Refund status',
  body: 'Amy Admin: Your refund is on its way.',
  entityType: 'ticket',
  entityId: 'ticket-2',
  readAt: '2026-03-01T09:00:00.000Z',
  createdAt: '2026-03-01T08:00:00.000Z',
};

const DEFAULT_PREFERENCES: CustomerNotificationPreferences = {
  inAppEnabled: true,
  emailEnabled: true,
};

function listOf(
  items: readonly CustomerNotification[],
  overrides: Partial<CustomerNotificationListPayload> = {},
): CustomerNotificationListPayload {
  return {
    items,
    page: 1,
    limit: 10,
    total: items.length,
    hasMore: false,
    unreadCount: items.filter((item) => item.readAt === null).length,
    ...overrides,
  };
}

function renderPage(): void {
  render(
    <MemoryRouter initialEntries={['/customer/acme/notifications']}>
      <Routes>
        <Route path="/customer/:workspaceSlug/notifications" element={<CustomerNotificationsPage />} />
        <Route path="/customer/:workspaceSlug/tickets/:ticketId" element={<p>Ticket detail page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('CustomerNotificationsPage', () => {
  beforeEach(() => {
    useCustomerNotificationStore.setState({ unreadCount: null, slug: '' });
    vi.spyOn(customerNotificationService, 'list').mockResolvedValue(listOf([UNREAD, READ]));
    vi.spyOn(customerNotificationService, 'getPreferences').mockResolvedValue({
      preferences: DEFAULT_PREFERENCES,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the customer notifications with unread state and a ticket link', async () => {
    renderPage();

    expect(await screen.findByText('New reply on TKT-000123: Invoice copy')).toBeInTheDocument();
    expect(screen.getByText('New reply on TKT-000122: Refund status')).toBeInTheDocument();
    expect(screen.getByText('1 unread notification.')).toBeInTheDocument();
    expect(screen.getByText(/Unread$/)).toBeInTheDocument();
    expect(screen.getByText(/Read$/)).toBeInTheDocument();

    const links = screen.getAllByRole('link', { name: 'View request' });
    expect(links[0]).toHaveAttribute('href', '/customer/acme/tickets/ticket-1');
    expect(links[1]).toHaveAttribute('href', '/customer/acme/tickets/ticket-2');
  });

  it('shows an empty state when the customer has no notifications', async () => {
    vi.spyOn(customerNotificationService, 'list').mockResolvedValue(listOf([]));

    renderPage();

    expect(await screen.findByText('No notifications yet')).toBeInTheDocument();
    expect(screen.getByText('You have no unread notifications.')).toBeInTheDocument();
  });

  it('shows an error state and recovers on retry', async () => {
    const list = vi.spyOn(customerNotificationService, 'list').mockRejectedValue(
      new HttpApiError('Your notifications could not be loaded.', {
        status: 500,
        code: 'INTERNAL_ERROR',
      }),
    );

    renderPage();

    expect(await screen.findByText('Notifications could not be loaded')).toBeInTheDocument();
    list.mockResolvedValue(listOf([UNREAD]));
    await userEvent.click(screen.getByRole('button', { name: /Try again/i }));

    expect(await screen.findByText('New reply on TKT-000123: Invoice copy')).toBeInTheDocument();
  });

  it('marks a single notification as read', async () => {
    const markRead = vi.spyOn(customerNotificationService, 'markRead').mockResolvedValue({
      notification: { ...UNREAD, readAt: '2026-03-02T11:00:00.000Z' },
    });

    renderPage();
    await screen.findByText('New reply on TKT-000123: Invoice copy');
    await userEvent.click(screen.getByRole('button', { name: 'Mark as read' }));

    await waitFor(() => {
      expect(markRead).toHaveBeenCalledWith('acme', 'notification-1');
    });
    expect(await screen.findByText('You have no unread notifications.')).toBeInTheDocument();
    expect(markRead).toHaveBeenCalledTimes(1);
  });

  it('marks all notifications as read', async () => {
    const markAllRead = vi.spyOn(customerNotificationService, 'markAllRead').mockResolvedValue({
      markedRead: 1,
    });

    renderPage();
    await screen.findByText('New reply on TKT-000123: Invoice copy');
    await userEvent.click(screen.getByRole('button', { name: /Mark all read/i }));

    await waitFor(() => {
      expect(markAllRead).toHaveBeenCalledWith('acme');
    });
    expect(await screen.findByText('You have no unread notifications.')).toBeInTheDocument();
    expect(useCustomerNotificationStore.getState().unreadCount).toBe(0);
  });

  it('updates the email preference and reports the saved state', async () => {
    const updatePreferences = vi
      .spyOn(customerNotificationService, 'updatePreferences')
      .mockResolvedValue({ preferences: { inAppEnabled: true, emailEnabled: false } });

    renderPage();
    const emailSwitch = await screen.findByRole('switch', { name: 'Email notifications' });
    expect(emailSwitch).toHaveAttribute('aria-checked', 'true');

    await userEvent.click(emailSwitch);

    await waitFor(() => {
      expect(updatePreferences).toHaveBeenCalledWith('acme', { emailEnabled: false });
    });
    expect(await screen.findByText('Preferences saved.')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: 'Email notifications' })).toHaveAttribute(
        'aria-checked',
        'false',
      );
    });
  });

  it('keeps the security-email exemption visible and reports preference failures', async () => {
    vi.spyOn(customerNotificationService, 'updatePreferences').mockRejectedValue(
      new HttpApiError('Preference update failed', { status: 500, code: 'INTERNAL_ERROR' }),
    );

    renderPage();
    expect(await screen.findByText(/are always sent and are not controlled by these switches/i)).toBeInTheDocument();

    await userEvent.click(await screen.findByRole('switch', { name: 'In-app notifications' }));

    expect(
      await screen.findByText('Your preferences could not be saved. Please try again.'),
    ).toBeInTheDocument();
  });

  it('shows the preference load failure instead of a fake toggle state', async () => {
    vi.spyOn(customerNotificationService, 'getPreferences').mockRejectedValue(
      new HttpApiError('Preferences unavailable', { status: 500, code: 'INTERNAL_ERROR' }),
    );

    renderPage();

    expect(await screen.findByText('Preferences unavailable')).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Email notifications' })).not.toBeInTheDocument();
  });
});
