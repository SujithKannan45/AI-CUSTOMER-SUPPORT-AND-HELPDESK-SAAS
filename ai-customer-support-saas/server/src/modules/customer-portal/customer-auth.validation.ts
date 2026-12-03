import { z } from 'zod';

import { EMAIL_PATTERN, PHONE_PATTERN, SLUG_PATTERN } from '../../database/schema-validators.js';
import { passwordSchema } from '../auth/auth.validation.js';

/**
 * Customer-portal request validation.
 *
 * The workspace is addressed by its PUBLIC SLUG — never by an id supplied in a
 * body — so a customer cannot point registration/login at an arbitrary tenant.
 * Every schema is `.strict()`: `workspaceId`, `customerId`, `status`,
 * `passwordHash`, `lastLoginAt`, token fields and unknown keys are rejected
 * before a service sees the payload.
 */

export const CUSTOMER_NAME_MAX = 120;

const workspaceSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'Workspace slug must be at least 3 characters')
  .max(63, 'Workspace slug must be at most 63 characters')
  .regex(SLUG_PATTERN, 'Workspace slug must be lowercase letters, digits and single hyphens');

/** Portal path params (`/customer-portal/:workspaceSlug/...`). */
export const customerPortalParamSchema = z
  .object({ workspaceSlug: workspaceSlugSchema })
  .strict();

export interface CustomerPortalParams {
  workspaceSlug: string;
}

const nameSchema = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(CUSTOMER_NAME_MAX, `Name must be at most ${CUSTOMER_NAME_MAX} characters`);

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .regex(EMAIL_PATTERN, 'A valid email address is required');

const phoneSchema = z
  .string()
  .trim()
  .max(20, 'Phone must be at most 20 characters')
  .regex(PHONE_PATTERN, 'Phone must be 5–20 digits with optional + and separators');

/** Registration: identical password policy to workspace accounts (one authority). */
export const customerRegisterSchema = z
  .object({
    name: nameSchema,
    email: emailSchema,
    password: passwordSchema,
  })
  .strict();

export interface CustomerRegisterInput {
  name: string;
  email: string;
  password: string;
}

/**
 * Login. Deliberately no account-state hints in the shape: the service returns
 * the same generic credential error for unknown emails and wrong passwords.
 */
export const customerLoginSchema = z
  .object({
    email: emailSchema,
    password: z.string().min(1, 'Password is required').max(128),
  })
  .strict();

export interface CustomerLoginInput {
  email: string;
  password: string;
}

/**
 * Profile edit: name and phone only. Email is the identity anchor (and the
 * workspace-level uniqueness key) and is NOT editable without a verified
 * email-change flow, which does not exist yet.
 */
export const customerProfileUpdateSchema = z
  .object({
    name: nameSchema.optional(),
    phone: phoneSchema.nullable().optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: 'Provide at least one editable profile field',
  });

export interface CustomerProfileUpdateInput {
  name?: string;
  phone?: string | null;
}
