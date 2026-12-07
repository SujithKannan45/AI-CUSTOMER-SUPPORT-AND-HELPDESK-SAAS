import { clientEnv } from '../config/env.config';
import { HttpApiError } from './http-client.service';

/**
 * HTTP client for the CUSTOMER PORTAL — deliberately separate from the
 * workspace client so the two identities can never share a credential:
 *
 * - Its access token lives in this module's memory only (never localStorage),
 *   and the workspace client never reads it (nor this one the staff token).
 * - Its refresh endpoint is the portal's own cookie-scoped route; the staff
 *   `/auth/refresh` is never called from customer pages.
 * - A 401 triggers at most ONE refresh-and-retry per request, then clears the
 *   session and notifies listeners (the guard redirects to the portal login).
 *
 * The workspace client is untouched: adding a second token store here is the
 * price of two independent auth systems.
 */

export type CustomerHttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export interface CustomerRequestOptions {
  readonly method?: CustomerHttpMethod;
  readonly body?: unknown;
  /**
   * Multipart payload (ticket attachments). Sent as-is so the browser composes
   * the boundary itself; `body` is then ignored, exactly like the workspace
   * client, so the two upload paths cannot drift.
   */
  readonly formData?: FormData;
  readonly signal?: AbortSignal;
  /** Skips the transparent refresh (login/register/logout/refresh themselves). */
  readonly skipAuthRefresh?: boolean;
  readonly headers?: Record<string, string>;
}

interface InternalOptions extends CustomerRequestOptions {
  readonly hasRetried?: boolean;
}

let accessToken: string | null = null;
let refreshBlocked = false;
let refreshPromise: Promise<boolean> | null = null;
let portalSlug: string | null = null;

const authFailureListeners = new Set<() => void>();

export function getCustomerAccessToken(): string | null {
  return accessToken;
}

export function setCustomerAccessToken(token: string | null): void {
  accessToken = token;
  if (token !== null) refreshBlocked = false;
}

export function clearCustomerAccessToken(): void {
  accessToken = null;
  refreshBlocked = true;
}

/** The slug is only used to build this portal's refresh URL (never authorization). */
export function setCustomerPortalSlug(slug: string | null): void {
  portalSlug = slug;
}

export function subscribeToCustomerAuthFailure(listener: () => void): () => void {
  authFailureListeners.add(listener);
  return () => {
    authFailureListeners.delete(listener);
  };
}

function notifyCustomerAuthFailure(): void {
  for (const listener of authFailureListeners) {
    try {
      listener();
    } catch (error) {
      console.error('Customer auth-failure listener threw', error);
    }
  }
}

function buildUrl(path: string): string {
  if (/^https?:\/\//.test(path)) return path;
  return `${clientEnv.apiOrigin}${path}`;
}

interface EnvelopeLike {
  success?: unknown;
  data?: unknown;
  accessToken?: unknown;
}

function isSuccessEnvelope(body: unknown): body is { success: true; data: unknown } {
  return (
    typeof body === 'object' &&
    body !== null &&
    (body as EnvelopeLike).success === true &&
    'data' in body
  );
}

async function send(path: string, options: InternalOptions): Promise<Response> {
  const isMultipart = options.formData !== undefined;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    // Never set a JSON content type for multipart: the boundary must come from
    // the browser, and the server rejects a mislabelled body as malformed.
    ...(options.body !== undefined && !isMultipart ? { 'Content-Type': 'application/json' } : {}),
    ...options.headers,
  };

  const token = getCustomerAccessToken();
  if (token !== null) headers['Authorization'] = `Bearer ${token}`;

  const controller = new AbortController();
  const timeout = window.setTimeout(() => {
    controller.abort(new DOMException('Request timed out', 'TimeoutError'));
  }, clientEnv.requestTimeoutMs);

  const onAbort = (): void => controller.abort(options.signal?.reason);
  if (options.signal !== undefined) {
    if (options.signal.aborted) onAbort();
    else options.signal.addEventListener('abort', onAbort, { once: true });
  }

  const payload: BodyInit | undefined = isMultipart
    ? options.formData
    : options.body !== undefined
      ? JSON.stringify(options.body)
      : undefined;

  try {
    return await fetch(buildUrl(path), {
      method: options.method ?? 'GET',
      headers,
      // Sends the HttpOnly portal refresh cookie on the same-origin path only.
      credentials: 'include',
      signal: controller.signal,
      ...(payload !== undefined ? { body: payload } : {}),
    });
  } catch (cause) {
    if (options.signal?.aborted === true) throw cause;
    const timedOut = cause instanceof DOMException && cause.name === 'TimeoutError';
    throw new HttpApiError(
      timedOut
        ? 'The server took too long to respond. Please try again.'
        : 'Network unreachable. Check your connection and try again.',
      { status: 0, code: timedOut ? 'REQUEST_TIMEOUT' : 'NETWORK_ERROR', cause },
    );
  } finally {
    window.clearTimeout(timeout);
    options.signal?.removeEventListener('abort', onAbort);
  }
}

