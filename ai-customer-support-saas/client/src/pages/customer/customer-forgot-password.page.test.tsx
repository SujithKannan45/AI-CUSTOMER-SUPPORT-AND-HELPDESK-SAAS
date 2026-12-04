import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { customerAuthService } from '@/features/customer-portal/customer-auth.service';
import { HttpApiError } from '@/services/http-client.service';
import { CustomerForgotPasswordPage } from './customer-forgot-password.page';

const GENERIC = 'If an account exists for this email, password reset instructions will be sent.';

function renderPage(): void {
  render(
    <MemoryRouter initialEntries={['/customer/acme/forgot-password']}>
      <Routes>
        <Route path="/customer/:workspaceSlug/forgot-password" element={<CustomerForgotPasswordPage />} />
        <Route path="/customer/:workspaceSlug/login" element={<p>Customer sign-in page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('CustomerForgotPasswordPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validates the email before calling the API', async () => {
    const forgotPassword = vi.spyOn(customerAuthService, 'forgotPassword');
    renderPage();

    await userEvent.click(screen.getByRole('button', { name: /Send reset link/i }));

    expect(await screen.findByText('Enter your email address.')).toBeInTheDocument();
    expect(forgotPassword).not.toHaveBeenCalled();
  });

  it('shows the server’s generic acknowledgement (never account existence)', async () => {
    const forgotPassword = vi
      .spyOn(customerAuthService, 'forgotPassword')
      .mockResolvedValue({ requested: true, message: GENERIC });

    renderPage();
    await userEvent.type(screen.getByLabelText(/Email/), 'unknown@example.com');
    await userEvent.click(screen.getByRole('button', { name: /Send reset link/i }));

    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(screen.getByText(GENERIC)).toBeInTheDocument();
    expect(forgotPassword).toHaveBeenCalledWith('acme', 'unknown@example.com');
  });

  it('reports rate limiting without claiming an email was sent', async () => {
    vi.spyOn(customerAuthService, 'forgotPassword').mockRejectedValue(
      new HttpApiError('Rate limit exceeded', { status: 429, code: 'RATE_LIMITED' }),
    );

    renderPage();
    await userEvent.type(screen.getByLabelText(/Email/), 'ivan@example.com');
    await userEvent.click(screen.getByRole('button', { name: /Send reset link/i }));

    expect(
      await screen.findByText(/Too many requests. Please wait a few minutes/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(GENERIC)).not.toBeInTheDocument();
  });
});
