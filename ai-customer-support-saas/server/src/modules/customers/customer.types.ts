import type { Document, Types } from 'mongoose';

/** Customer lifecycle inside a workspace. */
export const CUSTOMER_STATUSES = ['active', 'blocked'] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

/**
 * Customer notification channel preferences (Prompt 28).
 *
 * Embedded on the customer because it is a tiny, bounded, per-customer setting
 * with no independent lifecycle — a separate collection would add a join to
 * every dispatch for two booleans. Scope of each switch:
 * - `inAppEnabled` — portal inbox entries for public staff replies.
 * - `emailEnabled` — the transactional email sent for a public staff reply.
 *
 * Account-security mail (verification, password reset) is NEVER gated by these
 * values: it is sent by the auth flows, not by the notification dispatcher.
 */
export interface CustomerNotificationPreferences {
  inAppEnabled: boolean;
  emailEnabled: boolean;
}

/**
 * Customer — an end user who contacts a workspace for support. Strictly
 * tenant-scoped: belongs to exactly one workspace, never a platform identity.
 *
 * Distinct from `User` (internal staff identity) and from `WorkspaceMember`
 * (customers must never hold internal roles).
 *
 * Conversations, tickets and CSAT scores will reference this document by id —
 * they are NOT embedded here (bounded documents, independent growth rates).
 */
export interface CustomerDocument extends Document<Types.ObjectId> {
  workspaceId: Types.ObjectId;
  name: string;
  /**
   * Optional by design: chat-widget visitors may exist before any email is
   * captured. When present it is validated and unique per workspace (compound
   * index — the same email may exist in different workspaces).
   */
  email?: string;
  phone?: string;
  avatarUrl?: string;
  status: CustomerStatus;
  /**
   * Customer-portal credential (bcrypt hash, `select: false`). Absent for
   * customers that only exist as staff-managed records; set when the customer
   * registers or claims their record through a workspace's customer portal.
   * NEVER returned by any API — only the auth service reads it explicitly.
   */
  passwordHash?: string;
  /**
   * True once email ownership has been proven through the customer portal's
   * verification link (Prompt 27). Unverified accounts cannot sign in; the
   * credential itself still exists so a staff-managed record can be claimed.
   */
  emailVerified: boolean;
  /**
   * Credential generation, embedded in portal access tokens (`cv` claim).
   * Incremented by a password reset so every previously issued access token is
   * rejected without a per-request session lookup.
   */
  credentialVersion: number;
  /** Last successful customer-portal login (portal only, never staff auth). */
  lastLoginAt?: Date;
  /**
   * Notification channel switches (Prompt 28). Absent on records created
   * before this prompt and on staff-managed customers; readers MUST resolve
   * the documented defaults (both enabled) instead of treating `undefined` as
   * "off".
   */
  notificationPreferences?: CustomerNotificationPreferences;
  /** Free-form segmentation labels; bounded (max 20 × 40 chars) in the schema. */
  tags: string[];
  /**
   * Integration key/value bag (e.g. stripeCustomerId, crmId). Values are
   * application-managed — never store secrets, tokens or conversation
   * content here.
   */
  metadata: Map<string, unknown>;
  /** Last time the customer interacted with this workspace (any channel). */
  lastInteractionAt?: Date;
  /**
   * Soft delete (see model): set by the future delete flow; null = live.
   * Default queries exclude non-null values.
   */
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
