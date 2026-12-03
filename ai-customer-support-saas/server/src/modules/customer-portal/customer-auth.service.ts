import type { Request } from 'express';
import { Types } from 'mongoose';

import { AppError } from '../../core/errors/app-error.js';
import { CustomerModel } from '../customers/customer.model.js';
import {
  duplicateCustomerEmailError,
  isDuplicateCustomerEmailError,
} from '../customers/customer.repository.js';
import type { CustomerDocument } from '../customers/customer.types.js';
import { findWorkspaceById } from '../workspaces/workspace.repository.js';
import type { WorkspaceDocument } from '../workspaces/workspace.types.js';

import type {
  CustomerLoginInput,
  CustomerProfileUpdateInput,
  CustomerRegisterInput,
} from './customer-auth.validation.js';
import {
  CUSTOMER_PORTAL_AUDIT_ACTIONS,
  recordCustomerPortalAudit,
} from './customer-portal.audit.js';
import {
  toCustomerProfileDto,
  toPortalWorkspaceDto,
  type CustomerAuthPayload,
  type CustomerProfilePayload,
  type CustomerTokensDto,
} from './customer-portal.dto.js';
import {
  createCustomerSession,
  familyOfRevokedSession,
  findLiveCustomerSession,
  markCustomerSessionRotated,
  revokeCustomerSession,
  revokeCustomerSessionFamily,
  touchCustomerSession,
} from './customer-session.repository.js';
import {
  CUSTOMER_ACCESS_TTL,
  hashPassword,
  signCustomerAccessToken,
  verifyPassword,
} from './customer.tokens.js';

/**
 * Customer-portal authentication flows.
 *
 * Identity model: the credential lives on the EXISTING `Customer` record
 * (workspace-scoped end-user profile), never on a `User` and never in a second
 * shadow profile. That keeps tickets, conversations and message history
 * attached to the same customer id without backfills or duplicate records.
 *
 * Association: the workspace comes from the validated portal SLUG
 * (`requirePortalWorkspace`), so a customer can only ever create/log in to an
 * account inside the tenant whose portal they are using. Body payloads cannot
 * carry a workspace or customer id (strict schemas).
 *
 * Linking rule: if a staff-managed customer record already exists in THIS
 * workspace with the same email and no credential, registration CLAIMS that
 * record (the profile, its tickets and its history stay intact). A record that
 * already has a credential is never overwritten — registration answers 409 and
 * points at sign-in.
 *
 * Security invariants:
 * - Anti-enumeration on login: unknown email and wrong password produce the
 *   same 401, and bcrypt always runs (dummy hash for unknown accounts).
 * - No email-verification or password-reset flow exists for customers: real
 *   delivery is not verified in this deployment, so nothing pretends an email
 *   was sent. See docs/customer-portal.md for the production requirement.
 * - Refresh rotation, reuse detection and family revocation mirror the staff
 *   session design but live in the customer session collection.
 */

/** Uniform credential failure — never distinguishes unknown email from bad password. */
const INVALID_CREDENTIALS = 'Invalid email or password';

/**
 * A real bcrypt hash of a throwaway value, compared for unknown accounts so
 * response timing does not disclose whether the email exists.
 */
const DUMMY_PASSWORD_HASH =
  '$2a$12$invalidsaltinvalidsaltinvalidsaltinvalidsaltinvalidsa';

function requestContext(request: Request): { ip?: string; userAgent?: string } {
  return {
    ...(request.ip !== undefined ? { ip: request.ip } : {}),
    ...(typeof request.headers['user-agent'] === 'string'
      ? { userAgent: request.headers['user-agent'].slice(0, 512) }
      : {}),
  };
}

export interface CustomerAuthResult {
  readonly payload: CustomerAuthPayload;
  /** Raw refresh token — handed to the controller exactly once (HttpOnly cookie). */
  readonly refreshToken: string;
}

/** Issues a NEW customer session family and its access token. */
async function issueCustomerSession(
  customer: CustomerDocument,
  request: Request,
): Promise<{ tokens: CustomerTokensDto; refreshToken: string }> {
  const session = await createCustomerSession({
    workspaceId: customer.workspaceId,
    customerId: customer._id,
    ...requestContext(request),
  });
  const accessToken = await signCustomerAccessToken(customer._id.toHexString());

  return {
    refreshToken: session.rawToken,
    tokens: {
      accessToken,
      expiresIn: CUSTOMER_ACCESS_TTL,
      refreshInCookie: true,
    },
  };
}

// ── Registration ─────────────────────────────────────────────────────────────

