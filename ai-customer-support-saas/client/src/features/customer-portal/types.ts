import type { TicketStatus } from '@/features/tickets/types';

/**
 * Client mirrors of the customer-portal contracts
 * (`server/src/modules/customer-portal/customer-portal.dto.ts`).
 *
 * Only fields the portal API actually returns are modelled. Internal
 * ticket/customer-management fields (agent, priority, tags, resolution note,
 * internal notes) are absent by design — the server never sends them.
 */

export interface PortalWorkspace {
  readonly name: string;
  readonly slug: string;
}

export interface CustomerProfile {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly phone: string | null;
  readonly status: 'active' | 'blocked';
  /** True once the emailed verification link has been consumed. */
  readonly emailVerified: boolean;
  readonly lastLoginAt: string | null;
  readonly createdAt: string;
}

export interface CustomerTokens {
  readonly accessToken: string;
  readonly expiresIn: number;
  readonly refreshInCookie: true;
}

export interface CustomerAuthPayload {
  readonly customer: CustomerProfile;
  readonly workspace: PortalWorkspace;
  readonly tokens: CustomerTokens;
}

/**
 * Registration result: no tokens, because an unverified account cannot hold a
 * session. `verificationEmailAccepted` reports provider acceptance truthfully
 * (the development "log" provider accepts without mailing).
 */
export interface CustomerRegistrationPayload {
  readonly customer: CustomerProfile;
  readonly workspace: PortalWorkspace;
  readonly emailVerificationRequired: true;
  readonly verificationEmailAccepted: boolean;
}

/** Generic acknowledgement for the two mail-triggering recovery endpoints. */
export interface CustomerRequestAck {
  readonly requested: true;
  /** Server-owned wording; never asserts that an account exists. */
  readonly message: string;
}

export interface CustomerProfilePayload {
  readonly customer: CustomerProfile;
  readonly workspace: PortalWorkspace;
}

export interface PortalInfoPayload {
  readonly workspace: PortalWorkspace;
}

export interface CustomerTicketSummary {
  readonly id: string;
  readonly number: string;
  readonly subject: string;
  readonly status: TicketStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly resolvedAt: string | null;
  readonly closedAt: string | null;
}

export interface CustomerTicketDetail extends CustomerTicketSummary {
  readonly description: string;
}

export interface CustomerTicketListPayload {
  readonly items: readonly CustomerTicketSummary[];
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

export interface CustomerDashboardPayload {
  readonly counts: CustomerDashboardCounts;
  readonly recent: readonly CustomerTicketSummary[];
}

export type CustomerMessageSender = 'AGENT' | 'CUSTOMER';

export interface CustomerMessage {
  readonly id: string;
  readonly body: string;
  readonly senderType: CustomerMessageSender;
  readonly authorName: string;
  readonly createdAt: string;
}

export interface CustomerMessageListPayload {
  readonly items: readonly CustomerMessage[];
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly hasMore: boolean;
}

/**
 * Customer-portal notifications (Prompt 28).
 *
 * Mirrors `server/src/modules/notifications/customer-notification.dto.ts`: no
 * workspace id, no recipient id, no event key, and no internal-note content
 * (the server never puts any in a customer notification).
 */
export interface CustomerNotification {
  readonly id: string;
  readonly type: string;
  readonly title: string;
  readonly body: string;
  /** Customer notifications always point at one of the customer's own tickets. */
  readonly entityType: 'ticket';
  readonly entityId: string;
  /** null = unread. */
  readonly readAt: string | null;
  readonly createdAt: string;
}

export interface CustomerNotificationListPayload {
  readonly items: readonly CustomerNotification[];
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly hasMore: boolean;
  readonly unreadCount: number;
}

export interface CustomerNotificationPreferences {
  /** Portal inbox entries for public staff replies. */
  readonly inAppEnabled: boolean;
  /** Email sent for public staff replies. Never gates account-security mail. */
  readonly emailEnabled: boolean;
}

export interface CustomerNotificationPreferencesPayload {
  readonly preferences: CustomerNotificationPreferences;
}

export interface CustomerNotificationReadPayload {
  readonly notification: CustomerNotification;
}

export interface CustomerNotificationReadAllPayload {
  readonly markedRead: number;
}

export const CUSTOMER_NOTIFICATION_PAGE_SIZE = 10;

export interface CustomerTicketListQuery {
  readonly page?: number;
  readonly limit?: number;
  readonly status?: TicketStatus;
  readonly search?: string;
}

export interface CustomerRegisterInput {
  readonly name: string;
  readonly email: string;
  readonly password: string;
}

export interface CustomerLoginInput {
  readonly email: string;
  readonly password: string;
}

export const CUSTOMER_TICKET_PAGE_SIZE = 10;
export const CUSTOMER_MESSAGE_PAGE_SIZE = 50;
/** `MAX_MESSAGE_BODY_LENGTH` in customer-portal.validation.ts. */
export const CUSTOMER_MESSAGE_MAX_LENGTH = 10_000;
/** `CUSTOMER_TICKET_DESCRIPTION_MAX` in customer-portal.validation.ts. */
export const CUSTOMER_TICKET_DESCRIPTION_MAX = 10_000;
export const CUSTOMER_TICKET_SUBJECT_MAX = 200;
