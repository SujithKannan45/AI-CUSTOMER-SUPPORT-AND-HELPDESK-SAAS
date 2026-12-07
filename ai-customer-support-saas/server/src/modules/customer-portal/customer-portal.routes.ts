import { Router } from 'express';

import { validate } from '../../core/middlewares/validate.middleware.js';
import { customerNotificationRouter } from '../notifications/customer-notification.routes.js';

import { customerAttachmentRouter } from './customer-attachment.routes.js';
import { portalInfoController } from './customer-auth.controller.js';
import { customerAuthRouter } from './customer-auth.routes.js';
import {
  createCustomerMessageController,
  createCustomerTicketController,
  customerDashboardController,
  getCustomerTicketController,
  listCustomerMessagesController,
  listCustomerTicketsController,
} from './customer-portal.controller.js';
import {
  customerCreateMessageSchema,
  customerCreateTicketSchema,
  customerMessageListQuerySchema,
  customerTicketListQuerySchema,
  customerTicketParamSchema,
} from './customer-portal.validation.js';
import { requireCustomerAuth, requirePortalWorkspace } from './require-customer-auth.middleware.js';

/**
 * Customer Portal API — mounted at `/api/v1/customer-portal`.
 *
 * A COMPLETELY SEPARATE surface from `/api/v1/workspaces/:workspaceId/...`:
 *
 * - Tenant selection is the public workspace slug, never a client workspace
 *   id. `requirePortalWorkspace()` resolves it to an active tenant, and
 *   `requireCustomerAuth()` additionally requires the authenticated customer's
 *   stored workspace to match it (a token cannot be replayed under another
 *   tenant's slug).
 * - Nothing here can reach staff-only capabilities: there is no route for
 *   status/priority/assignment changes, customers, analytics, settings,
 *   escalations, knowledge-base authoring, the AI agent or notifications.
 * - Internal notes are excluded at the query level (`publicOnly`) on the only
 *   message read, and portal replies are always PUBLIC.
 *
 * Routes:
 *   GET    /:workspaceSlug                      public portal identity
 *   POST   /:workspaceSlug/auth/register        create/claim account + session
 *   POST   /:workspaceSlug/auth/login
 *   POST   /:workspaceSlug/auth/refresh         rotate cookie, new access token
 *   POST   /:workspaceSlug/auth/logout
 *   GET    /:workspaceSlug/auth/me
 *   PATCH  /:workspaceSlug/auth/profile
 *   GET    /:workspaceSlug/dashboard            counts + recent requests
 *   GET    /:workspaceSlug/tickets
 *   POST   /:workspaceSlug/tickets
 *   GET    /:workspaceSlug/tickets/:ticketId
 *   GET    /:workspaceSlug/tickets/:ticketId/messages
 *   POST   /:workspaceSlug/tickets/:ticketId/messages
 *   POST   /:workspaceSlug/attachments                   (Prompt 29, multipart)
 *   GET    /:workspaceSlug/attachments/:attachmentId/download
 *   DELETE /:workspaceSlug/attachments/:attachmentId     (staged uploads only)
 *   GET    /:workspaceSlug/notifications                (Prompt 28)
 *   GET    /:workspaceSlug/notifications/unread-count
 *   GET    /:workspaceSlug/notifications/preferences
 *   PATCH  /:workspaceSlug/notifications/preferences
 *   POST   /:workspaceSlug/notifications/read-all
 *   POST   /:workspaceSlug/notifications/:notificationId/read
 */
export const customerPortalRouter = Router({ mergeParams: true });

const requireWorkspace = requirePortalWorkspace();
const requireCustomer = requireCustomerAuth();

customerPortalRouter.get('/:workspaceSlug', requireWorkspace, portalInfoController);

customerPortalRouter.use('/:workspaceSlug/auth', customerAuthRouter);

// Notification inbox + preferences live in the notifications module (one inbox
// domain, two audiences) but are mounted here: they are part of the portal's
// authenticated surface and reuse its workspace + customer gates.
customerPortalRouter.use('/:workspaceSlug/notifications', customerNotificationRouter);

// Ticket attachments (Prompt 29): staged uploads, authorized download and the
// staged-only removal, all under the portal's own workspace + customer gates.
customerPortalRouter.use('/:workspaceSlug/attachments', customerAttachmentRouter);

customerPortalRouter.get(
  '/:workspaceSlug/dashboard',
  requireWorkspace,
  requireCustomer,
  customerDashboardController,
);

customerPortalRouter.get(
  '/:workspaceSlug/tickets',
  requireWorkspace,
  requireCustomer,
  validate(customerTicketListQuerySchema, 'query'),
  listCustomerTicketsController,
);

customerPortalRouter.post(
  '/:workspaceSlug/tickets',
  requireWorkspace,
  requireCustomer,
  validate(customerCreateTicketSchema),
  createCustomerTicketController,
);

customerPortalRouter.get(
  '/:workspaceSlug/tickets/:ticketId',
  requireWorkspace,
  requireCustomer,
  validate(customerTicketParamSchema, 'params'),
  getCustomerTicketController,
);

customerPortalRouter.get(
  '/:workspaceSlug/tickets/:ticketId/messages',
  requireWorkspace,
  requireCustomer,
  validate(customerTicketParamSchema, 'params'),
  validate(customerMessageListQuerySchema, 'query'),
  listCustomerMessagesController,
);

customerPortalRouter.post(
  '/:workspaceSlug/tickets/:ticketId/messages',
  requireWorkspace,
  requireCustomer,
  validate(customerTicketParamSchema, 'params'),
  validate(customerCreateMessageSchema),
  createCustomerMessageController,
);
