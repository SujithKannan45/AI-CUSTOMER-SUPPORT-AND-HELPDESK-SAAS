import { useState, type FormEvent, type JSX } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button, ButtonLink } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { fieldDescribedBy } from '@/components/ui/field-ids';
import { Input } from '@/components/ui/input';
import { customerLoginPath } from '@/app/routes/route-paths';
import { PasswordInput } from '@/features/auth/components/password-input';
import { HttpApiError } from '@/services/http-client.service';
import { customerAuthService } from '../customer-auth.service';
import {
  validateCustomerRegister,
  hasFieldErrors,
  type CustomerRegisterFieldErrors,
} from '../validation';
import { ResendVerification } from './resend-verification';

const NAME_ID = 'customer-register-name';
const EMAIL_ID = 'customer-register-email';
const PASSWORD_ID = 'customer-register-password';

function describeRegisterError(error: unknown): string {
  if (error instanceof HttpApiError) {
    if (error.status === 429) {
      return 'Too many attempts. Please wait a few minutes and try again.';
    }
    if (error.status === 409) {
      return 'An account already exists for this email in this workspace. Sign in instead.';
    }
    return error.message;
  }
  return 'We could not create your account. Check your connection and try again.';
}

export interface CustomerRegisterFormProps {
  readonly slug: string;
  readonly workspaceName: string;
}

interface RegistrationOutcome {
  readonly email: string;
  /** Provider acceptance of the verification email — never invented. */
  readonly emailAccepted: boolean;
}

/**
 * Customer registration.
 *
 * The workspace comes from the portal URL (validated server-side by slug), so
 * the form never asks for — or accepts — a workspace or customer id. A
 * successful registration does NOT sign the customer in: the account is
 * unverified, so the form is replaced by a verification-required screen with a
 * resend action and a link back to sign-in.
 */
export function CustomerRegisterForm({
  slug,
  workspaceName,
}: CustomerRegisterFormProps): JSX.Element {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<CustomerRegisterFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [registered, setRegistered] = useState<RegistrationOutcome | null>(null);

  async function handleSubmit(): Promise<void> {
    if (isSubmitting) return;

    const nextErrors = validateCustomerRegister({ name, email, password });
    setErrors(nextErrors);
    setFormError(null);
    if (hasFieldErrors(nextErrors)) return;

    setIsSubmitting(true);
    try {
      const payload = await customerAuthService.register(slug, {
        name: name.trim(),
        email: email.trim(),
        password,
      });
      setRegistered({
        email: payload.customer.email,
        emailAccepted: payload.verificationEmailAccepted,
      });
    } catch (error) {
      setFormError(describeRegisterError(error));
    } finally {
      setIsSubmitting(false);
    }
  }

  if (registered !== null) {
    return (
      <div className="space-y-4">
        <Alert
          tone={registered.emailAccepted ? 'success' : 'warning'}
          title={registered.emailAccepted ? 'Check your email' : 'Verification email not sent'}
        >
          {registered.emailAccepted
            ? `We sent a verification link to ${registered.email}. Open it to activate your account, then sign in.`
            : 'Your account was created, but the verification email could not be sent. Request a new link below.'}
        </Alert>

        <p className="text-sm leading-6 text-muted">
          Sign-in is available only after your email address is verified. The link expires and can be
          used once.
        </p>

        <ResendVerification slug={slug} email={registered.email} />

        <ButtonLink to={customerLoginPath(slug)} variant="ghost" className="w-full">
          Back to sign in
        </ButtonLink>
      </div>
    );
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

        <Field id={NAME_ID} label="Your name" error={errors.name} required>
          <Input
            id={NAME_ID}
            name="name"
            autoComplete="name"
            autoFocus
            placeholder="Alex Morgan"
            value={name}
            disabled={isSubmitting}
            invalid={errors.name !== undefined}
            aria-describedby={fieldDescribedBy(NAME_ID, { error: errors.name })}
            onChange={(event) => {
              setName(event.target.value);
              setErrors((current) => ({ ...current, name: undefined }));
            }}
          />
        </Field>

        <Field id={EMAIL_ID} label="Email" error={errors.email} required>
          <Input
            id={EMAIL_ID}
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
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

        <Field
          id={PASSWORD_ID}
          label="Password"
          description="At least 8 characters, with one letter and one digit."
          error={errors.password}
          required
        >
          <PasswordInput
            id={PASSWORD_ID}
            name="password"
            autoComplete="new-password"
            value={password}
            disabled={isSubmitting}
            invalid={errors.password !== undefined}
            aria-describedby={fieldDescribedBy(PASSWORD_ID, {
              description: 'At least 8 characters, with one letter and one digit.',
              error: errors.password,
            })}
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
          {isSubmitting ? 'Creating account…' : 'Create account'}
        </Button>
      </form>

      <p className="mt-5 text-center text-sm text-muted">
        Already have an account with {workspaceName}?{' '}
        <Link
          to={customerLoginPath(slug)}
          className="rounded font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
        >
          Sign in
        </Link>
      </p>

      <p className="mt-3 text-center text-xs leading-5 text-muted">
        If the support team already created a profile for this email, signing up links your account
        to it so your existing requests stay in one place.
      </p>
    </>
  );
}
