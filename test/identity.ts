// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { MFA_COOKIE_NAME, OIDC_COOKIE_NAME, SESSION_COOKIE_NAME } from '../shared/constants.ts';
import { base64UrlEncode } from '../worker/crypto/base64url.ts';
import { app } from '../worker/index.ts';
import { type CodeInstruction, TEST_OIDC_CLIENTS, TEST_ORIGIN } from './fixtures.ts';
import type { OidcProvider } from '../shared/schemas/identity.ts';

// The Worker as the identity tests need it: the same app as test/helpers.ts
// `call` drives, in an env of its own with sign-up on, the Google and Microsoft
// registrations the OIDC test double knows (test/oidc/fake-provider.ts), and
// mail on with a recorder standing in for the EMAIL binding, so a test reads
// every mail the Worker sent. The main suite's env keeps all three off.

/** One mail the Worker handed to the binding. */
export interface SentMail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

export interface IdentityWorker {
  /** Send a request, same-origin unless the headers say otherwise. */
  readonly call: (path: string, init?: IdentityInit) => Promise<Response>;
  /** Every mail sent so far, oldest first. */
  readonly mails: SentMail[];
  /** The env it runs in, for the runs no request starts (worker/index.ts `scheduledFor`). */
  readonly env: Env;
}

export interface IdentityInit {
  readonly method?: string;
  readonly json?: unknown;
  /** Cookies by name, written into one Cookie header. */
  readonly cookies?: Readonly<Record<string, string>>;
  readonly headers?: Readonly<Record<string, string>>;
}

/** The Worker with sign-up, both providers, and mail on, beside `overrides`. */
export function identityWorker(overrides: Readonly<Record<string, unknown>> = {}): IdentityWorker {
  const mails: SentMail[] = [];
  const recorder: SendEmail = {
    send: async (message: EmailMessage | EmailMessageBuilder) => {
      mails.push(message as SentMail);
      return await Promise.resolve({ messageId: `m-${String(mails.length)}` });
    },
  };
  const identityEnv = {
    ...env,
    MAIL_FROM: 'Project Map <no-reply@example.test>',
    EMAIL: recorder,
    SELF_SIGNUP: 'on',
    OIDC_GOOGLE_CLIENT_ID: TEST_OIDC_CLIENTS.google.clientId,
    OIDC_GOOGLE_CLIENT_SECRET: TEST_OIDC_CLIENTS.google.clientSecret,
    OIDC_MICROSOFT_CLIENT_ID: TEST_OIDC_CLIENTS.microsoft.clientId,
    OIDC_MICROSOFT_CLIENT_SECRET: TEST_OIDC_CLIENTS.microsoft.clientSecret,
    ...overrides,
  };
  const call = async (path: string, init: IdentityInit = {}): Promise<Response> => {
    const headers = new Headers(init.headers);
    if (init.json !== undefined) {
      headers.set('Content-Type', 'application/json');
    }
    const cookies = Object.entries(init.cookies ?? {}).filter(([, value]) => value !== '');
    if (cookies.length > 0) {
      headers.set('Cookie', cookies.map(([name, value]) => `${name}=${value}`).join('; '));
    }
    if (init.method !== undefined && init.method !== 'GET' && !headers.has('Origin')) {
      headers.set('Origin', TEST_ORIGIN);
    }
    const context = createExecutionContext();
    const response = await app.fetch(
      new Request(`${TEST_ORIGIN}${path}`, {
        method: init.method ?? 'GET',
        headers,
        ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
      }),
      identityEnv,
      context,
    );
    await waitOnExecutionContext(context);
    return response;
  };
  // `wrangler types` writes each var as the one value wrangler.jsonc gives it.
  return { call, mails, env: identityEnv as unknown as Env };
}

/** An address no account has yet. */
export function freshAddress(name: string): string {
  return `${name}-${crypto.randomUUID().slice(0, 8)}@example.test`;
}

/**
 * Where each identity test starts: every request comes from one address, so
 * its sign-in and link attempts are cleared, and no mail has been sent.
 */
