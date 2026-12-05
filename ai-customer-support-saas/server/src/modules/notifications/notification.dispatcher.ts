import { Types } from 'mongoose';

import { logger } from '../../core/logger/logger.js';
import { conversationEventBus, type ConversationEvent } from '../conversations/conversation.events.js';
import { findCustomerInWorkspace } from '../customers/customer.repository.js';
import { escalationEventBus, type EscalationEvent } from '../escalations/escalation.events.js';
import { ticketEventBus, type TicketEvent } from '../tickets/ticket.events.js';

import {
  deliverCustomerNotificationEmail,
  deliverNotificationEmail,
} from './email/email-delivery.service.js';
import { getOrCreateNotificationPreferences } from './notification-preference.repository.js';
import {
  mapConversationEvent,
  mapEscalationEvent,
  mapTicketEvent,
  type MappedDispatch,
  type MappedNotification,
} from './notification.mapping.js';
import {
  decideChannels,
  decideCustomerChannels,
  resolveCustomerPreferenceValues,
  resolvePreferenceValues,
} from './notification.preferences.js';
import { publishNotification } from './notification.publisher.js';
import { createNotificationIfAbsent } from './notification.repository.js';
import type {
  CustomerNotificationIntent,
  NotificationDocument,
} from './notification.types.js';

/**
 * Notification dispatcher — the composition point between domain events and
 * the notification/email services.
 *
 * Execution model (honest):
 * - Listeners are SYNCHRONOUS and return immediately; the work is scheduled as
 *   a tracked in-process promise. Domain publishers therefore never wait on
 *   notifications and never fail because of them.
 * - There is NO queue and NO worker: a process restart loses in-flight
 *   dispatch. The durable record is the domain entity (ticket/escalation/message)
 *   and the audit trail — exactly the same honesty as the escalation seam.
 *   Duplicates are handled by the unique indexes, so a future
 *   outbox/queue can replay events without double-notifying.
 * - `awaitNotificationDispatchIdle()` gives drivers (and a graceful-shutdown
 *   hook) a way to wait for the in-flight set; production code must not depend
 *   on it for correctness.
 *
 * Two audiences (Prompt 28):
 * - STAFF (Prompt 16 behaviour, unchanged): per-user preference rows gate the
 *   in-app entry and the email independently.
 * - CUSTOMER: only a PUBLIC staff reply produces one. Customer preferences are
 *   channel switches on the customer document; account-security mail never
 *   passes through here and can never be muted.
 */

/** In-flight dispatches — used ONLY for draining in tests/shutdown. */
const inflight = new Set<Promise<void>>();
let registered = false;

function track(work: Promise<void>): void {
  inflight.add(work);
  void work.finally(() => inflight.delete(work));
}

function schedule(kind: string, work: () => Promise<void>): void {
  track(
    work().catch((error: unknown) => {
      // Never throws further: a notification failure is not a business failure.
      logger.error({ err: error, kind }, 'notification dispatch failed');
    }),
  );
}

async function dispatchStaff(
  workspaceId: Types.ObjectId,
  mapped: MappedNotification,
): Promise<void> {
  for (const recipientId of mapped.recipients) {
    try {
      const preferenceDocument = await getOrCreateNotificationPreferences(
        workspaceId,
        recipientId,
      );
      const channels = decideChannels(mapped.type, resolvePreferenceValues(preferenceDocument));
      if (!channels.inApp && !channels.email) continue;

      let notification: NotificationDocument | null = null;
      if (channels.inApp) {
        const outcome = await createNotificationIfAbsent(
          {
            recipientType: 'USER',
            recipientId,
            type: mapped.type,
            title: mapped.title,
            body: mapped.body,
            entityType: mapped.entityType,
            entityId: mapped.entityId,
            eventKey: mapped.eventKey,
          },
          workspaceId,
        );
        if (outcome !== null && outcome.created) {
          notification = outcome.notification;
          // Persisted first, published second (fire-safe, no delivery claim).
          publishNotification(outcome.notification);
        }
      }

      if (channels.email) {
        await deliverNotificationEmail({
          workspaceId,
          recipientId,
          notificationId: notification?._id ?? null,
          type: mapped.type,
          eventKey: mapped.eventKey,
          title: mapped.title,
          body: mapped.body,
        });
      }
    } catch (error: unknown) {
      // One recipient's failure must not starve the rest of the fan-out.
      logger.error(
        { err: error, recipientId: recipientId.toHexString(), type: mapped.type },
        'notification recipient dispatch failed',
      );
    }
  }
}

