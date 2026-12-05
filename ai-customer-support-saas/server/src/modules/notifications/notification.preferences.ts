import type {
  CustomerNotificationType,
  NotificationCategory,
  NotificationPreferenceValues,
  NotificationType,
} from './notification.types.js';

/**
 * Preference defaults and the type → category law.
 *
 * Every notification type maps to EXACTLY ONE category (the `Record` type
 * makes a new type a compile error until it is mapped), so a preference
 * toggle can never leave an event silently unmapped. Defaults are "on" for
 * every channel and category: a desk that misses an assignment costs more
 * than a slightly noisy inbox, and users opt out explicitly.
 *
 * Honest scope: there are no MANDATORY notification types today. Auth
 * security emails (verify/reset) live in the auth module and are not
 * preferences-gated; this module covers operational support events only.
 * If a future prompt adds a security notice here, it belongs in
 * `MANDATORY_NOTIFICATION_TYPES` and must bypass the category gate.
 */
export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferenceValues = {
  inAppEnabled: true,
  emailEnabled: true,
  ticketAssignment: true,
  ticketUpdates: true,
  publicReplies: true,
  escalations: true,
  aiHandoff: true,
};

export const NOTIFICATION_CATEGORY_BY_TYPE: Readonly<Record<NotificationType, NotificationCategory>> = {
  'ticket.created': 'ticketUpdates',
  'ticket.status_changed': 'ticketUpdates',
  'ticket.priority_changed': 'ticketUpdates',
  'ticket.assigned': 'ticketAssignment',
  'ticket.reassigned': 'ticketAssignment',
  'conversation.public_message': 'publicReplies',
  'escalation.created': 'escalations',
  'escalation.assigned': 'escalations',
  'escalation.reassigned': 'escalations',
  'escalation.accepted': 'escalations',
  'escalation.resolved': 'escalations',
  'escalation.cancelled': 'escalations',
  'ai.handoff': 'aiHandoff',
  'ai.failure': 'aiHandoff',
};

/** Notification types that ignore preferences (empty today; see module note). */
export const MANDATORY_NOTIFICATION_TYPES: readonly NotificationType[] = [];

export function categoryOf(type: NotificationType): NotificationCategory {
  return NOTIFICATION_CATEGORY_BY_TYPE[type];
}

export function isMandatoryNotificationType(type: NotificationType): boolean {
  return MANDATORY_NOTIFICATION_TYPES.includes(type);
}

/** Resolves a stored document (or its absence) into complete values. */
export function resolvePreferenceValues(
  document: Partial<NotificationPreferenceValues> | null,
): NotificationPreferenceValues {
  if (document === null) return DEFAULT_NOTIFICATION_PREFERENCES;
  return {
    inAppEnabled: document.inAppEnabled ?? DEFAULT_NOTIFICATION_PREFERENCES.inAppEnabled,
    emailEnabled: document.emailEnabled ?? DEFAULT_NOTIFICATION_PREFERENCES.emailEnabled,
    ticketAssignment:
      document.ticketAssignment ?? DEFAULT_NOTIFICATION_PREFERENCES.ticketAssignment,
    ticketUpdates: document.ticketUpdates ?? DEFAULT_NOTIFICATION_PREFERENCES.ticketUpdates,
    publicReplies: document.publicReplies ?? DEFAULT_NOTIFICATION_PREFERENCES.publicReplies,
    escalations: document.escalations ?? DEFAULT_NOTIFICATION_PREFERENCES.escalations,
    aiHandoff: document.aiHandoff ?? DEFAULT_NOTIFICATION_PREFERENCES.aiHandoff,
  };
}

/** Channel/category decision for one notification type. */
export interface NotificationChannelDecision {
  readonly inApp: boolean;
  readonly email: boolean;
}

export function decideChannels(
  type: NotificationType,
  preferences: NotificationPreferenceValues,
): NotificationChannelDecision {
  if (isMandatoryNotificationType(type)) {
    return { inApp: true, email: true };
  }
  const categoryEnabled = preferences[categoryOf(type)];
  return {
    inApp: preferences.inAppEnabled && categoryEnabled,
    email: preferences.emailEnabled && categoryEnabled,
  };
}

// ── Customer (portal) preferences ────────────────────────────────────────────

/**
 * Customer notification channel preferences (Prompt 28).
 *
 * Deliberately minimal: two channel switches, no categories. A customer has
 * exactly one optional notification stream (public staff replies), so a
 * category model would be a settings page with one meaningful toggle.
 *
 * SCOPE — exactly what each switch controls:
 * - `inAppEnabled` — in-app inbox entries for public staff replies.
 * - `emailEnabled` — the transactional email sent for a public staff reply.
 *
 * NEVER affected by these switches: account-security mail (email verification,
 * password reset, password-changed notice). Those are sent by the auth module
 * through the same delivery ledger but bypass notification preferences
 * entirely — a customer cannot mute their way out of account recovery.
 */
export interface CustomerNotificationPreferenceValues {
  readonly inAppEnabled: boolean;
  readonly emailEnabled: boolean;
}

export const DEFAULT_CUSTOMER_NOTIFICATION_PREFERENCES: CustomerNotificationPreferenceValues = {
  inAppEnabled: true,
  emailEnabled: true,
};

/** Resolves a stored (possibly absent/partial) preference record into values. */
export function resolveCustomerPreferenceValues(
  document: Partial<CustomerNotificationPreferenceValues> | null | undefined,
): CustomerNotificationPreferenceValues {
  if (document === null || document === undefined) {
    return DEFAULT_CUSTOMER_NOTIFICATION_PREFERENCES;
  }
  return {
    inAppEnabled: document.inAppEnabled ?? DEFAULT_CUSTOMER_NOTIFICATION_PREFERENCES.inAppEnabled,
    emailEnabled: document.emailEnabled ?? DEFAULT_CUSTOMER_NOTIFICATION_PREFERENCES.emailEnabled,
  };
}

/**
 * Channel decision for a customer notification.
 *
 * Every customer notification type is optional (operational), so both channels
 * simply follow the switches. Kept as a function — not an inline boolean — so
 * a future mandatory customer notice (e.g. a security alert delivered through
 * this path) has exactly one place to opt out of the preference gate.
 */
export function decideCustomerChannels(
  _type: CustomerNotificationType,
  preferences: CustomerNotificationPreferenceValues,
): NotificationChannelDecision {
  return { inApp: preferences.inAppEnabled, email: preferences.emailEnabled };
}
