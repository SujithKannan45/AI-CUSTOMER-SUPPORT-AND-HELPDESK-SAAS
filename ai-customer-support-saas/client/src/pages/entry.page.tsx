import { useEffect, useRef, useState, type FormEvent, type JSX } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, Headset, LifeBuoy } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button, ButtonLink } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { fieldDescribedBy } from '@/components/ui/field-ids';
import { Input } from '@/components/ui/input';
import { BrandMark } from '@/components/common/brand-mark';
import { ThemeToggle } from '@/layouts/components/theme-toggle';
import { clientEnv } from '@/config/env.config';
import { ROUTES, customerLoginPath, customerRegisterPath } from '@/app/routes/route-paths';
import {
  normalizeWorkspaceSlug,
  validateWorkspaceSlug,
} from '@/features/customer-portal/workspace-slug';
import { customerAuthService } from '@/features/customer-portal/customer-auth.service';
import { HttpApiError } from '@/services/http-client.service';

const WORKSPACE_ID = 'entry-workspace';
const WORKSPACE_FORM_ID = 'entry-workspace-form';

const WORKSPACE_HINT =
  'The part after /customer/ in your portal link — for example acme-support. Ask your support team if you are not sure.';

type PortalIntent = 'login' | 'register';

/** Router state written by the staff sign-in page's customer link. */
function arrivesForCustomer(state: unknown): boolean {
  return typeof state === 'object' && state !== null && (state as { customer?: unknown }).customer === true;
}

/**
 * Public entry page (`/`, Prompt 31).
 *
 * Two explicit doors, because the product has two audiences with separate
 * sessions: the staff workspace (existing `/login`) and a customer's company
 * portal (slug-addressed). Nothing here authenticates anyone — it only routes.
 *
 * The customer door cannot know a slug in advance and the API has no
 * workspace-directory endpoint (deliberately: a list would be an enumeration
 * surface). So it asks for the one piece of information a customer always has —
 * the company workspace or the link they were given — and confirms it against
 * the same public portal-identity endpoint the portal screens already call.
 */
