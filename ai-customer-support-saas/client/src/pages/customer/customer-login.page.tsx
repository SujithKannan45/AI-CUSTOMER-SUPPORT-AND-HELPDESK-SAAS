import { useEffect, type JSX } from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { LifeBuoy } from 'lucide-react';
import { EmptyState, ErrorState, LoadingState } from '@/components/feedback/states';
import { customerDashboardPath } from '@/app/routes/route-paths';
import { CustomerAuthShell } from '@/features/customer-portal/components/customer-auth-shell';
import { CustomerLoginForm } from '@/features/customer-portal/components/customer-login-form';
import { useCustomerSessionStore } from '@/features/customer-portal/customer-session.store';
import { usePortalInfo } from '@/features/customer-portal/use-portal-info';

/**
 * Customer sign-in route (`/customer/:workspaceSlug/login`).
 *
 * The slug is the tenant selector: the page resolves its public identity first,
 * so an unknown/archived portal shows a clear not-found state instead of a form
 * that can only fail. An already-authenticated customer is sent straight to
 * their dashboard.
 */
export function CustomerLoginPage(): JSX.Element {
  const { workspaceSlug = '' } = useParams<{ workspaceSlug: string }>();
  const info = usePortalInfo(workspaceSlug);
  const location = useLocation();
  const status = useCustomerSessionStore((state) => state.status);
  const sessionSlug = useCustomerSessionStore((state) => state.slug);
  const bootstrap = useCustomerSessionStore((state) => state.bootstrap);

  useEffect(() => {
    if (workspaceSlug.length > 0) void bootstrap(workspaceSlug);
  }, [bootstrap, workspaceSlug]);

  if (status === 'authenticated' && sessionSlug === workspaceSlug) {
    return <Navigate to={customerDashboardPath(workspaceSlug)} replace />;
  }

  if (info.status === 'not-found') {
    return (
      <CustomerAuthShell
        title="Portal not found"
        description="This customer portal address does not match an active workspace."
      >
        <EmptyState
          icon={<LifeBuoy aria-hidden className="h-6 w-6" />}
          title="Check the link"
          message="Ask the support team for the correct portal address, or contact them through their usual channel."
        />
      </CustomerAuthShell>
    );
  }

  if (info.status === 'error') {
    return (
      <CustomerAuthShell
        title="Portal unavailable"
        description="We could not reach this workspace’s support portal."
      >
        <ErrorState
          title="Connection problem"
          message={info.error ?? undefined}
          onRetry={info.reload}
        />
      </CustomerAuthShell>
    );
  }

  if (info.status !== 'ready' || info.workspace === null) {
    return (
      <CustomerAuthShell title="Sign in" description="Loading your support portal…">
        <LoadingState label="Loading portal…" />
      </CustomerAuthShell>
    );
  }

  return (
    <CustomerAuthShell
      workspaceName={info.workspace.name}
      title="Sign in"
      description={`View your support requests with ${info.workspace.name}.`}
    >
      <CustomerLoginForm
        slug={workspaceSlug}
        workspaceName={info.workspace.name}
        {...(typeof (location.state as { notice?: unknown } | null)?.notice === 'string'
          ? { notice: (location.state as { notice: string }).notice }
          : {})}
      />
    </CustomerAuthShell>
  );
}