/**
 * Customer audience dispatch.
 *
 * The recipient is re-read from the customers collection INSIDE the tenant, so
 * a notification can only ever be created for a live customer of this
 * workspace. Missing/archived customers are skipped without noise — there is
 * nobody to notify and nothing to record.
 */
async function dispatchCustomer(
  workspaceId: Types.ObjectId,
  intent: CustomerNotificationIntent,
): Promise<void> {
  const customer = await findCustomerInWorkspace(workspaceId, intent.recipientId);
  if (customer === null) {
    logger.debug(
      { customerId: intent.recipientId.toHexString(), type: intent.type },
      'customer notification skipped — recipient is not a live customer',
    );
    return;
  }

  const channels = decideCustomerChannels(
    intent.type,
    resolveCustomerPreferenceValues(customer.notificationPreferences),
  );
  if (!channels.inApp && !channels.email) return;

  let notification: NotificationDocument | null = null;
  if (channels.inApp) {
    const outcome = await createNotificationIfAbsent(
      {
        recipientType: 'CUSTOMER',
        recipientId: intent.recipientId,
        type: intent.type,
        title: intent.title,
        body: intent.body,
        entityType: intent.entityType,
        entityId: intent.entityId,
        eventKey: intent.eventKey,
      },
      workspaceId,
    );
    if (outcome !== null && outcome.created) {
      notification = outcome.notification;
      publishNotification(outcome.notification);
    }
  }

  if (channels.email) {
    await deliverCustomerNotificationEmail({
      workspaceId,
      customerId: intent.recipientId,
      notificationId: notification?._id ?? null,
      to: customer.email ?? '',
      type: intent.type,
      eventKey: intent.eventKey,
      title: intent.title,
      body: intent.body,
      linkPath: intent.linkPath,
    });
  }
}

async function dispatchMapped(
  workspaceId: string,
  mapped: MappedDispatch,
): Promise<void> {
  const workspaceObjectId = new Types.ObjectId(workspaceId);
  if (mapped.staff !== null) await dispatchStaff(workspaceObjectId, mapped.staff);
  if (mapped.customer !== null) await dispatchCustomer(workspaceObjectId, mapped.customer);
}

/**
 * Registers the event subscriptions. Idempotent — `createApp` may run several
 * times in one process (tests), and duplicate listeners would double-dispatch
 * (the unique index would collapse it, but the extra work is pointless).
 */
export function registerNotificationDispatcher(): void {
  if (registered) return;
  registered = true;

  ticketEventBus.on('ticket', (event: TicketEvent) => {
    schedule('ticket', async () => {
      const mapped = await mapTicketEvent(event);
      if (mapped === null) return;
      await dispatchMapped(event.workspaceId, { staff: mapped, customer: null });
    });
  });

  conversationEventBus.on('conversation', (event: ConversationEvent) => {
    schedule('conversation', async () => {
      const mapped = await mapConversationEvent(event);
      await dispatchMapped(event.workspaceId, mapped);
    });
  });

  escalationEventBus.on('escalation', (event: EscalationEvent) => {
    schedule('escalation', async () => {
      const mapped = await mapEscalationEvent(event);
      if (mapped === null) return;
      await dispatchMapped(event.workspaceId, { staff: mapped, customer: null });
    });
  });
}

/** Awaits every in-flight dispatch (tests/shutdown only). */
export async function awaitNotificationDispatchIdle(): Promise<void> {
  // A dispatch may schedule further work while draining; loop until stable.
  while (inflight.size > 0) {
    await Promise.allSettled([...inflight]);
  }
}

/** Test seam — detaches listeners and drains the in-flight set. */
export async function resetNotificationDispatcherForTests(): Promise<void> {
  ticketEventBus.removeAllListeners('ticket');
  conversationEventBus.removeAllListeners('conversation');
  escalationEventBus.removeAllListeners('escalation');
  registered = false;
  await awaitNotificationDispatchIdle();
}
