import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { customerAuthService } from '@/features/customer-portal/customer-auth.service';
import { HttpApiError } from '@/services/http-client.service';
import { CustomerVerifyEmailPage } from './customer-verify-email.page';

const TOKEN = 'a'.repeat(64);
const WORKSPACE = { name: 'Acme Support', slug: 'acme' };
const PROFILE = {
  customer: {
    id: 'customer-1',
    name: 'Ivan Petrov',
    email: 'ivan@example.com',
    phone: null,
    status: 'active' as const,
    emailVerified: true,
    lastLoginAt: null,
    createdAt: '2026-02-01T10:00:00.000Z',
  },
  workspace: WORKSPACE,
};

function renderPage(entry: string): void {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/customer/:workspaceSlug/verify-email" element={<CustomerVerifyEmailPage />} />
        <Route path="/customer/:workspaceSlug/login" element={<p>Customer sign-in page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('CustomerVerifyEmailPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('submits the token once and confirms the verified account', async () => {
    const verifyEmail = vi.spyOn(customerAuthService, 'verifyEmail').mockResolvedValue(PROFILE);

    renderPage(`/customer/acme/verify-email?token=${TOKEN}`);

    expect(await screen.findByRole('heading', { name: 'Email verified' })).toBeInTheDocument();
    expect(verifyEmail).toHaveBeenCalledTimes(1);
    expect(verifyEmail).toHaveBeenCalledWith('acme', TOKEN);
    expect(screen.getByText('Your email address has been confirmed.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Continue to sign in/i })).toBeInTheDocument();
  });

  it('does not call the API and explains an altered or missing link', async () => {
    const verifyEmail = vi.spyOn(customerAuthService, 'verifyEmail');

    renderPage('/customer/acme/verify-email?token=not-a-token');

    expect(await screen.findByRole('heading', { name: 'Verification link unavailable' })).toBeInTheDocument();
    expect(screen.getByText('Invalid or expired link')).toBeInTheDocument();
    expect(verifyEmail).not.toHaveBeenCalled();
    expect(screen.queryByText('Customer sign-in page')).not.toBeInTheDocument();
  });

  it('reports an API rejection (expired or reused token) without a fake success', async () => {
    vi.spyOn(customerAuthService, 'verifyEmail').mockRejectedValue(
      new HttpApiError('This verification link is invalid or has expired. Request a new one.', {
        status: 400,
        code: 'INVALID_VERIFICATION_TOKEN',
      }),
    );

    renderPage(`/customer/acme/verify-email?token=${TOKEN}`);

    expect(await screen.findByText(/invalid or has expired/i)).toBeInTheDocument();
    expect(screen.queryByText('Email verified')).not.toBeInTheDocument();
  });
});
