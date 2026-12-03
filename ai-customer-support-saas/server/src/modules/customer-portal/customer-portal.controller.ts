import type { Request, RequestHandler } from 'express';

import { AppError } from '../../core/errors/app-error.js';
import { asyncHandler, sendSuccess } from '../../core/http/api-response.js';

import { type PortalActor ,
  createCustomerTicket,
  getCustomerDashboard,
  getCustomerTicket,
  listCustomerMessages,
  listCustomerTickets,
  sendCustomerMessage,
} from './customer-portal.service.js';
import type {
  CustomerCreateMessageInput,
  CustomerCreateTicketInput,
  CustomerMessageListQuery,
  CustomerTicketListQuery,
} from './customer-portal.validation.js';

/** The route chain guarantees both contexts; a miss is a composition error. */
function actorOf(req: Request): PortalActor {
  const auth = req.customerAuth;
  if (auth === undefined) throw AppError.unauthorized();
  return { workspace: auth.workspace, customer: auth.customer };
}

export const listCustomerTicketsController: RequestHandler = asyncHandler(async (req, res) => {
  const payload = await listCustomerTickets(actorOf(req), req.query as unknown as CustomerTicketListQuery);
  sendSuccess(res, 200, payload, req);
});

export const createCustomerTicketController: RequestHandler = asyncHandler(async (req, res) => {
  const payload = await createCustomerTicket(
    actorOf(req),
    req.body as CustomerCreateTicketInput,
    req,
  );
  sendSuccess(res, 201, payload, req);
});

export const getCustomerTicketController: RequestHandler = asyncHandler(async (req, res) => {
  const ticketId = (req.params as { ticketId?: string }).ticketId ?? '';
  const payload = await getCustomerTicket(actorOf(req), ticketId);
  sendSuccess(res, 200, payload, req);
});

export const customerDashboardController: RequestHandler = asyncHandler(async (req, res) => {
  const payload = await getCustomerDashboard(actorOf(req));
  sendSuccess(res, 200, payload, req);
});

export const listCustomerMessagesController: RequestHandler = asyncHandler(async (req, res) => {
  const ticketId = (req.params as { ticketId?: string }).ticketId ?? '';
  const payload = await listCustomerMessages(
    actorOf(req),
    ticketId,
    req.query as unknown as CustomerMessageListQuery,
  );
  sendSuccess(res, 200, payload, req);
});

export const createCustomerMessageController: RequestHandler = asyncHandler(async (req, res) => {
  const ticketId = (req.params as { ticketId?: string }).ticketId ?? '';
  const payload = await sendCustomerMessage(
    actorOf(req),
    ticketId,
    req.body as CustomerCreateMessageInput,
    req,
  );
  sendSuccess(res, 201, payload, req);
});
