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

  /** POST …/auth/register — creates or claims the account AND starts a session. */
  register(slug: string, input: CustomerRegisterInput): Promise<CustomerAuthPayload> {
    setCustomerPortalSlug(slug);
    return customerHttpClient.post<CustomerAuthPayload>(portalPath(slug, '/auth/register'), input, {
      skipAuthRefresh: true,
    });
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
