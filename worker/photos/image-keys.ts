// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { ORGANIZATION_OBJECT_PREFIX } from '../../shared/constants.ts';
import { newId } from '../db/ids.ts';
import { notFound } from '../http/errors.ts';
import type { PhotoContentType } from '../../shared/schemas/photo.ts';

// Where an image that belongs to a record rather than to a node lives in the
// photos bucket, and what type its key says it is. The report logo and a
// preset's product picture both work this way: a fresh key on every upload, so
// a new upload never overwrites the old bytes while a page is still loading
// them, and the extension in the key is the only place the type is recorded.

const EXTENSIONS: Readonly<Record<PhotoContentType, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/**
 * Where an organization's object `key` is kept: under `orgs/{organizationId}/`,
 * so one organization's objects can be listed, counted, exported, and purged by
 * prefix. Keys written before organizations stay as they are and stay valid —
 * every key is stored in its row, and serving reads the row (whose organization
 * the request guard has already checked), never the key.
 */
export function organizationKey(organizationId: string, key: string): string {
  return `${ORGANIZATION_OBJECT_PREFIX}/${organizationId}/${key}`;
}

/** A fresh key under the organization's `prefix` for an image of this type ("branding/logo", "presets/picture"). */
export function imageKey(
  organizationId: string,
  prefix: string,
  contentType: PhotoContentType,
): string {
  return organizationKey(organizationId, `${prefix}/${newId()}.${EXTENSIONS[contentType]}`);
}

/**
 * The type a key was written with. A key of another shape is not one of
 * ours, so it is refused as missing rather than guessed at; `what` names the
 * thing in that refusal.
 */
export function imageContentTypeOf(key: string, what: string): PhotoContentType {
  const extension = key.slice(key.lastIndexOf('.') + 1);
  const match = Object.entries(EXTENSIONS).find(([, value]) => value === extension);
  if (match === undefined) {
    throw notFound(what);
  }
  return match[0] as PhotoContentType;
}

/** The image as a data URI for a document that carries no fetches, or '' without one (or with its bytes gone). */
export async function imageDataUri(
  bucket: R2Bucket,
  key: string | null,
  what: string,
): Promise<string> {
  if (key === null) {
    return '';
  }
  const object = await bucket.get(key);
  if (object === null) {
    return '';
  }
  const bytes = new Uint8Array(await object.arrayBuffer());
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return `data:${imageContentTypeOf(key, what)};base64,${btoa(binary)}`;
}
