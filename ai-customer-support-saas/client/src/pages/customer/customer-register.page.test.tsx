import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { customerAuthService } from '@/features/customer-portal/customer-auth.service';
import { useCustomerSessionStore } from '@/features/customer-portal/customer-session.store';
import { setCustomerAccessToken } from '@/services/customer-http-client.service';
import { HttpApiError } from '@/services/http-client.service';
import { CustomerRegisterPage } from './customer-register.page';

const WORKSPACE = { name: 'Acme Support', slug: 'acme' };

const REGISTERED = {
  customer: {
    id: 'customer-1',
    name: 'Ivan Petrov',
    email: 'ivan@example.com',
    phone: null,
    status: 'active' as const,
    emailVerified: false,
    lastLoginAt: null,
    createdAt: '2026-02-01T10:00:00.000Z',
  },
  workspace: WORKSPACE,
  emailVerificationRequired: true as const,
  verificationEmailAccepted: true,
};

function renderPage(): void {
  render(
    <MemoryRouter initialEntries={['/customer/acme/register']}>
      <Routes>
        <Route path="/customer/:workspaceSlug/register" element={<CustomerRegisterPage />} />
        <Route path="/customer/:workspaceSlug/login" element={<p>Customer sign-in page</p>} />
        <Route path="/customer/:workspaceSlug/dashboard" element={<p>Customer dashboard</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

async function fillAndSubmit(): Promise<void> {
  await userEvent.type(await screen.findByLabelText(/Your name/), 'Ivan Petrov');
  await userEvent.type(screen.getByLabelText(/Email/), 'ivan@example.com');
  await userEvent.type(screen.getByLabelText(/Password/), 'PortalPass123');
  await userEvent.click(screen.getByRole('button', { name: /Create account/i }));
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

describe('CustomerRegisterPage', () => {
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

  it('shows a verification-required screen and does NOT start a session', async () => {
    vi.spyOn(customerAuthService, 'register').mockResolvedValue(REGISTERED);

    renderPage();
    await fillAndSubmit();

    expect(await screen.findByText('Check your email')).toBeInTheDocument();
    expect(screen.getByText(/We sent a verification link to ivan@example.com/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Resend verification link/i })).toBeInTheDocument();
    expect(useCustomerSessionStore.getState().status).not.toBe('authenticated');
    expect(screen.queryByText('Customer dashboard')).not.toBeInTheDocument();
  });

  it('states honestly when the verification email could not be sent', async () => {
    vi.spyOn(customerAuthService, 'register').mockResolvedValue({
      ...REGISTERED,
      verificationEmailAccepted: false,
    });

    renderPage();
    await fillAndSubmit();

    expect(await screen.findByText('Verification email not sent')).toBeInTheDocument();
    expect(screen.getByText(/could not be sent/i)).toBeInTheDocument();
  });

  it('requests a new link once and shows the generic acknowledgement', async () => {
    vi.spyOn(customerAuthService, 'register').mockResolvedValue(REGISTERED);
    const resend = vi.spyOn(customerAuthService, 'resendVerification').mockResolvedValue({
      requested: true,
      message: 'If an unverified account exists for this email, a new verification link will be sent.',
    });

    renderPage();
    await fillAndSubmit();
    await userEvent.click(await screen.findByRole('button', { name: /Resend verification link/i }));

    expect(
      await screen.findByText(
        'If an unverified account exists for this email, a new verification link will be sent.',
      ),
    ).toBeInTheDocument();
    expect(resend).toHaveBeenCalledWith('acme', 'ivan@example.com');
    expect(screen.getByRole('button', { name: /New link requested/i })).toBeDisabled();
  });
});
