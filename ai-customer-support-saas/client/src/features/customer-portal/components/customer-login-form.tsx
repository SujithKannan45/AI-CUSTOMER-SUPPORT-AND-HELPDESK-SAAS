import { useState, type FormEvent, type JSX } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { fieldDescribedBy } from '@/components/ui/field-ids';
import { Input } from '@/components/ui/input';
import {
  customerDashboardPath,
  customerForgotPasswordPath,
  customerRegisterPath,
} from '@/app/routes/route-paths';
import { PasswordInput } from '@/features/auth/components/password-input';
import { HttpApiError } from '@/services/http-client.service';
import { customerAuthService } from '../customer-auth.service';
import { useCustomerSessionStore } from '../customer-session.store';
import { validateCustomerLogin, hasFieldErrors, type CustomerLoginFieldErrors } from '../validation';
import { ResendVerification } from './resend-verification';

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

/** `EMAIL_VERIFICATION_REQUIRED` from the API: correct credentials, unverified address. */
function isVerificationRequired(error: unknown): boolean {
  return (
    error instanceof HttpApiError &&
    error.status === 403 &&
    error.code === 'EMAIL_VERIFICATION_REQUIRED'
  );
}

export interface CustomerLoginFormProps {
  readonly slug: string;
  readonly workspaceName: string;
  /** One-line status carried across a redirect (e.g. after a password reset). */
  readonly notice?: string;
}

/**
 * Customer sign-in form.
 *
 * The server is the credential authority: this form validates shape only and
 * renders status-derived copy. Three outcomes matter:
 * - `401` → one generic message (the API never says whether the email exists);
 * - `403 EMAIL_VERIFICATION_REQUIRED` → no session was created; offer a resend;
 * - `200` → start the customer session and open the dashboard.
 */
export function CustomerLoginForm({ slug, workspaceName, notice }: CustomerLoginFormProps): JSX.Element {
  const navigate = useNavigate();
  const location = useLocation();
  const startSession = useCustomerSessionStore((state) => state.startSession);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<CustomerLoginFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [verificationEmail, setVerificationEmail] = useState<string | null>(null);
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
      if (isVerificationRequired(error)) {
        setVerificationEmail(email.trim());
        setFormError(null);
        setPassword('');
      } else {
        setFormError(describeLoginError(error));
        setPassword('');
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <>
      {notice !== undefined ? <Alert tone="success">{notice}</Alert> : null}

      {verificationEmail !== null ? (
        <div className="mt-4 space-y-3">
          <Alert tone="warning" title="Verify your email before signing in">
            Sign-in is available after you confirm {verificationEmail}. Request a new link if yours
            expired or never arrived.
          </Alert>
          <ResendVerification slug={slug} email={verificationEmail} disabled={isSubmitting} />
        </div>
      ) : null}

      <form
        noValidate
        aria-busy={isSubmitting}
        className={verificationEmail !== null ? 'mt-4 space-y-4' : 'space-y-4'}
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

        <div className="flex justify-end">
          <Link
            to={customerForgotPasswordPath(slug)}
            className="rounded text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
          >
            Forgot password?
          </Link>
        </div>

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
    </>
  );
}
