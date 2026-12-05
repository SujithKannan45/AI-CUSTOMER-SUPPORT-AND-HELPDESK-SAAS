import type { Types } from 'mongoose';

import { env } from '../../../config/env.config.js';
import { logger } from '../../../core/logger/logger.js';
import { findCustomerInWorkspace } from '../../customers/customer.repository.js';
import { findActiveUserContact } from '../../users/user.repository.js';
import { findWorkspaceById } from '../../workspaces/workspace.repository.js';
import {
  isCustomerAuthEmailType,
  isCustomerNotificationType,
  isNotificationType,
  type CustomerAuthEmailType,
  type CustomerNotificationType,
  type EmailDeliveryDocument,
  type EmailDeliveryStatus,
  type NotificationType,
} from '../notification.types.js';

import {
  claimEmailDelivery,
  createEmailDeliveryIfAbsent,
  listDueEmailDeliveryIds,
  markEmailDeliverySent,
  markEmailDeliveryUnsuccessful,
} from './email-delivery.repository.js';
import { resolveEmailProvider } from './email.factory.js';
import {
  renderCustomerReplyEmail,
  renderNotificationEmail,
  type RenderedEmail,
} from './email.templates.js';
import { EmailProviderError, type EmailProvider } from './email.types.js';

/**
 * Email delivery orchestration — the ONE place that decides "send, retry or
 * give up".
 *
 * Reliability honesty (read this before changing anything):
 * - The delivery row is persisted BEFORE the provider is contacted, so a crash
 *   cannot lose the fact that an email was owed.
 * - Delivery is attempted INLINE (one bounded attempt per event). There is no
 *   queue and no background worker in this deployment (Redis/BullMQ was never
 *   installed — Prompt 12 dependency). A failed attempt leaves a
 *   `RETRY_PENDING` row with a backoff timestamp that only advances when
 *   `sweepEmailDeliveries()` is invoked by an operator/cron entry point.
 *   Nothing here spawns a timer or an unowned loop.
 * - `SENT` means the provider ACCEPTED the message. There is no delivery
 *   webhook, bounce processing or exactly-once guarantee, and this module
 *   never claims one.
 * - A provider failure NEVER propagates into the caller's business operation:
 *   the dispatcher invokes this module fire-and-forget, and every outcome is
 *   recorded on the ledger.
 */

const MAX_BACKOFF_MS = 60 * 60 * 1000;

export interface NotificationEmailRequest {
  readonly workspaceId: Types.ObjectId;
  readonly recipientId: Types.ObjectId;
  readonly notificationId: Types.ObjectId | null;
  readonly type: NotificationType;
  readonly eventKey: string;
  readonly title: string;
  readonly body: string;
}

export interface EmailDeliveryOutcome {
  /** True when this call created the ledger row (a duplicate event does not). */
  readonly queued: boolean;
  readonly status: EmailDeliveryStatus | null;
  /** Provider accepted the message during THIS call (not delivery proof). */
  readonly accepted: boolean;
}

export function isNotificationEmailEnabled(): boolean {
  return env.NOTIFICATION_EMAIL_ENABLED === 'true';
}

function backoffFor(attempts: number): Date {
  const exponential = env.NOTIFICATION_EMAIL_RETRY_BASE_MS * 2 ** Math.max(0, attempts - 1);
  return new Date(Date.now() + Math.min(exponential, MAX_BACKOFF_MS));
}

/**
 * Enqueue (idempotently) and attempt ONE delivery for a notification event.
 * Never throws: email is best-effort by contract.
 */
export async function deliverNotificationEmail(
  request: NotificationEmailRequest,
): Promise<EmailDeliveryOutcome> {
  if (!isNotificationEmailEnabled()) {
    return { queued: false, status: null, accepted: false };
  }

  const contact = await findActiveUserContact(request.recipientId);
  if (contact === null) {
    // Suspended/deleted identity: nothing to send to, nothing to record.
    logger.debug(
      { recipientId: request.recipientId.toHexString(), type: request.type },
      'notification email skipped — recipient is not an active user',
    );
    return { queued: false, status: null, accepted: false };
  }

  const enqueued = await createEmailDeliveryIfAbsent({
    workspaceId: request.workspaceId,
    recipientId: request.recipientId,
    notificationId: request.notificationId,
    to: contact.email,
    templateKey: request.type,
    title: request.title,
    body: request.body,
    eventKey: request.eventKey,
    maxAttempts: env.NOTIFICATION_EMAIL_MAX_ATTEMPTS,
  });
  if (enqueued === null) {
    return { queued: false, status: null, accepted: false };
  }

  // A row that already succeeded (or is being attempted) must not be re-sent:
  // that is the duplicate-email law for retried domain events.
  if (!enqueued.created && enqueued.delivery.status !== 'RETRY_PENDING') {
    return { queued: false, status: enqueued.delivery.status, accepted: false };
  }

  const status = await attemptEmailDelivery(request.workspaceId, enqueued.delivery._id);
  return { queued: enqueued.created, status, accepted: status === 'SENT' };
}

