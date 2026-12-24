// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';

// The address-suggestion route against the real Worker. The test environment
// sets no MAPBOX_TOKEN (like a fresh .dev.vars), so the route reports the
// feature as unavailable rather than reaching out to Mapbox — which is exactly
// how the client learns to leave the field a plain input. The Mapbox request
// and response mapping are covered where they are pure, in
// worker/geocode/mapbox.test.ts.

let api: ApiClient;

beforeAll(async () => {
  api = apiClient(await login());
});

describe('GET /api/geocode/address', () => {
  it('needs a session', async () => {
    const anonymous = await call('/api/geocode/address?q=123%20main');
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
  });

  it('reports the feature off with 503 when no token is configured', async () => {
    const body = await api<{ error: string; message: string }>(
      '/api/geocode/address?q=123%20main',
      {},
      HTTP_STATUS.SERVICE_UNAVAILABLE,
    );
    expect(body.error).toBe(API_ERROR.ADDRESS_LOOKUP_UNAVAILABLE);
    expect(body.message).toContain('not configured');
  });
});

describe('GET /api/map', () => {
  it('reports maps off with 503 when no token is configured, while the list still answers', async () => {
    const body = await api<{ error: string }>('/api/map', {}, HTTP_STATUS.SERVICE_UNAVAILABLE);
    expect(body.error).toBe(API_ERROR.ADDRESS_LOOKUP_UNAVAILABLE);
    const listed = await api<{ properties: unknown[] }>('/api/map/properties');
    expect(Array.isArray(listed.properties)).toBe(true);
  });
});
