// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { HTTP_STATUS, MILLISECONDS_PER_SECOND } from '../../shared/constants.ts';
import { describeError, logEvent } from '../../worker/log.ts';
import { SITE } from '../config.ts';
import {
  FORM_BODY_MAX_BYTES,
  HONEYPOT_FIELD,
  IMMUTABLE_CACHE,
  METHOD_NOT_ALLOWED,
  TURNSTILE_ACTION,
} from '../constants.ts';
import { themeBootHash } from '../theme-boot.ts';
import { API_HEADERS, COMMON_HEADERS, pageCsp, withHeaders } from './headers.ts';
import { apexRedirect, permanentSlashRedirect } from './hosts.ts';
import { contactMail, notifyOwner, waitlistMail } from './notify.ts';
import { fillPage } from './pages.ts';
import { type FormName, sourceKey, takeRateSlot } from './rate-limit.ts';
import { contactSchema, feedbackSchema, fieldIssues, waitlistSchema } from './schemas.ts';
import {
  addContactMessage,
  addFeedback,
  addToWaitlist,
  deleteExpired,
  markNotified,
  type StoredKind,
} from './store.ts';
import { verifyTurnstile } from './turnstile.ts';

// The public website's Worker, cablefolio.com (config in site/wrangler.jsonc).
// It runs first for every request:
//
//   www.cablefolio.com/…   301 to the same path on the apex
//   /api/waitlist          POST — join the early-access list
//   /api/contact           POST — a support or contact message
//   /api/feedback          POST — a help article's "Was this helpful?"
//   /api/…                 anything else: a JSON 404 or 405
//   everything else        the pre-rendered file from ./dist, with the
//                          security headers, and in a page the deployment's
//                          Turnstile key and analytics beacon (pages.ts)
//
// A form post must come from this origin (Origin and Sec-Fetch-Site), be
// JSON, fit in 16 KiB, and pass the per-address hourly limit before it is
// read. The two personal forms then pass a honeypot, their schema, and
// Turnstile, are stored in D1, and are mailed to the owner. Logs name the
// route, the status, and the time taken — never an address, a name, an IP
// address, or a message.

/** The Worker's secrets (site/wrangler.jsonc); each is optional and its absence is reported. */
export interface SiteSecrets {
  readonly TURNSTILE_SECRET?: string;
  readonly MAIL_FROM?: string;
  readonly NOTIFY_TO?: string;
}
export type SiteWorkerEnv = SiteEnv & SiteSecrets;

const ROUTES: Readonly<Record<string, FormName>> = {
  '/api/waitlist': 'waitlist',
  '/api/contact': 'contact',
  '/api/feedback': 'feedback',
};
const API_PREFIX = '/api/';
const ASSET_PREFIX = '/assets/';
const MARKDOWN_SUFFIX = '.md';
const INDEX_TWIN = '/index.md';
const HTML_TYPE = 'text/html';
const JSON_TYPE = 'application/json';
const MARKDOWN_TYPE = 'text/markdown; charset=utf-8';
const UNKNOWN_SENDER = 'unknown';

/** An answer the API means to give, with its JSON error code. */
class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: { readonly issues?: unknown; readonly headers?: Record<string, string> } = {},
  ) {
    super(message);
  }
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return Response.json(body, {
    status,
    headers: { 'Content-Type': `${JSON_TYPE}; charset=utf-8`, ...headers },
  });
}

/** Same origin only: the page's own fetch, never another site's form or script. */
function requireSameOrigin(request: Request, url: URL): void {
  const origin = request.headers.get('Origin');
  const site = request.headers.get('Sec-Fetch-Site');
  if (origin !== url.origin || (site !== null && site !== 'same-origin')) {
    throw new ApiError(
      HTTP_STATUS.FORBIDDEN,
      'forbidden_origin',
      'Requests must come from this site',
    );
  }
}

/** The body as JSON, read no further than the ceiling. */
async function readJson(request: Request): Promise<unknown> {
  const type = request.headers.get('Content-Type') ?? '';
  if (type.split(';', 1)[0]?.trim().toLowerCase() !== JSON_TYPE) {
    throw new ApiError(HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE, 'unsupported_media_type', 'Send JSON');
  }
  const tooLarge = new ApiError(
    HTTP_STATUS.PAYLOAD_TOO_LARGE,
    'payload_too_large',
    'That is too long to send',
  );
  if (Number(request.headers.get('Content-Length') ?? '0') > FORM_BODY_MAX_BYTES) {
    throw tooLarge;
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  if (request.body !== null) {
    const reader: ReadableStreamDefaultReader<unknown> = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!(value instanceof Uint8Array)) {
        throw new ApiError(
          HTTP_STATUS.BAD_REQUEST,
          'invalid_json',
          'The request body was not bytes',
        );
      }
      length += value.byteLength;
      if (length > FORM_BODY_MAX_BYTES) {
        await reader.cancel();
        throw tooLarge;
      }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return parsed;
  } catch {
    throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'invalid_json', 'The request was not valid JSON');
  }
}