export async function registerCustomer(
  workspace: WorkspaceDocument,
  input: CustomerRegisterInput,
  request: Request,
): Promise<CustomerAuthResult> {
  const existing = await CustomerModel.findOne({
    workspaceId: workspace._id,
    email: input.email,
  }).select('+passwordHash');

  const passwordHash = await hashPassword(input.password);

  let customer: CustomerDocument | null;
  let claimed = false;

  if (existing !== null) {
    if (existing.passwordHash !== undefined) {
      // The credential already exists: never overwrite it from a public form.
      throw AppError.conflict(
        'A customer account already exists for this email. Sign in instead.',
      );
    }
    if (existing.status === 'blocked') {
      throw AppError.forbidden(
        'This customer account is blocked. Contact the support team.',
      );
    }

    // Claim the staff-managed record: the profile, its tickets and its history
    // stay attached to the same customer id (no duplicate profile).
    customer = await CustomerModel.findOneAndUpdate(
      {
        workspaceId: workspace._id,
        _id: existing._id,
        deletedAt: null,
        // Only an unclaimed record may be claimed; a concurrent claim matches
        // nothing and is reported as the same conflict below.
        passwordHash: { $exists: false },
      },
      { $set: { passwordHash, lastLoginAt: new Date() } },
      { new: true },
    );
    claimed = true;
    if (customer === null) {
      // Another request claimed it between the read and the write.
      throw AppError.conflict(
        'A customer account already exists for this email. Sign in instead.',
      );
    }
  } else {
    try {
      customer = await CustomerModel.create({
        workspaceId: workspace._id,
        name: input.name,
        email: input.email,
        passwordHash,
        status: 'active',
        lastLoginAt: new Date(),
      });
    } catch (error) {
      if (isDuplicateCustomerEmailError(error)) {
        throw duplicateCustomerEmailError();
      }
      throw error;
    }
  }

  const { tokens, refreshToken } = await issueCustomerSession(customer, request);

  recordCustomerPortalAudit({
    action: CUSTOMER_PORTAL_AUDIT_ACTIONS.registered,
    workspaceId: workspace._id,
    actorId: customer._id,
    resourceType: 'customer',
    resourceId: customer._id.toHexString(),
    metadata: { claimedExistingRecord: claimed },
    request,
  });

  return {
    payload: {
      customer: toCustomerProfileDto(customer),
      workspace: toPortalWorkspaceDto(workspace),
      tokens,
    },
    refreshToken,
  };
}

// ── Login ────────────────────────────────────────────────────────────────────

export async function loginCustomer(
  workspace: WorkspaceDocument,
  input: CustomerLoginInput,
  request: Request,
): Promise<CustomerAuthResult> {
  const customer = await CustomerModel.findOne({
    workspaceId: workspace._id,
    email: input.email,
  }).select('+passwordHash');

  // Always compare something so timing cannot reveal whether the email exists.
  const passwordOk = await verifyPassword(
    input.password,
    customer?.passwordHash ?? DUMMY_PASSWORD_HASH,
  );

  if (customer === null || customer.passwordHash === undefined || !passwordOk) {
    recordCustomerPortalAudit({
      action: CUSTOMER_PORTAL_AUDIT_ACTIONS.loginFailed,
      workspaceId: workspace._id,
      actorId: new Types.ObjectId(),
      resourceType: 'customer',
      metadata: { reason: 'invalid_credentials' },
      request,
    });
    throw AppError.unauthorized(INVALID_CREDENTIALS);
  }

  if (customer.status !== 'active') {
    recordCustomerPortalAudit({
      action: CUSTOMER_PORTAL_AUDIT_ACTIONS.loginFailed,
      workspaceId: workspace._id,
      actorId: customer._id,
      resourceType: 'customer',
      resourceId: customer._id.toHexString(),
      metadata: { reason: 'blocked' },
      request,
    });
    throw AppError.forbidden('This customer account is blocked. Contact the support team.');
  }

  const updated = await CustomerModel.findOneAndUpdate(
    { workspaceId: workspace._id, _id: customer._id, deletedAt: null },
    { $set: { lastLoginAt: new Date() } },
    { new: true },
  );
  if (updated === null) throw AppError.unauthorized(INVALID_CREDENTIALS);

  const { tokens, refreshToken } = await issueCustomerSession(updated, request);

  recordCustomerPortalAudit({
    action: CUSTOMER_PORTAL_AUDIT_ACTIONS.login,
    workspaceId: workspace._id,
    actorId: updated._id,
    resourceType: 'customer',
    resourceId: updated._id.toHexString(),
    request,
  });

  return {
    payload: {
      customer: toCustomerProfileDto(updated),
      workspace: toPortalWorkspaceDto(workspace),
      tokens,
    },
    refreshToken,
  };
}

