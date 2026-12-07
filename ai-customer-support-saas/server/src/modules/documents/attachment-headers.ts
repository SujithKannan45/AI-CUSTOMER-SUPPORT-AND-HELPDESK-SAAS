import type { Response } from 'express';

/**
 * Byte-delivery headers — ONE implementation for every download surface
 * (staff file library + ticket attachments, Prompt 12 / Prompt 29).
 *
 * The rules that make an authorized stream safe:
 * - `content-type: application/octet-stream` always: no uploaded file is ever
 *   rendered inline by the browser, so an HTML/JS payload cannot execute in the
 *   app's origin even if it somehow reached storage;
 * - `content-disposition: attachment` with an ASCII fallback plus RFC 5987
 *   encoding, so non-ASCII filenames survive without header injection
 *   (quotes/backslashes/control characters are neutralized);
 * - `x-content-type-options: nosniff` blocks content sniffing;
 * - `cache-control: no-store` keeps private bytes out of shared caches, since
 *   every request is re-authorized.
 */
export interface AttachmentBytes {
  readonly filename: string;
  readonly sizeBytes: number;
  readonly bytes: Buffer;
}

export function attachmentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export function sendAttachmentBytes(res: Response, payload: AttachmentBytes): void {
  res.setHeader('content-type', 'application/octet-stream');
  res.setHeader('content-length', payload.sizeBytes);
  res.setHeader('content-disposition', attachmentDisposition(payload.filename));
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('cache-control', 'no-store');
  res.status(200).end(payload.bytes);
}