/** The body parsed by `schema`, or a 400 that lists each field's problem. */
function parse<T>(schema: z.ZodMiniType<T>, body: unknown): T {
  const result = z.safeParse(schema, body);
  if (!result.success) {
    throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'validation', 'Check the highlighted fields', {
      issues: fieldIssues(result.error),
    });
  }
  return result.data;
}

/** A bot filled the field people never see: answer as if it worked, and keep nothing. */
function caughtByHoneypot(body: unknown): boolean {
  if (typeof body !== 'object' || body === null) {
    return false;
  }
  const value: unknown = Reflect.get(body, HONEYPOT_FIELD);
  return typeof value === 'string' && value.trim() !== '';
}

interface FormContext {
  readonly env: SiteWorkerEnv;
  readonly url: URL;
  readonly ip: string | null;
  readonly requestId: string;
}

async function requireTurnstile(
  context: FormContext,
  token: string,
  action: string,
): Promise<void> {
  const secret = context.env.TURNSTILE_SECRET ?? '';
  if (secret === '') {
    logEvent({
      level: 'error',
      event: 'config',
      requestId: context.requestId,
      name: 'ConfigError',
      message: 'TURNSTILE_SECRET is not set; the forms are unavailable',
    });
    throw new ApiError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      'forms_unavailable',
      `The form is not available right now. Email ${SITE.supportEmail} instead.`,
    );
  }
  const outcome = await verifyTurnstile({
    secret,
    token,
    ip: context.ip,
    action,
    hostname: context.url.hostname,
  });
  if (!outcome.ok) {
    logEvent({
      level: 'warn',
      event: 'security',
      requestId: context.requestId,
      message: 'turnstile refused',
      detail: outcome.reason,
    });
    throw new ApiError(
      HTTP_STATUS.FORBIDDEN,
      'turnstile_failed',
      'The spam check did not pass. Try it again.',
    );
  }
}

/** Mail the owner about a stored row; a missing setting or a refused send is logged, never thrown. */
async function notify(
  context: FormContext,
  kind: StoredKind,
  id: string,
  mail: (to: string) => Parameters<typeof notifyOwner>[1],
): Promise<void> {
  const from = context.env.MAIL_FROM ?? '';
  const to = context.env.NOTIFY_TO ?? '';
  if (from === '' || to === '') {
    logEvent({
      level: 'warn',
      event: 'mail',
      requestId: context.requestId,
      message: `${kind} row stored; not mailed because MAIL_FROM or NOTIFY_TO is not set`,
    });
    return;
  }
  try {
    await notifyOwner({ sender: context.env.EMAIL, from, to }, mail(to));
    await markNotified(context.env.SITE_DB, kind, id, new Date().toISOString());
  } catch (error) {
    logEvent({
      level: 'error',
      event: 'mail',
      requestId: context.requestId,
      ...describeError(error),
    });
  }
}

const CREATED = { ok: true } as const;

async function handleForm(form: FormName, body: unknown, context: FormContext): Promise<Response> {
  const now = new Date().toISOString();
  const db = context.env.SITE_DB;
  if (form === 'feedback') {
    await addFeedback(db, parse(feedbackSchema, body), now);
    return json(HTTP_STATUS.CREATED, CREATED);
  }
  if (caughtByHoneypot(body)) {
    logEvent({
      level: 'warn',
      event: 'security',
      requestId: context.requestId,
      message: `${form} honeypot filled`,
    });
    return json(HTTP_STATUS.CREATED, CREATED);
  }
  if (form === 'waitlist') {
    const input = parse(waitlistSchema, body);
    await requireTurnstile(context, input.turnstileToken, TURNSTILE_ACTION.waitlist);
    const { id, created } = await addToWaitlist(db, input, now);
    if (created) {
      await notify(context, 'waitlist', id, (to) => waitlistMail(to, input, id));
    }
    return json(HTTP_STATUS.CREATED, CREATED);
  }
  const input = parse(contactSchema, body);
  await requireTurnstile(context, input.turnstileToken, TURNSTILE_ACTION.contact);
  const id = await addContactMessage(db, input, now);
  await notify(context, 'contact_messages', id, (to) => contactMail(to, input, id));
  return json(HTTP_STATUS.CREATED, CREATED);
}

