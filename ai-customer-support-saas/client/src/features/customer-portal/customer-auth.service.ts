import {
  customerApiRequest,
  customerHttpClient,
  setCustomerPortalSlug,
} from '@/services/customer-http-client.service';
import type {
  CustomerAuthPayload,
  CustomerLoginInput,
  CustomerProfilePayload,
  CustomerRegisterInput,
  CustomerRegistrationPayload,
  CustomerRequestAck,
  PortalInfoPayload,
  PortalWorkspace,
} from './types';

/**
 * Customer-portal endpoints (backend: `server/src/modules/customer-portal`).
 *
 * Every path is workspace-scoped by the portal SLUG — the server resolves the
 * tenant from it and then requires the authenticated customer to belong to
 * that tenant. Slugs are always encoded, never interpolated raw.
 */
function portalPath(slug: string, suffix = ''): string {
  return `/api/v1/customer-portal/${encodeURIComponent(slug)}${suffix}`;
}

export const customerAuthService = {
  /** GET /customer-portal/:slug — public workspace display identity. */
  getPortalInfo(slug: string, signal?: AbortSignal): Promise<PortalInfoPayload> {
    return customerHttpClient.get<PortalInfoPayload>(portalPath(slug), {
      ...(signal !== undefined ? { signal } : {}),
    });
  },

  /**
   * POST …/auth/register — creates/claims an UNVERIFIED account and sends the
   * verification link. Deliberately returns no tokens: no session exists until
   * the emailed link is consumed.
   */
  register(slug: string, input: CustomerRegisterInput): Promise<CustomerRegistrationPayload> {
    setCustomerPortalSlug(slug);
    return customerHttpClient.post<CustomerRegistrationPayload>(
      portalPath(slug, '/auth/register'),
      input,
      { skipAuthRefresh: true },
    );
  },

  /** POST …/auth/verify-email — consumes the one-time link token. */
  verifyEmail(slug: string, token: string): Promise<CustomerProfilePayload> {
    setCustomerPortalSlug(slug);
    return customerHttpClient.post<CustomerProfilePayload>(
      portalPath(slug, '/auth/verify-email'),
      { token },
      { skipAuthRefresh: true },
    );
  },

  /** POST …/auth/resend-verification — generic, rate-limited acknowledgement. */
  resendVerification(slug: string, email: string): Promise<CustomerRequestAck> {
    setCustomerPortalSlug(slug);
    return customerHttpClient.post<CustomerRequestAck>(
      portalPath(slug, '/auth/resend-verification'),
      { email },
      { skipAuthRefresh: true },
    );
  },

  /** POST …/auth/forgot-password — generic, rate-limited acknowledgement. */
  forgotPassword(slug: string, email: string): Promise<CustomerRequestAck> {
    setCustomerPortalSlug(slug);
    return customerHttpClient.post<CustomerRequestAck>(
      portalPath(slug, '/auth/forgot-password'),
      { email },
      { skipAuthRefresh: true },
    );
  },

  /** POST …/auth/reset-password — consumes the link and revokes every session. */
  resetPassword(slug: string, token: string, password: string): Promise<{ reset: boolean }> {
    setCustomerPortalSlug(slug);
    return customerHttpClient.post<{ reset: boolean }>(
      portalPath(slug, '/auth/reset-password'),
      { token, password },
      { skipAuthRefresh: true },
    );
  },

  /** POST …/auth/login — credentials → profile + access token (cookie set). */
  login(slug: string, input: CustomerLoginInput): Promise<CustomerAuthPayload> {
    setCustomerPortalSlug(slug);
    return customerHttpClient.post<CustomerAuthPayload>(portalPath(slug, '/auth/login'), input, {
      skipAuthRefresh: true,
    });
  },

  /**
   * GET …/auth/me — session probe. With no access token the shared client
   * refreshes from the HttpOnly cookie once, so this doubles as bootstrap.
   */
  async me(slug: string): Promise<CustomerProfilePayload> {
    setCustomerPortalSlug(slug);
    return customerApiRequest<CustomerProfilePayload>(portalPath(slug, '/auth/me'));
  },

  /** POST …/auth/logout — revokes the session server-side and clears the cookie. */
  async logout(slug: string): Promise<void> {
    setCustomerPortalSlug(slug);
    await customerHttpClient.post<{ loggedOut: boolean }>(portalPath(slug, '/auth/logout'), undefined, {
      skipAuthRefresh: true,
    });
  },

  /** PATCH …/auth/profile — name and phone only (email is the identity anchor). */
  updateProfile(
    slug: string,
    input: { name?: string; phone?: string | null },
  ): Promise<CustomerProfilePayload> {
    return customerHttpClient.patch<CustomerProfilePayload>(portalPath(slug, '/auth/profile'), input);
  },
};

/** Narrowing helper for untrusted query/state values. */
export function isPortalWorkspace(value: unknown): value is PortalWorkspace {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { name?: unknown; slug?: unknown };
  return typeof candidate.name === 'string' && typeof candidate.slug === 'string';
}
