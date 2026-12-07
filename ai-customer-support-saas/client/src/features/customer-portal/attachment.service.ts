import { customerHttpClient } from '@/services/customer-http-client.service';
import type { AttachmentUploadPayload, TicketAttachment } from './types';

/**
 * Customer attachment endpoints (Prompt 29).
 *
 * The portal token (not a workspace one) authorizes every call; the workspace
 * slug in the path is a routing input the server resolves, and ownership of the
 * ticket/attachment is recomputed server-side on each request. The browser
 * never composes a storage path — it only ever asks for an attachment id.
 */
function attachmentsPath(slug: string, suffix = ''): string {
  return `/api/v1/customer-portal/${encodeURIComponent(slug)}/attachments${suffix}`;
}

function attachmentPath(slug: string, attachmentId: string, suffix = ''): string {
  return attachmentsPath(slug, `/${encodeURIComponent(attachmentId)}${suffix}`);
}

export const customerAttachmentService = {
  /**
   * POST …/attachments — multipart staged upload (field `files`). Files are
   * inert until a ticket/reply references their ids, and the server sniffs the
   * real bytes whatever the browser claims.
   */
  upload(slug: string, files: readonly File[]): Promise<AttachmentUploadPayload> {
    const formData = new FormData();
    for (const file of files) formData.append('files', file);
    return customerHttpClient.postForm<AttachmentUploadPayload>(attachmentsPath(slug), formData);
  },

  /** DELETE …/attachments/:id — staged (never-sent) uploads only. */
  remove(slug: string, attachmentId: string): Promise<{ id: string }> {
    return customerHttpClient.delete<{ id: string }>(attachmentPath(slug, attachmentId));
  },

  /**
   * GET …/attachments/:id/download — authorized bytes as a Blob. A failure
   * (404/409/500) throws, so the UI can report it honestly instead of claiming
   * a download happened.
   */
  download(
    slug: string,
    attachment: { readonly id: string; readonly filename: string },
  ): Promise<Blob> {
    return customerHttpClient.download(attachmentPath(slug, attachment.id, '/download'));
  },
};

/**
 * Best-effort release of staged uploads for a submit that did NOT complete
 * (ticket/reply creation failed). Each delete is independent and never throws:
 * a leftover staged row is inert (not attached, not downloadable) and expires
 * server-side, so cleanup failure must never mask the original error.
 */
export async function discardStagedUploads(
  slug: string,
  attachments: readonly TicketAttachment[],
): Promise<void> {
  await Promise.all(
    attachments.map(async (attachment) => {
      try {
        await customerAttachmentService.remove(slug, attachment.id);
      } catch {
        // Ignored on purpose: see the doc comment above.
      }
    }),
  );
}
