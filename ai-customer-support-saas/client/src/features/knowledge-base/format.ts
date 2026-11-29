import type { BadgeTone } from '@/components/ui/badge';
import type {
  DocumentExtractionStatus,
  DocumentMediaType,
  DocumentStatus,
} from './types';

/**
 * Display mappings for the knowledge-base surface.
 *
 * Labels and tones mirror the backend's status vocabularies 1:1 — no status is
 * invented, renamed into a different lifecycle, or inferred from another
 * field. Every badge keeps its text label, so colour is never the only signal.
 */

export const DOCUMENT_STATUS_META: Record<DocumentStatus, { readonly label: string; readonly tone: BadgeTone }> = {
  PENDING: { label: 'Pending', tone: 'neutral' },
  PROCESSING: { label: 'Processing', tone: 'info' },
  COMPLETED: { label: 'Completed', tone: 'success' },
  FAILED: { label: 'Failed', tone: 'danger' },
};

export const EXTRACTION_STATUS_META: Record<
  DocumentExtractionStatus,
  { readonly label: string; readonly tone: BadgeTone }
> = {
  PENDING: { label: 'Text pending', tone: 'neutral' },
  COMPLETED: { label: 'Text extracted', tone: 'success' },
  SKIPPED: { label: 'No text extracted', tone: 'neutral' },
  FAILED: { label: 'Text extraction failed', tone: 'danger' },
};

const MEDIA_LABELS: Record<DocumentMediaType, string> = {
  'text/plain': 'Plain text',
  'text/markdown': 'Markdown',
  'text/csv': 'CSV',
  'application/json': 'JSON',
  'application/pdf': 'PDF',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word document',
};

/** Human label for a stored media type; unknown values fall back to the MIME. */
export function mediaLabel(mediaType: DocumentMediaType): string {
  return MEDIA_LABELS[mediaType];
}

/** `512 B`, `2.0 KB`, `3.4 MB` — binary units, one decimal below 10. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;

  const units = ['KB', 'MB', 'GB'] as const;
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const digits = value >= 10 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unitIndex]}`;
}