async function api(
  request: Request,
  env: SiteWorkerEnv,
  url: URL,
  requestId: string,
): Promise<Response> {
  const form = ROUTES[url.pathname];
  if (form === undefined) {
    throw new ApiError(HTTP_STATUS.NOT_FOUND, 'not_found', 'There is no such endpoint');
  }
  if (request.method !== 'POST') {
    throw new ApiError(METHOD_NOT_ALLOWED, 'method_not_allowed', 'Use POST', {
      headers: { Allow: 'POST' },
    });
  }
  requireSameOrigin(request, url);
  const ip = request.headers.get('CF-Connecting-IP');
  const decision = await takeRateSlot(
    env.SITE_DB,
    form,
    await sourceKey(ip ?? UNKNOWN_SENDER),
    Math.floor(Date.now() / MILLISECONDS_PER_SECOND),
  );
  if (!decision.allowed) {
    logEvent({ level: 'warn', event: 'security', requestId, message: `${form} rate limited` });
    throw new ApiError(
      HTTP_STATUS.TOO_MANY_REQUESTS,
      'rate_limited',
      'Too many tries from this network. Wait a while and try again.',
      { headers: { 'Retry-After': String(decision.retryAfterSeconds) } },
    );
  }
  return await handleForm(form, await readJson(request), { env, url, ip, requestId });
}

async function answerApi(request: Request, env: SiteWorkerEnv, url: URL): Promise<Response> {
  const started = Date.now();
  const requestId = crypto.randomUUID();
  let response: Response;
  try {
    response = await api(request, env, url, requestId);
  } catch (error) {
    if (error instanceof ApiError) {
      response = json(
        error.status,
        {
          error: error.code,
          message: error.message,
          requestId,
          ...(error.extra.issues === undefined ? {} : { issues: error.extra.issues }),
        },
        error.extra.headers,
      );
    } else {
      logEvent({ level: 'error', event: 'unhandled', requestId, ...describeError(error) });
      response = json(HTTP_STATUS.INTERNAL_SERVER_ERROR, {
        error: 'internal',
        message: 'Something went wrong on our side. Quote the request id if you write to us.',
        requestId,
      });
    }
  }
  logEvent({
    level: 'info',
    event: 'request',
    requestId,
    method: request.method,
    path: url.pathname,
    status: response.status,
    durationMs: Date.now() - started,
    ray: request.headers.get('CF-Ray'),
    userId: null,
  });
  return withHeaders(response, { ...COMMON_HEADERS, ...API_HEADERS, 'X-Request-Id': requestId });
}

/** The HTML page a markdown twin stands for: `/features/racks.md` → `/features/racks/`. */
export function twinOf(path: string): string {
  if (path === INDEX_TWIN) {
    return '/';
  }
  return `${path.slice(0, -MARKDOWN_SUFFIX.length)}/`;
}

let bootHash: Promise<string> | undefined;

async function answerFile(request: Request, env: SiteWorkerEnv, url: URL): Promise<Response> {
  const file = await env.ASSETS.fetch(request);
  const slash = permanentSlashRedirect(url, file);
  if (slash !== null) {
    return withHeaders(slash, COMMON_HEADERS);
  }
  const type = file.headers.get('Content-Type') ?? '';
  if (type.startsWith(HTML_TYPE)) {
    bootHash ??= themeBootHash();
    const turnstileSiteKey = env.TURNSTILE_SITE_KEY;
    const analyticsToken = env.CF_ANALYTICS_TOKEN;
    const page = fillPage(file, { turnstileSiteKey, analyticsToken });
    return withHeaders(page, {
      ...COMMON_HEADERS,
      'Content-Security-Policy': pageCsp({
        path: url.pathname,
        bootHash: await bootHash,
        turnstile: turnstileSiteKey !== '',
        analytics: analyticsToken !== '',
      }),
    });
  }
  const extra: Record<string, string> = {};
  if (url.pathname.startsWith(ASSET_PREFIX) && file.ok) {
    extra['Cache-Control'] = IMMUTABLE_CACHE;
  }
  if (url.pathname.endsWith(MARKDOWN_SUFFIX) && file.ok) {
    // A twin is the page in another format; search engines are told the
    // page is the one to index.
    extra['Content-Type'] = MARKDOWN_TYPE;
    extra['Link'] = `<${env.SITE_ORIGIN}${twinOf(url.pathname)}>; rel="canonical"`;
  }
  return withHeaders(file, {
    ...COMMON_HEADERS,
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    ...extra,
  });
}

// eslint-disable-next-line import-x/no-default-export -- the Workers runtime requires its handlers as the module's default export
export default {
  async fetch(request: Request, env: SiteWorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const redirect = await apexRedirect(url, async (lookup) => await env.ASSETS.fetch(lookup));
    if (redirect !== null) {
      return withHeaders(redirect, COMMON_HEADERS);
    }
    if (url.pathname === '/api' || url.pathname.startsWith(API_PREFIX)) {
      return await answerApi(request, env, url);
    }
    return await answerFile(request, env, url);
  },
  // Once a day (site/wrangler.jsonc `triggers`): what the forms stored is
  // deleted when the privacy policy says it is.
  async scheduled(controller: ScheduledController, env: SiteWorkerEnv): Promise<void> {
    const deleted = await deleteExpired(env.SITE_DB, new Date(controller.scheduledTime));
    logEvent({
      level: 'info',
      event: 'scheduled',
      message: 'deleted expired form records',
      detail: String(deleted),
    });
  },
} satisfies ExportedHandler<SiteWorkerEnv>;
