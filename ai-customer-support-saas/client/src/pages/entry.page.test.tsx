import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { customerAuthService } from '@/features/customer-portal/customer-auth.service';
import { HttpApiError } from '@/services/http-client.service';
import { EntryPage } from './entry.page';

function renderPage(entry: string | { pathname: string; state?: unknown } = '/'): void {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/" element={<EntryPage />} />
        <Route path="/login" element={<p>Staff sign-in page</p>} />
        <Route path="/customer/:workspaceSlug/login" element={<p>Customer login page</p>} />
        <Route path="/customer/:workspaceSlug/register" element={<p>Customer register page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

function portalLookup() {
  return vi.spyOn(customerAuthService, 'getPortalInfo').mockResolvedValue({
    workspace: { name: 'Acme Support', slug: 'acme-support' },
  });
}

describe('EntryPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows both entry points with their copy and actions', () => {
    renderPage();

    expect(screen.getByRole('heading', { name: /I'm a Staff Member/ })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Manage support tickets, conversations, customers, and your support workspace.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Staff Sign In' })).toBeInTheDocument();

    expect(screen.getByRole('heading', { name: /I'm a Customer/ })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Create support requests, track your tickets, and communicate with your support team.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Customer Sign In' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create Customer Account' })).toBeInTheDocument();
  });

  it('opens the existing staff sign-in route', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('link', { name: 'Staff Sign In' }));

    expect(await screen.findByText('Staff sign-in page')).toBeInTheDocument();
  });

  it('asks for the company workspace before customer sign-in', async () => {
    const user = userEvent.setup();
    const lookup = portalLookup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Customer Sign In' }));

    expect(screen.getByLabelText(/Company workspace/)).toBeInTheDocument();
    expect(screen.queryByText('Customer login page')).not.toBeInTheDocument();
    expect(lookup).not.toHaveBeenCalled();
  });

  it('opens the workspace-specific customer sign-in route', async () => {
    const user = userEvent.setup();
    const lookup = portalLookup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Customer Sign In' }));
    await user.type(screen.getByLabelText(/Company workspace/), 'acme-support');
    await user.click(screen.getByRole('button', { name: 'Continue to sign in' }));

    expect(await screen.findByText('Customer login page')).toBeInTheDocument();
    expect(lookup).toHaveBeenCalledWith('acme-support');
  });

  it('opens the workspace-specific registration route', async () => {
    const user = userEvent.setup();
    const lookup = portalLookup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Create Customer Account' }));
    await user.type(screen.getByLabelText(/Company workspace/), 'globex-helpdesk');
    await user.click(screen.getByRole('button', { name: 'Continue to create account' }));

    expect(await screen.findByText('Customer register page')).toBeInTheDocument();
    expect(lookup).toHaveBeenCalledWith('globex-helpdesk');
  });

  it('takes the slug from a pasted company portal link', async () => {
    const user = userEvent.setup();
    const lookup = portalLookup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Customer Sign In' }));
    await user.type(
      screen.getByLabelText(/Company workspace/),
      'https://help.example.com/customer/globex-helpdesk/login',
    );
    await user.click(screen.getByRole('button', { name: 'Continue to sign in' }));

    expect(await screen.findByText('Customer login page')).toBeInTheDocument();
    expect(lookup).toHaveBeenCalledWith('globex-helpdesk');
  });

  it('rejects an empty or malformed workspace without a lookup', async () => {
    const user = userEvent.setup();
    const lookup = portalLookup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Customer Sign In' }));
    await user.click(screen.getByRole('button', { name: 'Continue to sign in' }));
    expect(screen.getByText('Enter your company workspace.')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Company workspace/), 'Acme Support');
    await user.click(screen.getByRole('button', { name: 'Continue to sign in' }));
    expect(screen.getByText(/Use lowercase letters, numbers and single hyphens/)).toBeInTheDocument();

    expect(lookup).not.toHaveBeenCalled();
    expect(screen.queryByText('Customer login page')).not.toBeInTheDocument();
  });

  it('reports an unknown workspace and stays on the entry page', async () => {
    const user = userEvent.setup();
    vi.spyOn(customerAuthService, 'getPortalInfo').mockRejectedValue(
      new HttpApiError('Portal not found', { status: 404, code: 'NOT_FOUND' }),
    );
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Customer Sign In' }));
    await user.type(screen.getByLabelText(/Company workspace/), 'no-such-company');
    await user.click(screen.getByRole('button', { name: 'Continue to sign in' }));

    expect(await screen.findByText(/No active support portal has this address/)).toBeInTheDocument();
    expect(screen.queryByText('Customer login page')).not.toBeInTheDocument();
  });

  it('opens the customer step when the staff sign-in page sends the visitor here', () => {
    renderPage({ pathname: '/', state: { customer: true } });

    expect(screen.getByLabelText(/Company workspace/)).toHaveFocus();
  });

  it('keeps both entry points available on a narrow viewport', () => {
    window.innerWidth = 360;
    renderPage();

    expect(screen.getByRole('link', { name: 'Staff Sign In' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Customer Sign In' })).toBeInTheDocument();
  });
});
