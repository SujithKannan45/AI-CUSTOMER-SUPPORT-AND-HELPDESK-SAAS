import { useId, useRef, useState, type DragEvent, type JSX } from 'react';
import { FileUp, Paperclip, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatBytes } from '@/utils/format-bytes.util';
import { cn } from '@/utils/cn.util';
import { mergeAttachmentSelection } from '../attachment-selection';
import { ATTACHMENT_ACCEPT, ATTACHMENT_MAX_FILES, ATTACHMENT_POLICY_TEXT } from '../types';

/**
 * Attachment selection for the customer portal (new request + reply).
 *
 * - Multiple selection, pointer or keyboard (the control is a real `<input
 *   type="file">`), plus drag-and-drop on top of it — the drop zone never
 *   replaces the input, so keyboard users lose nothing;
 * - the SAME policy the server enforces is checked here first (extension,
 *   empty file, per-file size, number of files) so an impossible upload is not
 *   sent, but the server remains the authority on real content type;
 * - files are local until submit; "Remove" simply drops them from the list, and
 *   nothing is uploaded behind the user's back.
 */

export interface AttachmentPickerProps {
  readonly files: readonly File[];
  readonly onChange: (files: readonly File[]) => void;
  readonly disabled?: boolean;
  /** Context for the hint ("this request" / "this reply"). */
  readonly hint?: string;
}

export function AttachmentPicker({
  files,
  onChange,
  disabled = false,
  hint = 'Add files that help explain the problem',
}: AttachmentPickerProps): JSX.Element {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  function select(incoming: readonly File[]): void {
    const result = mergeAttachmentSelection(files, incoming);
    setError(result.error);
    if (result.files !== files) onChange(result.files);
    // Reset the input so re-selecting the same file fires a change event.
    if (inputRef.current !== null) inputRef.current.value = '';
  }

  function remove(index: number): void {
    setError(null);
    onChange(files.filter((_, position) => position !== index));
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={inputId} className="flex items-center gap-1.5 text-sm font-medium text-foreground">
          <Paperclip aria-hidden className="h-3.5 w-3.5 text-muted" />
          Attachments
          <span className="text-xs font-normal text-muted">(optional)</span>
        </label>
        <span className="text-xs text-muted">
          {files.length}/{ATTACHMENT_MAX_FILES}
        </span>
      </div>

      <div
        role="group"
        aria-label="Attachment drop zone"
        onDragOver={(event: DragEvent<HTMLDivElement>) => {
          if (disabled) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => {
          setDragging(false);
        }}
        onDrop={(event: DragEvent<HTMLDivElement>) => {
          event.preventDefault();
          setDragging(false);
          if (disabled) return;
          select(Array.from(event.dataTransfer.files));
        }}
        className={cn(
          'rounded-lg border border-dashed px-3 py-3 transition-colors duration-150',
          dragging ? 'border-primary bg-primary-soft' : 'border-border-strong bg-surface-subtle',
          disabled && 'opacity-60',
        )}
      >
        <input
          id={inputId}
          ref={inputRef}
          type="file"
          multiple
          accept={ATTACHMENT_ACCEPT}
          disabled={disabled}
          aria-describedby={`${inputId}-hint`}
          onChange={(event) => {
            select(Array.from(event.target.files ?? []));
          }}
          className="block w-full cursor-pointer text-sm text-foreground file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-surface file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-foreground hover:file:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed"
        />
        <p id={`${inputId}-hint`} className="mt-2 text-xs leading-5 text-muted">
          {hint}. {ATTACHMENT_POLICY_TEXT}. Drag and drop works too.
        </p>
      </div>

      {error !== null ? (
        <p role="alert" className="text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}

      {files.length > 0 ? (
        <ul className="space-y-1">
          {files.map((file, index) => (
            <li
              key={`${file.name}:${file.size}:${index}`}
              className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-1.5"
            >
              <span className="flex min-w-0 items-center gap-2">
                <FileUp aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted" />
                <span className="min-w-0">
                  <span className="block truncate text-sm text-foreground" title={file.name}>
                    {file.name}
                  </span>
                  <span className="block text-xs text-muted">{formatBytes(file.size)}</span>
                </span>
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remove ${file.name}`}
                disabled={disabled}
                onClick={() => {
                  remove(index);
                }}
              >
                <X aria-hidden className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