/**
 * One claimed attempt for one ledger row. Returns the resulting status (null
 * when the row was already claimed by a concurrent attempt). Never throws.
 */
export async function attemptEmailDelivery(
  workspaceId: Types.ObjectId,
  deliveryId: Types.ObjectId,
): Promise<EmailDeliveryStatus | null> {
  const delivery = await claimEmailDelivery(workspaceId, deliveryId);
  if (delivery === null) return null; // another attempt owns it / already terminal

  const provider = resolveEmailProvider();

  // Customer account-security mail is rendered at send time (the one-time
  // token is never persisted), so a retry could not rebuild its link. Such a
  // row is terminal: the customer requests a fresh link instead.
  if (isCustomerAuthEmailType(delivery.templateKey)) {
    await markEmailDeliveryUnsuccessful(workspaceId, delivery._id, {
      status: 'FAILED',
      errorCode: 'EMAIL_TEMPLATE_RETRY_UNSUPPORTED',
      nextAttemptAt: null,
      provider: provider.name,
    });
    return 'FAILED';
  }

  if (delivery.attempts > delivery.maxAttempts) {
    await markEmailDeliveryUnsuccessful(workspaceId, delivery._id, {
      status: 'FAILED',
      errorCode: 'EMAIL_ATTEMPTS_EXHAUSTED',
      nextAttemptAt: null,
      provider: provider.name,
    });
    return 'FAILED';
  }

  if (isCustomerNotificationType(delivery.templateKey)) {
    // CUSTOMER-facing reply email (Prompt 28): everything needed to re-render
    // on retry is on the ledger (title, body, link) — no message read, so a
    // retry can never pick up content that changed after the event.
    const [customer, workspace] = await Promise.all([
      findCustomerInWorkspace(workspaceId, delivery.recipientId),
      findWorkspaceById(workspaceId),
    ]);
    if (customer === null || workspace === null) {
      await markEmailDeliveryUnsuccessful(workspaceId, delivery._id, {
        status: 'FAILED',
        errorCode:
          customer === null ? 'EMAIL_RECIPIENT_UNAVAILABLE' : 'EMAIL_WORKSPACE_UNAVAILABLE',
        nextAttemptAt: null,
        provider: provider.name,
      });
      return 'FAILED';
    }

    const rendered = renderCustomerReplyEmail({
      workspaceName: workspace.name,
      recipientName: customer.name,
      title: delivery.title,
      body: delivery.body,
      ticketUrl: delivery.linkPath ?? '',
    });
    return attemptSendRendered(workspaceId, delivery, provider, rendered);
  }

  if (!isNotificationType(delivery.templateKey)) {
    await markEmailDeliveryUnsuccessful(workspaceId, delivery._id, {
      status: 'FAILED',
      errorCode: 'EMAIL_TEMPLATE_UNSUPPORTED',
      nextAttemptAt: null,
      provider: provider.name,
    });
    return 'FAILED';
  }

  const [contact, workspace] = await Promise.all([
    findActiveUserContact(delivery.recipientId),
    findWorkspaceById(workspaceId),
  ]);
  if (contact === null || workspace === null) {
    await markEmailDeliveryUnsuccessful(workspaceId, delivery._id, {
      status: 'FAILED',
      errorCode: contact === null ? 'EMAIL_RECIPIENT_UNAVAILABLE' : 'EMAIL_WORKSPACE_UNAVAILABLE',
      nextAttemptAt: null,
      provider: provider.name,
    });
    return 'FAILED';
  }

  const rendered = renderNotificationEmail({
    templateKey: delivery.templateKey,
    workspaceName: workspace.name,
    recipientName: contact.name,
    title: delivery.title,
    body: delivery.body,
  });

  return attemptSendRendered(workspaceId, delivery, provider, rendered);
}

/**
 * One provider attempt for an already-rendered message, with the SAME
 * retry/backoff/ledger rules for staff and customer mail (one email system).
 */
