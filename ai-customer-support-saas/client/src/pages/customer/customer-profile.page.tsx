import { useEffect, useState, type FormEvent, type JSX } from 'react';
import { Mail, ShieldCheck } from 'lucide-react';
import { PageTransition } from '@/components/common/page-transition';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { fieldDescribedBy } from '@/components/ui/field-ids';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { describeMutationError } from '@/features/shared/errors';
import { useCustomerSessionStore } from '@/features/customer-portal/customer-session.store';
import { hasFieldErrors, validateCustomerProfile, type CustomerProfileFieldErrors } from '@/features/customer-portal/validation';
import { formatDate } from '@/utils/format-date.util';

const NAME_ID = 'customer-profile-name';
const PHONE_ID = 'customer-profile-phone';

/**
 * Customer profile: name and phone are editable; email is the identity anchor
 * and workspace association is server-owned. There is deliberately no password
 * change, email change, verification or account deletion here — none of those
 * flows exist on the backend yet, and offering disabled-looking controls would
 * be a fake feature.
 */
export function CustomerProfilePage(): JSX.Element {
  const customer = useCustomerSessionStore((state) => state.customer);
  const workspace = useCustomerSessionStore((state) => state.workspace);
  const updateProfile = useCustomerSessionStore((state) => state.updateProfile);
  const { toast } = useToast();

  const [name, setName] = useState(customer?.name ?? '');
  const [phone, setPhone] = useState(customer?.phone ?? '');
  const [errors, setErrors] = useState<CustomerProfileFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setName(customer?.name ?? '');
    setPhone(customer?.phone ?? '');
  }, [customer?.id, customer?.name, customer?.phone]);

  async function handleSubmit(): Promise<void> {
    if (isSaving) return;

    const nextErrors = validateCustomerProfile({ name, phone });
    setErrors(nextErrors);
    setFormError(null);
    if (hasFieldErrors(nextErrors)) return;

    setIsSaving(true);
    try {
      await updateProfile({ name: name.trim(), phone: phone.trim().length > 0 ? phone.trim() : null });
      toast({ title: 'Profile updated', tone: 'success' });
    } catch (error) {
      setFormError(
        describeMutationError(error, {
          fallback: 'Your profile could not be saved. Please try again.',
        }),
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <PageTransition className="space-y-4">
      <header>
        <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">Your profile</h1>
        <p className="mt-1 text-sm leading-6 text-muted">
          How the support team knows you in this workspace.
        </p>
      </header>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Account details</CardTitle>
              <CardDescription>Update the details the team uses to reach you.</CardDescription>
            </div>
          </CardHeader>
          <CardBody>
            <form
              noValidate
              aria-busy={isSaving}
              className="space-y-4"
              onSubmit={(event: FormEvent<HTMLFormElement>) => {
                event.preventDefault();
                void handleSubmit();
              }}
            >
              {formError !== null ? <Alert tone="error">{formError}</Alert> : null}

              <Field id={NAME_ID} label="Full name" error={errors.name} required>
                <Input
                  id={NAME_ID}
                  name="name"
                  autoComplete="name"
                  value={name}
                  disabled={isSaving}
                  invalid={errors.name !== undefined}
                  aria-describedby={fieldDescribedBy(NAME_ID, { error: errors.name })}
                  onChange={(event) => {
                    setName(event.target.value);
                    setErrors((current) => ({ ...current, name: undefined }));
                  }}
                />
              </Field>

              <Field
                id={PHONE_ID}
                label="Phone"
                description="Optional. Used only if the team needs to reach you quickly."
                error={errors.phone}
              >
                <Input
                  id={PHONE_ID}
                  name="phone"
                  type="tel"
                  autoComplete="tel"
                  value={phone}
                  disabled={isSaving}
                  invalid={errors.phone !== undefined}
                  aria-describedby={fieldDescribedBy(PHONE_ID, {
                    description: 'Optional. Used only if the team needs to reach you quickly.',
                    error: errors.phone,
                  })}
                  onChange={(event) => {
                    setPhone(event.target.value);
                    setErrors((current) => ({ ...current, phone: undefined }));
                  }}
                />
              </Field>

              <Field id="customer-profile-email" label="Email">
                <Input
                  id="customer-profile-email"
                  name="email"
                  type="email"
                  value={customer?.email ?? ''}
                  readOnly
                  disabled
                  aria-describedby="customer-profile-email-hint"
                />
              </Field>
              <p id="customer-profile-email-hint" className="-mt-2 flex items-center gap-1.5 text-xs text-muted">
                <Mail aria-hidden className="h-3.5 w-3.5" />
                Your email identifies your account and cannot be changed here yet.
              </p>

              <Button type="submit" isLoading={isSaving} disabled={isSaving}>
                Save changes
              </Button>
            </form>
          </CardBody>
        </Card>

        <aside className="space-y-4">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Workspace</CardTitle>
                <CardDescription>The team that supports you</CardDescription>
              </div>
            </CardHeader>
            <CardBody className="space-y-3 text-sm">
              <div>
                <p className="text-xs text-muted">Support team</p>
                <p className="font-medium text-foreground">{workspace?.name ?? '—'}</p>
              </div>
              <div>
                <p className="text-xs text-muted">Account created</p>
                <p className="text-foreground">
                  {customer !== null ? formatDate(customer.createdAt) : '—'}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted">Last sign-in</p>
                <p className="text-foreground">
                  {customer?.lastLoginAt !== undefined && customer.lastLoginAt !== null
                    ? formatDate(customer.lastLoginAt)
                    : '—'}
                </p>
              </div>
            </CardBody>
          </Card>

          <div className="flex items-start gap-2 rounded-xl border border-border bg-surface-subtle px-3 py-3 text-xs leading-5 text-muted">
            <ShieldCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-success" />
            <div>
              <p className="font-medium text-foreground">Email verified</p>
              <p>
                Your address was confirmed when you activated this portal account. It is also where
                password-reset links are sent.
              </p>
            </div>
          </div>
        </aside>
      </div>
    </PageTransition>
  );
}
