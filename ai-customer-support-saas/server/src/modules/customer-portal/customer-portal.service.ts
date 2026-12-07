import type { Request } from 'express';
import { Types } from 'mongoose';

import { AppError } from '../../core/errors/app-error.js';
import {
  conversationMessageEventKey,
  publishConversationEvent,
} from '../conversations/conversation.events.js';
import {
  createConversationRaceSafe,
  findConversationByTicket,
  updateConversationLastMessage,
} from '../conversations/conversation.repository.js';
import type { MessageDocument } from '../conversations/conversation.types.js';
import { createMessageRecord, listMessages } from '../conversations/message.repository.js';
import type { CustomerDocument } from '../customers/customer.types.js';
import { toAttachmentDto, type AttachmentDto } from '../documents/attachment.dto.js';
import {
  attachToTicket,
  messageAttachments,
  releaseStaged,
  requireStagedAttachments,
  stampToMessage,
  ticketAttachments,
} from '../documents/attachment.service.js';
import { publishTicketEvent, ticketEventKey } from '../tickets/ticket.events.js';
import {
  archiveTicketRecord,
  countTicketsByStatusForCustomer,
  createTicketRecord,
  findTicketInWorkspace,
  listTickets,
} from '../tickets/ticket.repository.js';
import type { TicketDocument } from '../tickets/ticket.types.js';
import { UserModel } from '../users/user.model.js';
import type { WorkspaceDocument } from '../workspaces/workspace.types.js';

import {
  CUSTOMER_PORTAL_AUDIT_ACTIONS,
  recordCustomerPortalAudit,
} from './customer-portal.audit.js';
import {
  toCustomerMessageDto,
  toCustomerTicketDetailDto,
  toCustomerTicketSummaryDto,
  type CustomerDashboardCounts,
  type CustomerDashboardDto,
  type CustomerMessageDto,
  type CustomerMessageListDto,
  type CustomerTicketDetailDto,
  type CustomerTicketListDto,
} from './customer-portal.dto.js';
import type {
  CustomerCreateMessageInput,
  CustomerCreateTicketInput,
  CustomerMessageListQuery,
  CustomerTicketListQuery,
} from './customer-portal.validation.js';

/**
 * Customer-portal business flows (tickets, dashboard, customer-visible
 * messages).
 *
 * Authorization boundary — enforced HERE, in every function, not only at the
 * route:
 * - The actor is the authenticated customer (`req.customerAuth`), and the
 *   workspace is the one resolved from the portal slug. A customer id from a
 *   payload or URL is never trusted.
 * - Every ticket read/write loads the ticket through the existing
 *   workspace-scoped repository and THEN requires
 *   `ticket.customerId === actor.customer._id`. A foreign ticket is a 404 —
 *   the same response as a missing one, so ids cannot be used to probe.
 * - Message reads pass `publicOnly: true`, so INTERNAL notes are excluded in
 *   the database query and are never fetched, let alone mapped.
 * - Customer message writes force `senderType: 'CUSTOMER'` and
 *   `visibility: 'PUBLIC'` server-side; neithem is accepted from the client.
 *
 * Business rules kept deliberately narrow: customers can open tickets and
 * reply, but cannot change status, priority, assignment, tags, customer
 * linkage or the workspace. Escalations, analytics, KB authoring and AI
 * administration stay staff-only surfaces.
 *
 * Consistency: no multi-document transactions exist in this deployment
 * (standalone MongoDB). Conversation metadata is advisory and self-heals on
 * the staff thread read, exactly like the staff message flow.
 */

export interface PortalActor {
  readonly workspace: WorkspaceDocument;
  readonly customer: CustomerDocument;
}

const TICKET_NOT_FOUND = 'Ticket not found';

const PUBLIC_TICKET_STATUSES = [
  'OPEN',
  'IN_PROGRESS',
  'WAITING_FOR_CUSTOMER',
  'RESOLVED',
  'CLOSED',
] as const;

/**
 * Attachment ownership context — both values come from the authenticated portal
 * request, never from a payload or URL.
 */
