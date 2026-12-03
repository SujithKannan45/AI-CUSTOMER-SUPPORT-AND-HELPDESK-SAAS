import { Router } from 'express';

import { sensitiveRouteLimiter } from '../../core/middlewares/index.js';
import { validate } from '../../core/middlewares/validate.middleware.js';

import {
  customerMeController,
  customerProfileController,
  loginCustomerController,
  logoutCustomerController,
  refreshCustomerController,
  registerCustomerController,
} from './customer-auth.controller.js';
import {
  customerLoginSchema,
  customerProfileUpdateSchema,
  customerRegisterSchema,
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
