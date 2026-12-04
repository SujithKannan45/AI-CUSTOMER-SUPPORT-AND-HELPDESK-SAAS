import { env } from '../../config/env.config.js';
import { escapeHtml } from '../notifications/email/email.templates.js';

/**
 * Customer account-security email templates — pure rendering, no I/O.
 *
 * Design rules:
 * - Links are built from the CONFIGURED `CLIENT_URL` plus the workspace slug,
 *   never from a request Host header or a client-supplied redirect, so a
 *   forged request cannot rewrite an auth link.
 * - The raw one-time token appears ONLY inside the rendered link, i.e. in the
 *   message handed to the provider. It is never logged, persisted in the
 *   delivery ledger, or returned by an API.
 * - Every dynamic value is HTML-escaped (workspace and customer names are
 *   user-controlled), and subjects are collapsed to one line (header
 *   injection).
 * - Plain-text alternative always present.
 */

export interface CustomerAuthEmailContext {
  readonly workspaceName: string;
  readonly workspaceSlug: string;
  readonly customerName: string;
  readonly rawToken: string;
  readonly expiresInMinutes: number;
}

export interface RenderedCustomerAuthEmail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

/** Trims a configured base URL to `scheme://host[:port][/path]` without a trailing slash. */
function clientBaseUrl(): string {
  return env.CLIENT_URL.replace(/\/+$/, '');
}

export function buildCustomerVerificationUrl(workspaceSlug: string, rawToken: string): string {
  return `${clientBaseUrl()}/customer/${encodeURIComponent(workspaceSlug)}/verify-email?token=${encodeURIComponent(rawToken)}`;
}

export function buildCustomerPasswordResetUrl(workspaceSlug: string, rawToken: string): string {
  return `${clientBaseUrl()}/customer/${encodeURIComponent(workspaceSlug)}/reset-password?token=${encodeURIComponent(rawToken)}`;
}

function sanitizeSubject(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
}

