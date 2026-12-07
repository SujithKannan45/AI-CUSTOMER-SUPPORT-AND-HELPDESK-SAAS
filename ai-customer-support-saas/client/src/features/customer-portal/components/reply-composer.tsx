import { useRef, useState, type JSX } from 'react';
import { Send } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { describeMutationError } from '@/features/shared/errors';
import { cn } from '@/utils/cn.util';
import { customerAttachmentService, discardStagedUploads } from '../attachment.service';
import { CUSTOMER_MESSAGE_MAX_LENGTH, type TicketAttachment } from '../types';
import { validateCustomerMessage } from '../validation';
import { AttachmentPicker } from './attachment-picker';

export interface ReplyComposerProps {
  readonly slug: string;
  /**
   * Parent performs the request and MUST throw on failure so the draft is kept.
   * It receives the ids of the files this composer already staged.
   */
  readonly onSend: (body: string, attachmentIds: readonly string[]) => Promise<void>;
}

/**
 * Customer reply box.
 *
 * There is no visibility control: portal replies are PUBLIC by definition and
 * the server forces that regardless of the payload. Duplicate submission is
 * blocked while a send is in flight; the draft is cleared only after the server
 * confirms, and a failed send keeps what was typed AND the selected files (the
 * staged uploads of the failed attempt are released first, so retrying never
 * piles up invisible attachments).
 */
export function ReplyComposer({ slug, onSend }: ReplyComposerProps): JSX.Element {
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<readonly File[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  async function submit(): Promise<void> {
    if (sending) return;

    const validationError = validateCustomerMessage(body);
    if (validationError !== undefined) {
      setError(validationError);
      textareaRef.current?.focus();
      return;
    }

    setSending(true);
    setError(null);
    let uploaded: readonly TicketAttachment[] = [];
    try {
      if (files.length > 0) {
        uploaded = (await customerAttachmentService.upload(slug, files)).items;
      }
      await onSend(
        body.trim(),
        uploaded.map((attachment) => attachment.id),
      );
      setBody('');
      setFiles([]);
    } catch (caught) {
      await discardStagedUploads(slug, uploaded);
      setError(
        describeMutationError(caught, {
          fallback: 'Your reply was not sent. Please try again.',
          notFound: 'This request is no longer available.',
        }),
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label htmlFor="customer-reply-body" className="sr-only">
        Reply to the support team
      </label>
      <textarea
        id="customer-reply-body"
        ref={textareaRef}
        rows={3}
        value={body}
        disabled={sending}
        maxLength={CUSTOMER_MESSAGE_MAX_LENGTH}
        aria-describedby="customer-reply-hint"
        aria-invalid={error !== null || undefined}
        placeholder="Write a reply…"
        onChange={(event) => {
          setBody(event.target.value);
          if (error !== null) setError(null);
        }}
        className={cn(
          'w-full resize-y rounded-lg border bg-surface px-3 py-2 text-sm leading-6 text-foreground placeholder:text-muted transition-colors duration-150 focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:bg-surface-subtle',
          error === null
            ? 'border-border-strong focus:border-primary focus:ring-primary-soft'
            : 'border-danger focus:border-danger focus:ring-danger-soft',
        )}
      />

      <AttachmentPicker
        files={files}
        disabled={sending}
        hint="Attach screenshots, logs or documents for this reply"
        onChange={(next) => {
          setFiles(next);
        }}
      />

      {error !== null ? <Alert tone="error">{error}</Alert> : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id="customer-reply-hint" className="text-xs text-muted">
          Visible to you and the support team · {body.length}/{CUSTOMER_MESSAGE_MAX_LENGTH}
          {sending && files.length > 0 ? ' · Uploading attachments…' : ''}
        </p>
        <Button type="submit" size="sm" isLoading={sending} disabled={sending} rightIcon={<Send aria-hidden className="h-3.5 w-3.5" />}>
          Send reply
        </Button>
      </div>
    </form>
  );
}
