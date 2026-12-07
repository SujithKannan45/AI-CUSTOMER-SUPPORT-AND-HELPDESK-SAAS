import { useState, type JSX } from 'react';
import { Download, File as FileIcon, FileImage, FileSpreadsheet, FileText } from 'lucide-react';
import { cn } from '@/utils/cn.util';
import { formatBytes } from '@/utils/format-bytes.util';
import { describeMutationError } from './errors';

/**
 * Attachment display shared by the customer portal and the staff inbox.
 *
 * Contract:
 * - the PARENT performs the authorized download (each surface has its own
 *   endpoint and token) and MUST throw on failure, so this component never
 *   reports a success the server did not give;
 * - nothing here renders file CONTENT: no thumbnails, no inline frames, no
 *   HTML/SVG previews. A file is downloaded through an authorized, re-checked
 *   backend route and saved locally — untrusted bytes never execute in the app;
 * - the icon/label combination means file type is never conveyed by colour
 *   alone, and each entry carries the readable size.
 */
export interface AttachmentView {
  readonly id: string;
  readonly filename: string;
  readonly mediaType: string;
  readonly sizeBytes: number;
}

export interface AttachmentListProps {
  readonly attachments: readonly AttachmentView[];
  /** Authorized download; throw to surface a failure. */
  readonly onDownload: (attachment: AttachmentView) => Promise<void>;
  /** `inverted` sits on a filled surface (e.g. the customer's own bubble). */
  readonly tone?: 'default' | 'inverted';
  readonly label?: string;
  readonly className?: string;
}

function typeLabel(mediaType: string): string {
  switch (mediaType) {
    case 'application/pdf':
      return 'PDF';
    case 'image/png':
      return 'PNG image';
    case 'image/jpeg':
      return 'JPEG image';
    case 'text/plain':
      return 'Text';
    case 'text/csv':
      return 'CSV';
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return 'Word document';
    default:
      return 'File';
  }
}

function TypeIcon({ mediaType }: { readonly mediaType: string }): JSX.Element {
  const className = 'h-3.5 w-3.5 shrink-0';
  if (mediaType === 'application/pdf') return <FileText aria-hidden className={className} />;
  if (mediaType === 'image/png' || mediaType === 'image/jpeg') {
    return <FileImage aria-hidden className={className} />;
  }
  if (mediaType === 'text/csv') return <FileSpreadsheet aria-hidden className={className} />;
  if (mediaType === 'text/plain') return <FileText aria-hidden className={className} />;
  return <FileIcon aria-hidden className={className} />;
}

export function AttachmentList({
  attachments,
  onDownload,
  tone = 'default',
  label = 'Attachments',
  className,
}: AttachmentListProps): JSX.Element | null {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (attachments.length === 0) return null;

  const inverted = tone === 'inverted';

  async function download(attachment: AttachmentView): Promise<void> {
    if (busyId !== null) return;
    setBusyId(attachment.id);
    setError(null);
    try {
      await onDownload(attachment);
    } catch (caught) {
      setError(
        describeMutationError(caught, {
          fallback: `${attachment.filename} could not be downloaded. Please try again.`,
          notFound: `${attachment.filename} is no longer available.`,
        }),
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className={cn('space-y-1', className)}>
      <p className={cn('text-[11px] font-semibold', inverted ? 'text-primary-foreground/90' : 'text-muted')}>
        {label}
      </p>
      <ul className="space-y-1">
        {attachments.map((attachment) => {
          const busy = busyId === attachment.id;
          return (
            <li
              key={attachment.id}
              className={cn(
                'flex items-center gap-2 rounded-lg border px-2 py-1.5 text-[11px]',
                inverted
                  ? 'border-primary-foreground/30 bg-primary-foreground/10 text-primary-foreground'
                  : 'border-border bg-surface-subtle text-foreground',
              )}
            >
              <TypeIcon mediaType={attachment.mediaType} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium" title={attachment.filename}>
                  {attachment.filename}
                </span>
                <span className={cn('block', inverted ? 'text-primary-foreground/75' : 'text-muted')}>
                  {typeLabel(attachment.mediaType)} · {formatBytes(attachment.sizeBytes)}
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  void download(attachment);
                }}
                disabled={busyId !== null}
                aria-label={`Download ${attachment.filename}`}
                className={cn(
                  'inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-60',
                  inverted
                    ? 'text-primary-foreground hover:bg-primary-foreground/20 focus-visible:ring-primary-foreground'
                    : 'text-primary hover:bg-surface-hover focus-visible:ring-ring',
                )}
              >
                <Download aria-hidden className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{busy ? 'Downloading…' : 'Download'}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {error !== null ? (
        <p
          role="alert"
          className={cn('text-[11px] leading-4', inverted ? 'text-primary-foreground' : 'text-danger')}
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
