import { useRef, useState, type FormEvent, type JSX } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Alert } from '@/components/ui/alert';
import { Button, ButtonLink } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { fieldDescribedBy } from '@/components/ui/field-ids';
import { EmptyState } from '@/components/feedback/states';
import { KeyRound } from 'lucide-react';
import {
  customerForgotPasswordPath,
  customerLoginPath,
} from '@/app/routes/route-paths';
import { CustomerAuthShell } from '@/features/customer-portal/components/customer-auth-shell';
import { customerAuthService } from '@/features/customer-portal/customer-auth.service';
import {
  hasFieldErrors,
  validateCustomerResetPassword,
  type CustomerResetPasswordFieldErrors,
} from '@/features/customer-portal/validation';
import { PasswordInput } from '@/features/auth/components/password-input';
import { HttpApiError } from '@/services/http-client.service';

const PASSWORD_ID = 'customer-reset-password';
const CONFIRM_ID = 'customer-reset-confirm';

const TOKEN_PATTERN = /^[a-f0-9]{64}$/i;

/**
 * `/customer/:workspaceSlug/reset-password?token=…` — destination of the reset
 * email. The token is read from the query string and sent straight to the API:
 * it is never persisted in storage. A successful reset revokes every customer
 * session, including the current browser's, so the redirect ends at sign-in.
 */
export function CustomerResetPasswordPage(): JSX.Element {
  const { workspaceSlug = '' } = useParams<{ workspaceSlug: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const token = searchParams.get('token') ?? '';
  const linkValid = TOKEN_PATTERN.test(token);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState<CustomerResetPasswordFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [serverRejected, setServerRejected] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const passwordRef = useRef<HTMLInputElement>(null);

  async function handleSubmit(): Promise<void> {
    if (submittingRef.current || !linkValid) return;

    const nextErrors = validateCustomerResetPassword({ password, confirmPassword });
    setErrors(nextErrors);
    setFormError(null);
    if (hasFieldErrors(nextErrors)) {
      passwordRef.current?.focus();
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      await customerAuthService.resetPassword(workspaceSlug, token, password);
      void navigate(customerLoginPath(workspaceSlug), {
        replace: true,
        state: { notice: 'Your password has been reset. Sign in with your new password.' },
      });
    } catch (error) {
      if (error instanceof HttpApiError && error.status === 400) {
        setServerRejected(true);
      } else if (error instanceof HttpApiError && error.status === 429) {
        setFormError('Too many attempts. Please wait a few minutes and try again.');
      } else if (error instanceof HttpApiError) {
        setFormError(error.message);
      } else {
        setFormError('We could not reset your password. Check your connection and try again.');
      }
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  if (!linkValid || serverRejected) {
    return (
      <CustomerAuthShell
        title="Reset link unavailable"
        description="This page needs the one-time link from the password reset email."
      >
        <div className="space-y-4">
          <EmptyState
            icon={<KeyRound aria-hidden className="h-6 w-6" />}
            title="Invalid or expired link"
            message="Reset links expire and can be used only once. Request a new one to continue."
          />
          <ButtonLink to={customerForgotPasswordPath(workspaceSlug)} className="w-full">
            Request a new link
          </ButtonLink>
          <ButtonLink to={customerLoginPath(workspaceSlug)} variant="ghost" className="w-full">
            Back to sign in
          </ButtonLink>
        </div>
      </CustomerAuthShell>
    );
  }

  return (
    <CustomerAuthShell
      title="Choose a new password"
      description="All existing customer sessions will be signed out."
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

        <Field
          id={PASSWORD_ID}
          label="New password"
          description="At least 8 characters, including a letter and a digit."
          error={errors.password}
          required
        >
          <PasswordInput
            ref={passwordRef}
            id={PASSWORD_ID}
            name="new-password"
            autoComplete="new-password"
            autoFocus
            value={password}
            disabled={isSubmitting}
            invalid={errors.password !== undefined}
            aria-describedby={fieldDescribedBy(PASSWORD_ID, {
              description: 'At least 8 characters, including a letter and a digit.',
              error: errors.password,
            })}
            onChange={(event) => {
              setPassword(event.target.value);
              setErrors((current) => ({ ...current, password: undefined }));
            }}
          />
        </Field>

        <Field id={CONFIRM_ID} label="Confirm new password" error={errors.confirmPassword} required>
          <PasswordInput
            id={CONFIRM_ID}
            name="confirm-password"
            autoComplete="new-password"
            value={confirmPassword}
            disabled={isSubmitting}
            invalid={errors.confirmPassword !== undefined}
            aria-describedby={fieldDescribedBy(CONFIRM_ID, { error: errors.confirmPassword })}
            onChange={(event) => {
              setConfirmPassword(event.target.value);
              setErrors((current) => ({ ...current, confirmPassword: undefined }));
            }}
          />
        </Field>

        <Button type="submit" className="w-full" isLoading={isSubmitting}>
          {isSubmitting ? 'Resetting…' : 'Reset password'}
        </Button>

        <p className="text-center text-sm text-muted">
          <ButtonLink to={customerLoginPath(workspaceSlug)} variant="ghost" size="sm">
            Back to sign in
          </ButtonLink>
        </p>
      </form>
    </CustomerAuthShell>
  );
}
