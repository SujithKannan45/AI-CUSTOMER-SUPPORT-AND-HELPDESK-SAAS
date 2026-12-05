/**
 * Central route table.
 *
 * Paths are declared here so guards, navigation and pages never hard-code
 * strings. Feature routes mount inside the protected `AppLayout` subtree.
 */
export const ROUTES = {
  root: '/',
  login: '/login',
  resetPassword: '/reset-password',
  workspacesSelect: '/workspaces/select',
  dashboard: '/dashboard',
  customers: '/customers',
  /** Route pattern; build real links with `customerPath()`. */
  customerDetail: '/customers/:customerId',
  tickets: '/tickets',
  /** Route pattern; build real links with `ticketPath()`. */
  ticketDetail: '/tickets/:ticketId',
  inbox: '/inbox',
  knowledgeBase: '/knowledge-base',
  ai: '/ai',

  /**
   * Customer portal (a separate, slug-addressed experience). Pattern strings;
   * build real links with the `customer*Path()` helpers below.
   */
  customerLogin: '/customer/:workspaceSlug/login',
  customerRegister: '/customer/:workspaceSlug/register',
  /** Destination of the verification email (Prompt 27). */
  customerVerifyEmail: '/customer/:workspaceSlug/verify-email',
  customerForgotPassword: '/customer/:workspaceSlug/forgot-password',
  /** Destination of the password-reset email. */
  customerResetPassword: '/customer/:workspaceSlug/reset-password',
  customerDashboard: '/customer/:workspaceSlug/dashboard',
  customerTickets: '/customer/:workspaceSlug/tickets',
  customerTicketDetail: '/customer/:workspaceSlug/tickets/:ticketId',
  /** Customer notification inbox (Prompt 28). */
  customerNotifications: '/customer/:workspaceSlug/notifications',
  customerProfile: '/customer/:workspaceSlug/profile',
} as const;

export type AppRoute = (typeof ROUTES)[keyof typeof ROUTES];

/** Link to one customer. Ids are encoded, never interpolated raw. */
export function customerPath(customerId: string): string {
  return `${ROUTES.customers}/${encodeURIComponent(customerId)}`;
}

/** Link to one ticket. */
export function ticketPath(ticketId: string): string {
  return `${ROUTES.tickets}/${encodeURIComponent(ticketId)}`;
}

// ── Customer portal links (slug + ids are always encoded) ────────────────────

function portalBase(workspaceSlug: string): string {
  return `/customer/${encodeURIComponent(workspaceSlug)}`;
}

export function customerLoginPath(workspaceSlug: string): string {
  return `${portalBase(workspaceSlug)}/login`;
}

export function customerRegisterPath(workspaceSlug: string): string {
  return `${portalBase(workspaceSlug)}/register`;
}

export function customerVerifyEmailPath(workspaceSlug: string): string {
  return `${portalBase(workspaceSlug)}/verify-email`;
}

export function customerForgotPasswordPath(workspaceSlug: string): string {
  return `${portalBase(workspaceSlug)}/forgot-password`;
}

export function customerResetPasswordPath(workspaceSlug: string): string {
  return `${portalBase(workspaceSlug)}/reset-password`;
}

export function customerDashboardPath(workspaceSlug: string): string {
  return `${portalBase(workspaceSlug)}/dashboard`;
}

export function customerTicketsPath(workspaceSlug: string): string {
  return `${portalBase(workspaceSlug)}/tickets`;
}

export function customerTicketPath(workspaceSlug: string, ticketId: string): string {
  return `${customerTicketsPath(workspaceSlug)}/${encodeURIComponent(ticketId)}`;
}

export function customerNotificationsPath(workspaceSlug: string): string {
  return `${portalBase(workspaceSlug)}/notifications`;
}

export function customerProfilePath(workspaceSlug: string): string {
  return `${portalBase(workspaceSlug)}/profile`;
}
