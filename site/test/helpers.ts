// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env, exports } from 'cloudflare:workers';
import { TEST_SITE_HOST } from './fake-turnstile.ts';

// Requests to the site Worker under test, as the page's own script sends
// them: same origin, JSON, from one address unless a test names another.

export const SITE_URL = `https://${TEST_SITE_HOST}`;

interface PostOptions {
  readonly origin?: string | null;
  readonly ip?: string;
  readonly contentType?: string;
  readonly fetchSite?: string;
  readonly raw?: string;
}

/** POST `body` as JSON to `path` on the site Worker. */
export async function post(
  path: string,
  body: unknown,
  options: PostOptions = {},
): Promise<Response> {
  const headers = new Headers({ 'Content-Type': options.contentType ?? 'application/json' });
  const origin = options.origin === undefined ? SITE_URL : options.origin;
  if (origin !== null) {
    headers.set('Origin', origin);
  }
  if (options.fetchSite !== undefined) {
    headers.set('Sec-Fetch-Site', options.fetchSite);
  }
  headers.set('CF-Connecting-IP', options.ip ?? '203.0.113.7');
  return await exports.default.fetch(
    new Request(`${SITE_URL}${path}`, {
      method: 'POST',
      headers,
      body: options.raw ?? JSON.stringify(body),
    }),
  );
}

/** GET `url` from the site Worker. */
export async function get(url: string, init: RequestInit = {}): Promise<Response> {
  return await exports.default.fetch(new Request(url, init));
}

/** Rows of one site table, for asserting what was (and was not) stored. */
export async function rows<T>(sql: string, ...values: unknown[]): Promise<T[]> {
  const result = await env.SITE_DB.prepare(sql)
    .bind(...values)
    .all<T>();
  return result.results;
}

/** A distinct address per test, so the per-address limit never leaks between tests. */
let counter = 0;
export function freshIp(): string {
  counter += 1;
  return `198.51.100.${String(counter)}`;
}
