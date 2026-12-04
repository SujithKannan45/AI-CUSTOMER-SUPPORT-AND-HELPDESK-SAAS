import type { Request, RequestHandler, Response } from 'express';

import { env } from '../../config/env.config.js';
import { AppError } from '../../core/errors/app-error.js';
import { asyncHandler, sendSuccess } from '../../core/http/api-response.js';
import type { WorkspaceDocument } from '../workspaces/workspace.types.js';

import {
  getCustomerProfile,
  loginCustomer,
  logoutCustomer,
  refreshCustomerSession,
  registerCustomer,
  requestCustomerPasswordReset,
  resendCustomerVerificationEmail,
  resetCustomerPassword,
  updateCustomerProfile,
  verifyCustomerEmail,
} from './customer-auth.service.js';
import type {
  CustomerForgotPasswordInput,
  CustomerLoginInput,
  CustomerProfileUpdateInput,
  CustomerRegisterInput,
  CustomerResendVerificationInput,
  CustomerResetPasswordInput,
  CustomerVerifyEmailInput,
} from './customer-auth.validation.js';
import { toPortalWorkspaceDto } from './customer-portal.dto.js';
import {
  CUSTOMER_COOKIE_PATH,
  CUSTOMER_REFRESH_COOKIE_NAME,
  CUSTOMER_REFRESH_TTL_SECONDS,
} from './customer.tokens.js';

/**
 * Customer-portal auth controllers — HTTP shape only (parse → service →
 * envelope). The refresh token is delivered ONLY as an HttpOnly cookie scoped
 * to `/api/v1/customer-portal`; it is never returned in a JSON body, so page
 * JavaScript (and therefore XSS) cannot read it.
 */

function refreshCookieOptions(): {
  httpOnly: true;
  secure: boolean;
  sameSite: 'strict' | 'lax' | 'none';
  path: string;
  maxAge: number;
  domain?: string;
} {
  return {
    httpOnly: true,
    secure:
      env.COOKIE_SECURE === 'auto' ? env.NODE_ENV === 'production' : env.COOKIE_SECURE === 'true',
    sameSite: env.COOKIE_SAMESITE,
    path: CUSTOMER_COOKIE_PATH,
    maxAge: CUSTOMER_REFRESH_TTL_SECONDS * 1000,
    ...(env.COOKIE_DOMAIN !== undefined ? { domain: env.COOKIE_DOMAIN } : {}),
  };
}

function setRefreshCookie(res: Response, rawToken: string): void {
  res.cookie(CUSTOMER_REFRESH_COOKIE_NAME, rawToken, refreshCookieOptions());
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie(CUSTOMER_REFRESH_COOKIE_NAME, refreshCookieOptions());
}

/** Cookie only: the portal deliberately has no JSON refresh-token fallback. */
function readRefreshToken(req: Request): string | undefined {
  const cookies = req.cookies as Record<string, string | undefined> | undefined;
  const raw = cookies?.[CUSTOMER_REFRESH_COOKIE_NAME];
  return typeof raw === 'string' && raw.length > 0 ? raw : undefined;
}

function portalWorkspace(req: Request): WorkspaceDocument {
  const workspace = req.portal?.workspace;
  if (workspace === undefined) {
    // Composition error: `requirePortalWorkspace` must run first.
    throw AppError.unauthorized();
  }
  return workspace;
}

/**
 * Generic public response for the two mail-triggering recovery endpoints.
 * Wording is deliberate: it describes what MIGHT be sent, never that an
 * account exists — and it is identical in every case (no enumeration).
 */
export const CUSTOMER_RESEND_VERIFICATION_MESSAGE =
  'If an unverified account exists for this email, a new verification link will be sent.';
export const CUSTOMER_FORGOT_PASSWORD_MESSAGE =
  'If an account exists for this email, password reset instructions will be sent.';

/**
 * Registration does NOT start a session: the account is unverified, so no
 * refresh cookie is set and no access token is returned.
 */
export const registerCustomerController: RequestHandler = asyncHandler(async (req, res) => {
  const result = await registerCustomer(
    portalWorkspace(req),
    req.body as CustomerRegisterInput,
    req,
  );
  sendSuccess(res, 201, result.payload, req);
});

export const verifyCustomerEmailController: RequestHandler = asyncHandler(async (req, res) => {
  const payload = await verifyCustomerEmail(
    portalWorkspace(req),
    (req.body as CustomerVerifyEmailInput).token,
    req,
  );
  sendSuccess(res, 200, payload, req);
});

export const resendCustomerVerificationController: RequestHandler = asyncHandler(
  async (req, res) => {
    await resendCustomerVerificationEmail(
      portalWorkspace(req),
      req.body as CustomerResendVerificationInput,
      req,
    );
    sendSuccess(
      res,
      202,
      { requested: true, message: CUSTOMER_RESEND_VERIFICATION_MESSAGE },
      req,
    );
  },
);

export const forgotCustomerPasswordController: RequestHandler = asyncHandler(async (req, res) => {
  await requestCustomerPasswordReset(
    portalWorkspace(req),
    req.body as CustomerForgotPasswordInput,
    req,
  );
  sendSuccess(res, 202, { requested: true, message: CUSTOMER_FORGOT_PASSWORD_MESSAGE }, req);
});

export const resetCustomerPasswordController: RequestHandler = asyncHandler(async (req, res) => {
  await resetCustomerPassword(
    portalWorkspace(req),
    req.body as CustomerResetPasswordInput,
    req,
  );
  sendSuccess(res, 200, { reset: true }, req);
});

export const loginCustomerController: RequestHandler = asyncHandler(async (req, res) => {
  const result = await loginCustomer(portalWorkspace(req), req.body as CustomerLoginInput, req);
  setRefreshCookie(res, result.refreshToken);
  sendSuccess(res, 200, result.payload, req);
});

export const refreshCustomerController: RequestHandler = asyncHandler(async (req, res) => {
  const rawToken = readRefreshToken(req);
  if (rawToken === undefined) {
    throw AppError.unauthorized('Refresh token missing');
  }
  const result = await refreshCustomerSession(rawToken, req);
  setRefreshCookie(res, result.refreshToken);
  sendSuccess(
    res,
    200,
    {
      accessToken: result.accessToken,
      expiresIn: result.expiresIn,
      refreshInCookie: true,
    },
    req,
  );
});

export const logoutCustomerController: RequestHandler = asyncHandler(async (req, res) => {
  await logoutCustomer(readRefreshToken(req), req);
  clearRefreshCookie(res);
  sendSuccess(res, 200, { loggedOut: true }, req);
});

/** Synchronous by nature (no I/O after the middleware loaded the customer). */
export const customerMeController: RequestHandler = (req, res, next) => {
  try {
    const auth = req.customerAuth;
    if (auth === undefined) throw AppError.unauthorized();
    sendSuccess(res, 200, getCustomerProfile(auth.customer, auth.workspace), req);
  } catch (error) {
    next(error);
  }
};

export const customerProfileController: RequestHandler = asyncHandler(async (req, res) => {
  const auth = req.customerAuth;
  if (auth === undefined) throw AppError.unauthorized();
  const payload = await updateCustomerProfile(
    auth.customer,
    auth.workspace,
    req.body as CustomerProfileUpdateInput,
    req,
  );
  sendSuccess(res, 200, payload, req);
});

/** Public portal identity: workspace display name + slug only (never ids). */
export const portalInfoController: RequestHandler = (req, res, next) => {
  try {
    sendSuccess(res, 200, { workspace: toPortalWorkspaceDto(portalWorkspace(req)) }, req);
  } catch (error) {
    next(error);
  }
};
