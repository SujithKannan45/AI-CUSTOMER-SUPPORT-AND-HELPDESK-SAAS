import { z } from 'zod';

import { customerPortalParamSchema } from '../customer-portal/customer-auth.validation.js';

/**
 * Customer-portal notification validation (Prompt 28).
 *
 * Deliberate omissions (security by construction):
 * - NO `customerId` / `recipientId`: the customer is always
 *   `req.customerAuth.customer`, so a client cannot address another customer's
 *   inbox or preferences — the input does not exist.
 * - NO `sort` / `type` / `search`: the portal inbox is a small, newest-first,
 *   unread-or-all feed. Extra filters would be surface without a consumer.
 * - Unknown keys are rejected (`.strict()`), so a future field cannot be
 *   smuggled in before it is validated.
 */

const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[a-f\d]{24}$/i, 'Must be a 24-character hex string');

export const customerNotificationParamsSchema = customerPortalParamSchema
  .extend({ notificationId: objectIdSchema })
  .strict();
export interface CustomerNotificationParams {
  readonly workspaceSlug: string;
  readonly notificationId: string;
}

/** The portal caps a page at 50; the inbox is a recent-activity view. */
export const customerNotificationListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
export interface CustomerNotificationListQuery {
  readonly page: number;
  readonly limit: number;
}

/**
 * Preference patch — booleans only (no string coercion, so a typo cannot
 * silently mute a channel), every field optional, at least one required.
 */
export const customerNotificationPreferencesSchema = z
  .object({
    inAppEnabled: z.boolean().optional(),
    emailEnabled: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one preference to update',
  });
export type CustomerNotificationPreferencesInput = z.infer<
  typeof customerNotificationPreferencesSchema
>;
