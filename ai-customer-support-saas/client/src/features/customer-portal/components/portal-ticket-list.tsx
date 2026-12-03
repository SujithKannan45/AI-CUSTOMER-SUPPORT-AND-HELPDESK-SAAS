import type { JSX } from 'react';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { customerTicketPath } from '@/app/routes/route-paths';
import { TICKET_STATUS_LABELS, TICKET_STATUS_TONES } from '@/features/tickets/labels';
import { formatDateTime } from '@/utils/format-date.util';
import type { CustomerTicketSummary } from '../types';

export interface PortalTicketListProps {
  readonly slug: string;
  readonly tickets: readonly CustomerTicketSummary[];
}

/**
 * Customer-facing request list.
 *
 * Card rows rather than the staff table: a customer reads a handful of their
 * own requests, and the card carries only fields the portal DTO exposes
 * (number, subject, status, timestamps). No assignee, priority, tags or internal
 * metadata is available to render — the server never sends them.
 */
export function PortalTicketList({ slug, tickets }: PortalTicketListProps): JSX.Element {
  return (
    <ul className="space-y-2">
      {tickets.map((ticket) => (
        <li key={ticket.id}>
          <Link
            to={customerTicketPath(slug, ticket.id)}
            className="block rounded-xl border border-border bg-surface px-4 py-3 transition-colors duration-150 hover:border-border-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground">{ticket.subject}</p>
                <p className="mt-0.5 font-mono text-[11px] text-muted">{ticket.number}</p>
              </div>
              <Badge tone={TICKET_STATUS_TONES[ticket.status]} dot>
                {TICKET_STATUS_LABELS[ticket.status]}
              </Badge>
            </div>
            <p className="mt-2 text-xs text-muted">
              Updated <time dateTime={ticket.updatedAt}>{formatDateTime(ticket.updatedAt)}</time> UTC
            </p>
          </Link>
        </li>
      ))}
    </ul>
  );
}
