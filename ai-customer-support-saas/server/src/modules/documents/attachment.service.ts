import { createHash, randomUUID } from 'node:crypto';

import { Types } from 'mongoose';

import { AppError } from '../../core/errors/app-error.js';
import { logger } from '../../core/logger/logger.js';
import { findMessageInWorkspace } from '../conversations/message.repository.js';
import { findTicketInWorkspace } from '../tickets/ticket.repository.js';

import {
  toAttachmentDto,
  type AttachmentDeletedPayload,
  type AttachmentDownloadPayload,
  type AttachmentDto,
  type AttachmentListPayload,
  type AttachmentUploadFile,
  type CustomerAttachmentContext,
} from './attachment.dto.js';
import {
  composeStorageKey,
  sniffDocumentMedia,
} from './document.media.js';
import {
  claimAttachments,
  createStagedAttachmentRecord,
  findAttachmentInWorkspace,
  findStagedAttachments,
  listAttachmentsByMessageIds,
  listTicketAttachments,
  purgeDocumentMetadata,
  purgeStagedAttachmentMetadata,
  releaseAttachmentClaims,
  stampMessageOnAttachments,
} from './document.repository.js';
import { sniffFailure } from './document.service.js';
import {
  ATTACHMENT_MAX_FILES_PER_RESOURCE,
  ATTACHMENT_STAGED_TTL_MS,
  isCustomerAttachmentMediaType,
  type DocumentFile,
} from './document.types.js';
import { getStorageService } from './storage/storage.factory.js';

/**
 * Ticket attachment flows (Prompt 29) — staged upload, association, delivery
 * and removal, reusing the Prompt 12 file infrastructure end to end:
 *
 * - the same `file_assets` collection, the same `StorageService` seam (local
 *   disk in development, S3 in production), the same sniffing/sanitizing rules
 *   and the same terminal-purge convention (bytes first, metadata stamped);
 * - BYTES are never stored in MongoDB and a storage key is never composed from
 *   a client value (`workspaces/{ws}/files/{uuid}.{ext}`);
 * - a staged row is INERT: it cannot be listed, downloaded or claimed by
 *   anything except its own uploader, inside its own workspace, while it is
 *   fresh (`ATTACHMENT_STAGED_TTL_MS`).
 *
 * Consistency without transactions (standalone MongoDB): every association is a
 * single scoped `updateMany` whose filter repeats ownership, staging and
 * tenancy, so a short `modifiedCount` means the caller lost a real race — in
 * which case the compensation path purges the rows that DID land (bytes first)
 * so no half-attached, uncontrolled file survives.
 */

const ATTACHMENT_NOT_FOUND = 'Attachment not found';

function storageFailure(): AppError {
  return new AppError('The file could not be stored', {
    statusCode: 500,
    code: 'ATTACHMENT_STORAGE_FAILED',
  });
}

function freshStagedCutoff(): Date {
  return new Date(Date.now() - ATTACHMENT_STAGED_TTL_MS);
}

// ── Upload (staged) ──────────────────────────────────────────────────────────

/**
 * Stores up to `ATTACHMENT_MAX_FILES_PER_RESOURCE` customer files and returns
 * their safe metadata. The uploader is the AUTHENTICATED customer; nothing
 * about ownership, workspace, ticket or message is accepted here.
 *
 * Partial failure is compensated: a failure halfway through a batch purges the
 * bytes AND metadata of the files this request already stored, so a failed
 * upload never leaves orphan rows behind.
 */
