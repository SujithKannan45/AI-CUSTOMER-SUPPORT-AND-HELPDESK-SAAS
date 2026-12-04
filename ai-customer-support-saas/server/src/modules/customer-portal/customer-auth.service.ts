import type { Request } from 'express';
import { Types } from 'mongoose';

import { env } from '../../config/env.config.js';
import { AppError } from '../../core/errors/app-error.js';
import { CustomerModel } from '../customers/customer.model.js';
import {
  duplicateCustomerEmailError,
  isDuplicateCustomerEmailError,
} from '../customers/customer.repository.js';
import type { CustomerDocument } from '../customers/customer.types.js';
import { deliverCustomerAuthEmail } from '../notifications/email/email-delivery.service.js';
import { findWorkspaceById } from '../workspaces/workspace.repository.js';
import type { WorkspaceDocument } from '../workspaces/workspace.types.js';

import {
  issueCustomerAuthToken,
  consumeCustomerAuthToken,
  revokeCustomerAuthTokens,
} from './customer-auth-token.repository.js';
import type { CustomerAuthTokenPurpose } from './customer-auth-token.types.js';
import {
  buildCustomerPasswordChangedEmail,
  buildCustomerPasswordResetEmail,
  buildCustomerVerificationEmail,
} from './customer-auth.emails.js';
import type {
  CustomerForgotPasswordInput,
  CustomerLoginInput,
  CustomerProfileUpdateInput,
  CustomerRegisterInput,
  CustomerResendVerificationInput,
  CustomerResetPasswordInput,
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
  type CustomerRegistrationPayload,
  type CustomerTokensDto,
} from './customer-portal.dto.js';
import {
  createCustomerSession,
  familyOfRevokedSession,
  findLiveCustomerSession,
  markCustomerSessionRotated,
  revokeAllCustomerSessions,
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
 * Customer-portal authentication and account-security flows.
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
 * Account security (Prompt 27):
 * - Registration creates/claims an UNVERIFIED account, sends a single-use
 *   verification link and does NOT start a session.
 * - Login refuses an unverified account with a structured 403 before any
 *   session exists, so the frontend can offer "resend verification".
 * - Password recovery issues a short-lived single-use reset link only for a
 *   verified, credentialed, active account; consuming it re-hashes the
 *   password, revokes every portal session AND bumps `credentialVersion`, which
 *   invalidates already-issued access tokens. Workspace sessions are untouched.
 * - Raw tokens never leave the email renderer; only SHA-256 hashes are stored.
 * - Public recovery endpoints answer identically for unknown/known addresses.
 *
 * Security invariants (unchanged from Prompt 26):
 * - Anti-enumeration on login: unknown email and wrong password produce the
 *   same 401, and bcrypt always runs (dummy hash for unknown accounts).
 * - Refresh rotation, reuse detection and family revocation mirror the staff
 *   session design but live in the customer session collection.
 */

/** Uniform credential failure — never distinguishes unknown email from bad password. */
const INVALID_CREDENTIALS = 'Invalid email or password';

/** Structured, safe response that tells the UI verification is outstanding. */
const VERIFICATION_REQUIRED_CODE = 'EMAIL_VERIFICATION_REQUIRED';
const VERIFICATION_REQUIRED_MESSAGE =
  'Verify your email address before signing in. Request a new verification link if yours expired.';

const INVALID_VERIFICATION_MESSAGE =
  'This verification link is invalid or has expired. Request a new one.';
const INVALID_RESET_MESSAGE = 'This password reset link is invalid or has expired. Request a new one.';

/**
 * A real bcrypt hash of a throwaway value, compared for unknown accounts so
 * response timing does not disclose whether the email exists.
 */
const DUMMY_PASSWORD_HASH =
  '$2a$12$invalidsaltinvalidsaltinvalidsaltinvalidsaltinvalidsa';

/** Per-account cooldown between two account-security emails. */
const EMAIL_COOLDOWN_MS = env.CUSTOMER_AUTH_EMAIL_COOLDOWN_SECONDS * 1000;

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
  const accessToken = await signCustomerAccessToken(
    customer._id.toHexString(),
    customer.credentialVersion,
  );

  return {
    refreshToken: session.rawToken,
    tokens: {
      accessToken,
      expiresIn: CUSTOMER_ACCESS_TTL,
      refreshInCookie: true,
    },
  };
}

