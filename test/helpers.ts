// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env, exports } from 'cloudflare:workers';
import { expect } from 'vitest';
import {
  BEARER_SCHEME,
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
  ORGANIZATION_OBJECT_PREFIX,
  SESSION_COOKIE_NAME,
} from '../shared/constants.ts';
import { TEST_ORIGIN, TEST_PASSWORD, TEST_USERNAME } from './fixtures.ts';
import type { User } from '../shared/schemas/user.ts';

/** How a request signs in: the session cookie, an API token as a bearer, or neither. */
interface Credentials {
  readonly cookie?: string;
  readonly bearer?: string;
  /** False sends a non-GET without the same-origin `Origin`, as a script or an AI client does. */
  readonly origin?: false;
}

/** Send a request through the real Worker entry, same-origin by default. */
export async function call(
  path: string,
  init: RequestInit & Credentials & { json?: unknown } = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.json !== undefined) {
    headers.set('Content-Type', 'application/json');
  }
  if (init.cookie !== undefined) {
    headers.set('Cookie', `${SESSION_COOKIE_NAME}=${init.cookie}`);
  }
  if (init.bearer !== undefined) {
    headers.set('Authorization', `${BEARER_SCHEME} ${init.bearer}`);
  }
  if (
    init.origin !== false &&
    init.method !== undefined &&
    init.method !== 'GET' &&
    !headers.has('Origin')
  ) {
    headers.set('Origin', TEST_ORIGIN);
  }
  const { cookie: _cookie, bearer: _bearer, origin: _origin, json, body, ...rest } = init;
  const payload = json === undefined ? body : JSON.stringify(json);
  return await exports.default.fetch(
    new Request(`${TEST_ORIGIN}${path}`, {
      ...rest,
      headers,
      ...(payload === undefined ? {} : { body: payload }),
    }),
  );
}

/** The machine-readable `error` code of a refusal's JSON body. */
export async function errorCode(response: Response): Promise<string> {
  const body = await response.json<{ error: string }>();
  return body.error;
}

/** Extract the session token from a login response's Set-Cookie header. */
export function sessionTokenFrom(response: Response): string {
  const header = response.headers.get('Set-Cookie');
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]*)`, 'u').exec(header ?? '');
  if (match?.[1] === undefined || match[1] === '') {
    throw new Error(`no session cookie in response: ${String(header)}`);
  }
  return match[1];
}

export interface ApiInit {
  readonly method?: string;
  readonly json?: unknown;
  readonly body?: BodyInit;
  readonly headers?: HeadersInit;
}

export type ApiClient = <T>(path: string, init?: ApiInit, expected?: number) => Promise<T>;

/** Calls that sign in as `credentials`, assert the status, and parse the JSON reply. */
function clientWith(credentials: Credentials): ApiClient {
  return async <T>(path: string, init: ApiInit = {}, expected: number = HTTP_STATUS.OK) => {
    const response = await call(path, { ...init, ...credentials });
    const text = await response.text();
    expect(response.status, `${init.method ?? 'GET'} ${path} → ${text}`).toBe(expected);
    return (text === '' ? undefined : JSON.parse(text)) as T;
  };
}

/**
 * Where the default organization keeps its objects in the photos bucket
 * (`orgs/{id}/`): every object a test's uploads make, since the test accounts
 * belong to it.
 */
export const ORGANIZATION_FOLDER = `${ORGANIZATION_OBJECT_PREFIX}/${DEFAULT_ORGANIZATION_ID}/`;

/**
 * The keys under a prefix of the default organization's folder in the photos
 * bucket, sorted and written relative to that folder; what an upload or a
 * delete left there. A key outside the folder is never listed.
 */
export async function objectKeys(prefix: string): Promise<string[]> {
  const listed = await env.PHOTOS.list({ prefix: `${ORGANIZATION_FOLDER}${prefix}` });
  return listed.objects.map((object) => object.key.slice(ORGANIZATION_FOLDER.length)).toSorted();
}

/** Calls with a session cookie. */
export function apiClient(cookie: string): ApiClient {
  return clientWith({ cookie });
}

/** Calls with an API token as the bearer, the way a script would. */
export function tokenClient(secret: string): ApiClient {
  return clientWith({ bearer: secret });
}

/** Log in with the test credentials and return the session token. */
export async function login(): Promise<string> {
  const response = await call('/api/auth/login', {
    method: 'POST',
    json: { username: TEST_USERNAME, password: TEST_PASSWORD },
  });
  return sessionTokenFrom(response);
}

/** As a manager, add an account with a password it need not replace; returns the account. */
export async function addAccount(
  manager: ApiClient,
  username: string,
  password: string,
  role: 'admin' | 'user' = 'user',
): Promise<User> {
  const { user } = await manager<{ user: User }>(
    '/api/users',
    { method: 'POST', json: { username, email: '', role, password, mustChangePassword: false } },
    HTTP_STATUS.CREATED,
  );
  return user;
}

/** Sign in as an account by password and return its session token. */
export async function signInAs(username: string, password: string): Promise<string> {
  const response = await call('/api/auth/login', { method: 'POST', json: { username, password } });
  expect(response.status, `sign-in as ${username}`).toBe(HTTP_STATUS.NO_CONTENT);
  return sessionTokenFrom(response);
}

/**
 * The tables the migrations made, by name: D1's own bookkeeping (`d1_…`,
 * `_cf_…`) and SQLite's (`sqlite_…`) left out, since only ours matter.
 */
export async function schemaTables(): Promise<string[]> {
  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'd1_%' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  ).all<{ name: string }>();
  return results.map((row) => row.name).filter((name) => !name.startsWith('_cf_'));
}

/** A table's columns as the migrated schema has them. */
export async function tableColumns(table: string): Promise<string[]> {
  const { results } = await env.DB.prepare('SELECT name FROM pragma_table_info(?1)')
    .bind(table)
    .all<{ name: string }>();
  return results.map((row) => row.name);
}
