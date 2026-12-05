import { type NextFunction, type Request, type Response, Router } from 'express';
import { flattenError } from 'zod';

import { AppError } from '../../core/errors/app-error.js';
import { createRateLimiter } from '../../core/middlewares/rate-limiter.middleware.js';
import { validate } from '../../core/middlewares/validate.middleware.js';
import {
  requireCustomerAuth,
  requirePortalWorkspace,
} from '../customer-portal/require-customer-auth.middleware.js';

import {
  getCustomerNotificationPreferencesController,
  listCustomerNotificationsController,
  markAllCustomerNotificationsReadController,
  markCustomerNotificationReadController,
  unreadCustomerNotificationCountController,
  updateCustomerNotificationPreferencesController,
} from './customer-notification.controller.js';
import {
  customerNotificationListQuerySchema,
  customerNotificationParamsSchema,
  customerNotificationPreferencesSchema,
} from './customer-notification.validation.js';

/**
 * Customer-portal notification routes (Prompt 28) — mounted by
 * `customerPortalRouter` at `/:workspaceSlug/notifications`.
 *
 * Gate order per route (mirrors the staff notification routes, with the PORTAL
 * gates instead of the staff ones):
 *
 *   1. requirePortalWorkspace   → 404 (slug → active tenant; unknown concealed)
 *   2. requireCustomerAuth      → 401 (customer token, tenant match, verified)
 *   3. limiter                  → 429
 *   4. param validation         → 422
 *
 * NO RBAC permission gate: these are self-scoped resources. There is also no
 * route that accepts a customer id — the recipient is always the authenticated
 * customer, so cross-customer access is unrepresentable rather than rejected.
 */
const customerNotificationLimiter = createRateLimiter({ windowMs: 60_000, limit: 120 });
const requireWorkspace = requirePortalWorkspace();
const requireCustomer = requireCustomerAuth();

function paramValidator(
  schema: typeof customerNotificationParamsSchema,
): (req: Request, _res: Response, next: NextFunction) => void {
  return (req, _res, next): void => {
    const parsed = schema.safeParse(req.params);
    if (!parsed.success) {
      const flattened = flattenError(parsed.error);
      const details: Record<string, unknown> = { ...flattened.fieldErrors };
      if (flattened.formErrors.length > 0) details['formErrors'] = flattened.formErrors;
      next(AppError.validation('Request validation failed', details));
      return;
    }
    const request = req as unknown as { validated?: { params?: unknown } };
    request.validated ??= {};
    request.validated['params'] = parsed.data;
    next();
  };
}

const validateNotificationParams = paramValidator(customerNotificationParamsSchema);

export const customerNotificationRouter = Router({ mergeParams: true });

customerNotificationRouter.use(requireWorkspace, requireCustomer, customerNotificationLimiter);

customerNotificationRouter.get(
  '/',
  validate(customerNotificationListQuerySchema, 'query'),
  listCustomerNotificationsController,
);
customerNotificationRouter.get('/unread-count', unreadCustomerNotificationCountController);
customerNotificationRouter.get(
  '/preferences',
  getCustomerNotificationPreferencesController,
);
customerNotificationRouter.patch(
  '/preferences',
  validate(customerNotificationPreferencesSchema),
  updateCustomerNotificationPreferencesController,
);
customerNotificationRouter.post(
  '/read-all',
  markAllCustomerNotificationsReadController,
);
customerNotificationRouter.post(
  '/:notificationId/read',
  validateNotificationParams,
  markCustomerNotificationReadController,
);
