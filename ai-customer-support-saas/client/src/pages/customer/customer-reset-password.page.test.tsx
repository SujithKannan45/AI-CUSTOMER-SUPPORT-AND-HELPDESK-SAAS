import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { customerAuthService } from '@/features/customer-portal/customer-auth.service';
import { HttpApiError } from '@/services/http-client.service';
import { CustomerResetPasswordPage } from './customer-reset-password.page';

const TOKEN = 'b'.repeat(64);

function renderPage(entry: string): void {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/customer/:workspaceSlug/reset-password" element={<CustomerResetPasswordPage />} />
        <Route path="/customer/:workspaceSlug/login" element={<p>Customer sign-in page</p>} />
        <Route path="/customer/:workspaceSlug/forgot-password" element={<p>Forgot password page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('CustomerResetPasswordPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('refuses to render the form without a well-formed token', () => {
    renderPage('/customer/acme/reset-password');

    expect(screen.getByRole('heading', { name: 'Reset link unavailable' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/^New password/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Request a new link/i })).toBeInTheDocument();
  });

  it('requires the confirmation to match before calling the API', async () => {
    const resetPassword = vi.spyOn(customerAuthService, 'resetPassword');
    renderPage(`/customer/acme/reset-password?token=${TOKEN}`);

    await userEvent.type(screen.getByLabelText(/^New password/), 'PortalPass123');
    await userEvent.type(screen.getByLabelText(/Confirm new password/), 'Different123');
    await userEvent.click(screen.getByRole('button', { name: /Reset password/i }));

    expect(await screen.findByText('Passwords do not match.')).toBeInTheDocument();
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it('enforces the shared password policy', async () => {
    const resetPassword = vi.spyOn(customerAuthService, 'resetPassword');
    renderPage(`/customer/acme/reset-password?token=${TOKEN}`);

    await userEvent.type(screen.getByLabelText(/^New password/), 'short');
    await userEvent.type(screen.getByLabelText(/Confirm new password/), 'short');
    await userEvent.click(screen.getByRole('button', { name: /Reset password/i }));

    expect(await screen.findByText('Use at least 8 characters.')).toBeInTheDocument();
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it('resets the password, then returns to sign-in with a notice', async () => {
    const resetPassword = vi
      .spyOn(customerAuthService, 'resetPassword')
      .mockResolvedValue({ reset: true });
    renderPage(`/customer/acme/reset-password?token=${TOKEN}`);

    await userEvent.type(screen.getByLabelText(/^New password/), 'PortalPass123');
    await userEvent.type(screen.getByLabelText(/Confirm new password/), 'PortalPass123');
    await userEvent.click(screen.getByRole('button', { name: /Reset password/i }));

    expect(await screen.findByText('Customer sign-in page')).toBeInTheDocument();
    expect(resetPassword).toHaveBeenCalledWith('acme', TOKEN, 'PortalPass123');
  });

  it('replaces the form with the invalid-link state when the server rejects the token', async () => {
    vi.spyOn(customerAuthService, 'resetPassword').mockRejectedValue(
      new HttpApiError('This password reset link is invalid or has expired. Request a new one.', {
        status: 400,
        code: 'INVALID_RESET_TOKEN',
      }),
    );
    renderPage(`/customer/acme/reset-password?token=${TOKEN}`);

    await userEvent.type(screen.getByLabelText(/^New password/), 'PortalPass123');
    await userEvent.type(screen.getByLabelText(/Confirm new password/), 'PortalPass123');
    await userEvent.click(screen.getByRole('button', { name: /Reset password/i }));

    expect(await screen.findByRole('heading', { name: 'Reset link unavailable' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/^New password/)).not.toBeInTheDocument();
  });
});
