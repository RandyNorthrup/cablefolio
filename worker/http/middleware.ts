// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  API_ERROR,
  API_TOKEN_TOUCH_INTERVAL_SECONDS,
  HTTP_STATUS,
  MCP_ENDPOINT,
  MILLISECONDS_PER_SECOND,
  SESSION_COOKIE_NAME,
  SESSION_TOUCH_INTERVAL_SECONDS,
} from '../../shared/constants.ts';
import { resolveLocale } from '../../shared/i18n/core.ts';
import {
  bearerRefused,
  displayPrefix,
  hashApiToken,
  INVALID_TOKEN_CHALLENGE,
  looksLikeApiToken,
  readBearer,
  readScopeAllows,
  SAFE_METHODS,
} from '../auth/api-token.ts';
import { verifySessionToken } from '../auth/session.ts';
import { readCookie } from '../auth/signed-token.ts';
import {
  type ApiTokenRecord,
  findApiTokenByHash,
  isApiTokenLive,
  touchApiToken,
} from '../db/api-tokens.ts';
import { checkTokenAllowed, recordAttempt } from '../db/login-attempts.ts';
import { getMembership } from '../db/memberships.ts';
import { getSession, isSessionLive, type SessionRecord, touchSession } from '../db/sessions.ts';
import { nowSeconds } from '../db/time.ts';
import { type AccountRecord, asMember, getAccount, type UserRecord } from '../db/users.ts';
import { loadConfig } from '../env.ts';
import { auditAs } from '../routes/audit.ts';
import { AppError, invalid } from './errors.ts';
import { requestOrigin } from './origin.ts';
import type { AppEnv } from '../app-env.ts';
import type { SessionPayload } from '../auth/session.ts';
import type { Context, MiddlewareHandler } from 'hono';

const PASSWORD_CHANGE_PATH = '/api/users/me/password';
const SAME_SITE_VALUES = new Set(['same-origin', 'none']);
/** What the audit log shows of a refused token: its first characters, then this. */
const PREFIX_ELLIPSIS = '…';

/** Validates the environment once per isolate and exposes it as `config`. */
export const withConfig: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.set('config', loadConfig(c.env));
  await next();
};

export function isSecureRequest(url: string): boolean {
  return new URL(url).protocol === 'https:';
}

/**
 * Whether a request was sent by a page of this site: the browser's Fetch
 * Metadata says so (`Sec-Fetch-Site` same-origin, or `none` for one the person
 * started themselves), or the `Origin` header names this origin. Browsers set
 * both and a page cannot forge either, so another site's page can never pass.
 */
export function isSameOriginRequest(c: Context<AppEnv>): boolean {
  const fetchSite = c.req.header('Sec-Fetch-Site');
  const origin = c.req.header('Origin');
  return (
    (fetchSite !== undefined && SAME_SITE_VALUES.has(fetchSite)) ||
    (origin !== undefined && origin === new URL(c.req.url).origin)
  );
}

/**
 * Rejects state-changing requests that did not originate from this site.
 * Browsers send `Sec-Fetch-Site` on every request and `Origin` on every
 * non-GET request; a same-origin fetch satisfies either check. Combined
 * with the SameSite=Strict cookie this closes cross-site request forgery.
 * A request signed in with a bearer token skips the check: no cookie is
 * involved, so there is nothing a third-party page could forge. One that
 * carries both a session cookie and a bearer is ambiguous and refused
 * outright, so a script can never ride a browser's cookie past the check.
 * The MCP endpoint opens to a bearer alone (worker/routes/mcp.ts): a request
 * to it with neither a bearer nor the cookie carries nothing a page could
 * ride, so it goes on to the route's 401 and Bearer challenge, which is what
 * an AI client set up without its token must see. AI clients send no Origin.
 */
export const csrfProtection: MiddlewareHandler<AppEnv> = async (c, next) => {
  const hasCookie = readCookie(c.req.header('Cookie') ?? null, SESSION_COOKIE_NAME) !== undefined;
  if (readBearer(c.req.header('Authorization')) !== null) {
    if (hasCookie) {
      throw new AppError(
        HTTP_STATUS.BAD_REQUEST,
        API_ERROR.AMBIGUOUS_CREDENTIALS,
        'Send either the session cookie or a bearer token, not both',
      );
    }
    await next();
    return;
  }
  if (SAFE_METHODS.has(c.req.method) || (c.req.path === MCP_ENDPOINT.path && !hasCookie)) {
    await next();
    return;
  }
  if (!isSameOriginRequest(c)) {
    throw new AppError(
      HTTP_STATUS.FORBIDDEN,
      API_ERROR.CSRF,
      'Request must originate from this site',
    );
  }
  await next();
};

export interface LiveSession {
  readonly payload: SessionPayload;
  readonly session: SessionRecord;
  /** The account as a member of the session's organization. */
  readonly user: UserRecord;
}