// ── Account-security email delivery ─────────────────────────────────────────

interface AccountEmailPlan {
  readonly templateKey: 'customer.auth.verify_email' | 'customer.auth.password_reset';
  readonly ledgerTitle: string;
  readonly ledgerBody: string;
}

/**
 * Issues one single-use token and sends its link through the shared email
 * delivery ledger/provider. Returns whether the provider ACCEPTED the message
 * and whether a token was issued at all (the per-account cooldown can decline).
 *
 * Never throws for provider failures: the caller decides what to tell the
 * customer, and the token stays valid so a later retry of the same link works.
 */
async function sendCustomerAccountEmail(input: {
  workspace: WorkspaceDocument;
  customer: CustomerDocument;
  purpose: CustomerAuthTokenPurpose;
}): Promise<{ issued: boolean; accepted: boolean }> {
  const email = input.customer.email;
  if (email === undefined || email.length === 0) {
    return { issued: false, accepted: false };
  }

  const issued = await issueCustomerAuthToken({
    workspaceId: input.workspace._id,
    customerId: input.customer._id,
    email,
    purpose: input.purpose,
    cooldownMs: EMAIL_COOLDOWN_MS,
  });
  if (issued === null) return { issued: false, accepted: false };

  const expiresInMinutes = Math.max(
    1,
    Math.round((issued.expiresAt.getTime() - Date.now()) / 60_000),
  );
  const context = {
    workspaceName: input.workspace.name,
    workspaceSlug: input.workspace.slug,
    customerName: input.customer.name,
    rawToken: issued.rawToken,
    expiresInMinutes,
  };
  const rendered =
    input.purpose === 'verify_email'
      ? buildCustomerVerificationEmail(context)
      : buildCustomerPasswordResetEmail(context);

  const plan: AccountEmailPlan =
    input.purpose === 'verify_email'
      ? {
          templateKey: 'customer.auth.verify_email',
          ledgerTitle: `Verify your email for ${input.workspace.name}`,
          ledgerBody: `Verification link sent. It expires in ${expiresInMinutes} minutes and can be used once.`,
        }
      : {
          templateKey: 'customer.auth.password_reset',
          ledgerTitle: `Reset your ${input.workspace.name} password`,
          ledgerBody: `Password reset link sent. It expires in ${expiresInMinutes} minutes and can be used once.`,
        };

  const outcome = await deliverCustomerAuthEmail({
    workspaceId: input.workspace._id,
    customerId: input.customer._id,
    to: email,
    templateKey: plan.templateKey,
    // Ledger content is content-safe: no token, no link (see email delivery).
    title: plan.ledgerTitle.slice(0, 200),
    body: plan.ledgerBody.slice(0, 500),
    // One ledger row per ISSUED link: re-issuing reuses the token row id, so
    // the issuance timestamp is part of the idempotency key.
    eventKey: `customer-auth:${input.purpose}:${issued.id.toHexString()}:${issued.issuedAt.getTime()}`,
    message: { subject: rendered.subject, text: rendered.text, html: rendered.html },
  });

  return { issued: true, accepted: outcome.accepted };
}

// ── Registration ─────────────────────────────────────────────────────────────

export interface CustomerRegistrationResult {
  readonly payload: CustomerRegistrationPayload;
}

/**
 * Creates or claims an unverified account and sends the verification link.
 * Deliberately returns NO tokens: an unverified customer cannot hold a usable
 * portal session.
 */
export async function registerCustomer(
  workspace: WorkspaceDocument,
  input: CustomerRegisterInput,
  request: Request,
): Promise<CustomerRegistrationResult> {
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
    // stay attached to the same customer id (no duplicate profile). The new
    // credential is unverified until the emailed link is consumed.
    customer = await CustomerModel.findOneAndUpdate(
      {
        workspaceId: workspace._id,
        _id: existing._id,
        deletedAt: null,
        // Only an unclaimed record may be claimed; a concurrent claim matches
        // nothing and is reported as the same conflict below.
        passwordHash: { $exists: false },
      },
      { $set: { passwordHash, emailVerified: false } },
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
        emailVerified: false,
      });
    } catch (error) {
      if (isDuplicateCustomerEmailError(error)) {
        throw duplicateCustomerEmailError();
      }
      throw error;
    }
  }

  const delivery = await sendCustomerAccountEmail({
    workspace,
    customer,
    purpose: 'verify_email',
  });

  recordCustomerPortalAudit({
    action: CUSTOMER_PORTAL_AUDIT_ACTIONS.registered,
    workspaceId: workspace._id,
    actorId: customer._id,
    resourceType: 'customer',
    resourceId: customer._id.toHexString(),
    metadata: {
      claimedExistingRecord: claimed,
      verificationEmailAccepted: delivery.accepted,
    },
    request,
  });

  return {
    payload: {
      customer: toCustomerProfileDto(customer),
      workspace: toPortalWorkspaceDto(workspace),
      emailVerificationRequired: true,
      verificationEmailAccepted: delivery.accepted,
    },
  };
}

