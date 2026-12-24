// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  FORM_BODY_MAX_BYTES,
  GEOCODE_LOOKUPS_PER_HOUR,
  HTTP_STATUS,
  IDEMPOTENCY_KEY_HEADER,
  KEY_ROTATIONS_PER_HOUR,
  PDF_RENDERS_PER_HOUR,
  PHOTO_UPLOADS_PER_HOUR,
  DEFAULT_ORGANIZATION_ID,
} from '../shared/constants.ts';
import { type AttemptKind, recordAttempt } from '../worker/db/login-attempts.ts';
import { nowSeconds } from '../worker/db/time.ts';
import { handleError } from '../worker/http/errors.ts';
import { parseFormBody } from '../worker/http/validate.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { jpegHeader } from './images.ts';
import { createSite, photoForm } from './site.ts';
import type { AppEnv } from '../worker/app-env.ts';

// Per-account quotas on the costly routes: a PDF render, a photo upload,
// an address lookup, and a key rotation each count against the account
// for an hour and answer 429 with Retry-After past the limit.

let api: ApiClient;
let userId = '';
let site: Awaited<ReturnType<typeof createSite>>;

/** Pretend the account already spent its quota, without rendering anything. */
async function spend(kind: AttemptKind, count: number): Promise<void> {
  const now = nowSeconds();
  for (let index = 0; index < count; index += 1) {
    await recordAttempt(
      env.DB,
      { kind, ip: 'test', subject: userId, success: true, organizationId: DEFAULT_ORGANIZATION_ID },
      now,
    );
  }
}

/** The 429 shape, as a value the test asserts on so every test owns an expect. */
async function limited(response: Response): Promise<[number, string | null, unknown]> {
  return [response.status, response.headers.get('Retry-After'), await response.json()];
}
const LIMITED: [number, string, unknown] = [
  HTTP_STATUS.TOO_MANY_REQUESTS,
  expect.stringMatching(/^\d+$/u) as string,
  expect.objectContaining({ error: API_ERROR.RATE_LIMITED }) as unknown,
];

beforeAll(async () => {
  await env.DB.prepare('DELETE FROM login_attempts').run();
  const cookie = await login();
  api = apiClient(cookie);
  ({ userId } = await api<{ userId: string }>('/api/auth/session'));
  site = await createSite(api);
});

