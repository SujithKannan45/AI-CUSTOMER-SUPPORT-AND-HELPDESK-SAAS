import { useEffect, useState, type JSX } from 'react';
import { NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Bell, LayoutDashboard, LogOut, Ticket, UserRound } from 'lucide-react';
import { BrandMark } from '@/components/common/brand-mark';
import { Button } from '@/components/ui/button';
import {
  customerDashboardPath,
  customerLoginPath,
  customerNotificationsPath,
  customerProfilePath,
  customerTicketsPath,
} from '@/app/routes/route-paths';
import { useCustomerNotificationStore } from '@/features/customer-portal/customer-notification.store';
import { useCustomerSessionStore } from '@/features/customer-portal/customer-session.store';
import { cn } from '@/utils/cn.util';
import { ThemeToggle } from './components/theme-toggle';

/**
 * Customer portal shell.
 *
 * A distinct product surface from the staff `AppLayout`: no workspace sidebar,
 * no admin navigation. It shows only what a customer owns — their dashboard,
 * their requests, their notifications and their profile — plus the workspace
 * they are contacting. Navigation is a horizontal tab row on every breakpoint,
 * which reads better than a drawer on phones.
 */
export function CustomerPortalLayout(): JSX.Element {
  const { workspaceSlug = '' } = useParams<{ workspaceSlug: string }>();
  const navigate = useNavigate();
  const customer = useCustomerSessionStore((state) => state.customer);
  const workspace = useCustomerSessionStore((state) => state.workspace);
  const signOut = useCustomerSessionStore((state) => state.signOut);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const location = useLocation();
  const unreadCount = useCustomerNotificationStore((state) => state.unreadCount);
  const refreshUnreadCount = useCustomerNotificationStore((state) => state.refresh);
  const resetUnreadCount = useCustomerNotificationStore((state) => state.reset);

  // Only a signed-in customer can read the count: firing it while the session is
  // still being restored would send an unauthenticated request (and a 401) on
  // every hard reload.
  useEffect(() => {
    if (customer === null) {
      resetUnreadCount();
      return;
    }
    void refreshUnreadCount(workspaceSlug);
  }, [customer, workspaceSlug, location.pathname, refreshUnreadCount, resetUnreadCount]);

  const navItems = [
    { to: customerDashboardPath(workspaceSlug), label: 'Overview', icon: LayoutDashboard, end: true },
    { to: customerTicketsPath(workspaceSlug), label: 'Requests', icon: Ticket, end: false },
    {
      to: customerNotificationsPath(workspaceSlug),
      label: 'Notifications',
      icon: Bell,
      end: false,
    },
    { to: customerProfilePath(workspaceSlug), label: 'Profile', icon: UserRound, end: false },
  ] as const;

  async function handleSignOut(): Promise<void> {
    if (isSigningOut) return;
    setIsSigningOut(true);
    try {
      await signOut();
      void navigate(customerLoginPath(workspaceSlug), { replace: true });
    } finally {
      setIsSigningOut(false);
    }
  }

  return (
    <div className="min-h-dvh bg-background">
      <a
        href="#customer-main"
        className="sr-only rounded-lg bg-surface px-3 py-2 text-sm font-medium text-foreground shadow-popover focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-toast"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-sticky border-b border-border bg-surface/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <BrandMark subtitle={workspace?.name ?? 'Support portal'} />

          <div className="flex items-center gap-1.5">
            <span className="hidden max-w-[12rem] truncate text-sm text-muted sm:block">
              {customer?.name}
            </span>
            <ThemeToggle />
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void handleSignOut();
              }}
              isLoading={isSigningOut}
              leftIcon={<LogOut aria-hidden className="h-3.5 w-3.5" />}
              aria-label="Sign out of the customer portal"
            >
              <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </div>

        <nav aria-label="Portal sections" className="mx-auto w-full max-w-5xl px-4 sm:px-6">
          <ul className="-mb-px flex gap-1 overflow-x-auto pb-0">
            {navItems.map(({ to, label, icon: Icon, end }) => (
              <li key={to}>
                <NavLink
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    cn(
                      'inline-flex items-center gap-2 whitespace-nowrap rounded-t-lg border-b-2 px-3 py-2.5 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      isActive
                        ? 'border-primary text-primary'
                        : 'border-transparent text-muted hover:text-foreground',
                    )
                  }
                >
                  <Icon aria-hidden className="h-4 w-4" />
                  {label}
                  {label === 'Notifications' && unreadCount !== null && unreadCount > 0 ? (
                    <span
                      aria-label={`${String(unreadCount)} unread`}
                      className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold leading-none text-danger-foreground"
                    >
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  ) : null}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </header>

      <main id="customer-main" tabIndex={-1} className="mx-auto w-full max-w-5xl px-4 py-6 focus-visible:outline-none sm:px-6 sm:py-8">
        <Outlet />
      </main>

      <footer className="border-t border-border px-4 py-5 text-center text-xs text-muted">
        {workspace !== null ? `${workspace.name} customer support` : 'Customer support'}
      </footer>
    </div>
  );
}
