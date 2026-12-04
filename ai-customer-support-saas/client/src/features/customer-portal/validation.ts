import { validateEmail, validateNewPassword } from '@/features/auth/validation';
import {
  CUSTOMER_MESSAGE_MAX_LENGTH,
  CUSTOMER_TICKET_DESCRIPTION_MAX,
  CUSTOMER_TICKET_SUBJECT_MAX,
} from './types';

/**
 * Client-side validation for the customer portal.
 *
 * These are fast-feedback mirrors of the server's Zod rules
 * (`customer-auth.validation.ts` / `customer-portal.validation.ts`). The server
 * remains the authority: anything that passes here can still be a 422.
 */

const NAME_MAX = 120;

export interface CustomerEmailFieldErrors {
  email?: string;
}

export interface CustomerResetPasswordFieldErrors {
  password?: string;
  confirmPassword?: string;
}

export interface CustomerLoginFieldErrors {
  email?: string;
  password?: string;
}

export interface CustomerRegisterFieldErrors {
  name?: string;
  email?: string;
  password?: string;
}

export interface CustomerProfileFieldErrors {
  name?: string;
  phone?: string;
}

export interface NewRequestFieldErrors {
  subject?: string;
  description?: string;
}

export function validateCustomerLogin(input: {
  email: string;
  password: string;
}): CustomerLoginFieldErrors {
  const errors: CustomerLoginFieldErrors = {};
  const emailError = validateEmail(input.email);
  if (emailError !== undefined) errors.email = emailError;
  if (input.password.length === 0) errors.password = 'Enter your password.';
  else if (input.password.length > 128) errors.password = 'Passwords are at most 128 characters.';
  return errors;
}

export function validateCustomerRegister(input: {
  name: string;
  email: string;
  password: string;
}): CustomerRegisterFieldErrors {
  const errors: CustomerRegisterFieldErrors = {};
  const name = input.name.trim();
  if (name.length === 0) errors.name = 'Enter your name.';
  else if (name.length > NAME_MAX) errors.name = `Use at most ${NAME_MAX} characters.`;

  const emailError = validateEmail(input.email);
  if (emailError !== undefined) errors.email = emailError;

  // Same policy as workspace accounts (8+, letter + digit).
  const passwordError = validateNewPassword(input.password);
  if (passwordError !== undefined) errors.password = passwordError;

  return errors;
}

/** Shared by the resend-verification and forgot-password forms. */
export function validateCustomerEmail(input: { email: string }): CustomerEmailFieldErrors {
  const errors: CustomerEmailFieldErrors = {};
  const emailError = validateEmail(input.email);
  if (emailError !== undefined) errors.email = emailError;
  return errors;
}

/**
 * Reset form. Mirrors `passwordSchema` and the confirmation rule the workspace
 * reset page uses; the server receives only the password (the token is the
 * proof of ownership).
 */
export function validateCustomerResetPassword(input: {
  password: string;
  confirmPassword: string;
}): CustomerResetPasswordFieldErrors {
  const errors: CustomerResetPasswordFieldErrors = {};
  const passwordError = validateNewPassword(input.password);
  if (passwordError !== undefined) errors.password = passwordError;

  if (input.confirmPassword.length === 0) {
    errors.confirmPassword = 'Confirm your new password.';
  } else if (input.confirmPassword !== input.password) {
    errors.confirmPassword = 'Passwords do not match.';
  }

  return errors;
}

export function validateCustomerProfile(input: {
  name: string;
  phone: string;
}): CustomerProfileFieldErrors {
  const errors: CustomerProfileFieldErrors = {};
  const name = input.name.trim();
  if (name.length === 0) errors.name = 'Enter your name.';
  else if (name.length > NAME_MAX) errors.name = `Use at most ${NAME_MAX} characters.`;

  const phone = input.phone.trim();
  if (phone.length > 0 && !/^\+?[0-9\s\-().]{5,20}$/.test(phone)) {
    errors.phone = 'Use 5–20 digits with optional + and separators.';
  }
  return errors;
}

export function validateNewRequest(input: {
  subject: string;
  description: string;
}): NewRequestFieldErrors {
  const errors: NewRequestFieldErrors = {};
  const subject = input.subject.trim();
  const description = input.description.trim();

  if (subject.length === 0) errors.subject = 'Add a short subject.';
  else if (subject.length > CUSTOMER_TICKET_SUBJECT_MAX) {
    errors.subject = `Use at most ${CUSTOMER_TICKET_SUBJECT_MAX} characters.`;
  }

  if (description.length === 0) errors.description = 'Describe what you need help with.';
  else if (description.length > CUSTOMER_TICKET_DESCRIPTION_MAX) {
    errors.description = `Use at most ${CUSTOMER_TICKET_DESCRIPTION_MAX} characters.`;
  }

  return errors;
}

export function validateCustomerMessage(body: string): string | undefined {
  const trimmed = body.trim();
  if (trimmed.length === 0) return 'Write a message before sending.';
  if (trimmed.length > CUSTOMER_MESSAGE_MAX_LENGTH) {
    return `Messages are limited to ${CUSTOMER_MESSAGE_MAX_LENGTH} characters.`;
  }
  return undefined;
}

export function hasFieldErrors(errors: object): boolean {
  return Object.values(errors).some((value) => typeof value === 'string' && value.length > 0);
}
