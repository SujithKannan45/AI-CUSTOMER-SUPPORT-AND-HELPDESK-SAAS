import type { Types } from 'mongoose';

import type { DocumentFile } from './document.types.js';

/**
 * Attachment DTO (Prompt 29) — the ONLY attachment shape that crosses the HTTP
 * boundary, for customers and staff alike.
 *
 * Deliberate omissions (never mapped in the first place, so no serializer can
 * leak them later):
 * - `storageKey` / `storageProvider`: provider-relevant, not client-relevant —
 *   a browser never learns a path or an object key, and downloads always go
 *   through the authorized streaming endpoint;
 * - `checksumSha256`, lifecycle/extraction state and `uploadedById`: internal
 *   bookkeeping;
 * - `workspaceId`: the caller is already inside one workspace.
 */
export interface AttachmentDto {
  readonly id: string;
  /** Sanitized user-facing filename (metadata only; never a path). */
  readonly filename: string;
  readonly mediaType: DocumentFile['mediaType'];
  readonly sizeBytes: number;
  readonly createdAt: string;
}

export interface AttachmentListPayload {
  readonly items: readonly AttachmentDto[];
}

export interface AttachmentDeletedPayload {
  readonly id: string;
}

/** Bytes for the authorized streaming endpoint (never a presigned URL here). */
export interface AttachmentDownloadPayload {
  readonly filename: string;
  readonly sizeBytes: number;
  readonly bytes: Buffer;
}

/** The single place an attachment row becomes a DTO. */
export function toAttachmentDto(doc: DocumentFile): AttachmentDto {
  return {
    id: doc._id.toHexString(),
    filename: doc.originalFilename,
    mediaType: doc.mediaType,
    sizeBytes: doc.sizeBytes,
    createdAt: doc.createdAt.toISOString(),
  };
}

/**
 * Customer-portal attachment context: the workspace resolved from the portal
 * slug and the authenticated customer. Ids in a payload are never trust inputs
 * for either value.
 */
export interface CustomerAttachmentContext {
  readonly workspaceId: Types.ObjectId;
  readonly customerId: Types.ObjectId;
}

/** Attachment bytes as received from multer's memory storage. */
export interface AttachmentUploadFile {
  readonly mimetype: string;
  readonly originalname: string;
  readonly size: number;
  readonly buffer: Buffer;
}
