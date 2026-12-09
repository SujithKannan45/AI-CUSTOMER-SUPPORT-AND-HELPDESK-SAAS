import { Suspense, lazy, type JSX } from 'react';
import { Navigate, createBrowserRouter, RouterProvider } from 'react-router-dom';
import { AppLayout } from '@/layouts/app-layout';
import { LoadingState } from '@/components/feedback/states';
import { RequireAuth } from '@/app/guards/require-auth';
import { RequireCustomerAuth } from '@/app/guards/require-customer-auth';
import { RequireWorkspace } from '@/app/guards/require-workspace';
import { CustomerPortalLayout } from '@/layouts/customer-portal-layout';
import { ROUTES } from '@/app/routes/route-paths';
import { EntryPage } from '@/pages/entry.page';
import { LoginPage } from '@/pages/login.page';
import { ResetPasswordPage } from '@/pages/reset-password.page';
import { WorkspacesSelectPage } from '@/pages/workspaces-select.page';
import { NotFoundPage } from '@/pages/not-found.page';

/** Route-level code splitting: the shell renders instantly, pages stream in. */
const DashboardPage = lazy(() =>
  import('@/pages/dashboard.page').then((module) => ({ default: module.DashboardPage })),
);
const CustomersPage = lazy(() =>
  import('@/pages/customers.page').then((module) => ({ default: module.CustomersPage })),
);
const CustomerDetailPage = lazy(() =>
  import('@/pages/customer-detail.page').then((module) => ({ default: module.CustomerDetailPage })),
);
const TicketsPage = lazy(() =>
  import('@/pages/tickets.page').then((module) => ({ default: module.TicketsPage })),
);
const TicketDetailPage = lazy(() =>
  import('@/pages/ticket-detail.page').then((module) => ({ default: module.TicketDetailPage })),
);
const InboxPage = lazy(() =>
  import('@/pages/inbox.page').then((module) => ({ default: module.InboxPage })),
);
const KnowledgeBasePage = lazy(() =>
  import('@/pages/knowledge-base.page').then((module) => ({ default: module.KnowledgeBasePage })),
);
const AiPage = lazy(() =>
  import('@/pages/ai.page').then((module) => ({ default: module.AiPage })),
);

/**
 * Customer portal pages (Prompt 26) — a separate, slug-addressed experience in
 * its own lazy chunks so nothing customer-facing (including the framer-motion
 * thread) reaches the workspace entry bundle.
 */
const CustomerLoginPage = lazy(() =>
  import('@/pages/customer/customer-login.page').then((module) => ({ default: module.CustomerLoginPage })),
);
const CustomerRegisterPage = lazy(() =>
  import('@/pages/customer/customer-register.page').then((module) => ({ default: module.CustomerRegisterPage })),
);
const CustomerDashboardPage = lazy(() =>
  import('@/pages/customer/customer-dashboard.page').then((module) => ({ default: module.CustomerDashboardPage })),
);
const CustomerTicketsPage = lazy(() =>
  import('@/pages/customer/customer-tickets.page').then((module) => ({ default: module.CustomerTicketsPage })),
);
const CustomerTicketDetailPage = lazy(() =>
  import('@/pages/customer/customer-ticket-detail.page').then((module) => ({ default: module.CustomerTicketDetailPage })),
);
const CustomerProfilePage = lazy(() =>
  import('@/pages/customer/customer-profile.page').then((module) => ({ default: module.CustomerProfilePage })),
);
/** Prompt 28: the portal notification inbox (own lazy chunk). */
const CustomerNotificationsPage = lazy(() =>
  import('@/pages/customer/customer-notifications.page').then((module) => ({
    default: module.CustomerNotificationsPage,
  })),
);
/** Prompt 27: account-security destinations (all public, email-link driven). */
const CustomerVerifyEmailPage = lazy(() =>
  import('@/pages/customer/customer-verify-email.page').then((module) => ({
    default: module.CustomerVerifyEmailPage,
  })),
);
const CustomerForgotPasswordPage = lazy(() =>
  import('@/pages/customer/customer-forgot-password.page').then((module) => ({
    default: module.CustomerForgotPasswordPage,
  })),
);
const CustomerResetPasswordPage = lazy(() =>
  import('@/pages/customer/customer-reset-password.page').then((module) => ({
    default: module.CustomerResetPasswordPage,
  })),
);

