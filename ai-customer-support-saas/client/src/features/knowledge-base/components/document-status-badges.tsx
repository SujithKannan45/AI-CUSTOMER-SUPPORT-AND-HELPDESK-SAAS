import type { JSX } from 'react';
import { Badge } from '@/components/ui/badge';
import { DOCUMENT_STATUS_META, EXTRACTION_STATUS_META } from '../format';
import type { DocumentExtractionStatus, DocumentStatus } from '../types';

/**
 * Status pills for the document surface. Each always renders its text label, so
 * the state is never communicated by colour alone (and remains legible to
 * screen readers).
 */
export function DocumentStatusBadge({ status }: { readonly status: DocumentStatus }): JSX.Element {
  const meta = DOCUMENT_STATUS_META[status];
  return (
    <Badge tone={meta.tone} dot>
      {meta.label}
    </Badge>
  );
}

export function ExtractionStatusBadge({
  status,
}: {
  readonly status: DocumentExtractionStatus;
}): JSX.Element {
  const meta = EXTRACTION_STATUS_META[status];
  return (
    <Badge tone={meta.tone} appearance="outline">
      {meta.label}
    </Badge>
  );
}