async function attemptSendRendered(
  workspaceId: Types.ObjectId,
  delivery: EmailDeliveryDocument,
  provider: EmailProvider,
  rendered: RenderedEmail,
): Promise<EmailDeliveryStatus> {
  try {
    const receipt = await provider.send({
      to: delivery.to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      templateKey: delivery.templateKey,
    });
    await markEmailDeliverySent(workspaceId, delivery._id, {
      provider: provider.name,
      acceptedAt: receipt.acceptedAt,
    });
    return 'SENT';
  } catch (error: unknown) {
    const normalized =
      error instanceof EmailProviderError
        ? error
        : new EmailProviderError(
            'EMAIL_PROVIDER_UNEXPECTED',
            'Unexpected email provider failure',
            true,
          );

    const canRetry = normalized.transient && delivery.attempts < delivery.maxAttempts;
    const status: EmailDeliveryStatus = canRetry ? 'RETRY_PENDING' : 'FAILED';
    await markEmailDeliveryUnsuccessful(workspaceId, delivery._id, {
      status,
      errorCode: normalized.code,
      nextAttemptAt: canRetry ? backoffFor(delivery.attempts) : null,
      provider: provider.name,
    });

    // Metadata only: no addresses, no bodies, no provider stack traces.
    logger.warn(
      {
        deliveryId: delivery._id.toHexString(),
        templateKey: delivery.templateKey,
        errorCode: normalized.code,
        attempts: delivery.attempts,
        status,
      },
      'notification email delivery failed',
    );
    return status;
  }
}

export interface SweepResult {
  readonly attempted: number;
  readonly accepted: number;
  readonly retried: number;
  readonly failed: number;
}

export interface CustomerAuthEmailRequest {
  readonly workspaceId: Types.ObjectId;
  readonly customerId: Types.ObjectId;
  readonly to: string;
  readonly templateKey: CustomerAuthEmailType;
  /** Content-safe headline for the ledger — no token, no link. */
  readonly title: string;
  /** Content-safe one-liner for the ledger — no token, no link. */
  readonly body: string;
  readonly eventKey: string;
  /** Fully rendered message; carries the one-time link and is never stored. */
  readonly message: {
    readonly subject: string;
    readonly text: string;
    readonly html: string;
  };
}

export interface CustomerAuthEmailOutcome {
  /** True when this call created the ledger row. */
  readonly queued: boolean;
  readonly status: EmailDeliveryStatus | null;
  /** Provider ACCEPTED the message during this call (not inbox delivery). */
  readonly accepted: boolean;
}

/**
 * Sends ONE customer account-security email through the SAME ledger and
 * provider adapter as notification mail — deliberately not a second email
 * system.
 *
 * Differences from notification delivery, both intentional:
 * - The rendered body is NOT persisted (it contains a one-time token), so the
 *   ledger row carries only a content-safe title/body and the send is a
 *   single attempt. A failure is recorded as FAILED and reported honestly;
 *   the customer can request a new link, which issues a new token.
 * - Nothing here is gated by NOTIFICATION_EMAIL_ENABLED: verifying an address
 *   or recovering an account is security-critical, not a notification
 *   preference.
 * - Never throws: the caller decides how to present an accepted/failed send.
 */
export async function deliverCustomerAuthEmail(
  request: CustomerAuthEmailRequest,
): Promise<CustomerAuthEmailOutcome> {
  const enqueued = await createEmailDeliveryIfAbsent({
    workspaceId: request.workspaceId,
    recipientType: 'CUSTOMER',
    recipientId: request.customerId,
    notificationId: null,
    to: request.to,
    templateKey: request.templateKey,
    title: request.title,
    body: request.body,
    eventKey: request.eventKey,
    maxAttempts: 1,
  });
  if (enqueued === null) {
    return { queued: false, status: null, accepted: false };
  }
  if (!enqueued.created && enqueued.delivery.status !== 'PENDING') {
    return { queued: false, status: enqueued.delivery.status, accepted: false };
  }

  const delivery = await claimEmailDelivery(request.workspaceId, enqueued.delivery._id);
  if (delivery === null) {
    return { queued: enqueued.created, status: null, accepted: false };
  }

  const provider = resolveEmailProvider();
  try {
    const receipt = await provider.send({
      to: request.to,
      subject: request.message.subject,
      text: request.message.text,
      html: request.message.html,
      templateKey: request.templateKey,
    });
    await markEmailDeliverySent(request.workspaceId, delivery._id, {
      provider: provider.name,
      acceptedAt: receipt.acceptedAt,
    });
    return { queued: enqueued.created, status: 'SENT', accepted: true };
  } catch (error: unknown) {
    const normalized =
      error instanceof EmailProviderError
        ? error
        : new EmailProviderError(
            'EMAIL_PROVIDER_UNEXPECTED',
            'Unexpected email provider failure',
            true,
          );
    await markEmailDeliveryUnsuccessful(request.workspaceId, delivery._id, {
      status: 'FAILED',
      errorCode: normalized.code,
      nextAttemptAt: null,
      provider: provider.name,
    });
    // Metadata only: no address, no body, no token, no provider stack trace.
    logger.warn(
      {
        deliveryId: delivery._id.toHexString(),
        templateKey: request.templateKey,
        errorCode: normalized.code,
      },
      'customer auth email delivery failed',
    );
    return { queued: enqueued.created, status: 'FAILED', accepted: false };
  }
}

