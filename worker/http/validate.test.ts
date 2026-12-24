// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import {
  API_ERROR,
  FORM_BODY_MAX_BYTES,
  HTTP_STATUS,
  JSON_BODY_MAX_BYTES,
} from '../../shared/constants.ts';
import { handleError } from './errors.ts';
import { parseCreateBody, parseFormBody, parseJsonBody } from './validate.ts';
import type { AppEnv } from '../app-env.ts';

const CHUNK_BYTES = 64 * 1024;
const EXCESS_CHUNKS = 8;
const app = new Hono<AppEnv>();
app.onError(handleError);
app.post('/json', async (c) => c.json(await parseJsonBody(c, z.object({ name: z.string() }))));
app.post('/create', async (c) => c.json(await parseCreateBody(c, z.object({ name: z.string() }))));
app.post('/form', async (c) => {
  const form = await parseFormBody(c);
  return c.json({ name: form.get('name') });
});

/** A demand-driven body whose unread tail must never be buffered. */
function oversizedBody(limit: number) {
  const totalChunks = Math.ceil(limit / CHUNK_BYTES) + EXCESS_CHUNKS;
  const observation = { reads: 0, cancelled: false, totalChunks };
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        observation.reads += 1;
        controller.enqueue(new Uint8Array(CHUNK_BYTES));
        if (observation.reads === totalChunks) controller.close();
      },
      cancel() {
        observation.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, observation };
}

describe('bounded request parsing', () => {
  it.each([
    { path: '/json', type: 'application/json', limit: JSON_BODY_MAX_BYTES },
    { path: '/form', type: 'multipart/form-data; boundary=test', limit: FORM_BODY_MAX_BYTES },
  ])(
    'cancels oversized $path streams before consuming their tails',
    async ({ path, type, limit }) => {
      for (const declared of [null, '1']) {
        const { stream, observation } = oversizedBody(limit);
        const headers = new Headers({ 'Content-Type': type });
        if (declared !== null) headers.set('Content-Length', declared);
        // Node requires duplex for streaming requests; it is a RequestInit extension.
        const init = { method: 'POST', headers, body: stream, duplex: 'half' };
        const response = await app.request(new Request(`http://localhost${path}`, init));
        expect(response.status).toBe(HTTP_STATUS.PAYLOAD_TOO_LARGE);
        expect(observation.cancelled).toBe(true);
        expect(observation.reads).toBe(Math.floor(limit / CHUNK_BYTES) + 1);
        expect(observation.reads).toBeLessThan(observation.totalChunks);
      }
    },
  );

  it('refuses an oversized declared body without pulling it', async () => {
    const { stream, observation } = oversizedBody(JSON_BODY_MAX_BYTES);
    const init = {
      method: 'POST',
      headers: { 'Content-Length': String(JSON_BODY_MAX_BYTES + 1) },
      body: stream,
      duplex: 'half',
    };
    const response = await app.request(new Request('http://localhost/json', init));
    expect(response.status).toBe(HTTP_STATUS.PAYLOAD_TOO_LARGE);
    expect(observation.reads).toBe(0);
  });

  it('parses bounded JSON and multipart bodies and preserves client-created IDs', async () => {
    const id = crypto.randomUUID();
    const json = await app.request('/create', {
      method: 'POST',
      body: JSON.stringify({ id, name: 'Closet' }),
    });
    expect(json.status).toBe(HTTP_STATUS.OK);
    expect(await json.json()).toEqual({ id, input: { name: 'Closet' } });
    const form = new FormData();
    form.set('name', 'Closet');
    const multipart = await app.request('/form', { method: 'POST', body: form });
    expect(multipart.status).toBe(HTTP_STATUS.OK);
    expect(await multipart.json()).toEqual({ name: 'Closet' });
  });

  it('accepts JSON exactly at the byte ceiling and rejects one more byte', async () => {
    const framingBytes = new TextEncoder().encode(JSON.stringify({ name: '' })).byteLength;
    const name = 'x'.repeat(JSON_BODY_MAX_BYTES - framingBytes);
    const fine = await app.request('/json', { method: 'POST', body: JSON.stringify({ name }) });
    expect(fine.status).toBe(HTTP_STATUS.OK);
    expect(await fine.json()).toEqual({ name });
    const huge = await app.request('/json', {
      method: 'POST',
      body: JSON.stringify({ name: `${name}x` }),
    });
    expect(huge.status).toBe(HTTP_STATUS.PAYLOAD_TOO_LARGE);
  });

  it.each(['/json', '/form'])('reports malformed %s input as a validation error', async (path) => {
    const response = await app.request(path, { method: 'POST', body: 'not a valid body' });
    expect(response.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await response.json()).toMatchObject({ error: API_ERROR.VALIDATION });
  });
});
