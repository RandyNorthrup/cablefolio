// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { HTTP_STATUS } from '../../shared/constants.ts';
import { notFound } from './errors.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

/**
 * Serve one object from the photos bucket: inline unless a disposition is
 * given, with the caller's cache policy and an ETag, honoring the
 * request's conditional headers (304 when the browser's copy is current).
 * A missing object is a 404 that names `what`.
 */
export async function serveObject(
  c: Context<AppEnv>,
  key: string,
  contentType: string,
  cacheControl: string,
  what: string,
  disposition = 'inline',
): Promise<Response> {
  const object = await c.env.PHOTOS.get(key, { onlyIf: c.req.raw.headers });
  if (object === null) {
    throw notFound(what);
  }
  const headers = new Headers({
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    'Content-Disposition': disposition,
    ETag: object.httpEtag,
  });
  if (!('body' in object)) {
    return new Response(null, { status: HTTP_STATUS.NOT_MODIFIED, headers });
  }
  headers.set('Content-Length', String(object.size));
  return new Response(object.body, { headers });
}
