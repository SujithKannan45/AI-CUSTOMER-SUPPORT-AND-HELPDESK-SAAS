import type { Request, RequestHandler } from 'express';

import { AppError } from '../../core/errors/app-error.js';
import { asyncHandler, sendSuccess } from '../../core/http/api-response.js';

import {
  getCustomerNotificationPreferencesFlow,
  listCustomerNotificationsFlow,
  markAllCustomerNotificationsReadFlow,
  markCustomerNotificationReadFlow,
  unreadCustomerNotificationCountFlow,
  updateCustomerNotificationPreferencesFlow,
  type CustomerNotificationContext,
} from './customer-notification.service.js';
import type {
  CustomerNotificationListQuery,
  CustomerNotificationPreferencesInput,
} from './customer-notification.validation.js';

/**
 * Customer-portal notification controllers — HTTP shape only (parse → service →
 * respond), exactly like the staff notification controllers.
 *
 * Authorization already ran in middleware:
 *   requirePortalWorkspace (slug → active tenant)
 *   → requireCustomerAuth (CUSTOMER token, tenant match, verified, not blocked)
 *   → limiter
 *
 * The recipient is derived from `req.customerAuth.customer`; no path or body
 * value can name another customer.
 */

interface PortalValidatedRequest extends Request {
  readonly validated?: {
    readonly params?: { notificationId?: string };
  };
}

function contextOf(req: Request): CustomerNotificationContext {
  const auth = req.customerAuth;
  if (auth === undefined) throw AppError.unauthorized();
  return { workspaceId: auth.workspace._id, customer: auth.customer };
}

function notificationIdOf(req: PortalValidatedRequest): string {
  return req.validated?.params?.notificationId ?? '';
}

/** GET …/notifications — the customer's own inbox (newest first, paginated). */
export const listCustomerNotificationsController: RequestHandler = asyncHandler(
  async (req, res) => {
    const payload = await listCustomerNotificationsFlow(
      contextOf(req),
      req.query as unknown as CustomerNotificationListQuery,
    );
    sendSuccess(res, 200, payload, req);
  },
);

/** GET …/notifications/unread-count — portal badge count. */
export const unreadCustomerNotificationCountController: RequestHandler = asyncHandler(
  async (req, res) => {
    const payload = await unreadCustomerNotificationCountFlow(contextOf(req));
    sendSuccess(res, 200, { unreadCount: payload.unreadCount }, req);
  },
);

/** POST …/notifications/:notificationId/read — idempotent single read. */
export const markCustomerNotificationReadController: RequestHandler = asyncHandler(
  async (req, res) => {
    const payload = await markCustomerNotificationReadFlow(
      contextOf(req),
      notificationIdOf(req as PortalValidatedRequest),
    );
    sendSuccess(res, 200, payload, req);
  },
);

/** POST …/notifications/read-all — marks every unread item this customer owns. */
export const markAllCustomerNotificationsReadController: RequestHandler = asyncHandler(
  async (req, res) => {
    const payload = await markAllCustomerNotificationsReadFlow(contextOf(req));
    sendSuccess(res, 200, payload, req);
  },
);

/**
 * GET …/notifications/preferences — resolved channel switches.
 *
 * Deliberately synchronous: the customer document is already loaded by the
 * auth middleware, so reading preferences performs no I/O. Express 5 forwards a
 * synchronous throw to the error pipeline, so no wrapper is needed.
 */
export const getCustomerNotificationPreferencesController: RequestHandler = (req, res) => {
  const payload = getCustomerNotificationPreferencesFlow(contextOf(req));
  sendSuccess(res, 200, payload, req);
};

/** PATCH …/notifications/preferences — partial update (audited, names only). */
export const updateCustomerNotificationPreferencesController: RequestHandler = asyncHandler(
  async (req, res) => {
    const payload = await updateCustomerNotificationPreferencesFlow(
      contextOf(req),
      req.body as CustomerNotificationPreferencesInput,
      req,
    );
    sendSuccess(res, 200, payload, req);
  },
);
