import { Schema, model } from 'mongoose';

import type { CustomerSessionDocument } from './customer-portal.types.js';

/**
 * CustomerSession — one active customer-portal login (device/browser).
 *
 * Deliberately a SEPARATE collection from the staff `refresh_tokens`:
 * - `customerId` references a Customer, never a User, so a customer session
 *   can never be resolved as a workspace session (identity separation is a
 *   database fact, not a naming convention).
 * - The RAW refresh token is never stored; only its SHA-256 hash.
 * - Rotation marks the used record revoked and links its successor. Reuse of a
 *   rotated token revokes the whole family (detect-theft, RFC 6819).
 * - `workspaceId` is captured at login and re-verified on refresh, so a
 *   portal session can never be replayed under another tenant's slug.
 */
const customerSessionSchema = new Schema<CustomerSessionDocument>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: [true, 'Workspace reference is required'],
    },
    customerId: {
      type: Schema.Types.ObjectId,
      ref: 'Customer',
      required: [true, 'Customer reference is required'],
    },
    /** SHA-256 hex of the raw token (select:false; raw values never persist). */
    tokenHash: {
      type: String,
      required: [true, 'Token hash is required'],
      select: false,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    /** Set on logout, rotation, reuse detection or credential reset. */
    revokedAt: {
      type: Date,
      default: null,
    },
    /** Successor session id when this token was consumed by rotation. */
    rotatedTo: {
      type: Schema.Types.ObjectId,
      ref: 'CustomerSession',
      default: null,
    },
    familyId: {
      type: Schema.Types.ObjectId,
      required: true,
    },
    ip: {
      type: String,
      maxlength: 45,
      trim: true,
    },
    userAgent: {
      type: String,
      maxlength: 512,
      trim: true,
    },
    lastUsedAt: {
      type: Date,
    },
  },
  { timestamps: true },
);

customerSessionSchema.index({ tokenHash: 1 }, { unique: true, name: 'uniq_customer_session_hash' });
customerSessionSchema.index({ familyId: 1 }, { name: 'idx_customer_sessions_by_family' });
customerSessionSchema.index(
  { customerId: 1, expiresAt: -1 },
  { name: 'idx_customer_sessions_by_customer' },
);

export const CustomerSessionModel = model<CustomerSessionDocument>(
  'CustomerSession',
  customerSessionSchema,
  'customer_sessions',
);
