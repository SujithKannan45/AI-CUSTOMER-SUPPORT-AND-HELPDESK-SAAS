import { useEffect, useState, type JSX, type ReactNode } from 'react';
import { Download, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Skeleton, SkeletonText } from '@/components/ui/skeleton';
import { describeReadError } from '@/features/shared/errors';
import { formatDateTime } from '@/utils/format-date.util';
import { kbArticleService } from '../article.service';
import { documentService } from '../document.service';
import { formatBytes, mediaLabel } from '../format';
import type { DocumentDto, DocumentSummaryDto } from '../types';
import { DocumentStatusBadge, ExtractionStatusBadge } from './document-status-badges';

export interface DocumentDetailDialogProps {
  readonly open: boolean;
  readonly workspaceId: string;
  readonly document: DocumentSummaryDto | null;
  readonly canManage: boolean;
  readonly canIndex: boolean;
  readonly busy: boolean;
  /** Bumped by the page after a mutation so the detail re-reads itself. */
  readonly refreshToken: number;
  readonly onClose: () => void;
  readonly onDownload: (document: DocumentSummaryDto) => void;
  readonly onReprocess: (document: DocumentSummaryDto) => void;
  readonly onIndex: (document: DocumentSummaryDto) => void;
  readonly onDelete: (document: DocumentSummaryDto) => void;
}

function DetailRow({ label, children }: { readonly label: string; readonly children: ReactNode }): JSX.Element {
  return (
    <div className="space-y-0.5">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt>
      <dd className="text-sm text-foreground">{children}</dd>
    </div>
  );
}

/**
 * Document detail dialog (`GET …/files/:fileId`).
 *
 * The detail read is the only one that returns extracted text; the list DTO
 * never carries it. Extraction failures are shown from the stored safe
 * `{code, message}` pair — no server path, storage key or stack trace is
 * displayed. An attached knowledge-base article is resolved through its own
 * workspace-scoped read rather than shown as a raw id.
 */