function attachmentContextOf(actor: PortalActor): { workspaceId: Types.ObjectId; customerId: Types.ObjectId } {
  return { workspaceId: actor.workspace._id, customerId: actor.customer._id };
}

/** Loads a LIVE ticket that belongs to the authenticated customer, or 404s. */
async function requireOwnedTicket(
  actor: PortalActor,
  ticketId: string,
): Promise<TicketDocument> {
  const ticket = await findTicketInWorkspace(
    actor.workspace._id,
    new Types.ObjectId(ticketId),
  );
  if (ticket === null || !ticket.customerId.equals(actor.customer._id)) {
    throw AppError.notFound(TICKET_NOT_FOUND);
  }
  return ticket;
}

// ── Tickets ──────────────────────────────────────────────────────────────────

export async function createCustomerTicket(
  actor: PortalActor,
  input: CustomerCreateTicketInput,
  request: Request | undefined,
): Promise<CustomerTicketDetailDto> {
  // Validate the attachment claims BEFORE creating anything: a foreign, stale,
  // already-used or unknown id must not consume a ticket number.
  const attachmentContext = attachmentContextOf(actor);
  const staged =
    input.attachments !== undefined
      ? await requireStagedAttachments(attachmentContext, input.attachments)
      : [];

  const ticket = await createTicketRecord(actor.workspace._id, {
    customerId: actor.customer._id,
    subject: input.subject,
    description: input.description,
    // Creator identity is the authenticated customer — never a client value.
    createdById: actor.customer._id,
    createdByType: 'CUSTOMER',
  });

  if (staged.length > 0) {
    try {
      // Single scoped claim: ownership + staging + tenancy are repeated in the
      // filter, so a lost race purges what landed and fails the request.
      await attachToTicket(attachmentContext, staged, ticket._id);
    } catch (error: unknown) {
      // Compensate: the ticket was created without its files, so it must not
      // stay live as a half-created request (its number is consumed either way).
      await archiveTicketRecord(actor.workspace._id, ticket._id, new Date()).catch(() => null);
      throw error;
    }
  }

  recordCustomerPortalAudit({
    action: CUSTOMER_PORTAL_AUDIT_ACTIONS.ticketCreated,
    workspaceId: actor.workspace._id,
    actorId: actor.customer._id,
    resourceType: 'ticket',
    resourceId: ticket._id.toHexString(),
    metadata: { number: ticket.number },
    ...(request !== undefined ? { request } : {}),
  });

  // Persisted → audited → published. The desk audience for an unassigned new
  // ticket is resolved by the notification mapping (staff with ticket.assign);
  // the customer id is never turned into a notification recipient.
  publishTicketEvent({
    type: 'ticket.created',
    workspaceId: actor.workspace._id.toHexString(),
    ticketId: ticket._id.toHexString(),
    ticketNumber: ticket.number,
    subject: ticket.subject,
    actorId: actor.customer._id.toHexString(),
    assigneeId: ticket.agentId?.toHexString() ?? null,
    createdById: ticket.createdById.toHexString(),
    createdByType: 'CUSTOMER',
    eventKey: ticketEventKey(ticket._id.toHexString(), 'created', ticket.createdAt),
    status: ticket.status,
    priority: ticket.priority,
  });

  const attachments: AttachmentDto[] = staged.map(toAttachmentDto);
  return toCustomerTicketDetailDto(ticket, attachments);
}

export async function listCustomerTickets(
  actor: PortalActor,
  query: CustomerTicketListQuery,
): Promise<CustomerTicketListDto> {
  const result = await listTickets({
    workspaceId: actor.workspace._id,
    customerId: actor.customer._id.toHexString(),
    page: query.page,
    limit: query.limit,
    ...(query.search !== undefined ? { search: query.search } : {}),
    ...(query.status !== undefined ? { status: query.status } : {}),
    sort: 'createdAt',
    order: 'desc',
    archiveState: 'live',
  });

  return {
    items: result.items.map(toCustomerTicketSummaryDto),
    page: query.page,
    limit: query.limit,
    total: result.total,
    hasMore: result.hasMore,
  };
}

