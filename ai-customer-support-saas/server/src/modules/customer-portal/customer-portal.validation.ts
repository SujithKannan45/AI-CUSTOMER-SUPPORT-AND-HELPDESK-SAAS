import { z } from 'zod';

import { ATTACHMENT_MAX_FILES_PER_RESOURCE } from '../documents/document.types.js';
import { TICKET_STATUSES, type TicketStatus } from '../tickets/ticket.types.js';

import { customerPortalParamSchema } from './customer-auth.validation.js';

/**
 * Customer-portal ticket/message validation (Zod, applied at the routes).
 *
 * Mass-assignment protection: the customer NEVER supplies `customerId`,
 * `workspaceId`, `status`, `priority`, `agentId`, `visibility`, `senderId`,
 * `senderType` or any lifecycle timestamp — those are composed server-side
 * from the authenticated customer and the validated portal workspace.
 */

export const MAX_PAGE_SIZE = 50;
export const MAX_SEARCH_LENGTH = 100;
export const CUSTOMER_TICKET_SUBJECT_MAX = 200;
export const CUSTOMER_TICKET_DESCRIPTION_MAX = 10_000;
export const CUSTOMER_MESSAGE_MAX = 10_000;

const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[a-f\d]{24}$/i, 'Must be a 24-character hex string');

export const customerTicketParamSchema = customerPortalParamSchema
  .extend({ ticketId: objectIdSchema })
  .strict();

export interface CustomerTicketParams {
  workspaceSlug: string;
  ticketId: string;
}

/** `/attachments/:attachmentId` params (Prompt 29). */
export const customerAttachmentParamSchema = customerPortalParamSchema
  .extend({ attachmentId: objectIdSchema })
  .strict();

/**
 * Staged-upload ids a customer may reference when creating/reopening content.
 * Only IDS are accepted: filename, size, media type, storage key, owner, ticket
 * and message are all server-composed from the staged row itself.
 */
const attachmentIdsSchema = z
  .array(objectIdSchema)
  .max(
    ATTACHMENT_MAX_FILES_PER_RESOURCE,
    `Attach at most ${ATTACHMENT_MAX_FILES_PER_RESOURCE} files`,
  )
  .optional();

/** A customer opens a request: subject + description only (triage is staff-side). */
export const customerCreateTicketSchema = z
  .object({
    subject: z
      .string()
      .trim()
      .min(1, 'Subject is required')
      .max(CUSTOMER_TICKET_SUBJECT_MAX),
    description: z
      .string()
      .trim()
      .min(1, 'Description is required')
      .max(CUSTOMER_TICKET_DESCRIPTION_MAX),
    /** Ids of this customer's own staged uploads (see POST …/attachments). */
    attachments: attachmentIdsSchema,
  })
  .strict();

export interface CustomerCreateTicketInput {
  subject: string;
  description: string;
  attachments?: string[];
}

export const customerTicketListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_PAGE_SIZE, `Page size must be at most ${MAX_PAGE_SIZE}`)
      .default(20),
    status: z.enum(TICKET_STATUSES).optional(),
    search: z.string().trim().min(1).max(MAX_SEARCH_LENGTH).optional(),
  })
  .strict();

export interface CustomerTicketListQuery {
  page: number;
  limit: number;
  status?: TicketStatus;
  search?: string;
}

export const customerMessageListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_PAGE_SIZE, `Page size must be at most ${MAX_PAGE_SIZE}`)
      .default(50),
  })
  .strict();

export interface CustomerMessageListQuery {
  page: number;
  limit: number;
}

/**
 * A customer reply. Visibility is NOT accepted: portal messages are always
 * PUBLIC by derivation (see customer-portal.service.ts).
 */
export const customerCreateMessageSchema = z
  .object({
    body: z
      .string()
      .trim()
      .min(1, 'Message body is required')
      .max(CUSTOMER_MESSAGE_MAX, `Message body must be at most ${CUSTOMER_MESSAGE_MAX} characters`),
    attachments: attachmentIdsSchema,
  })
  .strict();

export interface CustomerCreateMessageInput {
  body: string;
  attachments?: string[];
}
