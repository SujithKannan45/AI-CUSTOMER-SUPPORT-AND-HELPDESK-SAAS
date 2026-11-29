import { useEffect, useId, useState, type JSX } from 'react';
import { FileUp, X } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { describeMutationError } from '@/features/shared/errors';
import { HttpApiError } from '@/services/http-client.service';
import { documentService } from '../document.service';
import { formatBytes } from '../format';
import {
  DOCUMENT_UPLOAD_ACCEPT,
  DOCUMENT_UPLOAD_EXTENSIONS,
  DOCUMENT_UPLOAD_MAX_BYTES,
  type DocumentDto,
} from '../types';

export interface DocumentUploadDialogProps {
  readonly open: boolean;
  readonly workspaceId: string;
  readonly onClose: () => void;
  /** Called only after the server confirms the upload (201). */
  readonly onUploaded: (document: DocumentDto) => void;
}

/**
 * Client-side pre-check mirroring the server's upload rules. The server still
 * sniffs the actual bytes and enforces the authoritative limits; this only
 * avoids a pointless round-trip for a file that cannot be accepted.
 */
function validateFile(file: File): string | null {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!(DOCUMENT_UPLOAD_EXTENSIONS as readonly string[]).includes(extension)) {
    return `That file type is not supported. Upload ${DOCUMENT_UPLOAD_ACCEPT.replaceAll(',', ', ')}.`;
  }
  if (file.size === 0) return 'That file is empty.';
  if (file.size > DOCUMENT_UPLOAD_MAX_BYTES) {
    return `Files must be ${formatBytes(DOCUMENT_UPLOAD_MAX_BYTES)} or smaller.`;
  }
  return null;
}

function uploadErrorMessage(error: unknown): string {
  if (error instanceof HttpApiError) {
    // 413 carries a server-composed, safe message naming the limit.
    if (error.status === 413) return error.message;
    if (error.status === 415) {
      return 'The server rejected this file type. Upload a PDF, DOCX, TXT, Markdown, CSV or JSON file.';
    }
  }
  return describeMutationError(error, {
    fallback: 'The document could not be uploaded. Please try again.',
  });
}

/**
 * Upload one document (multipart `POST …/files`, field name `file`).
 *
 * - Type and size are checked before any request.
 * - Duplicate submission is blocked by an in-flight guard and a disabled button.
 * - The transport is `fetch`, which reports no upload progress events, so the
 *   dialog shows an honest indeterminate "uploading" state instead of a
 *   fabricated percentage.
 * - Extraction starts server-side after the upload; the file enters the list as
 *   PENDING and the page re-reads the list when this dialog reports success.
 */
export function DocumentUploadDialog({
  open,
  workspaceId,
  onClose,
  onUploaded,
}: DocumentUploadDialogProps): JSX.Element {
  const inputId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setFieldError(null);
    setSubmitError(null);
    setIsSubmitting(false);
  }, [open]);

  function selectFile(next: File | null): void {
    setSubmitError(null);
    if (next === null) {
      setFile(null);
      setFieldError(null);
      return;
    }
    const validation = validateFile(next);
    setFile(next);
    setFieldError(validation);
  }

  async function submit(): Promise<void> {
    if (isSubmitting) return;
    if (file === null) {
      setFieldError('Choose a file to upload.');
      return;
    }
    const validation = validateFile(file);
    if (validation !== null) {
      setFieldError(validation);
      return;
    }

    setIsSubmitting(true);
    setFieldError(null);
    setSubmitError(null);
    try {
      const payload = await documentService.upload(workspaceId, { file });
      onUploaded(payload.document);
    } catch (error) {
      setSubmitError(uploadErrorMessage(error));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={isSubmitting ? () => undefined : onClose}
      title="Upload document"
      description="Text is extracted automatically once the file is stored. Supported types: PDF, DOCX, TXT, Markdown, CSV and JSON."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              void submit();
            }}
            isLoading={isSubmitting}
            disabled={isSubmitting}
          >
            Upload file
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <label htmlFor={inputId} className="block text-sm font-medium text-foreground">
          File
          <span aria-hidden className="ml-0.5 text-danger">
            *
          </span>
          <span className="sr-only"> (required)</span>
        </label>
        <input
          id={inputId}
          type="file"
          accept={DOCUMENT_UPLOAD_ACCEPT}
          disabled={isSubmitting}
          aria-describedby={`${inputId}-hint`}
          aria-invalid={fieldError !== null || undefined}
          onChange={(event) => {
            selectFile(event.target.files?.[0] ?? null);
          }}
          className="block w-full cursor-pointer rounded-lg border border-border-strong bg-surface text-sm text-foreground file:mr-3 file:cursor-pointer file:border-0 file:border-r file:border-border file:bg-surface-subtle file:px-3 file:py-2 file:text-sm file:font-medium file:text-foreground hover:file:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
        />
        <p id={`${inputId}-hint`} className="text-xs leading-5 text-muted">
          One file per upload, up to {formatBytes(DOCUMENT_UPLOAD_MAX_BYTES)}. The server verifies the
          file's real content type, so a renamed file is still rejected.
        </p>

        {fieldError !== null ? <Alert tone="error">{fieldError}</Alert> : null}

        {file !== null && fieldError === null ? (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-subtle px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <FileUp aria-hidden className="h-4 w-4 shrink-0 text-muted" />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground" title={file.name}>
                  {file.name}
                </p>
                <p className="text-xs text-muted">{formatBytes(file.size)}</p>
              </div>
            </div>
            {isSubmitting ? null : (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Remove selected file"
                onClick={() => {
                  selectFile(null);
                }}
              >
                <X aria-hidden className="h-4 w-4" />
              </Button>
            )}
          </div>
        ) : null}

        {isSubmitting ? (
          <div role="status" aria-live="polite" className="space-y-1.5">
            <p className="text-xs text-muted">
              Uploading… this dialog stays open until the server confirms the file.
            </p>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-hover">
              <div className="h-full w-1/3 animate-pulse rounded-full bg-primary" />
            </div>
          </div>
        ) : null}

        {submitError !== null ? <Alert tone="error" title="Upload failed">{submitError}</Alert> : null}
      </div>
    </Modal>
  );
}