export async function uploadCustomerAttachments(
  context: CustomerAttachmentContext,
  files: readonly AttachmentUploadFile[],
): Promise<AttachmentListPayload> {
  if (files.length === 0) {
    throw AppError.validation('Choose at least one file to attach');
  }
  if (files.length > ATTACHMENT_MAX_FILES_PER_RESOURCE) {
    throw AppError.validation(
      `You can attach at most ${ATTACHMENT_MAX_FILES_PER_RESOURCE} files at a time`,
    );
  }

  // Validate EVERY file before storing any byte: a batch is all-or-nothing at
  // the validation stage, so a rejected second file never leaves the first one
  // half-uploaded.
  const prepared = files.map((file) => {
    const sniff = sniffDocumentMedia(file.mimetype ?? '', file.originalname ?? '', file.buffer);
    if (!sniff.accepted) throw sniffFailure(sniff.code, sniff.message);
    if (!isCustomerAttachmentMediaType(sniff.mediaType)) {
      throw new AppError(
        'Only PDF, PNG, JPEG, TXT, CSV and DOCX files can be attached to a support request',
        { statusCode: 415, code: 'UNSUPPORTED_MEDIA_TYPE' },
      );
    }
    return { file, sniff };
  });

  const storage = getStorageService();
  const created: { readonly id: Types.ObjectId; readonly storageKey: string }[] = [];
  const items: AttachmentDto[] = [];

  for (const { file, sniff } of prepared) {
    const uuid = randomUUID();
    const storageKey = composeStorageKey(context.workspaceId.toHexString(), sniff.mediaType, uuid);
    // DocumentMediaType string IS the canonical content type (registry invariant).
    const stored = await storage
      .putObject({ key: storageKey, body: file.buffer, contentType: sniff.mediaType })
      .catch((error: unknown) => {
        logger.error({ err: error }, 'attachment storage putObject failed');
        throw storageFailure();
      });

    try {
      const row = await createStagedAttachmentRecord(context.workspaceId, {
        originalFilename: sniff.filename,
        storageKey,
        mediaType: sniff.mediaType,
        sizeBytes: stored.size,
        storageProvider: stored.bucket,
        checksumSha256: createHash('sha256').update(file.buffer).digest('hex'),
        uploadedById: context.customerId,
        uploadedByType: 'CUSTOMER',
      });
      created.push({ id: row._id, storageKey });
      items.push(toAttachmentDto(row));
    } catch (error: unknown) {
      // Metadata failed ⇒ these bytes are pointless: purge the whole batch.
      await compensateUploads(context.workspaceId, [...created, { id: null, storageKey }], context.customerId);
      throw error;
    }
  }

  return { items };
}

/**
 * Best-effort, idempotent compensation for a failed batch: stored object then
 * metadata stamp, each error logged and swallowed (the caller is already
 * failing; an unclean leftover keeps no private value behind since the key is
 * workspace-namespaced and access is authorized-only).
 */
async function compensateUploads(
  workspaceId: Types.ObjectId,
  entries: readonly { readonly id: Types.ObjectId | null; readonly storageKey: string }[],
  uploadedById: Types.ObjectId,
): Promise<void> {
  const storage = getStorageService();
  for (const entry of entries) {
    try {
      await storage.deleteObject(entry.storageKey);
    } catch (error: unknown) {
      logger.error({ err: error, storageKey: entry.storageKey }, 'attachment cleanup deleteObject failed');
    }
    if (entry.id !== null) {
      try {
        await purgeDocumentMetadata(workspaceId, entry.id, uploadedById);
      } catch (error: unknown) {
        logger.error({ err: error }, 'attachment cleanup metadata purge failed');
      }
    }
  }
}

// ── Association ─────────────────────────────────────────────────────────────

/**
 * Loads the caller's staged attachments for an association and proves the
 * requested set is EXACTLY theirs, fresh and unattached. Runs BEFORE the ticket
 * or message is created, so a bad/foreign/stale id is rejected without creating
 * anything.
 *
 * Foreign, purged, expired, already-attached and unknown ids are all the same
 * 422: attachment ids are not an existence oracle.
 */
export async function requireStagedAttachments(
  context: CustomerAttachmentContext,
  attachmentIds: readonly string[],
): Promise<readonly DocumentFile[]> {
  if (attachmentIds.length === 0) return [];
  if (attachmentIds.length > ATTACHMENT_MAX_FILES_PER_RESOURCE) {
    throw AppError.validation(
      `You can attach at most ${ATTACHMENT_MAX_FILES_PER_RESOURCE} files to one request or reply`,
    );
  }

  const unique = [...new Set(attachmentIds)];
  if (unique.length !== attachmentIds.length) {
    throw AppError.validation('The same attachment was listed more than once');
  }

  const rows = await findStagedAttachments(
    context.workspaceId,
    unique.map((id) => new Types.ObjectId(id)),
    context.customerId,
    'CUSTOMER',
    freshStagedCutoff(),
  );
  if (rows.length !== unique.length) {
    throw AppError.validation(
      'One or more attachments are unavailable for this account. Upload the file again and retry.',
    );
  }
  return rows;
}

function associationFailed(): AppError {
  return new AppError('The attachments could not be linked to this request', {
    statusCode: 409,
    code: 'ATTACHMENT_ASSOCIATION_FAILED',
  });
}

/**
 * Attaches the validated staged rows to a ticket (messageId stays null = files
 * submitted WITH the request). On a lost race the rows that landed are purged
 * so the caller can fail the whole operation without leftovers.
 */
