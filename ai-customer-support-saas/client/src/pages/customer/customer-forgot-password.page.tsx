import { useState, type FormEvent, type JSX } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowRight, MailCheck } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button, ButtonLink } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { fieldDescribedBy } from '@/components/ui/field-ids';
import { Input } from '@/components/ui/input';
import { customerLoginPath } from '@/app/routes/route-paths';
import { CustomerAuthShell } from '@/features/customer-portal/components/customer-auth-shell';
import { customerAuthService } from '@/features/customer-portal/customer-auth.service';
import {
  hasFieldErrors,
  validateCustomerEmail,
  type CustomerEmailFieldErrors,
} from '@/features/customer-portal/validation';
import { HttpApiError } from '@/services/http-client.service';

const EMAIL_ID = 'customer-forgot-email';

function describeForgotError(error: unknown): string {
  if (error instanceof HttpApiError) {
    if (error.status === 429) {
      return 'Too many requests. Please wait a few minutes before trying again.';
    }
    if (error.isValidationError) return error.message;
    return 'We could not process this request right now. Please try again shortly.';
  }
  return 'We could not reach the support portal. Check your connection and try again.';
}

/**
 * `/customer/:workspaceSlug/forgot-password`.
 *
 * The response is ALWAYS the server's generic acknowledgement — the UI never
 * states that an account exists, because the API deliberately does not disclose
 * it (email enumeration defence). The wording is the server's, so form copy and
 * API copy cannot drift apart.
 */
export function CustomerForgotPasswordPage(): JSX.Element {
  const { workspaceSlug = '' } = useParams<{ workspaceSlug: string }>();

  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<CustomerEmailFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [acknowledgement, setAcknowledgement] = useState<string | null>(null);

  async function handleSubmit(): Promise<void> {
    if (isSubmitting) return;

    const nextErrors = validateCustomerEmail({ email });
    setErrors(nextErrors);
    setFormError(null);
    if (hasFieldErrors(nextErrors)) return;

    setIsSubmitting(true);
    try {
      const ack = await customerAuthService.forgotPassword(workspaceSlug, email.trim());
      setAcknowledgement(ack.message);
    } catch (error) {
      setFormError(describeForgotError(error));
    } finally {
      setIsSubmitting(false);
    }
  }

  if (acknowledgement !== null) {
    return (
      <CustomerAuthShell
        title="Check your email"
        description="Password reset instructions are on their way if this address can be used."
      >
        <div className="space-y-4">
          <Alert tone="info">{acknowledgement}</Alert>
          <p className="text-sm leading-6 text-muted">
            Reset links expire and can be used once. If nothing arrives, check your spam folder or
            contact the support team.
          </p>
          <ButtonLink to={customerLoginPath(workspaceSlug)} className="w-full">
            Back to sign in
          </ButtonLink>
        </div>
      </CustomerAuthShell>
    );
  }

  return (
    <CustomerAuthShell
      title="Forgot your password?"
      description="Enter the email address you use for this support portal."
    >
      <form
        noValidate
        aria-busy={isSubmitting}
        className="space-y-4"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          void handleSubmit();
        }}
      >
        {formError !== null ? <Alert tone="error">{formError}</Alert> : null}

        <Field id={EMAIL_ID} label="Email" error={errors.email} required>
          <Input
            id={EMAIL_ID}
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoFocus
            placeholder="you@example.com"
            value={email}
            disabled={isSubmitting}
            invalid={errors.email !== undefined}
            aria-describedby={fieldDescribedBy(EMAIL_ID, { error: errors.email })}
            onChange={(event) => {
              setEmail(event.target.value);
              setErrors((current) => ({ ...current, email: undefined }));
            }}
          />
        </Field>

        <Button
          type="submit"
          className="w-full"
          isLoading={isSubmitting}
          leftIcon={<MailCheck aria-hidden className="h-4 w-4" />}
          rightIcon={<ArrowRight aria-hidden className="h-4 w-4" />}
        >
          {isSubmitting ? 'Requesting…' : 'Send reset link'}
        </Button>
      </form>

      <p className="mt-5 text-center text-sm text-muted">
        Remembered it?{' '}
        <Link
          to={customerLoginPath(workspaceSlug)}
          className="rounded font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
        >
          Back to sign in
        </Link>
      </p>
    </CustomerAuthShell>
  );
}
