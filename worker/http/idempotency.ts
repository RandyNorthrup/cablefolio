// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  HTTP_STATUS,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENCY_RESPONSE_MAX_BYTES,
  IF_MATCH_HEADER,
} from '../../shared/constants.ts';
import { isOnlineOnlyRoute } from '../../shared/offline-policy.ts';
import { idSchema } from '../../shared/schemas/common.ts';
import { bytesToHex, sha256Hex } from '../crypto/hex.ts';
import {
  claimReply,
  findStoredReply,
  releaseUnexecutedClaim,
  storeReply,
} from '../db/idempotency.ts';
import { nowSeconds } from '../db/time.ts';
import { logEvent } from '../log.ts';
import { conflict, invalid } from './errors.ts';
import { parseFormBody, readRequestBytes } from './validate.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context, MiddlewareHandler } from 'hono';

// Replay protection for writes within the completed-reply retention window.
//
// A queued create carries the id the client generated, so replaying it finds
// its own row; a queued update carries `If-Match`, so replaying it is
// refused as stale. Neither helps a move, a reorder, a duplicate, a batch of
// runs, or an upload: each of those would simply happen twice. So a write may
// carry `Idempotency-Key: <uuid>`, and the first time it is seen the route
// is claimed atomically before the route runs. A matching completed reply
// replays; concurrent or uncertain outcomes refuse to execute again.
//
// Session and client-scope checks run first. Request bytes, preconditions,
// role, client scope, session epoch and bearer identity bind the stored
// response. An ambiguous failure leaves a pending claim. Only a quota that
// proves the handler never started can release its claim for a later retry.

/** What a header must be to be looked up: the same UUID shape ids have. */
const KEY_HEADER_SCHEMA = idSchema;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/** Replies worth keeping: a deterministic outcome. A failure the server owns is not one. */
const NOT_STORED = new Set<number>([HTTP_STATUS.TOO_MANY_REQUESTS]);

/** Whether this reply says something a repeat of the request would say again. */
function worthStoring(status: number): boolean {
  return status < HTTP_STATUS.INTERNAL_SERVER_ERROR && !NOT_STORED.has(status);
}

/** The stored reply as a Response; a 204 keeps its empty body. */
function replayed(status: number, body: string): Response {
  const headers = new Headers({ 'Idempotent-Replay': 'true' });
  if (body === '') {
    return new Response(null, { status, headers });
  }
  headers.set('Content-Type', 'application/json');
  return new Response(body, { status, headers });
}

/** Multipart framing is generated afresh on retry; its actual parts are identity. */
async function requestHash(c: Context<AppEnv>): Promise<string> {
  const type = (c.req.header('Content-Type') ?? '').split(';', 1)[0]?.trim().toLowerCase() ?? '';
  let body: unknown;
  if (type === 'multipart/form-data') {
    const parts: unknown[] = [];
    const form = await parseFormBody(c);
    for (const [name, value] of form.entries()) {
      parts.push(
        typeof value === 'string'
          ? [name, 'text', value]
          : [
              name,
              'file',
              value.name,
              value.type,
              value.size,
              bytesToHex(
                new Uint8Array(await crypto.subtle.digest('SHA-256', await value.arrayBuffer())),
              ),
            ],
      );
    }
    body = parts;
  } else {
    body = bytesToHex(
      new Uint8Array(await crypto.subtle.digest('SHA-256', await readRequestBytes(c, 'json'))),
    );
  }
  const url = new URL(c.req.url);
  return await sha256Hex(
    JSON.stringify([
      c.req.method,
      url.pathname,
      url.search,
      type,
      c.req.header(IF_MATCH_HEADER) ?? null,
      body,
    ]),
  );
}

/**
 * Answer a repeated write from its stored reply, and store the reply of a
 * write seen for the first time. A request without the header is untouched.
 */
export const idempotency: MiddlewareHandler<AppEnv> = async (c, next) => {
  const header = c.req.header(IDEMPOTENCY_KEY_HEADER);
  const path = new URL(c.req.url).pathname;
  if (header === undefined || SAFE_METHODS.has(c.req.method)) {
    await next();
    return;
  }
  // A malformed key is a 400 before anything is written: silently ignoring
  // it would leave the client believing a replay was protected when it was
  // not, which is exactly the mistake that doubles a device.
  const key = z.parse(KEY_HEADER_SCHEMA, header);
  if (isOnlineOnlyRoute(path)) {
    throw invalid('This route does not support idempotent replay');
  }
  const user = c.get('user');
  const now = nowSeconds();
  const token = c.get('apiToken');
  const request = {
    method: c.req.method,
    path,
    requestHash: await requestHash(c),
    authContext: JSON.stringify([
      user.role,
      user.clientScope,
      user.sessionEpoch,
      token === null ? null : [token.id, token.scope],
    ]),
  };
  const organizationId = c.get('organizationId');
  if (!(await claimReply(c.env.DB, organizationId, user.id, key, request, now))) {
    const stored = await findStoredReply(c.env.DB, organizationId, user.id, key, now);
    if (stored === null)
      throw conflict('The replay outcome is unavailable; refresh before deciding how to proceed');
    if (
      stored.method !== c.req.method ||
      stored.path !== path ||
      stored.requestHash !== request.requestHash
    ) {
      throw conflict('This idempotency key belongs to a different request');
    }
    if (stored.authContext !== request.authContext) {
      throw conflict(
        'Permissions changed since this request; refresh before deciding how to proceed',
      );
    }
    if (stored.state !== 'complete' || stored.status === null || stored.response === null) {
      throw conflict(
        'This request is pending or its outcome is uncertain; refresh before deciding how to proceed',
      );
    }
    c.res = replayed(stored.status, stored.response);
    return;
  }
  await next();
  const { status } = c.res;
  if (status === HTTP_STATUS.TOO_MANY_REQUESTS && c.get('replayAdmissionRefused') === true) {
    await releaseUnexecutedClaim(c.env.DB, user.id, key, request);
    return;
  }
  if (!worthStoring(status)) {
    return;
  }
  const body = await c.res.clone().text();
  if (new TextEncoder().encode(body).length > IDEMPOTENCY_RESPONSE_MAX_BYTES) {
    // The write happened and is answered as usual; only the replay copy is
    // unavailable. Its pending claim prevents a second execution on retry.
    logEvent({
      level: 'warn',
      event: 'idempotency',
      requestId: c.get('requestId'),
      message: 'reply too large to store for replay',
      detail: `${c.req.method} ${new URL(c.req.url).pathname}`,
    });
    return;
  }
  await storeReply(c.env.DB, user.id, key, request, { status, response: body }, now);
};
