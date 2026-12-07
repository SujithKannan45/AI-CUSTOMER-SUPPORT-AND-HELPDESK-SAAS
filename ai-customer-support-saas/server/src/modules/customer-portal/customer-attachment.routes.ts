import { Router } from 'express';

import { createRateLimiter } from '../../core/middlewares/rate-limiter.middleware.js';
import { validate } from '../../core/middlewares/validate.middleware.js';
import { ATTACHMENT_MAX_FILES_PER_RESOURCE } from '../documents/document.types.js';
import { createMultipartUpload } from '../documents/multipart-upload.js';

import {
  deleteCustomerAttachmentController,
  downloadCustomerAttachmentController,
  uploadCustomerAttachmentsController,
} from './customer-attachment.controller.js';
import { customerAttachmentParamSchema } from './customer-portal.validation.js';
import { requireCustomerAuth, requirePortalWorkspace } from './require-customer-auth.middleware.js';

/**
 * Customer attachment routes — mounted by `customerPortalRouter` at
 * `/:workspaceSlug/attachments`.
 *
 * Gate order (identical to every portal route, plus the multipart backstop):
 *
 *   requirePortalWorkspace() → 404 (unknown/inactive slug, no oracle)
 *   requireCustomerAuth()    → 401 (customer token, VERIFIED email, same tenant)
 *   uploadLimiter            → 429 (memory-expensive path, tighter than global)
 *   multipartUpload          → 413/422 (size and part-count policy)
 *   validate(params)         → 422 (24-hex ids)
 *
 * There is no unauthenticated or cross-tenant path here: the workspace is the
 * one resolved from the slug, the uploader is the token's customer, and every
 * ticket/message relation is re-checked in the service.
 */

export const customerAttachmentRouter = Router({ mergeParams: true });

const requireWorkspace = requirePortalWorkspace();
const requireCustomer = requireCustomerAuth();

/** Staged uploads are memory-buffered, so they get their own tight limiter. */
const uploadLimiter = createRateLimiter({ windowMs: 60_000, limit: 20 });

const multipartUpload = createMultipartUpload({
  field: 'files',
  maxFiles: ATTACHMENT_MAX_FILES_PER_RESOURCE,
  tooManyMessage: `Attach at most ${ATTACHMENT_MAX_FILES_PER_RESOURCE} files at a time`,
});

customerAttachmentRouter.post(
  '/',
  requireWorkspace,
  requireCustomer,
  uploadLimiter,
  multipartUpload,
  uploadCustomerAttachmentsController,
);

customerAttachmentRouter.get(
  '/:attachmentId/download',
  requireWorkspace,
  requireCustomer,
  validate(customerAttachmentParamSchema, 'params'),
  downloadCustomerAttachmentController,
);

customerAttachmentRouter.delete(
  '/:attachmentId',
  requireWorkspace,
  requireCustomer,
  validate(customerAttachmentParamSchema, 'params'),
  deleteCustomerAttachmentController,
);
