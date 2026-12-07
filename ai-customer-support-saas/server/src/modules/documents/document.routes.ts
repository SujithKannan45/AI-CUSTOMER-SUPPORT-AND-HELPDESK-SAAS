import { Router } from 'express';

import { createRateLimiter } from '../../core/middlewares/rate-limiter.middleware.js';
import { validate } from '../../core/middlewares/validate.middleware.js';
import { requireAuth } from '../auth/require-auth.middleware.js';
import { WORKSPACE_PERMISSIONS } from '../rbac/rbac.permissions.js';
import { requirePermission } from '../rbac/require-permission.middleware.js';
import { requireWorkspaceContext } from '../workspaces/require-workspace.middleware.js';

import {
  deleteDocumentController,
  downloadDocumentController,
  downloadWorkspaceAttachmentController,
  getDocumentController,
  listDocumentsController,
  listTicketAttachmentsController,
  reprocessDocumentController,
  uploadDocumentController,
} from './document.controller.js';
import {
  attachmentParamSchema,
  documentParamSchema,
  listDocumentsQuerySchema,
  ticketAttachmentParamSchema,
  uploadFieldsSchema,
} from './document.validation.js';
import { createMultipartUpload } from './multipart-upload.js';

/**
 * Document/file routes — mounted at `/api/v1/workspaces/:workspaceId/files`.
 *
 * Gate order per route (identical to the KB module):
 *
 *   1. requireAuth                            → 401
 *   2. validate(schema, 'params'|'query')     → 422
 *   3. requireWorkspaceContext()              → 404 (foreign/inactive concealed)
 *   4. requirePermission(...)                 → 403 (registry decision + audit)
 *
 * Permission mapping (centralized registry — no competing grants):
 * - `document.view` (owner/admin/agent): read file metadata, extracted text
 *   and download bytes. Deliberately NOT granted to viewer: file corpora and
 *   their extraction output are internal working material, not the read-only
 *   business record “viewing a ticket/repository” means.
 * - `document.manage` (owner/admin/agent): upload, reprocess, delete. Agents
 *   work the desk and attach evidence documents; that is the point of the
 *   module (note: agents handle ONLY documents they can legitimately
 *   reference — the extraction pipeline keeps documents workspace-scoped like
 *   every other resource).
 *
 * Uploads are multipart, memory-buffered (size-capped via multer limits from
 * env). A dedicated upload limiter protects the memory-expensive path: 30
 * uploads/minute/IP — far tighter than the global backstop.
 */

const uploadLimiter = createRateLimiter({ windowMs: 60_000, limit: 30 });

const requireWorkspace = requireWorkspaceContext();
const requireDocumentView = requirePermission(WORKSPACE_PERMISSIONS.viewDocuments);
const requireDocumentManage = requirePermission(WORKSPACE_PERMISSIONS.manageDocuments);

/** One file, field `file` — shared limits/error mapping (multipart-upload.ts). */
const multipartUpload = createMultipartUpload({
  field: 'file',
  maxFiles: 1,
  tooManyMessage: 'Send exactly one file under the "file" field',
});

export const documentRouter = Router({ mergeParams: true });

// Upload carries a DEDICATED limiter BEFORE the shared gates (memory abuse is
// the threat this route uniquely adds).
documentRouter.post(
  '/files',
  requireAuth,
  uploadLimiter,
  multipartUpload,
  // Post-multer strict validation of the multipart TEXT fields (mass-
  // assignment protection: unknown form fields are a 422).
  validate(uploadFieldsSchema),
  requireWorkspace,
  requireDocumentManage,
  uploadDocumentController,
);

documentRouter.get(
  '/files',
  requireAuth,
  validate(listDocumentsQuerySchema, 'query'),
  requireWorkspace,
  requireDocumentView,
  listDocumentsController,
);

documentRouter.get(
  '/files/:fileId',
  requireAuth,
  validate(documentParamSchema, 'params'),
  requireWorkspace,
  requireDocumentView,
  getDocumentController,
);

documentRouter.get(
  '/files/:fileId/download',
  requireAuth,
  validate(documentParamSchema, 'params'),
  requireWorkspace,
  requireDocumentView,
  downloadDocumentController,
);

documentRouter.post(
  '/files/:fileId/reprocess',
  requireAuth,
  validate(documentParamSchema, 'params'),
  requireWorkspace,
  requireDocumentManage,
  reprocessDocumentController,
);

documentRouter.delete(
  '/files/:fileId',
  requireAuth,
  validate(documentParamSchema, 'params'),
  requireWorkspace,
  requireDocumentManage,
  deleteDocumentController,
);

// ── Ticket attachments (Prompt 29, staff side) ──────────────────────────────
//
// Customer uploads are readable workspace material, so the SAME `document.view`
// grant governs them: agents work the desk and must open what a customer sent.
// There is deliberately NO staff upload endpoint here — sending files to
// customers is not part of this prompt, and an unused write surface would be a
// liability. Attachment writes on the customer side are owned by the portal
// routes (customer token, own ticket only).

documentRouter.get(
  '/tickets/:ticketId/attachments',
  requireAuth,
  validate(ticketAttachmentParamSchema, 'params'),
  requireWorkspace,
  requireDocumentView,
  listTicketAttachmentsController,
);

documentRouter.get(
  '/attachments/:attachmentId/download',
  requireAuth,
  validate(attachmentParamSchema, 'params'),
  requireWorkspace,
  requireDocumentView,
  downloadWorkspaceAttachmentController,
);
