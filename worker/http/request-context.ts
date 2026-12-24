// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  GUEST_PASS_PATH_PREFIX,
  SECRET_LINK_PATH_PREFIX,
  SHARE_PATH_PREFIX,
  SHARE_PREFIX_LENGTH,
  TAG_PATH_PREFIX,
  UNSUBSCRIBE_PATH_PREFIX,
} from '../../shared/constants.ts';
import { resolveLocale } from '../../shared/i18n/core.ts';
import { logEvent } from '../log.ts';
import type { AppEnv } from '../app-env.ts';
import type { MiddlewareHandler } from 'hono';

export const REQUEST_ID_HEADER = 'X-Request-Id';

/**
 * The words the paths of the anonymous links are made of: each kind's own
 * (`once`, `guest`, `unsubscribe`), and what can follow a secret (a share's
 * photos, a guest's contributions). Anything else is taken for a secret, so a
 * new kind of link missing here has its word cut short, not its secret logged.
 */
const LINK_WORDS: ReadonlySet<string> = new Set([
  ...[SECRET_LINK_PATH_PREFIX, GUEST_PASS_PATH_PREFIX, UNSUBSCRIBE_PATH_PREFIX].map((prefix) =>
    prefix.slice(SHARE_PATH_PREFIX.length + 1),
  ),
  'photos',
  'note',
  'photo',
  'drop',
  'file',
]);

/**
 * The path as the log line keeps it. The secret in a link under
 * SHARE_PATH_PREFIX (a share, a one-time link, a guest pass, an unsubscribe) is
 * the whole of its authority, so the log keeps only its first characters — what
 * the audit log and the manager's list name it by — and an operator reading the
 * logs cannot open the link from them. A printed tag's path is whole: it holds
 * a record's type and id, as the API's paths do, and opens nothing without
 * signing in (worker/routes/tags.ts).
 */
export function loggedPath(pathname: string): string {
  if (!pathname.startsWith(`${SHARE_PATH_PREFIX}/`) || pathname.startsWith(`${TAG_PATH_PREFIX}/`)) {
    return pathname;
  }
  const segments = pathname.slice(SHARE_PATH_PREFIX.length).split('/');
  const kept = segments.map((segment) =>
    segment === '' || LINK_WORDS.has(segment)
      ? segment
      : `${segment.slice(0, SHARE_PREFIX_LENGTH)}…`,
  );
  return `${SHARE_PATH_PREFIX}${kept.join('/')}`;
}

/**
 * Gives every API request an id, echoes it on the response, and writes
 * one structured line when the response is ready: method, path (never
 * the query string, and a link's secret cut short), status, elapsed time, Cloudflare's ray id, and the
 * signed-in account if there was one. The id also goes into error bodies
 * (worker/http/errors.ts), so a reference read off the screen finds the
 * exact log line.
 */
export const requestContext: MiddlewareHandler<AppEnv> = async (c, next) => {
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  c.set('requestId', requestId);
  c.set('locale', resolveLocale({ acceptLanguage: c.req.header('Accept-Language') ?? null }));
  await next();
  c.res.headers.set(REQUEST_ID_HEADER, requestId);
  logEvent({
    level: 'info',
    event: 'request',
    requestId,
    method: c.req.method,
    path: loggedPath(new URL(c.req.url).pathname),
    status: c.res.status,
    durationMs: Date.now() - startedAt,
    ray: c.req.header('CF-Ray') ?? null,
    userId: c.get('actorId') ?? null,
  });
};