// ── Email verification ───────────────────────────────────────────────────────

/**
 * Consumes a verification token inside the workspace resolved from the slug and
 * marks the account verified. Repeated, expired, foreign-tenant or already
 * consumed tokens all fail with the same 400 (no oracle).
 */
export async function verifyCustomerEmail(
  workspace: WorkspaceDocument,
  rawToken: string,
  request: Request,
): Promise<CustomerProfilePayload> {
  const consumed = await consumeCustomerAuthToken({
    workspaceId: workspace._id,
    purpose: 'verify_email',
    rawToken,
  });
  if (consumed === null) {
    throw new AppError(INVALID_VERIFICATION_MESSAGE, {
      statusCode: 400,
      code: 'INVALID_VERIFICATION_TOKEN',
    });
  }

  const customer = await CustomerModel.findOneAndUpdate(
    { workspaceId: workspace._id, _id: consumed.customerId, deletedAt: null },
    { $set: { emailVerified: true } },
    { new: true },
  );
  if (customer === null) {
    throw new AppError(INVALID_VERIFICATION_MESSAGE, {
      statusCode: 400,
      code: 'INVALID_VERIFICATION_TOKEN',
    });
  }

  recordCustomerPortalAudit({
    action: CUSTOMER_PORTAL_AUDIT_ACTIONS.emailVerified,
    workspaceId: workspace._id,
    actorId: customer._id,
    resourceType: 'customer',
    resourceId: customer._id.toHexString(),
    request,
  });

  return {
    customer: toCustomerProfileDto(customer),
    workspace: toPortalWorkspaceDto(workspace),
  };
}

/**
 * Re-sends a verification link for an unverified credentialed account.
 *
 * Anti-enumeration: unknown emails, already-verified accounts, blocked accounts
 * and the per-account cooldown all produce the SAME accepted response, and no
 * delivery outcome is disclosed (that would reveal account existence).
 */