function formatExpiry(minutes: number): string {
  const safe = Math.max(1, Math.round(minutes));
  if (safe < 60) return `${safe} minute${safe === 1 ? '' : 's'}`;
  const hours = Math.round(safe / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'}`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
}

interface EmailParts {
  readonly workspaceName: string;
  readonly subject: string;
  readonly preheader: string;
  readonly heading: string;
  readonly paragraphs: readonly string[];
  readonly actionLabel: string;
  readonly actionUrl: string;
  readonly expiryLine: string;
  readonly ignoreLine: string;
}

/** Shared responsive layout: one branded frame, escaped content, text fallback. */
function renderEmail(parts: EmailParts, text: readonly string[]): RenderedCustomerAuthEmail {
  const subject = sanitizeSubject(parts.subject);
  const actionUrl = escapeHtml(parts.actionUrl);

  const html = [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(subject)}</title></head>`,
    '<body style="margin:0;padding:0;background:#f5f6f8;">',
    `<div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(parts.preheader)}</div>`,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f6f8;padding:24px 12px;">',
    '<tr><td align="center">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:8px;border:1px solid #e4e7ec;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">',
    `<tr><td style="padding:24px 24px 0;font-size:18px;font-weight:600;color:#101828;line-height:1.35;">${escapeHtml(parts.heading)}</td></tr>`,
    ...parts.paragraphs.map(
      (paragraph) =>
        `<tr><td style="padding:12px 24px 0;font-size:14px;color:#344054;line-height:1.55;">${escapeHtml(paragraph)}</td></tr>`,
    ),
    `<tr><td style="padding:20px 24px 0;"><a href="${actionUrl}" style="display:inline-block;padding:11px 20px;background:#2563eb;color:#ffffff;border-radius:8px;font-size:14px;font-weight:600;text-decoration:none;">${escapeHtml(parts.actionLabel)}</a></td></tr>`,
    `<tr><td style="padding:16px 24px 0;font-size:12px;color:#667085;line-height:1.5;word-break:break-all;">If the button does not work, copy this link:<br><a href="${actionUrl}" style="color:#2563eb;">${escapeHtml(parts.actionUrl)}</a></td></tr>`,
    `<tr><td style="padding:16px 24px 0;font-size:12px;color:#667085;line-height:1.5;">${escapeHtml(parts.expiryLine)}<br>${escapeHtml(parts.ignoreLine)}</td></tr>`,
    `<tr><td style="padding:20px 24px 24px;font-size:12px;color:#667085;line-height:1.5;border-top:1px solid #eaecf0;">Sent by the ${escapeHtml(parts.workspaceName)} customer support portal. This is an automated message.</td></tr>`,
    '</table></td></tr></table></body></html>',
  ].join('');

  return { subject, text: text.join('\n'), html };
}

/** Verification email sent on registration / resend. */
export function buildCustomerVerificationEmail(
  context: CustomerAuthEmailContext,
): RenderedCustomerAuthEmail {
  const url = buildCustomerVerificationUrl(context.workspaceSlug, context.rawToken);
  const expiry = formatExpiry(context.expiresInMinutes);

  return renderEmail(
    {
      workspaceName: context.workspaceName,
      subject: `Verify your email for ${context.workspaceName}`,
      preheader: `Confirm your email address to sign in to ${context.workspaceName} support.`,
      heading: `Verify your email · ${context.workspaceName}`,
      paragraphs: [
        `Hello ${context.customerName},`,
        `Confirm this email address to finish setting up your ${context.workspaceName} customer account. You will be able to sign in and follow your support requests once it is confirmed.`,
      ],
      actionLabel: 'Verify email address',
      actionUrl: url,
      expiryLine: `This link expires in ${expiry} and can be used only once.`,
      ignoreLine:
        'If you did not create this account, you can ignore this email — no account can be used until the address is verified.',
    },
    [
      `Verify your email for ${context.workspaceName}`,
      '',
      `Hello ${context.customerName},`,
      '',
      'Confirm this email address to finish setting up your customer account:',
      url,
      '',
      `This link expires in ${expiry} and can be used only once.`,
      'If you did not create this account, you can ignore this email.',
      '',
      `Workspace: ${context.workspaceName}`,
    ],
  );
}

/** Password-reset email (only for verified, credentialed customers). */
export function buildCustomerPasswordResetEmail(
  context: CustomerAuthEmailContext,
): RenderedCustomerAuthEmail {
  const url = buildCustomerPasswordResetUrl(context.workspaceSlug, context.rawToken);
  const expiry = formatExpiry(context.expiresInMinutes);

  return renderEmail(
    {
      workspaceName: context.workspaceName,
      subject: `Reset your ${context.workspaceName} support password`,
      preheader: 'Choose a new password for your customer account.',
      heading: `Reset your password · ${context.workspaceName}`,
      paragraphs: [
        `Hello ${context.customerName},`,
        'We received a request to reset the password for your customer account. Choose a new password using the button below. All existing sessions will be signed out when the new password is saved.',
      ],
      actionLabel: 'Choose a new password',
      actionUrl: url,
      expiryLine: `This link expires in ${expiry} and can be used only once.`,
      ignoreLine:
        'If you did not request a password reset, you can safely ignore this email — your current password keeps working.',
    },
    [
      `Reset your ${context.workspaceName} support password`,
      '',
      `Hello ${context.customerName},`,
      '',
      'Choose a new password for your customer account:',
      url,
      '',
      `This link expires in ${expiry} and can be used only once.`,
      'If you did not request this, you can safely ignore this email.',
      '',
      `Workspace: ${context.workspaceName}`,
    ],
  );
}

/**
 * Optional "your password changed" confirmation. Sent only when a reset
 * actually succeeded; it contains no link and no token.
 */
export function buildCustomerPasswordChangedEmail(context: {
  readonly workspaceName: string;
  readonly customerName: string;
}): RenderedCustomerAuthEmail {
  const subject = `Your ${context.workspaceName} support password was changed`;
  return {
    subject: sanitizeSubject(subject),
    text: [
      `Hello ${context.customerName},`,
      '',
      `The password for your ${context.workspaceName} customer account was changed.`,
      'All previous sessions were signed out.',
      '',
      'If you did not make this change, reset your password again immediately and contact the support team.',
    ].join('\n'),
    html: [
      '<!doctype html><html lang="en"><head><meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width,initial-scale=1"></head>',
      '<body style="margin:0;padding:24px;background:#f5f6f8;">',
      '<div style="max-width:560px;margin:0 auto;padding:20px 24px;background:#ffffff;border:1px solid #e4e7ec;border-radius:8px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.55;color:#344054;">',
      `<p style="margin:0 0 12px;font-size:16px;font-weight:600;color:#101828;">${escapeHtml(subject)}</p>`,
      `<p style="margin:0 0 12px;">Hello ${escapeHtml(context.customerName)},</p>`,
      `<p style="margin:0 0 12px;">The password for your ${escapeHtml(context.workspaceName)} customer account was changed. All previous sessions were signed out.</p>`,
      '<p style="margin:0;color:#667085;">If you did not make this change, reset your password again immediately and contact the support team.</p>',
      '</div></body></html>',
    ].join(''),
  };
}