export async function attachToTicket(
  context: CustomerAttachmentContext,
  attachments: readonly DocumentFile[],
  ticketId: Types.ObjectId,
): Promise<void> {
  if (attachments.length === 0) return;
  const claimed = await claimAttachments(
    context.workspaceId,
    attachments.map((row) => row._id),
    context.customerId,
    'CUSTOMER',
    { ticketId, messageId: null },
  );
  if (claimed !== attachments.length) {
    // Compensation: purge whatever this attempt DID claim for this ticket.
    await purgeTicketAttachments(context.workspaceId, ticketId);
    throw associationFailed();
  }
}

/**
 * Second half of a reply: narrows already-ticket-claimed rows onto the message
 * that was just created.
 *
 * Deliberately best-effort. If this update is lost the files remain
 * ticket-level attachments — still visible and downloadable by the customer and
 * staff — so a lost race can never strand an unreachable file.
 */
export async function stampToMessage(
  context: CustomerAttachmentContext,
  attachments: readonly DocumentFile[],
  ticketId: Types.ObjectId,
  messageId: Types.ObjectId,
): Promise<void> {
  if (attachments.length === 0) return;
  const stamped = await stampMessageOnAttachments(
    context.workspaceId,
    attachments.map((row) => row._id),
    ticketId,
    messageId,
  );
  if (stamped !== attachments.length) {
    logger.warn(
      { ticketId: ticketId.toHexString(), messageId: messageId.toHexString() },
      'Reply attachments stayed ticket-level (message stamp lost its race); they remain reachable',
    );
  }
}

/** Compensation for a failed reply creation: claims go back to staged. */
export async function releaseStaged(
  context: CustomerAttachmentContext,
  attachments: readonly DocumentFile[],
): Promise<void> {
  if (attachments.length === 0) return;
  try {
    await releaseAttachmentClaims(
      context.workspaceId,
      attachments.map((row) => row._id),
      context.customerId,
    );
  } catch (error: unknown) {
    logger.error({ err: error }, 'attachment claim release failed');
  }
}

/** Compensation: purge every attachment claimed for a ticket just created. */
export async function purgeTicketAttachments(
  workspaceId: Types.ObjectId,
  ticketId: Types.ObjectId,
): Promise<void> {
  const rows = await listTicketAttachments(workspaceId, ticketId).catch(() => []);
  const storage = getStorageService();
  for (const row of rows) {
    try {
      await storage.deleteObject(row.storageKey);
    } catch (error: unknown) {
      logger.error({ err: error, storageKey: row.storageKey }, 'attachment purge deleteObject failed');
    }
    try {
      await purgeDocumentMetadata(workspaceId, row._id, row.uploadedById);
    } catch (error: unknown) {
      logger.error({ err: error }, 'attachment purge metadata stamp failed');
    }
  }
}

// ── Reads ───────────────────────────────────────────────────────────────────

/** Ticket-level attachments for a ticket the caller already authorized. */
export async function ticketAttachments(
  workspaceId: Types.ObjectId,
  ticketId: Types.ObjectId,
): Promise<AttachmentDto[]> {
  const rows = await listTicketAttachments(workspaceId, ticketId);
  return rows.map(toAttachmentDto);
}

/**
 * Attachments grouped by message id, for one page of messages. Callers pass the
 * messages they are already allowed to read, so visibility is decided upstream
 * (the portal only ever passes PUBLIC messages).
 */
export async function messageAttachments(
  workspaceId: Types.ObjectId,
  messageIds: readonly Types.ObjectId[],
): Promise<Map<string, AttachmentDto[]>> {
  const rows = await listAttachmentsByMessageIds(workspaceId, messageIds);
  const grouped = new Map<string, AttachmentDto[]>();
  for (const row of rows) {
    if (row.messageId === null) continue;
    const key = row.messageId.toHexString();
    const bucket = grouped.get(key) ?? [];
    bucket.push(toAttachmentDto(row));
    grouped.set(key, bucket);
  }
  return grouped;
}

/** Staff ticket attachment listing: same workspace, RBAC checked by the route. */
export async function listTicketAttachmentsForWorkspace(
  workspaceId: Types.ObjectId,
  ticketId: Types.ObjectId,
): Promise<AttachmentListPayload> {
  const ticket = await findTicketInWorkspace(workspaceId, ticketId);
  if (ticket === null) throw AppError.notFound('Ticket not found');
  return { items: await ticketAttachments(workspaceId, ticketId) };
}

