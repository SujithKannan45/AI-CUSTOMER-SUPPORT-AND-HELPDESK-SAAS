import { useEffect, useRef, useState, type JSX } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { MailCheck, MailWarning } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { ButtonLink } from '@/components/ui/button';
import { EmptyState, LoadingState } from '@/components/feedback/states';
import { customerLoginPath } from '@/app/routes/route-paths';
import { CustomerAuthShell } from '@/features/customer-portal/components/customer-auth-shell';
import { customerAuthService } from '@/features/customer-portal/customer-auth.service';
import { HttpApiError } from '@/services/http-client.service';

const TOKEN_PATTERN = /^[a-f0-9]{64}$/i;

type VerificationState = 'verifying' | 'verified' | 'invalid';

/**
 * `/customer/:workspaceSlug/verify-email?token=…` — destination of the
 * verification email.
 *
 * The token is read from the URL and used exactly once: it is never written to
 * storage, state management or logs. The component submits it immediately and
 * renders loading / success / invalid states, with a clear route back to sign-in.
 */
export function CustomerVerifyEmailPage(): JSX.Element {
  const { workspaceSlug = '' } = useParams<{ workspaceSlug: string }>();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';

  const [state, setState] = useState<VerificationState>('verifying');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const startedRef = useRef(false);
  // The raw token is held in a ref so a re-render never re-submits it.
  const tokenRef = useRef(token);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    const rawToken = tokenRef.current;
    if (workspaceSlug.length === 0 || !TOKEN_PATTERN.test(rawToken)) {
      setErrorMessage('This verification link is missing its token or has been altered.');
      setState('invalid');
      return;
    }

    // Deliberately not cancelled on cleanup: StrictMode's simulated unmount
    // would cancel the only request we are allowed to make (the guard above
    // prevents a second one), leaving the page stuck on "verifying". A late
    // state update after a real unmount is a no-op in React 18+.
    void customerAuthService
      .verifyEmail(workspaceSlug, rawToken)
      .then(() => {
        setState('verified');
      })
      .catch((error: unknown) => {
        setErrorMessage(
          error instanceof HttpApiError
            ? error.message
            : 'We could not verify your email address. Check your connection and try again.',
        );
        setState('invalid');
      });
  }, [workspaceSlug]);

  if (state === 'verifying') {
    return (
      <CustomerAuthShell
        title="Verifying your email"
        description="This takes a moment. Keep this page open."
      >
        <LoadingState label="Confirming your verification link…" />
      </CustomerAuthShell>
    );
  }

  if (state === 'verified') {
    return (
      <CustomerAuthShell
        title="Email verified"
        description="Your account is active. You can sign in now."
      >
        <div className="space-y-4">
          <Alert tone="success">Your email address has been confirmed.</Alert>
          <ButtonLink to={customerLoginPath(workspaceSlug)} className="w-full">
            Continue to sign in
          </ButtonLink>
        </div>
      </CustomerAuthShell>
    );
  }

  return (
    <CustomerAuthShell
      title="Verification link unavailable"
      description="This link could not be used."
    >
      <div className="space-y-4">
        <EmptyState
          icon={<MailWarning aria-hidden className="h-6 w-6" />}
          title="Invalid or expired link"
          message={errorMessage ?? 'Verification links expire and can be used only once.'}
        />
        <p className="flex items-start gap-2 text-sm leading-6 text-muted">
          <MailCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          Sign in with your email address to request a fresh verification link.
        </p>
        <ButtonLink to={customerLoginPath(workspaceSlug)} variant="outline" className="w-full">
          Back to sign in
        </ButtonLink>
      </div>
    </CustomerAuthShell>
  );
}
