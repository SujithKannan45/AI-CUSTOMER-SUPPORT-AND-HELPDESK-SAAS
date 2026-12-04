import { randomBytes } from 'node:crypto';

import { SignJWT, jwtVerify } from 'jose';

import { env } from '../../config/env.config.js';
import { AppError } from '../../core/errors/app-error.js';

/**
 * Token primitives for the CUSTOMER PORTAL — deliberately separate from
 * `modules/auth/auth.tokens.ts` in the three places identity can be confused:
 *
 * - KEY: portal access tokens are signed with `CUSTOMER_JWT_ACCESS_SECRET`
 *   when set, otherwise with a domain-separated derivation of
 *   `JWT_ACCESS_SECRET` (`customer-portal:<secret>`). A workspace access token
 *   therefore does NOT verify here, and a portal token does not verify in
 *   `requireAuth` even if the type claim were tampered with.
 * - TYPE: the JWT payload carries `type: 'customer_access'` (staff tokens use
 *   `'access'`) and an explicit `audience` of `customer-portal`.
 * - SESSION STORE: portal refresh sessions live in their own collection
 *   (`customer_sessions`) with a Customer reference — never in the staff
 *   `RefreshToken` collection, so a Customer id can never be resolved as a
 *   staff session (or vice versa).
 *
 * Refresh tokens stay opaque random strings whose SHA-256 hash is persisted
 * (same hardening as staff sessions): database dumps cannot be replayed.
 * Password hashing is shared with the staff module on purpose — one audited
 * bcrypt implementation, one policy.
 */

/** HttpOnly cookie carrying the portal refresh token. Distinct from the staff cookie. */
export const CUSTOMER_REFRESH_COOKIE_NAME = 'customer_refresh_token';

/** Cookie path — the browser only ever sends it to portal endpoints. */
export const CUSTOMER_COOKIE_PATH = '/api/v1/customer-portal';

/** JWT audience for portal access tokens (verified on every request). */
export const CUSTOMER_ACCESS_AUDIENCE = 'customer-portal';

/** Local per-process secret for development/test boots (never in production). */
function devSecret(prefix: string): Uint8Array {
  return new TextEncoder().encode(`${prefix}:${process.pid}:${randomBytes(32).toString('hex')}`);
}

const customerAccessSecret: Uint8Array =
  env.CUSTOMER_JWT_ACCESS_SECRET !== undefined
    ? new TextEncoder().encode(env.CUSTOMER_JWT_ACCESS_SECRET)
    : env.JWT_ACCESS_SECRET !== undefined
      ? new TextEncoder().encode(`customer-portal:${env.JWT_ACCESS_SECRET}`)
      : devSecret('customer-access');

/** Access-token TTL in seconds (same env knob as staff tokens, e.g. "15m"). */
const CUSTOMER_ACCESS_TTL_SECONDS = parseDuration(env.JWT_ACCESS_TTL);
/** Refresh-session TTL in seconds (e.g. "7d"). */
export const CUSTOMER_REFRESH_TTL_SECONDS = parseDuration(env.JWT_REFRESH_TTL);

/** Parses a compact duration ("15m" | "1h" | "7d" | "30s" | "45") into seconds. */
function parseDuration(value: string): number {
  const match = /^(\d+)([smhd]?)$/.exec(value.trim());
  if (match === null) {
    throw new AppError(`Invalid duration "${value}" in customer-portal configuration`, {
      statusCode: 500,
      code: 'CONFIG_ERROR',
      isOperational: false,
    });
  }
  const unit = match[2] ?? '';
  const multipliers: Record<string, number> = { '': 1, s: 1, m: 60, h: 3600, d: 86_400 };
  return Number(match[1]) * multipliers[unit]!;
}

/**
 * Minimal portal claim set — identity only, authorization is resolved per
 * request.
 *
 * `cv` is the customer's `credentialVersion`. A password reset bumps it, so
 * every already-issued portal access token stops verifying immediately
 * (without a session lookup on each request). Staff tokens have no such claim
 * and never reach this verifier.
 */
interface CustomerAccessJwtPayload {
  sub: string;
  type: 'customer_access';
  aud: string;
  iat: number;
  exp: number;
  cv: number;
}

/** Signs a short-lived portal access JWT for one customer. */
export async function signCustomerAccessToken(
  customerId: string,
  credentialVersion: number,
): Promise<string> {
  return new SignJWT({ type: 'customer_access', cv: credentialVersion })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(customerId)
    .setAudience(CUSTOMER_ACCESS_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${CUSTOMER_ACCESS_TTL_SECONDS}s`)
    .sign(customerAccessSecret);
}

/**
 * Verifies a portal access JWT (signature, expiry, audience, type). Every
 * failure is the same opaque 401 — no oracle for expired vs forged vs wrong
 * audience, and a staff token can never pass.
 */
export async function verifyCustomerAccessToken(token: string): Promise<CustomerAccessJwtPayload> {
  try {
    const { payload } = await jwtVerify(token, customerAccessSecret, {
      audience: CUSTOMER_ACCESS_AUDIENCE,
    });
    const typed = payload as unknown as CustomerAccessJwtPayload;
    if (
      typed.type !== 'customer_access' ||
      typed.aud !== CUSTOMER_ACCESS_AUDIENCE ||
      typeof typed.sub !== 'string' ||
      typed.sub.length === 0 ||
      typeof typed.cv !== 'number'
    ) {
      throw new Error('unexpected claims');
    }
    return typed;
  } catch {
    throw AppError.unauthorized();
  }
}

/** Access-token lifetime in seconds (returned to the client for refresh timing). */
export const CUSTOMER_ACCESS_TTL = CUSTOMER_ACCESS_TTL_SECONDS;

/**
 * Shared primitives — one implementation of opaque-token generation/hashing and
 * bcrypt password handling for both identity systems.
 */
export {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from '../auth/auth.tokens.js';

/**
 * One-time token lifetimes — the SAME configured knobs the workspace auth
 * flows use (`AUTH_VERIFY_EMAIL_TTL`, `AUTH_PASSWORD_RESET_TTL`), so there is
 * one place to change token lifetimes, not two divergent policies.
 */
export {
  PASSWORD_RESET_TTL_SECONDS as CUSTOMER_PASSWORD_RESET_TTL_SECONDS,
  VERIFY_EMAIL_TTL_SECONDS as CUSTOMER_VERIFY_EMAIL_TTL_SECONDS,
} from '../auth/auth.tokens.js';