async function toApiError(response: Response): Promise<HttpApiError> {
  const payload = (await response.json().catch(() => null)) as
    | { error?: { message?: string; code?: string; details?: unknown }; requestId?: string }
    | null;

  const fallback =
    response.status === 401
      ? 'Your session has expired. Please sign in again.'
      : response.status === 403
        ? 'You do not have access to this request.'
        : response.status === 404
          ? 'We could not find what you asked for.'
          : `Request failed with status ${response.status}`;

  return new HttpApiError(payload?.error?.message ?? fallback, {
    status: response.status,
    code: payload?.error?.code ?? 'UNKNOWN_ERROR',
    details: payload?.error?.details,
    requestId: payload?.requestId,
  });
}

/**
 * Exchanges the HttpOnly portal cookie for a new access token. Single-flight:
 * concurrent 401s share one request, and a failure blocks further attempts
 * until the next successful sign-in/bootstrap (no refresh loops).
 */
export function ensureCustomerAccessToken(): Promise<boolean> {
  if (refreshBlocked) return Promise.resolve(false);
  if (refreshPromise !== null) return refreshPromise;
  if (portalSlug === null) return Promise.resolve(false);

  const pending = (async (): Promise<boolean> => {
    try {
      const response = await send(
        `/api/v1/customer-portal/${encodeURIComponent(portalSlug ?? '')}/auth/refresh`,
        { method: 'POST', skipAuthRefresh: true, hasRetried: true },
      );
      if (!response.ok) {
        refreshBlocked = true;
        return false;
      }
      const body = (await response.json().catch(() => null)) as EnvelopeLike | null;
      const token = isSuccessEnvelope(body)
        ? (body.data as { accessToken?: unknown }).accessToken
        : body?.accessToken;
      if (typeof token !== 'string' || token.length === 0) {
        refreshBlocked = true;
        return false;
      }
      setCustomerAccessToken(token);
      return true;
    } catch {
      refreshBlocked = true;
      return false;
    }
  })();

  refreshPromise = pending;
  void pending.finally(() => {
    if (refreshPromise === pending) refreshPromise = null;
  });
  return pending;
}

/** Performs a portal API request; resolves with the unwrapped `data` payload. */
export async function customerApiRequest<T>(
  path: string,
  options: CustomerRequestOptions = {},
): Promise<T> {
  const internal = options as InternalOptions;
  let response = await send(path, internal);

  if (response.status === 401 && internal.skipAuthRefresh !== true && internal.hasRetried !== true) {
    const refreshed = await ensureCustomerAccessToken();
    if (refreshed) {
      response = await send(path, { ...internal, hasRetried: true });
    }
  }

  if (!response.ok) {
    if (response.status === 401) {
      clearCustomerAccessToken();
      notifyCustomerAuthFailure();
    }
    throw await toApiError(response);
  }

  if (response.status === 204) return undefined as T;

  const body = (await response.json().catch(() => null)) as EnvelopeLike | null;
  return (isSuccessEnvelope(body) ? body.data : body) as T;
}

/**
 * Authenticated binary download with the same single-flight refresh contract as
 * `customerApiRequest`. Attachment routes answer `application/octet-stream`
 * (never JSON), so the body is read as a Blob.
 */
export async function customerApiDownload(
  path: string,
  options: Omit<CustomerRequestOptions, 'method' | 'body' | 'formData'> = {},
): Promise<Blob> {
  const internal: InternalOptions = { ...options, method: 'GET' };
  let response = await send(path, internal);

  if (response.status === 401 && internal.skipAuthRefresh !== true && internal.hasRetried !== true) {
    const refreshed = await ensureCustomerAccessToken();
    if (refreshed) {
      response = await send(path, { ...internal, hasRetried: true });
    }
  }

  if (!response.ok) {
    if (response.status === 401) {
      clearCustomerAccessToken();
      notifyCustomerAuthFailure();
    }
    throw await toApiError(response);
  }

  return response.blob();
}

export const customerHttpClient = {
  get<T>(path: string, options?: Omit<CustomerRequestOptions, 'method' | 'body' | 'formData'>): Promise<T> {
    return customerApiRequest<T>(path, { ...options, method: 'GET' });
  },
  post<T>(path: string, body?: unknown, options?: CustomerRequestOptions): Promise<T> {
    return customerApiRequest<T>(path, {
      ...options,
      method: 'POST',
      ...(body !== undefined ? { body } : {}),
    });
  },
  postForm<T>(
    path: string,
    formData: FormData,
    options?: Omit<CustomerRequestOptions, 'method' | 'body' | 'formData'>,
  ): Promise<T> {
    return customerApiRequest<T>(path, { ...options, method: 'POST', formData });
  },
  patch<T>(path: string, body?: unknown, options?: CustomerRequestOptions): Promise<T> {
    return customerApiRequest<T>(path, {
      ...options,
      method: 'PATCH',
      ...(body !== undefined ? { body } : {}),
    });
  },
  delete<T>(path: string, options?: Omit<CustomerRequestOptions, 'method' | 'body' | 'formData'>): Promise<T> {
    return customerApiRequest<T>(path, { ...options, method: 'DELETE' });
  },
  download(
    path: string,
    options?: Omit<CustomerRequestOptions, 'method' | 'body' | 'formData'>,
  ): Promise<Blob> {
    return customerApiDownload(path, options);
  },
};
