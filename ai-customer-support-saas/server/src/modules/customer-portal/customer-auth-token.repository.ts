import type { Types } from 'mongoose';

import { CustomerAuthTokenModel } from './customer-auth-token.model.js';
import type { CustomerAuthTokenPurpose } from './customer-auth-token.types.js';
import {
  CUSTOMER_PASSWORD_RESET_TTL_SECONDS,
  CUSTOMER_VERIFY_EMAIL_TTL_SECONDS,
  generateOpaqueToken,
  hashToken,
} from './customer.tokens.js';

/**
 * Persistence for customer one-time tokens — the ONLY module touching
 * `customer_auth_tokens`.
 *
 * Rules (mirrors the staff one-time-token repository, different collection):
 * - Raw token values never touch the database; only SHA-256 hashes.
 * - Issue is REPLACE-ONLY: the unique `(workspace, customer, purpose)` key
 *   guarantees one live link per workflow, and `lastIssuedAt` enforces a
 *   per-account cooldown so a public endpoint cannot be used to spray mail.
 * - Consume is ONE atomic `findOneAndUpdate` that matches only an unconsumed,
 *   unrevoked, unexpired hash in the SAME workspace, so two concurrent
 *   requests can never both succeed.
 * - Tokens are scoped by `workspaceId` in every query: a token issued for
 *   workspace A simply does not exist under workspace B's slug.
 */

export interface IssuedCustomerAuthToken {
  readonly id: Types.ObjectId;
  /** Raw token — handed ONLY to the email renderer, never logged or returned. */
  readonly rawToken: string;
  readonly expiresAt: Date;
  /**
   * Issuance timestamp. Re-issuing replaces the token row, so it is also the
   * only value that distinguishes two consecutive links for the email-delivery
   * ledger's idempotency key (one email per issued link).
   */
  readonly issuedAt: Date;
}

export interface IssueCustomerAuthTokenInput {
  readonly workspaceId: Types.ObjectId;
  readonly customerId: Types.ObjectId;
  readonly email: string;
  readonly purpose: CustomerAuthTokenPurpose;
  /** Minimum interval between two links for this account (0 disables it). */
  readonly cooldownMs: number;
}

function ttlSeconds(purpose: CustomerAuthTokenPurpose): number {
  return purpose === 'verify_email'
    ? CUSTOMER_VERIFY_EMAIL_TTL_SECONDS
    : CUSTOMER_PASSWORD_RESET_TTL_SECONDS;
}

/**
 * Issues a fresh one-time token, replacing any previous link for the same
 * (workspace, customer, purpose). Returns null when the cooldown is still in
 * force — the caller treats that as "no new email", never as an error.
 */
export async function issueCustomerAuthToken(
  input: IssueCustomerAuthTokenInput,
): Promise<IssuedCustomerAuthToken | null> {
  const rawToken = generateOpaqueToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlSeconds(input.purpose) * 1000);
  const cooldownCutoff = new Date(now.getTime() - Math.max(0, input.cooldownMs));

  // Replace an existing row only when its cooldown has elapsed. This is one
  // atomic guarded write, so two simultaneous requests cannot both issue.
  const replaced = await CustomerAuthTokenModel.findOneAndUpdate(
    {
      workspaceId: input.workspaceId,
      customerId: input.customerId,
      purpose: input.purpose,
      lastIssuedAt: { $lte: cooldownCutoff },
    },
    {
      $set: {
        email: input.email,
        tokenHash: hashToken(rawToken),
        expiresAt,
        consumedAt: null,
        revokedAt: null,
        lastIssuedAt: now,
      },
    },
    { new: true },
  );
  if (replaced !== null) {
    return { id: replaced._id, rawToken, expiresAt, issuedAt: now };
  }

  try {
    const created = await CustomerAuthTokenModel.create({
      workspaceId: input.workspaceId,
      customerId: input.customerId,
      email: input.email,
      purpose: input.purpose,
      tokenHash: hashToken(rawToken),
      expiresAt,
      consumedAt: null,
      revokedAt: null,
      lastIssuedAt: now,
    });
    return { id: created._id, rawToken, expiresAt, issuedAt: now };
  } catch (error: unknown) {
    // A row exists but is inside its cooldown: the unique key rejects the
    // insert, which is exactly the "no new email" signal.
    if (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000) {
      return null;
    }
    throw error;
  }
}

export interface ConsumedCustomerAuthToken {
  readonly customerId: Types.ObjectId;
  readonly email: string;
}

/**
 * Atomically consumes a token inside one workspace. Returns null for unknown,
 * foreign-tenant, expired, revoked or already-consumed tokens alike.
 */
export async function consumeCustomerAuthToken(input: {
  readonly workspaceId: Types.ObjectId;
  readonly purpose: CustomerAuthTokenPurpose;
  readonly rawToken: string;
}): Promise<ConsumedCustomerAuthToken | null> {
  const doc = await CustomerAuthTokenModel.findOneAndUpdate(
    {
      workspaceId: input.workspaceId,
      purpose: input.purpose,
      tokenHash: hashToken(input.rawToken),
      consumedAt: null,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    },
    { $set: { consumedAt: new Date() } },
    { new: true },
  ).select('+tokenHash');

  return doc === null ? null : { customerId: doc.customerId, email: doc.email };
}

/** Invalidates every outstanding token of one purpose for a customer. */
export async function revokeCustomerAuthTokens(
  customerId: Types.ObjectId,
  purpose: CustomerAuthTokenPurpose,
): Promise<void> {
  await CustomerAuthTokenModel.updateMany(
    { customerId, purpose, consumedAt: null, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
}

/**
 * Whether a usable link was issued within the cooldown window (test/ops
 * introspection only — no route exposes it).
 */
export async function hasRecentCustomerAuthToken(
  customerId: Types.ObjectId,
  purpose: CustomerAuthTokenPurpose,
  withinMs: number,
): Promise<boolean> {
  const doc = await CustomerAuthTokenModel.findOne({
    customerId,
    purpose,
    lastIssuedAt: { $gt: new Date(Date.now() - withinMs) },
  }).select('_id');
  return doc !== null;
}
