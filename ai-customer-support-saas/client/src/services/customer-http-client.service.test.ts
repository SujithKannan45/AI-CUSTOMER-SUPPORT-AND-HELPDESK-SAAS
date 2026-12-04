import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpApiError } from './http-client.service';
import {
  clearCustomerAccessToken,
  customerApiRequest,
  getCustomerAccessToken,
  setCustomerAccessToken,
  setCustomerPortalSlug,
} from './customer-http-client.service';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

interface RecordedCall {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly credentials: RequestCredentials | undefined;
}

/** Reads the calls the spy recorded (once-values bypass the stub body). */
function recordedCalls(): RecordedCall[] {
  return vi.mocked(fetch).mock.calls.map(([input, init]) => {
    const request = init ?? {};
    return {
      url:
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
      method: request.method ?? 'GET',
      headers: Object.fromEntries(
        Object.entries((request.headers ?? {}) as Record<string, string>).map(([key, value]) => [
          key.toLowerCase(),
          value,
        ]),
      ),
      credentials: request.credentials,
    };
  });
}

const UNAUTHORIZED = { success: false, error: { code: 'UNAUTHORIZED', message: 'expired' } };

/**
 * The customer transport must not be able to borrow the workspace session.
 * These tests pin the two behaviours that matter: it sends the CUSTOMER token
 * only, and a rejected access token is exchanged exactly once for a new one
 * before the request is retried.
 */
describe('customer http client', () => {
  beforeEach(() => {
    setCustomerPortalSlug('acme');
    setCustomerAccessToken('customer-access-1');
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          jsonResponse(500, { success: false, error: { code: 'UNEXPECTED', message: 'unexpected call' } }),
        ),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    clearCustomerAccessToken();
    setCustomerAccessToken(null);
    setCustomerPortalSlug(null);
  });

  it('sends the customer bearer token and cookie credentials, never the workspace token', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse(200, { success: true, data: { ok: true }, meta: { requestId: 'r1', timestamp: '' } }),
    );

    const data = await customerApiRequest<{ ok: boolean }>('/api/v1/customer-portal/acme/dashboard');

    expect(data).toEqual({ ok: true });
    const calls = recordedCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.headers.authorization).toBe('Bearer customer-access-1');
    expect(calls[0]?.credentials).toBe('include');
  });

  it('exchanges a rejected token once and retries with the rotated one', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse(401, UNAUTHORIZED))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          success: true,
          data: { accessToken: 'customer-access-2', expiresIn: 900 },
          meta: { requestId: 'r2', timestamp: '' },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, { success: true, data: { ok: true }, meta: { requestId: 'r3', timestamp: '' } }),
      );

    const data = await customerApiRequest<{ ok: boolean }>('/api/v1/customer-portal/acme/auth/me');

    expect(data).toEqual({ ok: true });
    const calls = recordedCalls();
    expect(calls).toHaveLength(3);
    expect(calls[1]?.url).toContain('/api/v1/customer-portal/acme/auth/refresh');
    expect(calls[2]?.headers.authorization).toBe('Bearer customer-access-2');
    expect(getCustomerAccessToken()).toBe('customer-access-2');
  });

  it('ends the customer session when the retried request is rejected again', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse(401, UNAUTHORIZED))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          success: true,
          data: { accessToken: 'customer-access-2', expiresIn: 900 },
          meta: { requestId: 'r2', timestamp: '' },
        }),
      )
      .mockResolvedValueOnce(jsonResponse(401, UNAUTHORIZED));

    await expect(customerApiRequest('/api/v1/customer-portal/acme/auth/me')).rejects.toBeInstanceOf(HttpApiError);
    expect(getCustomerAccessToken()).toBeNull();
    expect(recordedCalls()).toHaveLength(3);
  });

  it('does not retry when the refresh itself is rejected', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse(401, UNAUTHORIZED))
      .mockResolvedValueOnce(jsonResponse(401, UNAUTHORIZED));

    await expect(customerApiRequest('/api/v1/customer-portal/acme/dashboard')).rejects.toMatchObject({
      status: 401,
    });
    expect(recordedCalls()).toHaveLength(2);
  });

  it('never calls the workspace refresh route', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse(401, UNAUTHORIZED))
      .mockResolvedValueOnce(jsonResponse(401, UNAUTHORIZED));

    await expect(customerApiRequest('/api/v1/customer-portal/acme/dashboard')).rejects.toBeInstanceOf(HttpApiError);

    const refreshUrls = recordedCalls().map((call) => call.url);
    expect(refreshUrls.some((url) => url.includes('/customer-portal/acme/auth/refresh'))).toBe(true);
    expect(refreshUrls.some((url) => url.endsWith('/api/v1/auth/refresh'))).toBe(false);
  });
});
