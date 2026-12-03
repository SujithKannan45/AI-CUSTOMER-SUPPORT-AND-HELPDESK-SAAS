import { useState, type JSX } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Inbox, Plus, RotateCw, SearchX, Ticket } from 'lucide-react';
import { PageTransition } from '@/components/common/page-transition';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { customerTicketPath } from '@/app/routes/route-paths';
import { useDebounce } from '@/hooks/use-debounce';
import { TICKET_STATUS_LABELS } from '@/features/tickets/labels';
import { TICKET_STATUSES, type TicketStatus } from '@/features/tickets/types';
import { NewRequestDialog } from '@/features/customer-portal/components/new-request-dialog';
import { PortalTicketList } from '@/features/customer-portal/components/portal-ticket-list';
import { useCustomerTickets } from '@/features/customer-portal/use-customer-tickets';
import { CUSTOMER_TICKET_PAGE_SIZE } from '@/features/customer-portal/types';

/**
 * The authenticated customer's request list.
 *
 * Search and status filters are the portal API's own parameters; the server
 * scopes every query to the access token's customer id, so the page cannot widen
 * its scope. Pagination is server-side.
 */
export function CustomerTicketsPage(): JSX.Element {
  const { workspaceSlug = '' } = useParams<{ workspaceSlug: string }>();
  const navigate = useNavigate();

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [status, setStatus] = useState<TicketStatus | ''>('');
  const [page, setPage] = useState(1);
  const [newRequestOpen, setNewRequestOpen] = useState(false);

  const list = useCustomerTickets({
    slug: workspaceSlug,
    filters: { search: debouncedSearch, status, page, limit: CUSTOMER_TICKET_PAGE_SIZE },
  });

  const isFiltered = debouncedSearch.length > 0 || status !== '';

  function resetFilters(): void {
    setSearch('');
    setStatus('');
    setPage(1);
  }

  return (
    <PageTransition className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
            Your requests
          </h1>
          <p className="mt-1 text-sm leading-6 text-muted">
            Every request you have opened with this workspace, newest first.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={list.refresh}
            isLoading={list.status === 'refreshing'}
            leftIcon={<RotateCw aria-hidden className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setNewRequestOpen(true);
            }}
            leftIcon={<Plus aria-hidden className="h-3.5 w-3.5" />}
          >
            New request
          </Button>
        </div>
      </header>

      <div className="space-y-3 rounded-xl border border-border bg-surface px-3 py-3">
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="flex-1">
            <label htmlFor="customer-ticket-search" className="sr-only">
              Search your requests
            </label>
            <Input
              id="customer-ticket-search"
              type="search"
              placeholder="Search by subject or number"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="sm:w-56">
            <label htmlFor="customer-ticket-status" className="sr-only">
              Filter by status
            </label>
            <Select
              id="customer-ticket-status"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as TicketStatus | '');
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              {TICKET_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {TICKET_STATUS_LABELS[value]}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <p className="text-xs text-muted" aria-live="polite">
          {list.data !== null
            ? `${list.data.total} ${list.data.total === 1 ? 'request' : 'requests'}${
                isFiltered ? ' matching your filters' : ''
              }`
            : 'Loading your requests…'}
          {list.status === 'refreshing' ? ' · Refreshing…' : ''}
        </p>
      </div>

      {list.status === 'error' ? (
        <ErrorState
          title="Your requests could not be loaded"
          message={list.error ?? undefined}
          onRetry={list.refresh}
        />
      ) : list.data === null ? (
        <div role="status" aria-live="polite" className="space-y-2">
          <span className="sr-only">Loading your requests…</span>
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      ) : list.data.items.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface">
          <EmptyState
            icon={isFiltered ? <SearchX aria-hidden className="h-6 w-6" /> : <Inbox aria-hidden className="h-6 w-6" />}
            title={isFiltered ? 'No requests match' : 'No requests yet'}
            message={
              isFiltered
                ? 'Try a different search or status, or clear the filters.'
                : 'When you need help, open a request and the support team will reply here.'
            }
            action={
              isFiltered ? (
                <Button variant="outline" size="sm" onClick={resetFilters}>
                  Clear filters
                </Button>
              ) : (
                <Button
                  size="sm"
                  onClick={() => {
                    setNewRequestOpen(true);
                  }}
                  leftIcon={<Ticket aria-hidden className="h-3.5 w-3.5" />}
                >
                  Open a request
                </Button>
              )
            }
          />
        </div>
      ) : (
        <div className="space-y-3">
          <PortalTicketList slug={workspaceSlug} tickets={list.data.items} />
          <Pagination
            page={list.data.page}
            pageSize={list.data.limit}
            total={list.data.total}
            onPageChange={setPage}
            disabled={list.status === 'refreshing'}
            itemLabel="requests"
          />
        </div>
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
