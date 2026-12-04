import type { Document, Types } from 'mongoose';

/**
 * One-time customer account-security token workflows.
 *
 * Deliberately a SEPARATE collection from the staff `auth_tokens`: a customer
 * token carries a `workspaceId` + `customerId` (tenant-scoped identity), while
 * a staff token is bound to a platform email. Keeping them apart means a
 * customer token can never be consumed by the workspace auth service (or the
 * reverse) even if a raw value leaked between the two flows.
 */
export const CUSTOMER_AUTH_TOKEN_PURPOSES = ['verify_email', 'password_reset'] as const;
export type CustomerAuthTokenPurpose = (typeof CUSTOMER_AUTH_TOKEN_PURPOSES)[number];

/**
 * One row per (workspace, customer, purpose). Only the SHA-256 hash of the raw
 * token is persisted; `consumedAt`/`revokedAt` make single use explicit and
 * `expiresAt` is validated in the query itself (never only by the TTL monitor).
 */
export interface CustomerAuthTokenDocument extends Document<Types.ObjectId> {
  workspaceId: Types.ObjectId;
  customerId: Types.ObjectId;
  /** Address the link was sent to — a re-issued token must match the account. */
  email: string;
  purpose: CustomerAuthTokenPurpose;
  /** SHA-256 hex of the raw token — never the token itself. */
  tokenHash: string;
  expiresAt: Date;
  consumedAt: Date | null;
  revokedAt: Date | null;
  /** Last time a link was issued; enforces the per-account email cooldown. */
  lastIssuedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}
