import type { Request, RequestHandler } from 'express';

import { AppError } from '../../core/errors/app-error.js';
import { asyncHandler, sendSuccess } from '../../core/http/api-response.js';
import { sendAttachmentBytes } from '../documents/attachment-headers.js';
import type { AttachmentUploadFile, CustomerAttachmentContext } from '../documents/attachment.dto.js';
import {
  deleteStagedCustomerAttachment,
  getCustomerAttachmentDownload,
  uploadCustomerAttachments,
} from '../documents/attachment.service.js';
import { ATTACHMENT_MAX_FILES_PER_RESOURCE } from '../documents/document.types.js';

import { CUSTOMER_PORTAL_AUDIT_ACTIONS, recordCustomerPortalAudit } from './customer-portal.audit.js';

/**
 * Customer attachment controllers — HTTP shape only (parse → service →
 * respond). Authorization has ALREADY run in middleware
 * (`requirePortalWorkspace` → `requireCustomerAuth`, which also requires a
 * verified email), and the service re-authorizes every ticket/message relation
 * against the database.
 */

interface AttachmentValidatedRequest extends Request {
  readonly validated?: {
    readonly params?: { readonly workspaceSlug?: string; readonly attachmentId?: string };
  };
}

/** Both values come from the authenticated portal request, never a payload. */
function attachmentContextOf(req: AttachmentValidatedRequest): CustomerAttachmentContext {
  const auth = req.customerAuth;
  if (auth === undefined) throw AppError.unauthorized();
  return { workspaceId: auth.workspace._id, customerId: auth.customer._id };
}

function attachmentIdOf(req: AttachmentValidatedRequest): string {
  const params = req.validated?.params;
  const fromValidated = params?.attachmentId;
  if (typeof fromValidated === 'string') return fromValidated;
  const fromParams = (req.params as { attachmentId?: string }).attachmentId;
  if (typeof fromParams === 'string') return fromParams;
  throw AppError.validation('Attachment id is required');
}

/**
 * POST …/attachments — multipart staged upload (field `files`, up to
 * `ATTACHMENT_MAX_FILES_PER_RESOURCE` parts). Returns safe metadata only; the
 * files are inert until a ticket or reply references them.
 */
export const uploadCustomerAttachmentsController: RequestHandler = asyncHandler(async (req, res) => {
  const r = req as AttachmentValidatedRequest;
  const files = (r.files ?? []) as AttachmentUploadFile[];
  if (files.length === 0) {
    throw AppError.validation(
      `Send at least one file under the "files" field (up to ${ATTACHMENT_MAX_FILES_PER_RESOURCE})`,
    );
  }

  const context = attachmentContextOf(r);
  const payload = await uploadCustomerAttachments(context, files);

  for (const item of payload.items) {
    recordCustomerPortalAudit({
      action: CUSTOMER_PORTAL_AUDIT_ACTIONS.attachmentUploaded,
      workspaceId: context.workspaceId,
      actorId: context.customerId,
      resourceType: 'attachment',
      resourceId: item.id,
      // Media type and size only — never the filename or any byte content.
      metadata: { mediaType: item.mediaType, sizeBytes: item.sizeBytes },
      request: r,
    });
  }

  sendSuccess(res, 201, payload, req);
});

/** DELETE …/attachments/:attachmentId — staged uploads only (409 once sent). */
export const deleteCustomerAttachmentController: RequestHandler = asyncHandler(async (req, res) => {
  const r = req as AttachmentValidatedRequest;
  const context = attachmentContextOf(r);
  const payload = await deleteStagedCustomerAttachment(context, attachmentIdOf(r));

  recordCustomerPortalAudit({
    action: CUSTOMER_PORTAL_AUDIT_ACTIONS.attachmentDeleted,
    workspaceId: context.workspaceId,
    actorId: context.customerId,
    resourceType: 'attachment',
    resourceId: payload.id,
    request: r,
  });

  sendSuccess(res, 200, payload, req);
});

/**
 * GET …/attachments/:attachmentId/download — re-authorized on EVERY request
 * (own ticket + PUBLIC message) and streamed through the backend with
 * octet-stream/attachment/nosniff/no-store headers.
 */
export const downloadCustomerAttachmentController: RequestHandler = asyncHandler(async (req, res) => {
  const r = req as AttachmentValidatedRequest;
  const payload = await getCustomerAttachmentDownload(attachmentContextOf(r), attachmentIdOf(r));
  sendAttachmentBytes(res, payload);
});
