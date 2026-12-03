import type { Document, Types } from 'mongoose';

/**
 * Persistence shape of a customer-portal login session (see
 * customer-session.model.ts for the security invariants).
 */
export interface CustomerSessionDocument extends Document<Types.ObjectId> {
  workspaceId: Types.ObjectId;
  customerId: Types.ObjectId;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  rotatedTo: Types.ObjectId | null;
  familyId: Types.ObjectId;
  ip?: string;
  userAgent?: string;
  lastUsedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}