export async function getCustomerTicket(
  actor: PortalActor,
  ticketId: string,
): Promise<CustomerTicketDetailDto> {
  const ticket = await requireOwnedTicket(actor, ticketId);
  return toCustomerTicketDetailDto(
    ticket,
    await ticketAttachments(actor.workspace._id, ticket._id),
  );
}

export async function getCustomerDashboard(actor: PortalActor): Promise<CustomerDashboardDto> {
  const [statusCounts, recent] = await Promise.all([
    countTicketsByStatusForCustomer(actor.workspace._id, actor.customer._id),
    listTickets({
      workspaceId: actor.workspace._id,
      customerId: actor.customer._id.toHexString(),
      page: 1,
      limit: 5,
      sort: 'createdAt',
      order: 'desc',
      archiveState: 'live',
    }),
  ]);

  const counts: CustomerDashboardCounts = {
    total: PUBLIC_TICKET_STATUSES.reduce((sum, status) => sum + statusCounts[status], 0),
    open: statusCounts.OPEN,
    inProgress: statusCounts.IN_PROGRESS,
    waitingForCustomer: statusCounts.WAITING_FOR_CUSTOMER,
    resolved: statusCounts.RESOLVED,
    closed: statusCounts.CLOSED,
  };

  return { counts, recent: recent.items.map(toCustomerTicketSummaryDto) };
}

// ── Messages ─────────────────────────────────────────────────────────────────

/**
 * Resolves display names for staff senders in ONE bounded query. A missing
 * user (deleted staff account) falls back to a role label — never a fabricated
 * identity and never another customer's name.
 */
async function resolveAuthorNames(
  messages: readonly MessageDocument[],
  customer: CustomerDocument,
): Promise<Map<string, string>> {
  const agentIds = [
    ...new Set(
      messages
        .filter((message) => message.senderType === 'AGENT')
        .map((message) => message.senderId.toHexString()),
    ),
  ];

  const names = new Map<string, string>();
  if (agentIds.length > 0) {
    const users = await UserModel.find({ _id: { $in: agentIds.map((id) => new Types.ObjectId(id)) } })
      .select('name')
      .lean();
    for (const user of users) {
      names.set(user._id.toHexString(), user.name);
    }
  }
  names.set(customer._id.toHexString(), customer.name);
  return names;
}

function authorNameFor(
  message: MessageDocument,
  names: Map<string, string>,
  customer: CustomerDocument,
): string {
  if (message.senderType === 'CUSTOMER') return customer.name;
  return names.get(message.senderId.toHexString()) ?? 'Support agent';
}

/**
 * Customer-visible thread. `publicOnly` makes INTERNAL notes unreachable in
 * the QUERY: they are never loaded, so no mapper, formatter or error path can
 * leak them. A ticket with no conversation yet is an empty thread, not an
 * error.
 */
export async function listCustomerMessages(
  actor: PortalActor,
  ticketId: string,
  query: CustomerMessageListQuery,
): Promise<CustomerMessageListDto> {
  const ticket = await requireOwnedTicket(actor, ticketId);
  const conversation = await findConversationByTicket(actor.workspace._id, ticket._id);

  if (conversation === null) {
    return { items: [], page: query.page, limit: query.limit, total: 0, hasMore: false };
  }

  const result = await listMessages({
    workspaceId: actor.workspace._id,
    conversationId: conversation._id,
    page: query.page,
    limit: query.limit,
    publicOnly: true,
  });

  const [names, attachments] = await Promise.all([
    resolveAuthorNames(result.items, actor.customer),
    // Only ids of messages the query already proved PUBLIC are passed, so an
    // internal note's attachments are never even fetched for a customer.
    messageAttachments(
      actor.workspace._id,
      result.items.map((message) => message._id),
    ),
  ]);
  const items: CustomerMessageDto[] = result.items.map((message) =>
    toCustomerMessageDto(
      message,
      authorNameFor(message, names, actor.customer),
      attachments.get(message._id.toHexString()) ?? [],
    ),
  );

  return {
    items,
    page: query.page,
    limit: query.limit,
    total: result.total,
    hasMore: result.hasMore,
  };
}

