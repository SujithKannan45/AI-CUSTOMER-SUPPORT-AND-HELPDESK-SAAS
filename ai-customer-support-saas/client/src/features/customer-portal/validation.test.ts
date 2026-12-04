import { describe, expect, it } from 'vitest';
import {
  hasFieldErrors,
  validateCustomerEmail,
  validateCustomerLogin,
  validateCustomerMessage,
  validateCustomerProfile,
  validateCustomerRegister,
  validateCustomerResetPassword,
  validateNewRequest,
} from './validation';
import { CUSTOMER_MESSAGE_MAX_LENGTH, CUSTOMER_TICKET_SUBJECT_MAX } from './types';

/**
 * Mirror-of-server tests: these rules must reject at least what the API
 * rejects, so the customer never sees a "success" that was really a 422.
 */
describe('customer portal validation', () => {
  describe('login', () => {
    it('requires a valid email and a password', () => {
      expect(validateCustomerLogin({ email: '', password: '' })).toEqual({
        email: 'Enter your email address.',
        password: 'Enter your password.',
      });
    });

    it('accepts a well-formed pair', () => {
      expect(validateCustomerLogin({ email: 'ivan@example.com', password: 'secret' })).toEqual({});
    });
  });

  describe('registration', () => {
    it('requires a name, a valid email and a policy-compliant password', () => {
      const errors = validateCustomerRegister({ name: '  ', email: 'nope', password: 'short' });
      expect(errors.name).toBe('Enter your name.');
      expect(errors.email).toBeDefined();
      expect(errors.password).toBeDefined();
      expect(hasFieldErrors(errors)).toBe(true);
    });

    it('accepts a complete registration', () => {
      expect(
        validateCustomerRegister({
          name: 'Ivan Petrov',
          email: 'ivan@example.com',
          password: 'Portal-pass-9',
        }),
      ).toEqual({});
    });
  });

  describe('profile', () => {
    it('rejects an empty name and a malformed phone', () => {
      const errors = validateCustomerProfile({ name: ' ', phone: 'call-me' });
      expect(errors.name).toBe('Enter your name.');
      expect(errors.phone).toBeDefined();
    });

    it('allows an empty phone but not an over-long name', () => {
      expect(validateCustomerProfile({ name: 'Ivan', phone: '' })).toEqual({});
      expect(validateCustomerProfile({ name: 'x'.repeat(121), phone: '' }).name).toBeDefined();
    });
  });

  describe('new request', () => {
    it('requires both subject and description', () => {
      const errors = validateNewRequest({ subject: '', description: '   ' });
      expect(errors.subject).toBe('Add a short subject.');
      expect(errors.description).toBe('Describe what you need help with.');
    });

    it('enforces the subject limit shared with the API', () => {
      const errors = validateNewRequest({
        subject: 'x'.repeat(CUSTOMER_TICKET_SUBJECT_MAX + 1),
        description: 'Something broke.',
      });
      expect(errors.subject).toBeDefined();
      expect(errors.description).toBeUndefined();
    });

    it('accepts a normal request', () => {
      expect(validateNewRequest({ subject: 'Invoice copy', description: 'Please resend it.' })).toEqual({});
    });
  });

  describe('message', () => {
    it('rejects an empty or whitespace-only body', () => {
      expect(validateCustomerMessage('  ')).toBe('Write a message before sending.');
    });

    it('enforces the length cap', () => {
      expect(validateCustomerMessage('x'.repeat(CUSTOMER_MESSAGE_MAX_LENGTH + 1))).toBeDefined();
      expect(validateCustomerMessage('Thanks!')).toBeUndefined();
    });
  });

  describe('account security', () => {
    it('requires a valid email for resend/forgot requests', () => {
      expect(validateCustomerEmail({ email: '' }).email).toBe('Enter your email address.');
      expect(validateCustomerEmail({ email: 'nope' }).email).toBe('Enter a valid email address.');
      expect(validateCustomerEmail({ email: 'ivan@example.com' })).toEqual({});
    });

    it('applies the shared password policy to a reset', () => {
      expect(validateCustomerResetPassword({ password: 'short', confirmPassword: 'short' })).toEqual({
        password: 'Use at least 8 characters.',
      });
      expect(
        validateCustomerResetPassword({ password: 'PortalPass123', confirmPassword: 'PortalPass123' }),
      ).toEqual({});
    });

    it('requires the confirmation to match', () => {
      expect(
        validateCustomerResetPassword({ password: 'PortalPass123', confirmPassword: '' }).confirmPassword,
      ).toBe('Confirm your new password.');
      expect(
        validateCustomerResetPassword({ password: 'PortalPass123', confirmPassword: 'Different123' })
          .confirmPassword,
      ).toBe('Passwords do not match.');
    });
  });
});
