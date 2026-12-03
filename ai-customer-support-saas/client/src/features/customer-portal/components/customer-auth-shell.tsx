import type { JSX, ReactNode } from 'react';
import { BrandMark } from '@/components/common/brand-mark';
import { ThemeToggle } from '@/layouts/components/theme-toggle';

export interface CustomerAuthShellProps {
  readonly workspaceName?: string;
  readonly title: string;
  readonly description: string;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
}

/**
 * Public customer-portal layout (login/register only).
 *
 * Deliberately NOT the staff `AuthShell`: no product marketing, no workspace
 * navigation and no admin affordances — a customer sees the workspace they are
 * contacting, one focused task and a way to switch between sign-in and
 * registration. Theme toggle is shared so the portal honours the same
 * preference and reduced-motion support.
 */
export function CustomerAuthShell({
  workspaceName,
  title,
  description,
  children,
  footer,
}: CustomerAuthShellProps): JSX.Element {
  return (
    <div className="min-h-dvh bg-surface-subtle">
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 py-6 sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <BrandMark subtitle={workspaceName ?? 'Customer portal'} />
          <ThemeToggle />
        </div>

        <main className="flex flex-1 items-center py-8">
          <div className="w-full">
            <div className="rounded-2xl border border-border bg-surface p-6 shadow-card sm:p-8">
              <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
                {title}
              </h1>
              <p className="mt-1.5 text-sm leading-6 text-muted">{description}</p>
              <div className="mt-6">{children}</div>
            </div>

            {footer !== undefined ? <div className="mt-4">{footer}</div> : null}
          </div>
        </main>

        <p className="text-center text-xs leading-5 text-muted">
          {workspaceName !== undefined
            ? `This portal is provided by ${workspaceName}. Workspace staff sign in separately.`
            : 'Customer support portal. Workspace staff sign in separately.'}
        </p>
      </div>
    </div>
  );
}
