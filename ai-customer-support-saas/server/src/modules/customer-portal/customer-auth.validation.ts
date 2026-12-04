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
 * One-time token shape. Tokens are 32 random bytes hex-encoded (64 chars); a
 * malformed value is rejected before it can reach a hash lookup. Normalised to
 * lowercase because the stored hash comparison is case-sensitive.
 */
const oneTimeTokenSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-f0-9]{64}$/, 'Token must be 64 hex characters');

/**
 * Email-verification link payload. Only the token is accepted: the tenant comes
 * from the URL slug and the account is resolved from the token itself, so a
 * client can never choose which customer to verify.
 */
export const customerVerifyEmailSchema = z.object({ token: oneTimeTokenSchema }).strict();

export interface CustomerVerifyEmailInput {
  token: string;
}

/** Resend verification: generic by design (same body for unknown emails). */
export const customerResendVerificationSchema = z.object({ email: emailSchema }).strict();

export interface CustomerResendVerificationInput {
  email: string;
}

/** Forgot password: generic by design (same body for unknown emails). */
export const customerForgotPasswordSchema = z.object({ email: emailSchema }).strict();

export interface CustomerForgotPasswordInput {
  email: string;
}

/**
 * Reset password: token + new password under the SAME policy as every other
 * credential (`passwordSchema`). Confirmation is a client-side concern (the
 * server has nothing to compare it with); it never becomes a stored field.
 */
export const customerResetPasswordSchema = z
  .object({ token: oneTimeTokenSchema, password: passwordSchema })
  .strict();

export interface CustomerResetPasswordInput {
  token: string;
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
