import { formatBytes } from '@/utils/format-bytes.util';
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_EXTENSIONS,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_FILES,
} from './types';

/**
 * Client-side attachment rules — the same policy the server enforces
 * (`documents/document.types.ts`): allowed extensions, per-file size, file count
 * and non-empty files. This is fast feedback only; the server sniffs the real
 * bytes and owns the authoritative decision.
 */

function extensionOf(name: string): string {
  const index = name.lastIndexOf('.');
  return index === -1 ? '' : name.slice(index + 1).toLowerCase();
}

export function validateAttachmentFile(file: File): string | null {
  const extension = extensionOf(file.name);
  if (!(ATTACHMENT_EXTENSIONS as readonly string[]).includes(extension)) {
    return `"${file.name}" is not a supported type. Attach ${ATTACHMENT_ACCEPT.replaceAll(',', ', ')}.`;
  }
  if (file.size === 0) return `"${file.name}" is empty.`;
  if (file.size > ATTACHMENT_MAX_BYTES) {
    return `"${file.name}" is larger than ${formatBytes(ATTACHMENT_MAX_BYTES)}.`;
  }
  return null;
}

/** Merges a new selection into the list, rejecting the whole batch on error. */
export function mergeAttachmentSelection(
  current: readonly File[],
  incoming: readonly File[],
): { readonly files: readonly File[]; readonly error: string | null } {
  if (incoming.length === 0) return { files: current, error: null };
  if (current.length + incoming.length > ATTACHMENT_MAX_FILES) {
    return {
      files: current,
      error: `You can attach at most ${ATTACHMENT_MAX_FILES} files; ${current.length} already selected.`,
    };
  }

  const seen = new Set(current.map((file) => `${file.name}:${file.size}`));
  const accepted: File[] = [];
  for (const file of incoming) {
    const key = `${file.name}:${file.size}`;
    if (seen.has(key)) continue;
    const validation = validateAttachmentFile(file);
    if (validation !== null) return { files: current, error: validation };
    seen.add(key);
    accepted.push(file);
  }
  return { files: [...current, ...accepted], error: null };
}