export async function sendCustomerMessage(
  actor: PortalActor,
  ticketId: string,
  input: CustomerCreateMessageInput,
  request: Request | undefined,
): Promise<CustomerMessageDto> {
  const ticket = await requireOwnedTicket(actor, ticketId);

  // Claims are validated and taken BEFORE the message exists, so a bad id fails
  // a request that has created nothing. The message stamp afterwards is
  // best-effort (a lost race leaves the files ticket-level, never unreachable).
  const attachmentContext = attachmentContextOf(actor);
  const staged =
    input.attachments !== undefined
      ? await requireStagedAttachments(attachmentContext, input.attachments)
      : [];
  if (staged.length > 0) {
    await attachToTicket(attachmentContext, staged, ticket._id);
  }

  let conversation = await findConversationByTicket(actor.workspace._id, ticket._id);
  let conversationCreated = false;

  if (conversation === null) {
    const created = await createConversationRaceSafe(actor.workspace._id, {
      workspaceId: actor.workspace._id,
      ticketId: ticket._id,
      customerId: ticket.customerId,
      subject: ticket.subject,
    });
    conversation = created.conversation;
    conversationCreated = created.created;
  }

  let message: MessageDocument;
  try {
    message = await createMessageRecord(actor.workspace._id, {
      workspaceId: actor.workspace._id,
      conversationId: conversation._id,
      ticketId: ticket._id,
      // Sender identity and visibility are DERIVED server-side.
      senderId: actor.customer._id,
      senderType: 'CUSTOMER',
      body: input.body,
      visibility: 'PUBLIC',
    });
  } catch (error: unknown) {
    // The message was never stored: give the files back to the staged state so
    // the customer can retry the reply with the same upload.
    await releaseStaged(attachmentContext, staged);
    throw error;
  }

  if (staged.length > 0) {
    await stampToMessage(attachmentContext, staged, ticket._id, message._id);
  }

  // Advisory metadata (no transaction in this deployment): the message is the
  // authoritative record and the staff thread read self-heals any drift.
  await updateConversationLastMessage(actor.workspace._id, conversation._id, {
    lastMessageAt: message.createdAt,
    lastMessageById: actor.customer._id,
  });

  if (conversationCreated) {
    recordCustomerPortalAudit({
      action: CUSTOMER_PORTAL_AUDIT_ACTIONS.conversationStarted,
      workspaceId: actor.workspace._id,
      actorId: actor.customer._id,
      resourceType: 'conversation',
      resourceId: conversation._id.toHexString(),
      metadata: { ticketId: ticket._id.toHexString() },
      ...(request !== undefined ? { request } : {}),
    });
  }

  recordCustomerPortalAudit({
    action: CUSTOMER_PORTAL_AUDIT_ACTIONS.messageSent,
    workspaceId: actor.workspace._id,
    actorId: actor.customer._id,
    resourceType: 'message',
    resourceId: message._id.toHexString(),
    metadata: {
      visibility: 'PUBLIC',
      senderType: 'CUSTOMER',
      conversationId: conversation._id.toHexString(),
      ticketId: ticket._id.toHexString(),
    },
    ...(request !== undefined ? { request } : {}),
  });

  publishConversationEvent({
    type: 'conversation.message_created',
    workspaceId: actor.workspace._id.toHexString(),
    conversationId: conversation._id.toHexString(),
    messageId: message._id.toHexString(),
    ticketId: ticket._id.toHexString(),
    ticketNumber: ticket.number,
    ticketSubject: ticket.subject,
    ticketAssigneeId: ticket.agentId?.toHexString() ?? null,
    ticketCreatedById: ticket.createdById.toHexString(),
    ticketCreatedByType: ticket.createdByType,
    senderId: actor.customer._id.toHexString(),
    senderType: 'CUSTOMER',
    visibility: 'PUBLIC',
    eventKey: conversationMessageEventKey(message._id.toHexString()),
  });

  return toCustomerMessageDto(message, actor.customer.name, staged.map(toAttachmentDto));
}
