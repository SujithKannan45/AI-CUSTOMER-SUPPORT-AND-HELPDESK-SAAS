import { Types } from 'mongoose';

import { CustomerSessionModel } from './customer-session.model.js';
import { CUSTOMER_REFRESH_TTL_SECONDS, generateOpaqueToken, hashToken } from './customer.tokens.js';

/**
 * Persistence for customer-portal sessions — the ONLY module that touches the
 * `customer_sessions` collection.
 *
 * Rules (mirrors the staff refresh-token repository, different collection):
 * - Raw tokens never touch the database; only SHA-256 hashes.
 * - "Live" always means unrevoked AND unexpired, so an expired or revoked
 *   session is indistinguishable from a missing one.
 * - Rotation is two guarded writes and reuse of a consumed token is resolved
 *   by the caller through `familyOfRevokedSession`.
 */

export interface IssuedCustomerSession {
  readonly rawToken: string;
  readonly id: Types.ObjectId;
  readonly familyId: Types.ObjectId;
  readonly expiresAt: Date;
}

export interface CreateCustomerSessionInput {
  readonly workspaceId: Types.ObjectId;
  readonly customerId: Types.ObjectId;
  readonly familyId?: Types.ObjectId;
  readonly ip?: string;
  readonly userAgent?: string;
}

export async function createCustomerSession(
  input: CreateCustomerSessionInput,
): Promise<IssuedCustomerSession> {
  const rawToken = generateOpaqueToken();
  const familyId = input.familyId ?? new Types.ObjectId();
  const expiresAt = new Date(Date.now() + CUSTOMER_REFRESH_TTL_SECONDS * 1000);

  const doc = await CustomerSessionModel.create({
    workspaceId: input.workspaceId,
    customerId: input.customerId,
    tokenHash: hashToken(rawToken),
    expiresAt,
    familyId,
    ...(input.ip !== undefined ? { ip: input.ip } : {}),
    ...(input.userAgent !== undefined ? { userAgent: input.userAgent } : {}),
  });

  return { rawToken, id: doc._id, familyId, expiresAt };
}

export interface StoredCustomerSession {
  readonly id: Types.ObjectId;
  readonly workspaceId: Types.ObjectId;
  readonly customerId: Types.ObjectId;
  readonly familyId: Types.ObjectId;
  readonly expiresAt: Date;
}

/** Resolves a LIVE session by raw token; null for unknown/revoked/expired. */
export async function findLiveCustomerSession(
  rawToken: string,
): Promise<StoredCustomerSession | null> {
  const doc = await CustomerSessionModel.findOne({ tokenHash: hashToken(rawToken) }).select(
    '+tokenHash',
  );
  if (doc === null) return null;
  if (doc.revokedAt !== null || doc.expiresAt.getTime() <= Date.now()) return null;
  return {
    id: doc._id,
    workspaceId: doc.workspaceId,
    customerId: doc.customerId,
    familyId: doc.familyId,
    expiresAt: doc.expiresAt,
  };
}

/** Returns the family of a token that exists but is no longer live (reuse path). */
export async function familyOfRevokedSession(rawToken: string): Promise<Types.ObjectId | null> {
  const doc = await CustomerSessionModel.findOne({ tokenHash: hashToken(rawToken) }).select(
    '+tokenHash',
  );
  return doc !== null ? doc.familyId : null;
}

export async function revokeCustomerSession(id: Types.ObjectId): Promise<void> {
  await CustomerSessionModel.updateOne(
    { _id: id, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
}

export async function revokeCustomerSessionFamily(familyId: Types.ObjectId): Promise<void> {
  await CustomerSessionModel.updateMany(
    { familyId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
}

/** Revokes every live portal session of one customer (logout-all / reset). */
export async function revokeAllCustomerSessions(customerId: Types.ObjectId): Promise<number> {
  const result = await CustomerSessionModel.updateMany(
    { customerId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
  return result.modifiedCount;
}

/** Marks a session rotated and links its successor (single scoped write). */
export async function markCustomerSessionRotated(
  id: Types.ObjectId,
  successorId: Types.ObjectId,
): Promise<void> {
  await CustomerSessionModel.updateOne(
    { _id: id, revokedAt: null },
    { $set: { revokedAt: new Date(), rotatedTo: successorId, lastUsedAt: new Date() } },
  );
}

export async function touchCustomerSession(id: Types.ObjectId): Promise<void> {
  await CustomerSessionModel.updateOne({ _id: id }, { $set: { lastUsedAt: new Date() } });
}
