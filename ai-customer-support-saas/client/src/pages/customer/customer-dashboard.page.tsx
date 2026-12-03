import { useState, type JSX, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  CheckCircle2,
  CircleDot,
  Clock3,
  Inbox,
  Plus,
  Ticket,
  TimerReset,
} from 'lucide-react';
import { PageTransition } from '@/components/common/page-transition';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { customerTicketPath, customerTicketsPath } from '@/app/routes/route-paths';
import { NewRequestDialog } from '@/features/customer-portal/components/new-request-dialog';
import { PortalTicketList } from '@/features/customer-portal/components/portal-ticket-list';
import { useCustomerDashboard } from '@/features/customer-portal/use-customer-dashboard';
import { useCustomerSessionStore } from '@/features/customer-portal/customer-session.store';

function CountCard({
  label,
  value,
  hint,
  icon,
}: {
  readonly label: string;
  readonly value: number;
  readonly hint: string;
  readonly icon: ReactNode;
}): JSX.Element {
  return (
    <Card>
      <CardBody className="space-y-1">
        <div className="flex items-start justify-between gap-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</p>
          <span aria-hidden className="text-muted">
            {icon}
          </span>
        </div>
        <p className="text-2xl font-semibold tabular-nums tracking-tight text-foreground">{value}</p>
        <p className="text-[11px] leading-4 text-muted">{hint}</p>
      </CardBody>
    </Card>
  );
}

/**
 * Customer overview — the authenticated customer's own numbers only.
 *
 * Every count comes from `GET …/dashboard`, which aggregates live tickets for
 * this customer in this workspace. Nothing is hardcoded, and the page has no
 * workspace-wide or agent-facing metric.
 */
export function CustomerDashboardPage(): JSX.Element {
  const { workspaceSlug = '' } = useParams<{ workspaceSlug: string }>();
  const navigate = useNavigate();
  const customer = useCustomerSessionStore((state) => state.customer);
  const workspace = useCustomerSessionStore((state) => state.workspace);
  const dashboard = useCustomerDashboard(workspaceSlug);
  const [newRequestOpen, setNewRequestOpen] = useState(false);

  const firstName = customer?.name.split(' ')[0] ?? 'there';
  const counts = dashboard.data?.counts;
  const recent = dashboard.data?.recent ?? [];

  return (
    <PageTransition className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-muted">{workspace?.name ?? 'Support'}</p>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
            Hello, {firstName}
          </h1>
          <p className="mt-1 text-sm leading-6 text-muted">
            Track your support requests and reply to the team in one place.
          </p>
        </div>
        <Button
          onClick={() => {
            setNewRequestOpen(true);
          }}
          leftIcon={<Plus aria-hidden className="h-4 w-4" />}
        >
          New request
        </Button>
      </header>

      {dashboard.status === 'error' ? (
        <ErrorState
          title="Your overview could not be loaded"
          message={dashboard.error ?? undefined}
          onRetry={dashboard.refresh}
        />
      ) : counts === undefined ? (
        <div role="status" aria-live="polite" className="space-y-4">
          <span className="sr-only">Loading your support overview…</span>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
          </div>
          <Skeleton className="h-40" />
        </div>
      ) : (
        <>
          <section aria-label="Your ticket counts" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <CountCard
              label="Total requests"
              value={counts.total}
              hint="All requests you have opened here"
              icon={<Ticket className="h-4 w-4" />}
            />
            <CountCard
              label="Open"
              value={counts.open}
              hint="Waiting for the team to pick up"
              icon={<CircleDot className="h-4 w-4" />}
            />
            <CountCard
              label="In progress"
              value={counts.inProgress + counts.waitingForCustomer}
              hint="Being worked on or waiting on you"
              icon={<Clock3 className="h-4 w-4" />}
            />
            <CountCard
              label="Resolved"
              value={counts.resolved + counts.closed}
              hint="Resolved or closed requests"
              icon={<CheckCircle2 className="h-4 w-4" />}
            />
          </section>

          <section className="space-y-3" aria-labelledby="recent-requests">
            <div className="flex items-center justify-between gap-2">
              <h2 id="recent-requests" className="text-base font-semibold tracking-tight text-foreground">
                Recent requests
              </h2>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  void navigate(customerTicketsPath(workspaceSlug));
                }}
              >
                View all
              </Button>
            </div>

            {recent.length > 0 ? (
              <PortalTicketList slug={workspaceSlug} tickets={recent} />
            ) : (
              <div className="rounded-xl border border-border bg-surface">
                <EmptyState
                  icon={<Inbox aria-hidden className="h-6 w-6" />}
                  title="No requests yet"
                  message="When you need help, open a request and the support team will reply here."
                  action={
                    <Button
                      size="sm"
                      onClick={() => {
                        setNewRequestOpen(true);
                      }}
                      leftIcon={<TimerReset aria-hidden className="h-3.5 w-3.5" />}
                    >
                      Open your first request
                    </Button>
                  }
                />
              </div>
            )}
          </section>
        </>
      )}

      <NewRequestDialog
        open={newRequestOpen}
        slug={workspaceSlug}
        onClose={() => {
          setNewRequestOpen(false);
        }}
        onCreated={(ticket) => {
          setNewRequestOpen(false);
          void navigate(customerTicketPath(workspaceSlug, ticket.id));
        }}
      />
    </PageTransition>
  );
}