export async function resendCustomerVerificationEmail(
  workspace: WorkspaceDocument,
  input: CustomerResendVerificationInput,
  request: Request,
): Promise<void> {
  const customer = await CustomerModel.findOne({
    workspaceId: workspace._id,
    email: input.email,
  }).select('+passwordHash');

  if (
    customer === null ||
    customer.passwordHash === undefined ||
    customer.emailVerified ||
    customer.status !== 'active'
  ) {
    return;
  }

  const delivery = await sendCustomerAccountEmail({
    workspace,
    customer,
    purpose: 'verify_email',
  });

  if (delivery.issued) {
    recordCustomerPortalAudit({
      action: CUSTOMER_PORTAL_AUDIT_ACTIONS.verificationEmailSent,
      workspaceId: workspace._id,
      actorId: customer._id,
      resourceType: 'customer',
      resourceId: customer._id.toHexString(),
      metadata: { accepted: delivery.accepted },
      request,
    });
  }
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

  if (!customer.emailVerified) {
    // Credentials were correct, so this discloses nothing an attacker with the
    // email alone could use; it is the one response the UI needs to offer
    // "resend verification". NO session or refresh token is created.
    recordCustomerPortalAudit({
      action: CUSTOMER_PORTAL_AUDIT_ACTIONS.loginFailed,
      workspaceId: workspace._id,
      actorId: customer._id,
      resourceType: 'customer',
      resourceId: customer._id.toHexString(),
      metadata: { reason: 'email_unverified' },
      request,
    });
    throw new AppError(VERIFICATION_REQUIRED_MESSAGE, {
      statusCode: 403,
      code: VERIFICATION_REQUIRED_CODE,
    });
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

// ── Password recovery ────────────────────────────────────────────────────────

/**
 * Requests a password-reset link. Only a verified, credentialed, active account
 * receives mail; the caller answers identically in every case.
 */
export async function requestCustomerPasswordReset(
  workspace: WorkspaceDocument,
  input: CustomerForgotPasswordInput,
  request: Request,
): Promise<void> {
  const customer = await CustomerModel.findOne({
    workspaceId: workspace._id,
    email: input.email,
  }).select('+passwordHash');

  if (
    customer === null ||
    customer.passwordHash === undefined ||
    !customer.emailVerified ||
    customer.status !== 'active'
  ) {
    return;
  }

  const delivery = await sendCustomerAccountEmail({
    workspace,
    customer,
    purpose: 'password_reset',
  });

  if (delivery.issued) {
    recordCustomerPortalAudit({
      action: CUSTOMER_PORTAL_AUDIT_ACTIONS.passwordResetRequested,
      workspaceId: workspace._id,
      actorId: customer._id,
      resourceType: 'customer',
      resourceId: customer._id.toHexString(),
      metadata: { accepted: delivery.accepted },
      request,
    });
  }
}

/**
 * Consumes a reset token (atomic, single use, workspace-scoped), re-hashes the
 * password and revokes every existing customer session.
 *
 * `credentialVersion` is bumped in the same single-document write, which makes
 * every already-issued portal ACCESS token invalid (the middleware compares the
 * claim with the stored value). Workspace (staff) sessions are never touched.
 */
export async function resetCustomerPassword(
  workspace: WorkspaceDocument,
  input: CustomerResetPasswordInput,
  request: Request,
): Promise<void> {
  const consumed = await consumeCustomerAuthToken({
    workspaceId: workspace._id,
    purpose: 'password_reset',
    rawToken: input.token,
  });
  if (consumed === null) {
    throw new AppError(INVALID_RESET_MESSAGE, {
      statusCode: 400,
      code: 'INVALID_RESET_TOKEN',
    });
  }

  const customer = await CustomerModel.findOne({
    workspaceId: workspace._id,
    _id: consumed.customerId,
    deletedAt: null,
  }).select('+passwordHash');
  if (customer === null || customer.status !== 'active') {
    throw new AppError(INVALID_RESET_MESSAGE, {
      statusCode: 400,
      code: 'INVALID_RESET_TOKEN',
    });
  }

  const passwordHash = await hashPassword(input.password);
  const updated = await CustomerModel.findOneAndUpdate(
    { workspaceId: workspace._id, _id: customer._id },
    { $set: { passwordHash }, $inc: { credentialVersion: 1 } },
    { new: true },
  );
  if (updated === null) {
    throw new AppError(INVALID_RESET_MESSAGE, {
      statusCode: 400,
      code: 'INVALID_RESET_TOKEN',
    });
  }

  // The old credential may be compromised: every live portal session dies now,
  // and any other outstanding reset link is invalidated.
  const revokedSessions = await revokeAllCustomerSessions(customer._id);
  await revokeCustomerAuthTokens(customer._id, 'password_reset');

  recordCustomerPortalAudit({
    action: CUSTOMER_PORTAL_AUDIT_ACTIONS.passwordReset,
    workspaceId: workspace._id,
    actorId: customer._id,
    resourceType: 'customer',
    resourceId: customer._id.toHexString(),
    metadata: { revokedSessions, credentialVersion: updated.credentialVersion },
    request,
  });

  // Optional confirmation mail — best effort, never blocks the reset and
  // carries no link or token.
  if (customer.email !== undefined && customer.email.length > 0) {
    const confirmation = buildCustomerPasswordChangedEmail({
      workspaceName: workspace.name,
      customerName: customer.name,
    });
    await deliverCustomerAuthEmail({
      workspaceId: workspace._id,
      customerId: customer._id,
      to: customer.email,
      templateKey: 'customer.auth.password_changed',
      title: `Your ${workspace.name} password was changed`.slice(0, 200),
      body: 'The customer portal password was changed and all previous sessions were signed out.',
      eventKey: `customer-auth:password_changed:${customer._id.toHexString()}:${Date.now()}`,
      message: {
        subject: confirmation.subject,
        text: confirmation.text,
        html: confirmation.html,
      },
    });
  }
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
    !customer.emailVerified ||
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
    accessToken: await signCustomerAccessToken(
      stored.customerId.toHexString(),
      customer.credentialVersion,
    ),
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
