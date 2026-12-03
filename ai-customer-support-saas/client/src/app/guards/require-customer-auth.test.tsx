import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { customerAuthService } from '@/features/customer-portal/customer-auth.service';
import { useCustomerSessionStore } from '@/features/customer-portal/customer-session.store';
import { setCustomerAccessToken } from '@/services/customer-http-client.service';
import { HttpApiError } from '@/services/http-client.service';
import { RequireCustomerAuth } from './require-customer-auth';

const WORKSPACE = { name: 'Acme Support', slug: 'acme' };
const CUSTOMER = {
  id: 'customer-1',
  name: 'Ivan Petrov',
  email: 'ivan@example.com',
  phone: null,
  status: 'active' as const,
  emailVerified: false,
  lastLoginAt: null,
  createdAt: '2026-02-01T10:00:00.000Z',
};

function renderGuard(): void {
  render(
    <MemoryRouter initialEntries={['/customer/acme/dashboard']}>
      <Routes>
        <Route
          path="/customer/:workspaceSlug/dashboard"
          element={
            <RequireCustomerAuth>
              <p>Protected customer content</p>
            </RequireCustomerAuth>
          }
        />
        <Route path="/customer/:workspaceSlug/login" element={<p>Customer login page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('RequireCustomerAuth', () => {
  beforeEach(() => {
    useCustomerSessionStore.setState({
      status: 'idle',
      customer: null,
      workspace: null,
      slug: '',
      error: null,
    });
    setCustomerAccessToken(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the portal for an authenticated customer', async () => {
    vi.spyOn(customerAuthService, 'me').mockResolvedValue({ customer: CUSTOMER, workspace: WORKSPACE });

    renderGuard();

    expect(await screen.findByText('Protected customer content')).toBeInTheDocument();
    expect(useCustomerSessionStore.getState().status).toBe('authenticated');
  });

  it('redirects an anonymous visitor to the same portal login', async () => {
    vi.spyOn(customerAuthService, 'me').mockRejectedValue(
      new HttpApiError('Authentication required', { status: 401, code: 'UNAUTHORIZED' }),
    );

    renderGuard();

    expect(await screen.findByText('Customer login page')).toBeInTheDocument();
    expect(screen.queryByText('Protected customer content')).not.toBeInTheDocument();
    expect(useCustomerSessionStore.getState().status).toBe('anonymous');
  });

  it('shows a retryable error instead of a false logout when the API is down', async () => {
    vi.spyOn(customerAuthService, 'me').mockRejectedValue(
      new HttpApiError('Network unreachable', { status: 0, code: 'NETWORK_ERROR' }),
    );

    renderGuard();

    expect(await screen.findByText('Cannot reach the support portal')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Try again/i })).toBeInTheDocument();
    expect(screen.queryByText('Customer login page')).not.toBeInTheDocument();
  });
});
