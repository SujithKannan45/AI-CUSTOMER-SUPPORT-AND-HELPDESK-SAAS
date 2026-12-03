import { create } from 'zustand';
import { HttpApiError } from '@/services/http-client.service';
import {
  clearCustomerAccessToken,
  setCustomerAccessToken,
  setCustomerPortalSlug,
} from '@/services/customer-http-client.service';
import { customerAuthService } from './customer-auth.service';
import type { CustomerProfile, PortalWorkspace } from './types';

export type CustomerSessionStatus = 'idle' | 'loading' | 'authenticated' | 'anonymous' | 'error';

export interface CustomerSignOutResult {
  /** True only when the server confirmed the refresh session was revoked. */
  readonly remoteRevoked: boolean;
}

export interface CustomerSessionState {
  status: CustomerSessionStatus;
  customer: CustomerProfile | null;
  workspace: PortalWorkspace | null;
  /** The portal slug this session belongs to ('' until resolved). */
  slug: string;
  error: string | null;
  /** Resolves the portal session once per slug (cookie → access token → /me). */
  bootstrap: (slug: string) => Promise<void>;
  startSession: (payload: {
    customer: CustomerProfile;
    workspace: PortalWorkspace;
    accessToken: string;
    slug: string;
  }) => void;
  refreshProfile: () => Promise<void>;
  updateProfile: (input: { name?: string; phone?: string | null }) => Promise<void>;
  signOut: () => Promise<CustomerSignOutResult>;
  reset: () => void;
}

/**
 * CUSTOMER portal session store — completely separate from
 * `features/auth/auth.store` (the workspace session). The two stores never
 * read each other's tokens, and signing out of one does not touch the other.
 *
 * The access token is memory-only; a page reload re-establishes the session
 * from the HttpOnly portal cookie, and a 401 there is the normal logged-out
 * path (not an error).
 */
export const useCustomerSessionStore = create<CustomerSessionState>((set, get) => ({
  status: 'idle',
  customer: null,
  workspace: null,
  slug: '',
  error: null,

  bootstrap: async (slug) => {
    const current = get();
    if (current.status === 'loading') return;
    if (current.status === 'authenticated' && current.slug === slug) return;

    setCustomerPortalSlug(slug);
    set({ status: 'loading', error: null, slug, customer: null, workspace: null });

    try {
      const payload = await customerAuthService.me(slug);
      set({
        status: 'authenticated',
        customer: payload.customer,
        workspace: payload.workspace,
        slug,
        error: null,
      });
    } catch (error) {
      if (error instanceof HttpApiError && error.isAuthError) {
        clearCustomerAccessToken();
        set({ status: 'anonymous', customer: null, workspace: null, slug, error: null });
        return;
      }
      set({
        status: 'error',
        customer: null,
        workspace: null,
        slug,
        error:
          error instanceof HttpApiError
            ? error.message
            : 'Could not reach the support portal. Check your connection and try again.',
      });
    }
  },

  startSession: ({ customer, workspace, accessToken, slug }) => {
    setCustomerPortalSlug(slug);
    setCustomerAccessToken(accessToken);
    set({ status: 'authenticated', customer, workspace, slug, error: null });
  },

  refreshProfile: async () => {
    const { slug } = get();
    if (slug.length === 0) return;
    const payload = await customerAuthService.me(slug);
    set({ status: 'authenticated', customer: payload.customer, workspace: payload.workspace, error: null });
  },

  updateProfile: async (input) => {
    const { slug } = get();
    if (slug.length === 0) return;
    const payload = await customerAuthService.updateProfile(slug, input);
    set({ customer: payload.customer, workspace: payload.workspace });
  },

  signOut: async () => {
    const { slug } = get();
    let remoteRevoked = false;
    try {
      if (slug.length > 0) {
        await customerAuthService.logout(slug);
        remoteRevoked = true;
      }
    } catch {
      // Local state must still end; the caller decides how honest to be.
    }

    clearCustomerAccessToken();
    get().reset();
    return { remoteRevoked };
  },

  reset: () => {
    set({ status: 'anonymous', customer: null, workspace: null, error: null });
  },
}));
