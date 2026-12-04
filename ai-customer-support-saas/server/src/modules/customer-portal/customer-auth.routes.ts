import { Router } from 'express';

import { sensitiveRouteLimiter } from '../../core/middlewares/index.js';
import { validate } from '../../core/middlewares/validate.middleware.js';

import {
  customerMeController,
  customerProfileController,
  forgotCustomerPasswordController,
  loginCustomerController,
  logoutCustomerController,
  refreshCustomerController,
  registerCustomerController,
  resendCustomerVerificationController,
  resetCustomerPasswordController,
  verifyCustomerEmailController,
} from './customer-auth.controller.js';
import {
  customerForgotPasswordSchema,
  customerLoginSchema,
  customerProfileUpdateSchema,
  customerRegisterSchema,
  customerResendVerificationSchema,
  customerResetPasswordSchema,
  customerVerifyEmailSchema,
} from './customer-auth.validation.js';
import { requireCustomerAuth, requirePortalWorkspace } from './require-customer-auth.middleware.js';

/**
 * Customer-portal auth routes — mounted at
 * `/api/v1/customer-portal/:workspaceSlug/auth` (mergeParams carries the slug).
 *
 * Gate order:
 *   1. requirePortalWorkspace()       → 404 (unknown/archived tenant)
 *   2. sensitiveRouteLimiter         → 429 (credential endpoints)
 *   3. validate(body)                → 422
 *   4. requireCustomerAuth()          → 401 (me/profile only)
 *
 * Every credential endpoint is rate limited with the SAME strict limiter the
 * workspace auth module uses (15 min / 20 attempts per IP). Logout is not
 * sensitive-limited (idempotent, cookie-only) and /me carries the global cap.
 */
export const customerAuthRouter = Router({ mergeParams: true });

const requireWorkspace = requirePortalWorkspace();
const requireCustomer = requireCustomerAuth();

customerAuthRouter.post(
  '/register',
  requireWorkspace,
  sensitiveRouteLimiter,
  validate(customerRegisterSchema),
  registerCustomerController,
);

customerAuthRouter.post(
  '/login',
  requireWorkspace,
  sensitiveRouteLimiter,
  validate(customerLoginSchema),
  loginCustomerController,
);

// ── Account security (Prompt 27) ─────────────────────────────────────────────
// Every one of these is credential-adjacent and takes the SAME strict limiter
// (15 min / 20 requests per IP). The two mail-triggering endpoints additionally
// enforce a per-account cooldown in the service and always answer generically.
customerAuthRouter.post(
  '/verify-email',
  requireWorkspace,
  sensitiveRouteLimiter,
  validate(customerVerifyEmailSchema),
  verifyCustomerEmailController,
);

customerAuthRouter.post(
  '/resend-verification',
  requireWorkspace,
  sensitiveRouteLimiter,
  validate(customerResendVerificationSchema),
  resendCustomerVerificationController,
);

customerAuthRouter.post(
  '/forgot-password',
  requireWorkspace,
  sensitiveRouteLimiter,
  validate(customerForgotPasswordSchema),
  forgotCustomerPasswordController,
);

customerAuthRouter.post(
  '/reset-password',
  requireWorkspace,
  sensitiveRouteLimiter,
  validate(customerResetPasswordSchema),
  resetCustomerPasswordController,
);

customerAuthRouter.post(
  '/refresh',
  requireWorkspace,
  sensitiveRouteLimiter,
  refreshCustomerController,
);

customerAuthRouter.post('/logout', requireWorkspace, logoutCustomerController);

customerAuthRouter.get('/me', requireWorkspace, requireCustomer, customerMeController);

customerAuthRouter.patch(
  '/profile',
  requireWorkspace,
  requireCustomer,
  validate(customerProfileUpdateSchema),
  customerProfileController,
);
