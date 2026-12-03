import { useEffect, type JSX, type ReactNode } from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { ErrorState, LoadingState } from '@/components/feedback/states';
import { customerLoginPath } from '@/app/routes/route-paths';
import { useCustomerSessionStore } from '@/features/customer-portal/customer-session.store';
import { subscribeToCustomerAuthFailure } from '@/services/customer-http-client.service';

/**
 * Route guard for the customer portal subtree.
 *
 * - Resolves the CUSTOMER session for the slug in the URL (HttpOnly cookie →
 *   access token → `/auth/me`); it never consults the workspace session.
 * - Loading: an explicit state, never a flash of protected content.
 * - Logged out: redirect to that portal's login, remembering the target.
 * - API unreachable: an error state with retry (not a false logout).
 * - A rejected refresh ends the customer session locally and redirects.
 *
 * A customer session never satisfies `RequireAuth`, and a workspace session
 * never satisfies this guard: the tokens live in different stores and are
 * verified with different keys server-side.
 */
export function RequireCustomerAuth({ children }: { children: ReactNode }): JSX.Element {
  const { workspaceSlug = '' } = useParams<{ workspaceSlug: string }>();
  const status = useCustomerSessionStore((state) => state.status);
  const error = useCustomerSessionStore((state) => state.error);
  const slug = useCustomerSessionStore((state) => state.slug);
  const bootstrap = useCustomerSessionStore((state) => state.bootstrap);
  const reset = useCustomerSessionStore((state) => state.reset);
  const location = useLocation();

  useEffect(() => {
    void bootstrap(workspaceSlug);
  }, [bootstrap, workspaceSlug]);

  useEffect(() => subscribeToCustomerAuthFailure(reset), [reset]);

  const isResolving = status === 'idle' || status === 'loading' || slug !== workspaceSlug;

  if (isResolving) {
    return (
      <div className="flex min-h-dvh items-center justify-center px-4">
        <LoadingState label="Restoring your support session…" />
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="flex min-h-dvh items-center justify-center px-4">
        <ErrorState
          title="Cannot reach the support portal"
          message={error ?? undefined}
          onRetry={() => {
            void bootstrap(workspaceSlug);
          }}
        />
      </div>
    );
  }

  if (status === 'anonymous') {
    return (
      <Navigate
        to={customerLoginPath(workspaceSlug)}
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    );
  }

  return <>{children}</>;
}