/**
 * Route map.
 *
 * - Public: `/` (the Prompt 31 entry page — staff workspace or customer
 *   portal), `/login` and `/reset-password` (the emailed token destination).
 *   `/` no longer renders the staff shell, so an anonymous visitor is never
 *   pushed into staff sign-in without a choice.
 * - `/workspaces/select` requires a session but NOT a workspace — it is the
 *   destination for accounts without an active membership.
 * - Everything else sits inside `RequireAuth` → `RequireWorkspace` →
 *   `AppLayout`, so neither protected content nor a tenant-less shell renders.
 *   That staff subtree is a PATHLESS layout route, so every staff URL
 *   (`/dashboard`, `/tickets`, …) is unchanged while `/` stays public.
 * - `/customers` and `/tickets` (Prompt 22) are workspace-scoped: their pages
 *   read the active workspace from the store and the server re-authorizes every
 *   request.
 * - `/inbox` (Prompt 23) is workspace-scoped too; its conversation selection is
 *   page state that resets when the workspace changes.
 * - `/knowledge-base` and `/ai` (Prompt 24) read only document/RAG/agent
 *   endpoints; each page is its own lazy chunk so the AI playground (the only
 *   consumer of framer-motion outside the inbox) never reaches the entry
 *   bundle.
 */
const router = createBrowserRouter([
  /* Public entry point (Prompt 31): staff workspace or a company portal. */
  { path: ROUTES.root, element: <EntryPage /> },
  { path: ROUTES.login, element: <LoginPage /> },
  { path: ROUTES.resetPassword, element: <ResetPasswordPage /> },
  /*
   * Customer portal (Prompt 26): publicly reachable auth screens and a
   * customer-guarded subtree. These paths never render workspace navigation,
   * and `RequireAuth` never guards them — the two sessions are independent.
   */
  { path: ROUTES.customerLogin, element: <CustomerLoginPage /> },
  { path: ROUTES.customerRegister, element: <CustomerRegisterPage /> },
  /*
   * Account security (Prompt 27). These are public by necessity: the customer
   * arrives from an email and has no session yet. The token in the URL is the
   * only credential and is consumed exactly once server-side.
   */
  { path: ROUTES.customerVerifyEmail, element: <CustomerVerifyEmailPage /> },
  { path: ROUTES.customerForgotPassword, element: <CustomerForgotPasswordPage /> },
  { path: ROUTES.customerResetPassword, element: <CustomerResetPasswordPage /> },
  {
    path: '/customer/:workspaceSlug',
    element: (
      <RequireCustomerAuth>
        <CustomerPortalLayout />
      </RequireCustomerAuth>
    ),
    children: [
      { index: true, element: <Navigate to="dashboard" replace /> },
      { path: 'dashboard', element: <CustomerDashboardPage /> },
      { path: 'tickets', element: <CustomerTicketsPage /> },
      { path: 'tickets/:ticketId', element: <CustomerTicketDetailPage /> },
      { path: 'notifications', element: <CustomerNotificationsPage /> },
      { path: 'profile', element: <CustomerProfilePage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
  {
    path: ROUTES.workspacesSelect,
    element: (
      <RequireAuth>
        <WorkspacesSelectPage />
      </RequireAuth>
    ),
  },
  {
    /*
     * Staff application (pathless layout: `/` is the public entry page above).
     * Absolute child paths keep every existing staff URL and deep link intact.
     */
    element: (
      <RequireAuth>
        <RequireWorkspace>
          <AppLayout />
        </RequireWorkspace>
      </RequireAuth>
    ),
    children: [
      { path: 'dashboard', element: <DashboardPage /> },
      { path: 'customers', element: <CustomersPage /> },
      { path: 'customers/:customerId', element: <CustomerDetailPage /> },
      { path: 'tickets', element: <TicketsPage /> },
      { path: 'tickets/:ticketId', element: <TicketDetailPage /> },
      { path: 'inbox', element: <InboxPage /> },
      { path: 'knowledge-base', element: <KnowledgeBasePage /> },
      { path: 'ai', element: <AiPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

export function AppRouter(): JSX.Element {
  return (
    <Suspense fallback={<LoadingState label="Loading application…" />}>
      <RouterProvider router={router} />
    </Suspense>
  );
}
