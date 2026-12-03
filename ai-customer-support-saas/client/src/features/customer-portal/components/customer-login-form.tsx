import { useState, type FormEvent, type JSX } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { fieldDescribedBy } from '@/components/ui/field-ids';
import { Input } from '@/components/ui/input';
import { customerRegisterPath, customerDashboardPath } from '@/app/routes/route-paths';
import { PasswordInput } from '@/features/auth/components/password-input';
import { HttpApiError } from '@/services/http-client.service';
import { customerAuthService } from '../customer-auth.service';
import { useCustomerSessionStore } from '../customer-session.store';
import { validateCustomerLogin, hasFieldErrors, type CustomerLoginFieldErrors } from '../validation';

const EMAIL_ID = 'customer-login-email';
const PASSWORD_ID = 'customer-login-password';

/** Only same-portal destinations are honoured after sign-in. */
function safeRedirect(state: unknown, slug: string): string | null {
  if (typeof state !== 'object' || state === null) return null;
  const from = (state as { from?: unknown }).from;
  if (typeof from !== 'string') return null;
  const prefix = `/customer/${encodeURIComponent(slug)}/`;
  return from.startsWith(prefix) ? from : null;
}

function describeLoginError(error: unknown): string {
  if (error instanceof HttpApiError) {
    if (error.status === 401) return 'Email or password is incorrect.';
    if (error.status === 429) {
      return 'Too many sign-in attempts. Please wait a few minutes and try again.';
    }
    return error.message;
  }
  return 'We could not sign you in. Check your connection and try again.';
}

export interface CustomerLoginFormProps {
  readonly slug: string;
  readonly workspaceName: string;
}

/**
 * Customer sign-in form.
 *
 * The server is the credential authority: this form validates shape only and
 * renders status-derived copy. A 401 is a single generic message (the API
 * already refuses to say whether the email exists). Password reset is
 * intentionally absent — the project has no verified customer email channel,
 * so offering a "reset link" here would be a fake flow.
 */
export function CustomerLoginForm({ slug, workspaceName }: CustomerLoginFormProps): JSX.Element {
  const navigate = useNavigate();
  const location = useLocation();
  const startSession = useCustomerSessionStore((state) => state.startSession);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<CustomerLoginFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(): Promise<void> {
    if (isSubmitting) return;

    const nextErrors = validateCustomerLogin({ email, password });
    setErrors(nextErrors);
    setFormError(null);
    if (hasFieldErrors(nextErrors)) return;

    setIsSubmitting(true);
    try {
      const payload = await customerAuthService.login(slug, { email: email.trim(), password });
      startSession({
        customer: payload.customer,
        workspace: payload.workspace,
        accessToken: payload.tokens.accessToken,
        slug,
      });
      const destination = safeRedirect(location.state, slug) ?? customerDashboardPath(slug);
      void navigate(destination, { replace: true });
    } catch (error) {
      setFormError(describeLoginError(error));
      setPassword('');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <>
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

        <Field id={PASSWORD_ID} label="Password" error={errors.password} required>
          <PasswordInput
            id={PASSWORD_ID}
            name="password"
            autoComplete="current-password"
            value={password}
            disabled={isSubmitting}
            invalid={errors.password !== undefined}
            aria-describedby={fieldDescribedBy(PASSWORD_ID, { error: errors.password })}
            onChange={(event) => {
              setPassword(event.target.value);
              setErrors((current) => ({ ...current, password: undefined }));
            }}
          />
        </Field>

        <Button
          type="submit"
          className="w-full"
          isLoading={isSubmitting}
          rightIcon={<ArrowRight aria-hidden className="h-4 w-4" />}
        >
          {isSubmitting ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>

      <p className="mt-5 text-center text-sm text-muted">
        New to {workspaceName}?{' '}
        <Link
          to={customerRegisterPath(slug)}
          className="rounded font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
        >
          Create an account
        </Link>
      </p>

      <p className="mt-3 text-center text-xs leading-5 text-muted">
        Password resets are not available in the customer portal yet. If you are locked out, contact
        the support team directly.
      </p>
    </>
  );
}
