import type { JSX } from 'react';
import { Download, FileSearch, MoreHorizontal, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { Dropdown, type DropdownItem } from '@/components/ui/dropdown';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatDateTime } from '@/utils/format-date.util';
import { formatBytes, mediaLabel } from '../format';
import type { DocumentSummaryDto } from '../types';
import { DocumentStatusBadge, ExtractionStatusBadge } from './document-status-badges';

export interface DocumentTableProps {
  readonly documents: readonly DocumentSummaryDto[];
  /** `document.manage`: reprocess and delete. */
  readonly canManage: boolean;
  /** `rag.index`: send this document to the workspace index. */
  readonly canIndex: boolean;
  /** Row with an in-flight mutation (controls disabled while it runs). */
  readonly busyId: string | null;
  readonly onDetails: (document: DocumentSummaryDto) => void;
  readonly onDownload: (document: DocumentSummaryDto) => void;
  readonly onReprocess: (document: DocumentSummaryDto) => void;
  readonly onIndex: (document: DocumentSummaryDto) => void;
  readonly onDelete: (document: DocumentSummaryDto) => void;
}

/**
 * Document library table.
 *
 * Only actions backed by a real endpoint are offered: details
 * (`GET …/files/:id`), download (`GET …/files/:id/download`), reprocess
 * (`POST …/files/:id/reprocess`), AI indexing (`POST …/rag/documents/:id/index`)
 * and delete (`DELETE …/files/:id`). The last two are additionally gated by the
 * caller's role; the server re-authorizes every one of them.
 */
export function DocumentTable({
  documents,
  canManage,
  canIndex,
  busyId,
  onDetails,
  onDownload,
  onReprocess,
  onIndex,
  onDelete,
}: DocumentTableProps): JSX.Element {
  return (
    <Table caption="Documents in this workspace">
      <TableHeader>
        <TableRow>
          <TableHead>Document</TableHead>
          <TableHead>Processing</TableHead>
          <TableHead>Size</TableHead>
          <TableHead>Uploaded</TableHead>
          <TableHead className="text-right">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {documents.map((document) => {
          const busy = busyId === document.id;
          const items: DropdownItem[] = [
            {
              id: 'details',
              label: 'View details',
              icon: <FileSearch className="h-3.5 w-3.5" />,
              onSelect: () => {
                onDetails(document);
              },
            },
            {
              id: 'download',
              label: 'Download',
              icon: <Download className="h-3.5 w-3.5" />,
              onSelect: () => {
                onDownload(document);
              },
            },
          ];

          if (canManage) {
            items.push({
              id: 'reprocess',
              label: 'Reprocess text',
              icon: <RefreshCw className="h-3.5 w-3.5" />,
              disabled: busy,
              onSelect: () => {
                onReprocess(document);
              },
            });
          }
          if (canIndex) {
            items.push({
              id: 'index',
              label: 'Index for AI',
              icon: <Sparkles className="h-3.5 w-3.5" />,
              disabled: busy,
              onSelect: () => {
                onIndex(document);
              },
            });
          }
          if (canManage) {
            items.push({
              id: 'delete',
              label: 'Delete document',
              icon: <Trash2 className="h-3.5 w-3.5" />,
              tone: 'danger',
              disabled: busy,
              onSelect: () => {
                onDelete(document);
              },
            });
          }

          return (
            <TableRow key={document.id}>
              <TableCell>
                <button
                  type="button"
                  onClick={() => {
                    onDetails(document);
                  }}
                  className="block max-w-[22rem] truncate text-left font-medium text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  title={document.originalFilename}
                >
                  {document.originalFilename}
                </button>
                <span className="text-xs text-muted">
                  {mediaLabel(document.mediaType)}
                  {document.articleId !== null ? ' · Attached to an article' : ''}
                </span>
              </TableCell>
              <TableCell>
                <div className="flex flex-col items-start gap-1">
                  <DocumentStatusBadge status={document.status} />
                  <ExtractionStatusBadge status={document.extractionStatus} />
                  {document.extractionError !== null ? (
                    <p
                      className="max-w-56 truncate text-[11px] leading-4 text-danger"
                      title={document.extractionError.message}
                    >
                      {document.extractionError.message}
                    </p>
                  ) : null}
                </div>
              </TableCell>
              <TableCell className="whitespace-nowrap tabular-nums text-muted">
                {formatBytes(document.sizeBytes)}
              </TableCell>
              <TableCell className="whitespace-nowrap text-muted">
                {formatDateTime(document.createdAt)}
              </TableCell>
              <TableCell className="text-right">
                <Dropdown
                  label={`Actions for ${document.originalFilename}`}
                  trigger={<MoreHorizontal aria-hidden className="h-4 w-4" />}
                  triggerClassName="rounded-lg p-1.5 text-muted hover:bg-surface-hover hover:text-foreground"
                  items={items}
                />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