// ── Downloads (always re-authorized, always streamed) ───────────────────────

async function readAttachmentBytes(attachment: DocumentFile): Promise<AttachmentDownloadPayload> {
  const bytes = await getStorageService()
    .getObject(attachment.storageKey)
    .catch((error: unknown) => {
      logger.error({ err: error, storageKey: attachment.storageKey }, 'attachment getObject failed');
      throw new AppError('The file bytes are currently unavailable', {
        statusCode: 500,
        code: 'ATTACHMENT_STORAGE_FAILED',
      });
    });
  return {
    filename: attachment.originalFilename,
    sizeBytes: bytes.byteLength,
    bytes,
  };
}

/**
 * Customer download. Every request is re-authorized against the DATABASE:
 *
 *   attachment (this workspace) → attached to a ticket → ticket owned by the
 *   authenticated customer → (for a reply attachment) that message is PUBLIC.
 *
 * Staged, foreign, cross-tenant, other-customer and internal-note attachments
 * are all a uniform 404 — a guessed id reveals nothing.
 */
export async function getCustomerAttachmentDownload(
  context: CustomerAttachmentContext,
  attachmentId: string,
): Promise<AttachmentDownloadPayload> {
  const attachment = await findAttachmentInWorkspace(
    context.workspaceId,
    new Types.ObjectId(attachmentId),
  );
  if (attachment === null || attachment.ticketId === null) {
    throw AppError.notFound(ATTACHMENT_NOT_FOUND);
  }

  const ticket = await findTicketInWorkspace(context.workspaceId, attachment.ticketId);
  if (ticket === null || !ticket.customerId.equals(context.customerId)) {
    throw AppError.notFound(ATTACHMENT_NOT_FOUND);
  }

  if (attachment.messageId !== null) {
    // The message's STORED visibility is the authority: an attachment on an
    // internal note is never customer-visible, whatever any event claimed.
    const message = await findMessageInWorkspace(context.workspaceId, attachment.messageId);
    if (message === null || message.visibility !== 'PUBLIC') {
      throw AppError.notFound(ATTACHMENT_NOT_FOUND);
    }
  }

  return readAttachmentBytes(attachment);
}

/** Staff download: workspace-scoped, and only for attachments on a ticket. */
export async function getWorkspaceAttachmentDownload(
  workspaceId: Types.ObjectId,
  attachmentId: string,
): Promise<AttachmentDownloadPayload> {
  const attachment = await findAttachmentInWorkspace(workspaceId, new Types.ObjectId(attachmentId));
  if (attachment === null || attachment.ticketId === null) {
    throw AppError.notFound(ATTACHMENT_NOT_FOUND);
  }
  return readAttachmentBytes(attachment);
}

// ── Customer removal (staged only) ──────────────────────────────────────────

/**
 * A customer may delete an attachment only while it is still STAGED (uploaded,
 * never sent). Once it belongs to a ticket the file is part of the support
 * record and is immutable here — the customer is told so instead of being
 * offered a delete that does nothing.
 */
export async function deleteStagedCustomerAttachment(
  context: CustomerAttachmentContext,
  attachmentId: string,
): Promise<AttachmentDeletedPayload> {
  const objectId = new Types.ObjectId(attachmentId);
  const attachment = await findAttachmentInWorkspace(context.workspaceId, objectId);

  if (attachment === null || !attachment.uploadedById.equals(context.customerId)) {
    throw AppError.notFound(ATTACHMENT_NOT_FOUND);
  }
  if (attachment.ticketId !== null) {
    throw new AppError('Attachments already sent with a request can no longer be removed', {
      statusCode: 409,
      code: 'ATTACHMENT_ALREADY_SENT',
    });
  }

  // Bytes first: a failed purge keeps the row live and the caller can retry
  // (same convention as the document delete flow).
  await getStorageService()
    .deleteObject(attachment.storageKey)
    .catch((error: unknown) => {
      logger.error({ err: error, storageKey: attachment.storageKey }, 'attachment deleteObject failed');
      throw new AppError('The stored file could not be removed', {
        statusCode: 500,
        code: 'ATTACHMENT_STORAGE_FAILED',
      });
    });

  const purged = await purgeStagedAttachmentMetadata(
    context.workspaceId,
    objectId,
    context.customerId,
  );
  if (!purged) throw AppError.notFound(ATTACHMENT_NOT_FOUND);

  return { id: objectId.toHexString() };
}