describe('per-account quotas', () => {
  it('counts an address lookup, then refuses past the hourly limit', async () => {
    // Without a Mapbox token the route says so (503), but the lookup still counts.
    const first = await call('/api/geocode/address?q=123%20Main', { cookie: await login() });
    expect(first.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
    const counted = await env.DB.prepare(
      "SELECT count(*) AS n FROM login_attempts WHERE kind = 'geocode' AND subject = ?1",
    )
      .bind(userId)
      .first<{ n: number }>();
    expect(counted?.n).toBe(1);
    await spend('geocode', GEOCODE_LOOKUPS_PER_HOUR);
    const refused = await call('/api/geocode/address?q=123%20Main', { cookie: await login() });
    expect(await limited(refused)).toEqual(LIMITED);
  });

  it('refuses a PDF render past the hourly limit before touching the renderer', async () => {
    await spend('pdf', PDF_RENDERS_PER_HOUR);
    const refused = await call(`/api/clients/${site.client}/report.pdf`, { cookie: await login() });
    expect(await limited(refused)).toEqual(LIMITED);
    // A handover pack has the same PDF rendered into it.
    const pack = await call(`/api/properties/${site.property}/handover.zip`, {
      cookie: await login(),
    });
    expect(pack.status).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    expect(await limited(pack)).toEqual(LIMITED);
    // So does an audit snapshot.
    const snapshot = await call(`/api/properties/${site.property}/snapshots`, {
      method: 'POST',
      cookie: await login(),
      json: { label: 'One too many', purpose: 'audit', notes: '' },
    });
    expect(await limited(snapshot)).toEqual(LIMITED);
    // The HTML report is not a render and is not limited.
    const page = await call(`/api/clients/${site.client}/report`, { cookie: await login() });
    expect(page.status).toBe(HTTP_STATUS.OK);
  });

  it('refuses a photo upload past the hourly limit', async () => {
    await spend('photo_upload', PHOTO_UPLOADS_PER_HOUR);
    const refused = await call(`/api/rooms/${site.room}/photos`, {
      method: 'POST',
      cookie: await login(),
      body: photoForm(jpegHeader(320, 240), jpegHeader(80, 80), ''),
    });
    expect(await limited(refused)).toEqual(LIMITED);
    const key = crypto.randomUUID();
    const request = {
      method: 'POST',
      cookie: await login(),
      headers: { [IDEMPOTENCY_KEY_HEADER]: key },
      body: photoForm(jpegHeader(320, 240), jpegHeader(80, 80), 'Quota retry'),
    };
    const keyed = await call(`/api/rooms/${site.room}/photos`, request);
    expect(keyed.status).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    const claims = await env.DB.prepare('SELECT COUNT(*) AS n FROM idempotency_keys WHERE key = ?1')
      .bind(key)
      .first();
    expect(claims).toEqual({ n: 0 });
    await env.DB.prepare("DELETE FROM login_attempts WHERE kind = 'photo_upload' AND subject = ?1")
      .bind(userId)
      .run();
    const allowed = await call(`/api/rooms/${site.room}/photos`, request);
    expect(allowed.status).toBe(HTTP_STATUS.CREATED);
    const replay = await call(`/api/rooms/${site.room}/photos`, request);
    expect(replay.headers.get('Idempotent-Replay')).toBe('true');
    expect(await replay.text()).toBe(await allowed.text());
  });

  it('refuses a key rotation past the hourly limit', async () => {
    await spend('key_rotation', KEY_ROTATIONS_PER_HOUR);
    const refused = await call('/api/credentials/rotate', {
      method: 'POST',
      cookie: await login(),
    });
    expect(await limited(refused)).toEqual(LIMITED);
  });
});

describe('multipart bodies', () => {
  it('are refused by their declared size before being read', async () => {
    const app = new Hono<AppEnv>();
    app.onError(handleError);
    app.post('/upload', async (c) => {
      const form = await parseFormBody(c);
      return c.json({ fields: [...form.keys()] });
    });
    const form = new FormData();
    form.set('caption', 'small');
    const fine = await app.request('/upload', { method: 'POST', body: form }, env);
    expect(fine.status).toBe(HTTP_STATUS.OK);
    const huge = await app.request(
      '/upload',
      {
        method: 'POST',
        body: form,
        headers: { 'Content-Length': String(FORM_BODY_MAX_BYTES + 1) },
      },
      env,
    );
    expect(huge.status).toBe(HTTP_STATUS.PAYLOAD_TOO_LARGE);
    // The actual byte ceiling still applies when the sender lies or omits a length.
    for (const declared of [null, '1']) {
      const oversized = new FormData();
      oversized.set('caption', 'x'.repeat(FORM_BODY_MAX_BYTES));
      const headers = new Headers();
      if (declared !== null) headers.set('Content-Length', declared);
      const response = await app.request(
        '/upload',
        { method: 'POST', body: oversized, headers },
        env,
      );
      expect(response.status).toBe(HTTP_STATUS.PAYLOAD_TOO_LARGE);
      expect(await response.json()).toMatchObject({ error: API_ERROR.PAYLOAD_TOO_LARGE });
    }
    const text = await app.request(
      '/upload',
      { method: 'POST', body: 'not a form', headers: { 'Content-Type': 'text/plain' } },
      env,
    );
    expect(text.status).toBe(HTTP_STATUS.BAD_REQUEST);
  });
});

describe('the map picture', () => {
  it('says maps are not configured without a Mapbox token', async () => {
    const response = await call(`/api/properties/${site.property}/map`, { cookie: await login() });
    expect(response.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
    expect(await response.json()).toMatchObject({ error: API_ERROR.ADDRESS_LOOKUP_UNAVAILABLE });
  });
});
