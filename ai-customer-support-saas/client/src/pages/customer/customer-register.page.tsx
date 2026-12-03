import { useEffect, type JSX } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { LifeBuoy } from 'lucide-react';
import { EmptyState, ErrorState, LoadingState } from '@/components/feedback/states';
import { customerDashboardPath } from '@/app/routes/route-paths';
import { CustomerAuthShell } from '@/features/customer-portal/components/customer-auth-shell';
import { CustomerRegisterForm } from '@/features/customer-portal/components/customer-register-form';
import { useCustomerSessionStore } from '@/features/customer-portal/customer-session.store';
import { usePortalInfo } from '@/features/customer-portal/use-portal-info';

/** Customer registration route (`/customer/:workspaceSlug/register`). */
export function CustomerRegisterPage(): JSX.Element {
  const { workspaceSlug = '' } = useParams<{ workspaceSlug: string }>();
  const info = usePortalInfo(workspaceSlug);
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
      <CustomerAuthShell title="Create account" description="Loading your support portal…">
        <LoadingState label="Loading portal…" />
      </CustomerAuthShell>
    );
  }

  return (
    <CustomerAuthShell
      workspaceName={info.workspace.name}
      title="Create your account"
      description={`Open a support account with ${info.workspace.name} to track your requests.`}
    >
      <CustomerRegisterForm slug={workspaceSlug} workspaceName={info.workspace.name} />
    </CustomerAuthShell>
  );
}