export function DocumentDetailDialog({
  open,
  workspaceId,
  document,
  canManage,
  canIndex,
  busy,
  refreshToken,
  onClose,
  onDownload,
  onReprocess,
  onIndex,
  onDelete,
}: DocumentDetailDialogProps): JSX.Element {
  const documentId = document?.id ?? null;
  const [detail, setDetail] = useState<DocumentDto | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [articleTitle, setArticleTitle] = useState<string | null>(null);
  const [articleStatus, setArticleStatus] = useState<'idle' | 'loading' | 'ready' | 'unavailable'>('idle');

  useEffect(() => {
    if (!open || workspaceId === null || documentId === null) {
      setDetail(null);
      setStatus('idle');
      setError(null);
      return;
    }

    const controller = new AbortController();
    setStatus('loading');
    setError(null);

    void (async () => {
      try {
        const payload = await documentService.get(workspaceId, documentId, controller.signal);
        if (controller.signal.aborted) return;
        setDetail(payload.document);
        setStatus('ready');
      } catch (caught) {
        if (controller.signal.aborted) return;
        setDetail(null);
        setError(describeReadError(caught, 'document').message);
        setStatus('error');
      }
    })();

    return () => {
      controller.abort();
    };
  }, [open, workspaceId, documentId, refreshToken, reloadToken]);

  const articleId = detail?.articleId ?? null;
  useEffect(() => {
    if (!open || articleId === null) {
      setArticleTitle(null);
      setArticleStatus('idle');
      return;
    }

    const controller = new AbortController();
    setArticleStatus('loading');
    void (async () => {
      try {
        const payload = await kbArticleService.get(workspaceId, articleId, controller.signal);
        if (controller.signal.aborted) return;
        setArticleTitle(payload.article.title);
        setArticleStatus('ready');
      } catch {
        if (controller.signal.aborted) return;
        setArticleTitle(null);
        setArticleStatus('unavailable');
      }
    })();

    return () => {
      controller.abort();
    };
  }, [open, workspaceId, articleId]);

  const title = document?.originalFilename ?? 'Document';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={
        document !== null
          ? `${mediaLabel(document.mediaType)} · ${formatBytes(document.sizeBytes)}`
          : undefined
      }
      size="lg"
      footer={
        document === null ? undefined : (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onDownload(document);
              }}
              leftIcon={<Download aria-hidden className="h-3.5 w-3.5" />}
            >
              Download
            </Button>
            {canManage ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  onReprocess(document);
                }}
                isLoading={busy}
                leftIcon={<RefreshCw aria-hidden className="h-3.5 w-3.5" />}
              >
                Reprocess text
              </Button>
            ) : null}
            {canIndex ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  onIndex(document);
                }}
                disabled={busy}
                leftIcon={<Sparkles aria-hidden className="h-3.5 w-3.5" />}
              >
                Index for AI
              </Button>
            ) : null}
            {canManage ? (
              <Button
                variant="danger"
                size="sm"
                onClick={() => {
                  onDelete(document);
                }}
                disabled={busy}
                leftIcon={<Trash2 aria-hidden className="h-3.5 w-3.5" />}
              >
                Delete
              </Button>
            ) : null}
          </>
        )
      }
    >
      {status === 'loading' || status === 'idle' ? (
        <div className="space-y-4" role="status" aria-live="polite">
          <span className="sr-only">Loading document details…</span>
          <SkeletonText lines={4} />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : status === 'error' ? (
        <div className="space-y-3">
          <Alert tone="error" title="Document details unavailable">
            {error ?? 'The document could not be loaded.'}
          </Alert>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setReloadToken((token) => token + 1);
            }}
          >
            Try again
          </Button>
        </div>
      ) : detail === null ? null : (
        <div className="space-y-5">
          <dl className="grid gap-3 sm:grid-cols-2">
            <DetailRow label="Processing status">
              <div className="flex flex-wrap items-center gap-1.5">
                <DocumentStatusBadge status={detail.status} />
                <ExtractionStatusBadge status={detail.extractionStatus} />
              </div>
            </DetailRow>
            <DetailRow label="File type">{mediaLabel(detail.mediaType)}</DetailRow>
            <DetailRow label="Size">{formatBytes(detail.sizeBytes)}</DetailRow>
            <DetailRow label="Uploaded">{formatDateTime(detail.createdAt)}</DetailRow>
            <DetailRow label="Last updated">{formatDateTime(detail.updatedAt)}</DetailRow>
            <DetailRow label="Knowledge-base article">
              {articleId === null
                ? 'Not attached'
                : articleStatus === 'loading'
                  ? 'Loading…'
                  : articleStatus === 'ready'
                    ? (articleTitle ?? 'Untitled article')
                    : 'Attached article unavailable'}
            </DetailRow>
          </dl>

          {detail.extractionError !== null ? (
            <Alert tone="error" title="Text extraction failed">
              {detail.extractionError.message}
            </Alert>
          ) : null}

          {detail.status === 'PENDING' || detail.status === 'PROCESSING' ? (
            <Alert tone="info" title="Processing in progress">
              The file is stored. Text extraction runs in the background, so this state can change
              without a page reload — use Reprocess text if it stays stuck.
            </Alert>
          ) : null}

          <section aria-labelledby="document-extracted-text" className="space-y-1.5">
            <h3 id="document-extracted-text" className="text-sm font-semibold text-foreground">
              Extracted text
            </h3>
            {detail.extractedText === null ? (
              <p className="text-sm text-muted">
                No extracted text is stored for this document. The file itself is unaffected.
              </p>
            ) : (
              <>
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-surface-subtle p-3 text-xs leading-5 text-foreground">
                  {detail.extractedText}
                </pre>
                {detail.extractedTextTruncated ? (
                  <p className="text-xs text-muted">
                    This preview is truncated by the server; the full document stays in storage.
                  </p>
                ) : null}
              </>
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}
