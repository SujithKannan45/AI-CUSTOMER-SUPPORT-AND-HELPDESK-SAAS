import type { JSX } from 'react';
import { useParams } from 'react-router-dom';
import { ArrowLeft, ShieldCheck, Ticket as TicketIcon } from 'lucide-react';
import { PageTransition } from '@/components/common/page-transition';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button';
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { AttachmentList } from '@/features/shared/attachment-list';
import { downloadBlob } from '@/utils/download.util';
import { customerTicketsPath } from '@/app/routes/route-paths';
import { useToast } from '@/hooks/use-toast';
import { TICKET_STATUS_LABELS, TICKET_STATUS_TONES } from '@/features/tickets/labels';
import { ReplyComposer } from '@/features/customer-portal/components/reply-composer';
import { TicketThread } from '@/features/customer-portal/components/ticket-thread';
import { customerAttachmentService } from '@/features/customer-portal/attachment.service';
import { customerTicketService } from '@/features/customer-portal/customer-ticket.service';
import { useCustomerTicket } from '@/features/customer-portal/use-customer-ticket';
import { formatDateTime } from '@/utils/format-date.util';

/**
 * One own request: description, customer-visible conversation and a reply box.
 *
 * The server returns the ticket only when it belongs to the authenticated
 * customer and only PUBLIC messages; a foreign or archived id is a 404 that the
 * page renders as "not available" (indistinguishable from a missing ticket, by
 * design). There is no status/priority control here — customers do not manage
 * the ticket lifecycle.
 *
 * Attachments are shown in two places, both from data the server scoped to this
 * customer: the files submitted with the request, and the files on each PUBLIC
 * message. Downloads go through the authorized attachment route — the browser
 * never receives a storage path, and a failed download is reported as a
 * failure.
 */
export function CustomerTicketDetailPage(): JSX.Element {
  const { workspaceSlug = '', ticketId } = useParams<{ workspaceSlug: string; ticketId: string }>();
  const detail = useCustomerTicket(workspaceSlug, ticketId);
  const { toast } = useToast();

  const ticket = detail.ticket;
  const backToTickets = (
    <ButtonLink to={customerTicketsPath(workspaceSlug)} variant="ghost" size="sm" className="-ml-2">
      <ArrowLeft aria-hidden className="h-3.5 w-3.5" />
      All requests
    </ButtonLink>
  );

  if (detail.notFound) {
    return (
      <PageTransition className="space-y-4">
        {backToTickets}
        <div className="rounded-xl border border-border bg-surface">
          <EmptyState
            icon={<TicketIcon aria-hidden className="h-6 w-6" />}
            title="Request not available"
            message="This request does not exist in your account, or it is no longer open in the portal."
            action={
              <ButtonLink to={customerTicketsPath(workspaceSlug)} variant="outline" size="sm">
                Back to your requests
              </ButtonLink>
            }
          />
        </div>
      </PageTransition>
    );
  }

  if (detail.status === 'error') {
    return (
      <PageTransition className="space-y-4">
        {backToTickets}
        <ErrorState
          title="Request unavailable"
          message={detail.error ?? undefined}
          onRetry={detail.refresh}
        />
      </PageTransition>
    );
  }

  if (ticket === null) {
    return (
      <PageTransition className="space-y-4">
        {backToTickets}
        <div role="status" aria-live="polite" className="space-y-4">
          <span className="sr-only">Loading your request…</span>
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-28" />
          <Skeleton className="h-64" />
        </div>
      </PageTransition>
    );
  }

  return (
    <PageTransition className="space-y-4">
      {backToTickets}

      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-mono text-xs text-muted">{ticket.number}</p>
          <Badge tone={TICKET_STATUS_TONES[ticket.status]} dot>
            {TICKET_STATUS_LABELS[ticket.status]}
          </Badge>
        </div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
          {ticket.subject}
        </h1>
        <p className="text-xs text-muted">
          Opened <time dateTime={ticket.createdAt}>{formatDateTime(ticket.createdAt)}</time> UTC ·
          Last updated <time dateTime={ticket.updatedAt}>{formatDateTime(ticket.updatedAt)}</time> UTC
        </p>
      </header>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>What you told us</CardTitle>
                <CardDescription>The original request you submitted</CardDescription>
              </div>
            </CardHeader>
            <CardBody>
              <p className="whitespace-pre-wrap break-words text-sm leading-6 text-foreground">
                {ticket.description}
              </p>
              {ticket.attachments.length > 0 ? (
                <AttachmentList
                  attachments={ticket.attachments}
                  className="mt-3 border-t border-border pt-3"
                  onDownload={async (attachment) => {
                    const blob = await customerAttachmentService.download(workspaceSlug, attachment);
                    downloadBlob(blob, attachment.filename);
                  }}
                />
              ) : null}
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Conversation</CardTitle>
                <CardDescription>
                  Messages between you and the support team
                </CardDescription>
              </div>
            </CardHeader>
            <CardBody className="space-y-3">
              <TicketThread
                slug={workspaceSlug}
                messages={detail.messages}
                hasMore={detail.hasMore}
                loadingMore={detail.loadingMore}
                onLoadMore={() => {
                  void detail.loadMore();
                }}
              />
              <div className="border-t border-border pt-3">
                <ReplyComposer
                  slug={workspaceSlug}
                  onSend={async (body, attachmentIds) => {
                    const message = await customerTicketService.sendMessage(
                      workspaceSlug,
                      ticket.id,
                      body,
                      attachmentIds,
                    );
                    detail.appendMessage(message);
                    toast({ title: 'Reply sent', description: 'The support team can see it now.', tone: 'success' });
                  }}
                />
              </div>
            </CardBody>
          </Card>
        </div>

        <aside className="space-y-4">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Request details</CardTitle>
              </div>
            </CardHeader>
            <CardBody>
              <dl className="space-y-2 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted">Status</dt>
                  <dd>
                    <Badge tone={TICKET_STATUS_TONES[ticket.status]} appearance="outline">
                      {TICKET_STATUS_LABELS[ticket.status]}
                    </Badge>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted">Reference</dt>
                  <dd className="font-mono text-xs text-foreground">{ticket.number}</dd>
                </div>
                {ticket.resolvedAt !== null ? (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-muted">Resolved</dt>
                    <dd className="text-xs text-foreground">{formatDateTime(ticket.resolvedAt)} UTC</dd>
                  </div>
                ) : null}
                {ticket.closedAt !== null ? (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-muted">Closed</dt>
                    <dd className="text-xs text-foreground">{formatDateTime(ticket.closedAt)} UTC</dd>
                  </div>
                ) : null}
              </dl>
            </CardBody>
          </Card>

          <p className="flex items-start gap-2 rounded-xl border border-border bg-surface-subtle px-3 py-3 text-xs leading-5 text-muted">
            <ShieldCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-success" />
            This page only ever shows your own request and messages meant for you. Replies are visible
            to you and the support team.
          </p>
        </aside>
      </div>
    </PageTransition>
  );
}
