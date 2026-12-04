import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { customerAuthService } from '@/features/customer-portal/customer-auth.service';
import { useCustomerSessionStore } from '@/features/customer-portal/customer-session.store';
import { setCustomerAccessToken } from '@/services/customer-http-client.service';
import { HttpApiError } from '@/services/http-client.service';
import { CustomerLoginPage } from './customer-login.page';

const WORKSPACE = { name: 'Acme Support', slug: 'acme' };

const CUSTOMER = {
  id: 'customer-1',
  name: 'Ivan Petrov',
  email: 'ivan@example.com',
  phone: null,
  status: 'active' as const,
  emailVerified: false,
  lastLoginAt: '2026-03-01T10:00:00.000Z',
  createdAt: '2026-02-01T10:00:00.000Z',
};

const AUTH_PAYLOAD = {
  customer: CUSTOMER,
  workspace: WORKSPACE,
  tokens: { accessToken: 'customer-access-token', expiresIn: 900, refreshInCookie: true as const },
};

function renderPage(): void {
  render(
    <MemoryRouter initialEntries={['/customer/acme/login']}>
      <Routes>
        <Route path="/customer/:workspaceSlug/login" element={<CustomerLoginPage />} />
        <Route path="/customer/:workspaceSlug/dashboard" element={<p>Customer dashboard</p>} />
        <Route path="/customer/:workspaceSlug/register" element={<p>Register page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

function resetStore(): void {
  useCustomerSessionStore.setState({
    status: 'idle',
    customer: null,
    workspace: null,
    slug: '',
    error: null,
  });
  setCustomerAccessToken(null);
}

describe('CustomerLoginPage', () => {
  beforeEach(() => {
    resetStore();
    vi.spyOn(customerAuthService, 'getPortalInfo').mockResolvedValue({ workspace: WORKSPACE });
    vi.spyOn(customerAuthService, 'me').mockRejectedValue(
      new HttpApiError('Authentication required', { status: 401, code: 'UNAUTHORIZED' }),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the portal-specific sign-in form with the workspace name', async () => {
    renderPage();

    expect(await screen.findByLabelText(/Email/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Password/)).toBeInTheDocument();
    expect(screen.getByText(/View your support requests with Acme Support/)).toBeInTheDocument();
    expect(screen.queryByText('Customer dashboard')).not.toBeInTheDocument();
  });

  it('validates the form before calling the API', async () => {
    const login = vi.spyOn(customerAuthService, 'login');
    renderPage();

    await userEvent.click(await screen.findByRole('button', { name: /^sign in$/i }));

    expect(await screen.findByText('Enter your email address.')).toBeInTheDocument();
    expect(screen.getByText('Enter your password.')).toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();
  });

  it('renders one generic message for rejected credentials', async () => {
    vi.spyOn(customerAuthService, 'login').mockRejectedValue(
      new HttpApiError('Invalid credentials', { status: 401, code: 'INVALID_CREDENTIALS' }),
    );
    renderPage();

    await userEvent.type(await screen.findByLabelText(/Email/), 'ivan@example.com');
    await userEvent.type(screen.getByLabelText(/Password/), 'wrong-password');
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    expect(await screen.findByText('Email or password is incorrect.')).toBeInTheDocument();
    expect(useCustomerSessionStore.getState().status).not.toBe('authenticated');
  });

  it('starts the customer session and opens the dashboard on success', async () => {
    vi.spyOn(customerAuthService, 'login').mockResolvedValue(AUTH_PAYLOAD);
    renderPage();

    await userEvent.type(await screen.findByLabelText(/Email/), 'ivan@example.com');
    await userEvent.type(screen.getByLabelText(/Password/), 'Portal-pass-9');
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    expect(await screen.findByText('Customer dashboard')).toBeInTheDocument();
    const state = useCustomerSessionStore.getState();
    expect(state.status).toBe('authenticated');
    expect(state.slug).toBe('acme');
    expect(state.customer?.email).toBe('ivan@example.com');
  });

  it('offers password recovery from the sign-in form', async () => {
    renderPage();

    const link = await screen.findByRole('link', { name: /Forgot password\?/i });
    expect(link).toHaveAttribute('href', '/customer/acme/forgot-password');
  });

  it('shows the verification-required state, refuses the session and offers a resend', async () => {
    vi.spyOn(customerAuthService, 'login').mockRejectedValue(
      new HttpApiError('Verify your email address before signing in.', {
        status: 403,
        code: 'EMAIL_VERIFICATION_REQUIRED',
      }),
    );
    renderPage();

    await userEvent.type(await screen.findByLabelText(/Email/), 'ivan@example.com');
    await userEvent.type(screen.getByLabelText(/Password/), 'Portal-pass-9');
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    expect(await screen.findByText('Verify your email before signing in')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Resend verification link/i })).toBeInTheDocument();
    expect(useCustomerSessionStore.getState().status).not.toBe('authenticated');
    expect(screen.queryByText('Customer dashboard')).not.toBeInTheDocument();
  });

  it('does not treat a verification-required response as bad credentials', async () => {
    vi.spyOn(customerAuthService, 'login').mockRejectedValue(
      new HttpApiError('Verify your email address before signing in.', {
        status: 403,
        code: 'EMAIL_VERIFICATION_REQUIRED',
      }),
    );
    renderPage();

    await userEvent.type(await screen.findByLabelText(/Email/), 'ivan@example.com');
    await userEvent.type(screen.getByLabelText(/Password/), 'Portal-pass-9');
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    await screen.findByText('Verify your email before signing in');
    expect(screen.queryByText('Email or password is incorrect.')).not.toBeInTheDocument();
  });

  it('explains an unknown portal instead of showing a form that cannot work', async () => {
    vi.spyOn(customerAuthService, 'getPortalInfo').mockRejectedValue(
      new HttpApiError('Portal not found', { status: 404, code: 'NOT_FOUND' }),
    );

    renderPage();

    expect(await screen.findByText('Portal not found')).toBeInTheDocument();
    expect(screen.getByText('Check the link')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Password/)).not.toBeInTheDocument();
  });
});
