import { useEffect, useState, type FormEvent, type JSX } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { fieldDescribedBy } from '@/components/ui/field-ids';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { describeMutationError } from '@/features/shared/errors';
import { customerAttachmentService, discardStagedUploads } from '../attachment.service';
import { customerTicketService } from '../customer-ticket.service';
import {
  CUSTOMER_TICKET_DESCRIPTION_MAX,
  CUSTOMER_TICKET_SUBJECT_MAX,
  type CustomerTicketDetail,
  type TicketAttachment,
} from '../types';
import { AttachmentPicker } from './attachment-picker';
import { hasFieldErrors, validateNewRequest, type NewRequestFieldErrors } from '../validation';

const SUBJECT_ID = 'customer-new-request-subject';
const DESCRIPTION_ID = 'customer-new-request-description';

export interface NewRequestDialogProps {
  readonly open: boolean;
  readonly slug: string;
  readonly onClose: () => void;
  readonly onCreated: (ticket: CustomerTicketDetail) => void;
}

/**
 * Opens a support request.
 *
 * The only fields are subject, description and optional attachments — the
 * customer id, workspace, status and priority are derived server-side, and the
 * form cannot send anything else.
 *
 * Attachments are uploaded as STAGED files first (multipart, one request for
 * the batch) and only their ids travel with the ticket. If the ticket create
 * fails, the staged uploads from this attempt are released, so nothing is left
 * orphaned; a failed release is harmless because a staged file is inert.
 */
export function NewRequestDialog({
  open,
  slug,
  onClose,
  onCreated,
}: NewRequestDialogProps): JSX.Element {
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState<readonly File[]>([]);
  const [errors, setErrors] = useState<NewRequestFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (open) return;
    // A closed dialog never keeps a failed draft, its files or its error visible.
    setSubject('');
    setDescription('');
    setFiles([]);
    setErrors({});
    setFormError(null);
    setIsSubmitting(false);
  }, [open]);

  async function handleSubmit(): Promise<void> {
    if (isSubmitting) return;

    const nextErrors = validateNewRequest({ subject, description });
    setErrors(nextErrors);
    setFormError(null);
    if (hasFieldErrors(nextErrors)) return;

    setIsSubmitting(true);
    let uploaded: readonly TicketAttachment[] = [];
    try {
      if (files.length > 0) {
        uploaded = (await customerAttachmentService.upload(slug, files)).items;
      }
      const ticket = await customerTicketService.create(slug, {
        subject: subject.trim(),
        description: description.trim(),
        attachments: uploaded.map((attachment) => attachment.id),
      });
      onCreated(ticket);
    } catch (error) {
      // The request was not created: release this attempt's staged files.
      await discardStagedUploads(slug, uploaded);
      setFormError(
        describeMutationError(error, {
          fallback: 'Your request could not be submitted. Please try again.',
        }),
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New support request"
      description="Tell us what you need help with. The support team will follow up on this page."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="customer-new-request-form"
            isLoading={isSubmitting}
            disabled={isSubmitting}
          >
            Submit request
          </Button>
        </>
      }
    >
      <form
        id="customer-new-request-form"
        noValidate
        className="space-y-4"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          void handleSubmit();
        }}
      >
        {formError !== null ? <Alert tone="error">{formError}</Alert> : null}

        <Field id={SUBJECT_ID} label="Subject" error={errors.subject} required>
          <Input
            id={SUBJECT_ID}
            name="subject"
            maxLength={CUSTOMER_TICKET_SUBJECT_MAX}
            placeholder="A short summary"
            value={subject}
            disabled={isSubmitting}
            invalid={errors.subject !== undefined}
            aria-describedby={fieldDescribedBy(SUBJECT_ID, { error: errors.subject })}
            onChange={(event) => {
              setSubject(event.target.value);
              setErrors((current) => ({ ...current, subject: undefined }));
            }}
          />
        </Field>

        <Field
          id={DESCRIPTION_ID}
          label="What happened?"
          description={`${description.length}/${CUSTOMER_TICKET_DESCRIPTION_MAX} characters`}
          error={errors.description}
          required
        >
          <textarea
            id={DESCRIPTION_ID}
            name="description"
            rows={6}
            maxLength={CUSTOMER_TICKET_DESCRIPTION_MAX}
            value={description}
            disabled={isSubmitting}
            aria-invalid={errors.description !== undefined || undefined}
            aria-describedby={fieldDescribedBy(DESCRIPTION_ID, { error: errors.description })}
            onChange={(event) => {
              setDescription(event.target.value);
              setErrors((current) => ({ ...current, description: undefined }));
            }}
            className="w-full resize-y rounded-lg border border-border-strong bg-surface px-3 py-2 text-sm leading-6 text-foreground placeholder:text-muted transition-colors duration-150 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary-soft disabled:cursor-not-allowed disabled:bg-surface-subtle"
            placeholder="Include any steps, error messages or dates that help us understand the problem."
          />
        </Field>

        <AttachmentPicker
          files={files}
          disabled={isSubmitting}
          hint="Attach screenshots, logs or documents that help explain the problem"
          onChange={(next) => {
            setFiles(next);
          }}
        />

        {isSubmitting && files.length > 0 ? (
          <p role="status" aria-live="polite" className="text-xs text-muted">
            Uploading {files.length} {files.length === 1 ? 'file' : 'files'}… the request is submitted
            once the server confirms them.
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