export interface CustomerNotificationEmailRequest {
  readonly workspaceId: Types.ObjectId;
  readonly customerId: Types.ObjectId;
  /** In-app notification this email mirrors (null when in-app was muted). */
  readonly notificationId: Types.ObjectId | null;
  readonly to: string;
  readonly type: CustomerNotificationType;
  readonly eventKey: string;
  /** Content-safe headline (ticket number + subject), also the email subject. */
  readonly title: string;
  /** Content-safe one-liner (agent display name + PUBLIC reply preview). */
  readonly body: string;
  /** Root-relative portal path; `CLIENT_URL` makes it absolute here. */
  readonly linkPath: string;
}

/**
 * Delivers ONE customer notification email through the SAME ledger and provider
 * adapter as staff notification mail and account-security mail.
 *
 * Differences from staff delivery, all intentional:
 * - the recipient is a Customer, so the ledger row is `recipientType:
 *   CUSTOMER` and the address comes from the caller (the customer document
 *   already loaded by the dispatcher), never a staff contact lookup;
 * - the CTA link is built from `CLIENT_URL` and persisted, so a retry renders
 *   the same ticket link — but only when it is an absolute http(s) URL (the
 *   renderer drops anything else, so a misconfiguration cannot ship a
 *   `javascript:` href);
 * - retries follow the same bounded backoff, and NOTHING here throws into the
 *   caller's business operation (the dispatcher records outcomes and moves on).
 */
export async function deliverCustomerNotificationEmail(
  request: CustomerNotificationEmailRequest,
): Promise<EmailDeliveryOutcome> {
  if (!isNotificationEmailEnabled()) {
    return { queued: false, status: null, accepted: false };
  }
  if (request.to.length === 0) {
    logger.debug(
      { customerId: request.customerId.toHexString(), type: request.type },
      'customer notification email skipped — no address on record',
    );
    return { queued: false, status: null, accepted: false };
  }

  const absoluteLink = `${env.CLIENT_URL.replace(/\/+$/, '')}${request.linkPath}`;

  const enqueued = await createEmailDeliveryIfAbsent({
    workspaceId: request.workspaceId,
    recipientType: 'CUSTOMER',
    recipientId: request.customerId,
    notificationId: request.notificationId,
    to: request.to,
    templateKey: request.type,
    title: request.title,
    body: request.body,
    linkPath: absoluteLink,
    eventKey: request.eventKey,
    maxAttempts: env.NOTIFICATION_EMAIL_MAX_ATTEMPTS,
  });
  if (enqueued === null) {
    return { queued: false, status: null, accepted: false };
  }
  // A row that already succeeded (or is already being attempted) must not be
  // re-sent: the duplicate-email law applies to customer mail too.
  if (!enqueued.created && enqueued.delivery.status !== 'RETRY_PENDING') {
    return { queued: false, status: enqueued.delivery.status, accepted: false };
  }

  const status = await attemptEmailDelivery(request.workspaceId, enqueued.delivery._id);
  return { queued: enqueued.created, status, accepted: status === 'SENT' };
}

/**
 * Drains due retries for ONE workspace. This is the documented entry point a
 * future cron/worker calls; invoking it is explicit, never automatic.
 */
export async function sweepEmailDeliveries(
  workspaceId: Types.ObjectId,
  limit = 20,
): Promise<SweepResult> {
  const dueIds = await listDueEmailDeliveryIds(workspaceId, limit);
  let accepted = 0;
  let retried = 0;
  let failed = 0;

  for (const id of dueIds) {
    const status = await attemptEmailDelivery(workspaceId, id);
    if (status === 'SENT') accepted += 1;
    else if (status === 'RETRY_PENDING') retried += 1;
    else if (status === 'FAILED') failed += 1;
  }

  return { attempted: dueIds.length, accepted, retried, failed };
}
