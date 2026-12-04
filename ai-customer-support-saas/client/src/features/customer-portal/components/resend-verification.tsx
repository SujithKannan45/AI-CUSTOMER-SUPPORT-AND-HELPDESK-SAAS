import { useState, type JSX } from 'react';
import { MailCheck } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { HttpApiError } from '@/services/http-client.service';
import { customerAuthService } from '../customer-auth.service';

export interface ResendVerificationProps {
  readonly slug: string;
  readonly email: string;
  /** Disables the action (e.g. while the parent form is submitting). */
  readonly disabled?: boolean;
}

type ResendStatus = 'idle' | 'sending' | 'requested' | 'error';

function describeResendError(error: unknown): string {
  if (error instanceof HttpApiError) {
    if (error.status === 429) {
      return 'Too many requests. Please wait a few minutes before trying again.';
    }
    return 'We could not request a new link right now. Please try again shortly.';
  }
  return 'We could not request a new link. Check your connection and try again.';
}

/**
 * "Resend verification link" action.
 *
 * The wording is deliberately generic ("if an account exists…") because the
 * endpoint answers identically for known and unknown addresses — that is what
 * prevents account enumeration. The button disables after one request, so a
 * double click cannot produce two emails.
 */
export function ResendVerification({ slug, email, disabled = false }: ResendVerificationProps): JSX.Element {
  const [status, setStatus] = useState<ResendStatus>('idle');
  const [message, setMessage] = useState<string | null>(null);

  async function handleResend(): Promise<void> {
    if (status === 'sending' || status === 'requested' || disabled) return;

    setStatus('sending');
    setMessage(null);
    try {
      const acknowledgement = await customerAuthService.resendVerification(slug, email);
      setMessage(acknowledgement.message);
      setStatus('requested');
    } catch (error) {
      setMessage(describeResendError(error));
      setStatus('error');
    }
  }

  return (
    <div className="space-y-2.5">
      {message !== null ? (
        <Alert tone={status === 'error' ? 'error' : 'info'}>{message}</Alert>
      ) : null}

      <Button
        type="button"
        variant="outline"
        className="w-full"
        isLoading={status === 'sending'}
        disabled={disabled || status === 'requested'}
        leftIcon={<MailCheck aria-hidden className="h-4 w-4" />}
        onClick={() => {
          void handleResend();
        }}
      >
        {status === 'requested' ? 'New link requested' : 'Resend verification link'}
      </Button>

      <p className="text-center text-xs leading-5 text-muted">
        Requests are rate limited. Verification links expire and can be used once.
      </p>
    </div>
  );
}
