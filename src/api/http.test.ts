// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as z from 'zod/mini';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { ApiError, apiRequest, describeApiFailure, NO_CONTENT } from './http.ts';

function jsonResponse(body: unknown, status: number = HTTP_STATUS.OK): Response {
  return Response.json(body, { status });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('apiRequest', () => {
  it('sends JSON bodies with same-origin credentials and validates the reply', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: 'c1', name: 'Acme' }));
    vi.stubGlobal('fetch', fetchMock);
    const schema = z.object({ id: z.string(), name: z.string() });
    const result = await apiRequest('/api/clients', schema, {
      method: 'POST',
      body: { name: 'Acme' },
    });
    expect(result).toEqual({ id: 'c1', name: 'Acme' });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/clients');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('same-origin');
    expect(init.body).toBe('{"name":"Acme"}');
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
  });

  it('treats 204 as an empty reply', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(null, { status: HTTP_STATUS.NO_CONTENT })),
    );
    await expect(apiRequest('/api/auth/logout', NO_CONTENT, { method: 'POST' })).resolves.toBe(
      undefined,
    );
  });

  it('rejects a body where none was expected', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ surprise: true })));
    await expect(apiRequest('/api/x', NO_CONTENT)).rejects.toThrow('Expected an empty response');
  });

  it('rejects a reply that does not match the schema', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ id: 42 })));
    await expect(apiRequest('/api/x', z.object({ id: z.string() }))).rejects.toThrow();
  });

  it('maps an error body to an ApiError with code, message, and issues', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          {
            error: API_ERROR.VALIDATION,
            message: 'Request failed validation',
            issues: [{ path: 'name', message: 'Too short' }, { bogus: true }],
          },
          HTTP_STATUS.BAD_REQUEST,
        ),
      ),
    );
    const request = apiRequest('/api/x', z.unknown());
    await expect(request).rejects.toBeInstanceOf(ApiError);
    await expect(request).rejects.toMatchObject({
      status: HTTP_STATUS.BAD_REQUEST,
      code: API_ERROR.VALIDATION,
      message: 'Request failed validation',
      issues: [{ path: 'name', message: 'Too short' }],
    });
  });

  it('falls back to a generic code and message for a non-JSON error body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('<html>gateway</html>', { status: 502 })),
    );
    await expect(apiRequest('/api/x', z.unknown())).rejects.toMatchObject({
      code: API_ERROR.INTERNAL,
      message: 'Request failed with status 502',
      issues: [],
    });
  });

  it('ignores an unknown error code from the server', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ error: 'made_up', message: 'x' }, 418)),
    );
    await expect(apiRequest('/api/x', z.unknown())).rejects.toMatchObject({
      code: API_ERROR.INTERNAL,
      status: 418,
    });
  });

  it("keeps the error body's request id, and has none when the body carries none", async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse(
            { error: API_ERROR.INTERNAL, message: 'Unexpected server error', requestId: 'req-1' },
            HTTP_STATUS.INTERNAL_SERVER_ERROR,
          ),
        ),
    );
    await expect(apiRequest('/api/x', z.unknown())).rejects.toMatchObject({ requestId: 'req-1' });

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse(
            { error: API_ERROR.INTERNAL, message: 'Unexpected server error', requestId: '' },
            HTTP_STATUS.INTERNAL_SERVER_ERROR,
          ),
        ),
    );
    await expect(apiRequest('/api/x', z.unknown())).rejects.toMatchObject({ requestId: null });
  });
});

function failed(status: number, requestId: string | null): ApiError {
  return new ApiError(status, API_ERROR.INTERNAL, 'Unexpected server error', [], requestId);
}

describe('describeApiFailure', () => {
  it('quotes the reference for a failure the server did not expect', () => {
    expect(describeApiFailure(failed(HTTP_STATUS.INTERNAL_SERVER_ERROR, 'req-9'))).toBe(
      'Unexpected server error (Reference req-9)',
    );
    expect(describeApiFailure(failed(HTTP_STATUS.SERVICE_UNAVAILABLE, 'req-9'))).toContain(
      'Reference req-9',
    );
  });

  it('leaves the reference out of a 4xx, whose words already say what was wrong', () => {
    for (const status of [
      HTTP_STATUS.BAD_REQUEST,
      HTTP_STATUS.UNAUTHORIZED,
      HTTP_STATUS.FORBIDDEN,
      HTTP_STATUS.NOT_FOUND,
      HTTP_STATUS.CONFLICT,
      HTTP_STATUS.PAYLOAD_TOO_LARGE,
      HTTP_STATUS.TOO_MANY_REQUESTS,
    ]) {
      expect(describeApiFailure(failed(status, 'req-9'))).toBe('Unexpected server error');
    }
  });

  it('has no reference to quote when the 5xx body carried none, and hints at the network otherwise', () => {
    expect(describeApiFailure(failed(HTTP_STATUS.INTERNAL_SERVER_ERROR, null))).toBe(
      'Unexpected server error',
    );
    expect(describeApiFailure(new TypeError('Failed to fetch'))).toBe(
      'Could not reach the server. Check your connection and try again.',
    );
  });
});