// ── Refresh ──────────────────────────────────────────────────────────────────

export interface CustomerRefreshResult {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresIn: number;
}

/**
 * Rotates a portal refresh session and issues a new access token.
 *
 * Reuse of an already-rotated/revoked token revokes the whole family (theft
 * detection) — identical semantics to the staff session design.
 */
export async function refreshCustomerSession(
  rawToken: string,
  request: Request,
): Promise<CustomerRefreshResult> {
  const stored = await findLiveCustomerSession(rawToken);
  if (stored === null) {
    const replayedFamily = await familyOfRevokedSession(rawToken);
    if (replayedFamily !== null) {
      await revokeCustomerSessionFamily(replayedFamily);
      recordCustomerPortalAudit({
        action: CUSTOMER_PORTAL_AUDIT_ACTIONS.loginFailed,
        workspaceId: new Types.ObjectId(),
        actorId: new Types.ObjectId(),
        resourceType: 'customer',
        metadata: { reason: 'refresh_token_reuse' },
        request,
      });
    }
    throw AppError.unauthorized('Invalid refresh token');
  }

  const customer = await CustomerModel.findOne({
    workspaceId: stored.workspaceId,
    _id: stored.customerId,
  });
  const workspace = await findWorkspaceById(stored.workspaceId);
  if (
    customer === null ||
    customer.status !== 'active' ||
    workspace === null ||
    workspace.status !== 'active'
  ) {
    await revokeCustomerSession(stored.id);
    throw AppError.unauthorized('Invalid refresh token');
  }

  const successor = await createCustomerSession({
    workspaceId: stored.workspaceId,
    customerId: stored.customerId,
    familyId: stored.familyId,
    ...requestContext(request),
  });
  await markCustomerSessionRotated(stored.id, successor.id);
  await touchCustomerSession(successor.id);

  return {
    accessToken: await signCustomerAccessToken(stored.customerId.toHexString()),
    refreshToken: successor.rawToken,
    expiresIn: CUSTOMER_ACCESS_TTL,
  };
}

// ── Logout ───────────────────────────────────────────────────────────────────

export async function logoutCustomer(
  rawToken: string | undefined,
  request: Request,
): Promise<void> {
  if (rawToken === undefined || rawToken.length === 0) return; // idempotent

  const stored = await findLiveCustomerSession(rawToken);
  if (stored === null) return;

  await revokeCustomerSession(stored.id);
  recordCustomerPortalAudit({
    action: CUSTOMER_PORTAL_AUDIT_ACTIONS.logout,
    workspaceId: stored.workspaceId,
    actorId: stored.customerId,
    resourceType: 'customer',
    resourceId: stored.customerId.toHexString(),
    request,
  });
}

// ── Profile ──────────────────────────────────────────────────────────────────

export function getCustomerProfile(
  customer: CustomerDocument,
  workspace: WorkspaceDocument,
): CustomerProfilePayload {
  return {
    customer: toCustomerProfileDto(customer),
    workspace: toPortalWorkspaceDto(workspace),
  };
}

export async function updateCustomerProfile(
  customer: CustomerDocument,
  workspace: WorkspaceDocument,
  input: CustomerProfileUpdateInput,
  request: Request,
): Promise<CustomerProfilePayload> {
  const set: Record<string, unknown> = {};
  const unset: Record<string, ''> = {};
  if (input.name !== undefined) set['name'] = input.name;
  if (input.phone !== undefined) {
    if (input.phone === null) unset['phone'] = '';
    else set['phone'] = input.phone;
  }

  const updated = await CustomerModel.findOneAndUpdate(
    // Write scope is the customer's OWN workspace (never the path param).
    { workspaceId: customer.workspaceId, _id: customer._id, deletedAt: null },
    {
      ...(Object.keys(set).length > 0 ? { $set: set } : {}),
      ...(Object.keys(unset).length > 0 ? { $unset: unset } : {}),
    },
    { new: true, runValidators: true },
  );
  if (updated === null) throw AppError.notFound('Customer account not found');

  recordCustomerPortalAudit({
    action: CUSTOMER_PORTAL_AUDIT_ACTIONS.profileUpdated,
    workspaceId: workspace._id,
    actorId: customer._id,
    resourceType: 'customer',
    resourceId: customer._id.toHexString(),
    metadata: { fields: Object.keys({ ...set, ...unset }) },
    request,
  });

  return getCustomerProfile(updated, workspace);
}