export async function freshStart(worker: IdentityWorker): Promise<void> {
  await env.DB.prepare('DELETE FROM login_attempts').run();
  worker.mails.length = 0;
}

/** The status a request is answered with. */
export async function statusOf(response: Promise<Response>): Promise<number> {
  const answered = await response;
  return answered.status;
}

/** The JSON a request is answered with. */
export async function jsonOf<T>(response: Promise<Response>): Promise<T> {
  const answered = await response;
  return await answered.json<T>();
}

/** A cookie's value from a reply's Set-Cookie headers; '' when it was cleared, undefined when not set. */
export function cookieFrom(response: Response, name: string): string | undefined {
  for (const header of response.headers.getSetCookie()) {
    const [pair = ''] = header.split(';', 1);
    const separator = pair.indexOf('=');
    if (pair.slice(0, separator) === name) {
      return pair.slice(separator + 1);
    }
  }
  return undefined;
}

/** The link in a mail's text: the line that starts with this site. */
export function linkIn(mail: SentMail | undefined): string {
  const line = mail?.text.split('\n').find((text) => text.startsWith(TEST_ORIGIN));
  if (line === undefined) {
    throw new Error(`no link in the mail: ${mail?.text ?? 'no mail'}`);
  }
  return line;
}

/** The token a link carries. */
export function tokenIn(link: string): string {
  return new URL(link).searchParams.get('token') ?? '';
}

/** A provider sign-in started: the authorization URL's state and nonce, and the pm_oidc cookie. */
export interface StartedSignIn {
  readonly provider: OidcProvider;
  readonly state: string;
  readonly nonce: string;
  readonly challenge: string;
  readonly flowCookie: string;
}

/**
 * Press "Continue with …" (or Link on Security, with the session cookie); from
 * the sign-up page, with the plan it chose.
 */
export async function startSignIn(
  worker: IdentityWorker,
  provider: OidcProvider,
  intent: 'signin' | 'link' = 'signin',
  sessionCookie = '',
  plan?: 'trial' | 'free',
): Promise<StartedSignIn> {
  const response = await worker.call(`/api/auth/oidc/${provider}/start`, {
    method: 'POST',
    json: { intent, ...(plan === undefined ? {} : { plan }) },
    cookies: { [SESSION_COOKIE_NAME]: sessionCookie },
  });
  const { url } = await response.json<{ url: string }>();
  const query = new URL(url).searchParams;
  return {
    provider,
    state: query.get('state') ?? '',
    nonce: query.get('nonce') ?? '',
    challenge: query.get('code_challenge') ?? '',
    flowCookie: cookieFrom(response, OIDC_COOKIE_NAME) ?? '',
  };
}

/** The code a test hands the callback: what the double's token endpoint is to sign. */
export function codeFor(instruction: CodeInstruction): string {
  return base64UrlEncode(new TextEncoder().encode(JSON.stringify(instruction)));
}

/** What the callback did: where its page moves on to, and the cookies it set. */
export interface CallbackResult {
  readonly status: number;
  readonly onward: string;
  readonly session: string | undefined;
  readonly challenge: string | undefined;
  readonly flowCleared: boolean;
}

const REFRESH = /http-equiv="refresh" content="0;url=(?<target>[^"]+)"/u;

/** The provider sends the browser back: a cross-site navigation, carrying the Lax cookie only. */
export async function callback(
  worker: IdentityWorker,
  provider: OidcProvider,
  query: Readonly<Record<string, string>>,
  flowCookie: string,
): Promise<CallbackResult> {
  const response = await worker.call(
    `/api/auth/oidc/${provider}/callback?${new URLSearchParams(query).toString()}`,
    {
      cookies: { [OIDC_COOKIE_NAME]: flowCookie },
      headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' },
    },
  );
  const page = await response.text();
  const target = REFRESH.exec(page)?.groups?.['target'] ?? '';
  return {
    status: response.status,
    onward: target.replaceAll('&amp;', '&'),
    session: cookieFrom(response, SESSION_COOKIE_NAME),
    challenge: cookieFrom(response, MFA_COOKIE_NAME),
    flowCleared: cookieFrom(response, OIDC_COOKIE_NAME) === '',
  };
}