export function EntryPage(): JSX.Element {
  const navigate = useNavigate();
  const location = useLocation();
  const [intent, setIntent] = useState<PortalIntent | null>(null);
  const [workspace, setWorkspace] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const preselected = arrivesForCustomer(location.state);

  useEffect(() => {
    if (preselected) setIntent('login');
  }, [preselected]);

  // Moving to the workspace step should also put the cursor in the field.
  useEffect(() => {
    if (intent !== null) inputRef.current?.focus();
  }, [intent]);

  function choose(next: PortalIntent): void {
    setIntent(next);
    setFieldError(null);
    setFormError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (intent === null || isChecking) return;

    const problem = validateWorkspaceSlug(workspace);
    setFieldError(problem);
    setFormError(null);
    if (problem !== null) {
      inputRef.current?.focus();
      return;
    }

    const slug = normalizeWorkspaceSlug(workspace);
    setIsChecking(true);
    try {
      await customerAuthService.getPortalInfo(slug);
      void navigate(intent === 'register' ? customerRegisterPath(slug) : customerLoginPath(slug));
    } catch (error) {
      if (error instanceof HttpApiError && error.isNotFound) {
        setFieldError(
          'No active support portal has this address. Check the workspace name or link with your support team.',
        );
      } else {
        setFormError(
          error instanceof HttpApiError
            ? error.message
            : 'We could not check that workspace. Check your connection and try again.',
        );
      }
    } finally {
      setIsChecking(false);
    }
  }

  return (
    <div className="min-h-dvh bg-background">
      <div className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col px-4 py-6 sm:px-6">
        <header className="flex items-center justify-between gap-3">
          <BrandMark subtitle="AI customer support" />
          <ThemeToggle />
        </header>

        <main className="flex flex-1 flex-col justify-center py-10 sm:py-14">
          <div className="mx-auto w-full max-w-2xl text-center">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              Welcome to {clientEnv.appName}
            </h1>
            <p className="mt-2 text-sm leading-6 text-muted sm:text-base">
              Choose how you want to continue. Staff and customers sign in on separate screens.
            </p>
          </div>

          <div className="mx-auto mt-8 grid w-full max-w-4xl gap-4 sm:mt-10 md:grid-cols-2">
            <Card className="flex">
              <CardBody className="flex w-full flex-col gap-4 p-6">
                <span className="flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-surface-subtle text-primary">
                  <Headset aria-hidden className="h-5 w-5" />
                </span>
                <div className="flex-1">
                  <h2 className="text-lg font-semibold tracking-tight text-foreground">
                    I'm a Staff Member
                  </h2>
                  <p className="mt-1.5 text-sm leading-6 text-muted">
                    Manage support tickets, conversations, customers, and your support workspace.
                  </p>
                </div>
                <ButtonLink to={ROUTES.login} className="w-full">
                  Staff Sign In
                  <ArrowRight aria-hidden className="h-4 w-4" />
                </ButtonLink>
              </CardBody>
            </Card>

            <Card className="flex">
              <CardBody className="flex w-full flex-col gap-4 p-6">
                <span className="flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-surface-subtle text-primary">
                  <LifeBuoy aria-hidden className="h-5 w-5" />
                </span>
                <div className="flex-1">
                  <h2 className="text-lg font-semibold tracking-tight text-foreground">
                    I'm a Customer
                  </h2>
                  <p className="mt-1.5 text-sm leading-6 text-muted">
                    Create support requests, track your tickets, and communicate with your support
                    team.
                  </p>
                </div>

                <div className="mt-auto space-y-2">
                  <Button
                    className="w-full"
                    aria-expanded={intent === 'login'}
                    aria-controls={WORKSPACE_FORM_ID}
                    onClick={() => {
                      choose('login');
                    }}
                    rightIcon={<ArrowRight aria-hidden className="h-4 w-4" />}
                  >
                    Customer Sign In
                  </Button>
                  <Button
                    variant="outline"
                    className="w-full"
                    aria-expanded={intent === 'register'}
                    aria-controls={WORKSPACE_FORM_ID}
                    onClick={() => {
                      choose('register');
                    }}
                  >
                    Create Customer Account
                  </Button>
                </div>

                {intent !== null ? (
                  <form
                    id={WORKSPACE_FORM_ID}
                    noValidate
                    aria-busy={isChecking}
                    className="space-y-3 border-t border-border pt-4"
                    onSubmit={(event) => {
                      void handleSubmit(event);
                    }}
                  >
                    <Field
                      id={WORKSPACE_ID}
                      label="Company workspace"
                      description={WORKSPACE_HINT}
                      {...(fieldError !== null ? { error: fieldError } : {})}
                      required
                    >
                      <Input
                        ref={inputRef}
                        id={WORKSPACE_ID}
                        name="workspace"
                        type="text"
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        placeholder="acme-support"
                        value={workspace}
                        disabled={isChecking}
                        invalid={fieldError !== null}
                        aria-describedby={fieldDescribedBy(WORKSPACE_ID, {
                          description: WORKSPACE_HINT,
                          ...(fieldError !== null ? { error: fieldError } : {}),
                        })}
                        onChange={(event) => {
                          setWorkspace(event.target.value);
                          setFieldError(null);
                        }}
                      />
                    </Field>

                    {formError !== null ? <Alert tone="error">{formError}</Alert> : null}

                    <div className="flex flex-wrap items-center gap-2">
                      <Button type="submit" isLoading={isChecking}>
                        {intent === 'register' ? 'Continue to create account' : 'Continue to sign in'}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setIntent(null);
                          setFieldError(null);
                          setFormError(null);
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                ) : null}
              </CardBody>
            </Card>
          </div>
        </main>

        <footer className="pt-4 text-center text-xs leading-5 text-muted">
          Staff sessions and customer sessions stay separate. Customer portals are provided by each
          company.
        </footer>
      </div>
    </div>
  );
}
