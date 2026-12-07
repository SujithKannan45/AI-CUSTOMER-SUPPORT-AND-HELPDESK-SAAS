import type { MessageDocument } from '../conversations/conversation.types.js';
import type { CustomerDocument } from '../customers/customer.types.js';
import type { AttachmentDto } from '../documents/attachment.dto.js';
import type { TicketDocument, TicketStatus } from '../tickets/ticket.types.js';
import type { WorkspaceDocument } from '../workspaces/workspace.types.js';

/**
 * Customer-portal read models — the ONLY shapes a customer ever receives.
 *
 * Deliberate omissions (never "filtered later", simply never mapped):
 * - no `workspaceId`/`customerId` internals beyond the customer's own id,
 * - no `agentId`, assignee identity, tags, category or internal triage data,
 * - no `resolutionNote`, `createdById` or `createdByType`,
 * - no INTERNAL messages (the query excludes them before mapping),
 * - no password hash, session id or token of any kind.
 */

export interface PortalWorkspaceDto {
  readonly name: string;
  readonly slug: string;
}

export interface CustomerProfileDto {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly phone: string | null;
  readonly status: 'active' | 'blocked';
  /** True once the customer consumed the emailed verification link. */
  readonly emailVerified: boolean;
  readonly lastLoginAt: string | null;
  readonly createdAt: string;
}

export interface CustomerTokensDto {
  readonly accessToken: string;
  readonly expiresIn: number;
  readonly refreshInCookie: true;
}

export interface CustomerAuthPayload {
  readonly customer: CustomerProfileDto;
  readonly workspace: PortalWorkspaceDto;
  readonly tokens: CustomerTokensDto;
}

export interface CustomerProfilePayload {
  readonly customer: CustomerProfileDto;
  readonly workspace: PortalWorkspaceDto;
}

/**
 * Registration result. Deliberately carries NO tokens: the account is not
 * usable until the emailed verification link is consumed, so no session may be
 * created here. `verificationEmailAccepted` reports the provider's acceptance
 * of the email truthfully (the dev "log" provider accepts without mailing).
 */
export interface CustomerRegistrationPayload {
  readonly customer: CustomerProfileDto;
  readonly workspace: PortalWorkspaceDto;
  readonly emailVerificationRequired: true;
  readonly verificationEmailAccepted: boolean;
}

export interface CustomerTicketSummaryDto {
  readonly id: string;
  readonly number: string;
  readonly subject: string;
  readonly status: TicketStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly resolvedAt: string | null;
  readonly closedAt: string | null;
}

export interface CustomerTicketDetailDto extends CustomerTicketSummaryDto {
  readonly description: string;
  /** Files submitted WITH the request (safe metadata only — no storage keys). */
  readonly attachments: readonly AttachmentDto[];
}

export interface CustomerTicketListDto {
  readonly items: readonly CustomerTicketSummaryDto[];
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly hasMore: boolean;
}

export interface CustomerDashboardCounts {
  readonly total: number;
  readonly open: number;
  readonly inProgress: number;
  readonly waitingForCustomer: number;
  readonly resolved: number;
  readonly closed: number;
}

export interface CustomerDashboardDto {
  readonly counts: CustomerDashboardCounts;
  /** Newest support requests (the same summary shape as the ticket list). */
  readonly recent: readonly CustomerTicketSummaryDto[];
}

export interface CustomerMessageDto {
  readonly id: string;
  readonly body: string;
  readonly senderType: 'AGENT' | 'CUSTOMER';
  /** Staff display name for AGENT messages, the customer's own name otherwise. */
  readonly authorName: string;
  /** Attachments on this message; the query guarantees it is a PUBLIC message. */
  readonly attachments: readonly AttachmentDto[];
  readonly createdAt: string;
}

export interface CustomerMessageListDto {
  readonly items: readonly CustomerMessageDto[];
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly hasMore: boolean;
}

// ── Mappers ──────────────────────────────────────────────────────────────────

export function toPortalWorkspaceDto(workspace: WorkspaceDocument): PortalWorkspaceDto {
  return { name: workspace.name, slug: workspace.slug };
}

export function toCustomerProfileDto(customer: CustomerDocument): CustomerProfileDto {
  return {
    id: customer._id.toHexString(),
    name: customer.name,
    email: customer.email ?? '',
    phone: customer.phone ?? null,
    status: customer.status,
    emailVerified: customer.emailVerified,
    lastLoginAt: customer.lastLoginAt?.toISOString() ?? null,
    createdAt: customer.createdAt.toISOString(),
  };
}

export function toCustomerTicketSummaryDto(ticket: TicketDocument): CustomerTicketSummaryDto {
  return {
    id: ticket._id.toHexString(),
    number: ticket.number,
    subject: ticket.subject,
    status: ticket.status,
    createdAt: ticket.createdAt.toISOString(),
    updatedAt: ticket.updatedAt.toISOString(),
    resolvedAt: ticket.resolvedAt?.toISOString() ?? null,
    closedAt: ticket.closedAt?.toISOString() ?? null,
  };
}

export function toCustomerTicketDetailDto(
  ticket: TicketDocument,
  attachments: readonly AttachmentDto[] = [],
): CustomerTicketDetailDto {
  return {
    ...toCustomerTicketSummaryDto(ticket),
    description: ticket.description,
    attachments: [...attachments],
  };
}

export function toCustomerMessageDto(
  message: MessageDocument,
  authorName: string,
  attachments: readonly AttachmentDto[] = [],
): CustomerMessageDto {
  return {
    id: message._id.toHexString(),
    body: message.body,
    senderType: message.senderType,
    authorName,
    attachments: [...attachments],
    createdAt: message.createdAt.toISOString(),
  };
}
