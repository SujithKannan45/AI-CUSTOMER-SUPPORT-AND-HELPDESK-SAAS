import { Schema, model } from 'mongoose';

import { EMAIL_PATTERN } from '../../database/schema-validators.js';

import {
  CUSTOMER_AUTH_TOKEN_PURPOSES,
  type CustomerAuthTokenDocument,
} from './customer-auth-token.types.js';

/**
 * CustomerAuthToken — hashed, single-use, expiring tokens for the CUSTOMER
 * portal's email verification and password recovery flows.
 *
 * Security invariants:
 * - The raw token NEVER touches the database (SHA-256 hex only, `select:false`),
 *   never enters an API response and is never logged.
 * - `{ workspaceId, customerId, purpose }` is unique: issuing a new link
 *   REPLACES the previous one, so only the newest email can work.
 * - Expiry is checked in every consuming query (`expiresAt: { $gt: now }`)
 *   and, independently, by a TTL index that only performs housekeeping — an
 *   expired token fails even if Mongo has not deleted the row yet.
 * - Workspace association is a required field and part of every lookup, so a
 *   token minted in workspace A is unusable through workspace B's portal slug.
 */
const customerAuthTokenSchema = new Schema<CustomerAuthTokenDocument>(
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
    email: {
      type: String,
      required: [true, 'Token email is required'],
      lowercase: true,
      trim: true,
      maxlength: 254,
      match: [EMAIL_PATTERN, 'Token email is not a valid address'],
    },
    purpose: {
      type: String,
      enum: CUSTOMER_AUTH_TOKEN_PURPOSES,
      required: true,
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
    /** Set on successful consumption — one-time use is enforced here. */
    consumedAt: {
      type: Date,
      default: null,
    },
    /** Set when a newer token supersedes this one (or the credential resets). */
    revokedAt: {
      type: Date,
      default: null,
    },
    lastIssuedAt: {
      type: Date,
      required: true,
    },
  },
  { timestamps: true },
);

customerAuthTokenSchema.index(
  { workspaceId: 1, customerId: 1, purpose: 1 },
  { unique: true, name: 'uniq_customer_auth_token_per_purpose' },
);
customerAuthTokenSchema.index(
  { workspaceId: 1, purpose: 1, tokenHash: 1 },
  { name: 'idx_customer_auth_token_lookup' },
);
/** Housekeeping only — application queries always validate expiry themselves. */
customerAuthTokenSchema.index(
  { expiresAt: 1 },
  { name: 'ttl_customer_auth_token_expiry', expireAfterSeconds: 0 },
);

export const CustomerAuthTokenModel = model<CustomerAuthTokenDocument>(
  'CustomerAuthToken',
  customerAuthTokenSchema,
  'customer_auth_tokens',
);