/**
 * The signed-in account behind a Cookie header, or null: the token must verify,
 * the session row it names must exist and be within its absolute and idle
 * limits, the account must still exist, the token's epoch must match the
 * account's (a password change bumps it, signing everything out), and the
 * account must still belong to the session's organization (a member taken out
 * of it is signed out of it on the next request). The account comes back with
 * that membership's role and client scope. A live session's last-seen time is
 * written back at most every SESSION_TOUCH_INTERVAL_SECONDS, so a busy session
 * costs one write per interval rather than one per request.
 */
export async function resolveSession(
  db: D1Database,
  secret: Uint8Array,
  cookieHeader: string | null,
  now: number,
): Promise<LiveSession | null> {
  const token = readCookie(cookieHeader, SESSION_COOKIE_NAME);
  const payload = token === undefined ? null : await verifySessionToken(secret, token, now);
  if (payload === null) {
    return null;
  }
  const session = await getSession(db, payload.sid);
  if (session?.userId !== payload.sub || !isSessionLive(session, now)) {
    return null;
  }
  const account = await getAccount(db, payload.sub);
  if (account?.sessionEpoch !== payload.epoch) {
    return null;
  }
  const membership = await getMembership(db, session.organizationId, account.id);
  if (membership === null) {
    return null;
  }
  const lastSeenSeconds = Date.parse(session.lastSeenAt) / MILLISECONDS_PER_SECOND;
  if (now - lastSeenSeconds >= SESSION_TOUCH_INTERVAL_SECONDS) {
    await touchSession(db, session.id, now);
  }
  return { payload, session, user: asMember(account, membership) };
}

/**
 * Refuse a request whose path carries a percent-escape, before any guard
 * reads the path. The guards below match the path against route patterns
 * while Hono routes on the decoded path, so `/api/%63lients/<id>` once
 * matched no guard's pattern yet reached the clients handler: a scoped
 * account crossed its client, an archived property took writes, and a
 * bearer token reached a reveal route. No route of this API takes text that
 * needs escaping in its path — ids are UUIDs and share secrets base64url —
 * so a `%` is never a legitimate request, and refusing it outright closes
 * the gap for every guard at once, whatever the edge's URL normalization.
 * The guards also read `c.req.path`, the router's own path, so they and the
 * router can never disagree again.
 */
export const refuseEncodedPaths: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (new URL(c.req.url).pathname.includes('%')) {
    throw invalid('This address is not accepted: write the path without percent-escapes.');
  }
  await next();
};

/**
 * The routes a bearer token never opens, or never writes to
 * (worker/auth/api-token.ts lists them): answered 403 before anything else looks at the token, so a token
 * cannot sign in, mint tokens, or reach a secret whatever its scope.
 */
export const refuseBearerOnReservedRoutes: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (
    readBearer(c.req.header('Authorization')) !== null &&
    bearerRefused(c.req.method, c.req.path)
  ) {
    throw new AppError(
      HTTP_STATUS.FORBIDDEN,
      API_ERROR.TOKEN_NOT_ALLOWED,
      'This route is not available to API tokens',
    );
  }
  await next();
};

/** Why a bearer was refused: what the reply says, and the word the audit row starts with. */
const REFUSALS = {
  unknown: { message: 'This token is not recognized', detail: 'not recognized' },
  revoked: { message: 'This token was revoked', detail: 'revoked' },
  expired: { message: 'This token has expired', detail: 'expired' },
  orphaned: { message: 'This token belongs to no account', detail: 'no account' },
  removed: {
    message: 'This token’s account no longer belongs to its organization',
    detail: 'not a member',
  },
} as const;

/** How the audit log names a token: its name and first characters, never more of the secret. */
function describeToken(token: ApiTokenRecord): string {
  return `${token.name} (${token.prefix}${PREFIX_ELLIPSIS})`;
}

/** The account is refused, the failure counted against the source, and the token's prefix audited. */
async function rejectToken(
  c: Context<AppEnv>,
  bearer: string,
  token: ApiTokenRecord | null,
  refusal: (typeof REFUSALS)[keyof typeof REFUSALS],
  now: number,
): Promise<never> {
  const ours = looksLikeApiToken(bearer);
  const prefix = ours ? `${displayPrefix(bearer)}${PREFIX_ELLIPSIS}` : '';
  await recordAttempt(
    c.env.DB,
    { kind: 'token', ip: requestOrigin(c).ip, subject: prefix, success: false },
    now,
  );
  const user = token === null ? null : await getAccount(c.env.DB, token.userId);
  const named = token === null ? prefix : describeToken(token);
  await auditAs(
    c,
    { id: user?.id ?? null, username: user?.username ?? prefix },
    'token_rejected',
    { detail: ours ? `${refusal.detail}: ${named}` : `not a ${c.env.APP_NAME} token` },
    token?.organizationId ?? null,
  );
  throw new AppError(HTTP_STATUS.UNAUTHORIZED, API_ERROR.TOKEN_INVALID, refusal.message, {
    'WWW-Authenticate': INVALID_TOKEN_CHALLENGE,
  });
}

/**
 * The live token behind a bearer, or a refusal: 429 once the source has
 * presented too many bad tokens, else 401 for one that is unknown,
 * revoked, or expired. A live token's last-used time is written back at
 * most every API_TOKEN_TOUCH_INTERVAL_SECONDS, like a session's.
 */
async function resolveToken(
  c: Context<AppEnv>,
  bearer: string,
  now: number,
): Promise<ApiTokenRecord> {
  const decision = await checkTokenAllowed(c.env.DB, requestOrigin(c).ip, now);
  if (!decision.allowed) {
    throw new AppError(
      HTTP_STATUS.TOO_MANY_REQUESTS,
      API_ERROR.RATE_LIMITED,
      'Too many refused tokens from this address; try again later',
      { 'Retry-After': String(decision.retryAfterSeconds) },
    );
  }
  const token = looksLikeApiToken(bearer)
    ? await findApiTokenByHash(c.env.DB, await hashApiToken(bearer))
    : null;
  if (token === null) {
    return await rejectToken(c, bearer, null, REFUSALS.unknown, now);
  }
  if (token.revokedAt !== null) {
    return await rejectToken(c, bearer, token, REFUSALS.revoked, now);
  }
  if (!isApiTokenLive(token, now)) {
    return await rejectToken(c, bearer, token, REFUSALS.expired, now);
  }
  const lastUsed =
    token.lastUsedAt === null ? 0 : Date.parse(token.lastUsedAt) / MILLISECONDS_PER_SECOND;
  if (now - lastUsed >= API_TOKEN_TOUCH_INTERVAL_SECONDS) {
    await touchApiToken(c.env.DB, token.id, now);
  }
  return token;
}

/** What an account that must still pick its own password may do: only that. */
function allowedBeforePasswordChange(method: string, path: string): boolean {
  return method === 'POST' && path === PASSWORD_CHANGE_PATH;
}

/**
 * 403 for an account whose password was set by someone else, until it
 * picks its own in the app. A token gets the same answer for everything:
 * the one route the rule leaves open never takes a token.
 */
function assertPasswordChosen(c: Context<AppEnv>, user: AccountRecord): void {
  if (user.mustChangePassword && !allowedBeforePasswordChange(c.req.method, c.req.path)) {
    throw new AppError(
      HTTP_STATUS.FORBIDDEN,
      API_ERROR.PASSWORD_CHANGE_REQUIRED,
      'Set your own password to continue',
    );
  }
}

/**
 * Requires a signed-in account and exposes it to the route: a live session
 * behind the cookie, or a live API token behind a bearer header. A read
 * token opens only the safe methods and the MCP endpoint, whose tools only
 * read (403 `token_scope` otherwise). A
 * bearer request never receives a cookie, whatever a route sets. An
 * account whose password was set by someone else is held at the password
 * change until it picks its own.
 *
 * Either way the request acts in one organization — the session's, or the one
 * the token was made in — as the account's member there: `user` carries that
 * membership's role and client scope and `organizationId` the organization, and
 * nothing below reads a role or a scope from anywhere else.
 *
 */
export const requireSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  const now = nowSeconds();
  const config = c.get('config');
  const bearer = readBearer(c.req.header('Authorization'));
  if (bearer !== null) {
    const token = await resolveToken(c, bearer, now);
    const account = await getAccount(c.env.DB, token.userId);
    if (account === null) {
      return await rejectToken(c, bearer, token, REFUSALS.orphaned, now);
    }
    const membership = await getMembership(c.env.DB, token.organizationId, account.id);
    if (membership === null) {
      return await rejectToken(c, bearer, token, REFUSALS.removed, now);
    }
    const user = asMember(account, membership);
    c.set('organizationId', token.organizationId);
    if (token.scope === 'read' && !readScopeAllows(c.req.method, c.req.path)) {
      await auditAs(
        c,
        { id: user.id, username: user.username },
        'token_rejected',
        { detail: `read-only, ${c.req.method} refused: ${describeToken(token)}` },
        token.organizationId,
      );
      throw new AppError(
        HTTP_STATUS.FORBIDDEN,
        API_ERROR.TOKEN_SCOPE,
        'This token is read-only; a write needs a token with the write scope',
      );
    }
    c.set('user', user);
    c.set('actorId', user.id);
    c.set('apiToken', token);
    c.set(
      'locale',
      resolveLocale({
        userLocale: user.locale ?? null,
        acceptLanguage: c.req.header('Accept-Language') ?? null,
      }),
    );
    assertPasswordChosen(c, user);
    await next();
    c.res.headers.delete('Set-Cookie');
    return;
  }
  const live = await resolveSession(
    c.env.DB,
    config.sessionSecret,
    c.req.header('Cookie') ?? null,
    now,
  );
  if (live === null) {
    throw new AppError(HTTP_STATUS.UNAUTHORIZED, API_ERROR.UNAUTHENTICATED, 'Sign in required');
  }
  c.set('session', live.payload);
  c.set('organizationId', live.session.organizationId);
  c.set('user', live.user);
  c.set('actorId', live.user.id);
  c.set('apiToken', null);
  c.set(
    'locale',
    resolveLocale({
      userLocale: live.user.locale ?? null,
      acceptLanguage: c.req.header('Accept-Language') ?? null,
    }),
  );
  assertPasswordChosen(c, live.user);
  await next();
};
