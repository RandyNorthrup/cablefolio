// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { AVATAR_MAX_BYTES } from '../../shared/constants.ts';
import { PHOTO_FORM_FIELDS } from '../../shared/schemas/photo.ts';
import { newId } from '../db/ids.ts';
import { asMember, getUser, setAvatar, toUser } from '../db/users.ts';
import { invalid, notFound } from '../http/errors.ts';
import { serveObject } from '../http/serve-object.ts';
import { parseFormBody } from '../http/validate.ts';
import { inspectImage } from '../photos/inspect.ts';
import { audit } from './audit.ts';
import type { PhotoContentType } from '../../shared/schemas/photo.ts';
import type { AppEnv } from '../app-env.ts';

// Profile pictures:
//   PUT    /api/users/me/avatar   upload (multipart `file`, an image the browser
//                                 already resized to a small square)
//   DELETE /api/users/me/avatar   remove
//   GET    /api/users/:id/avatar  the bytes, session required
// The bytes live in the photos bucket under a key the app generates; the
// URL carries the picture's timestamp (`avatarHref` in shared/schemas/user.ts),
// so the reply can be cached forever and a new picture still shows at once.

export const avatarRoutes = new Hono<AppEnv>();

const AVATAR_CACHE_CONTROL = 'private, max-age=31536000, immutable';
const EXTENSIONS: Readonly<Record<PhotoContentType, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

function avatarKey(userId: string, contentType: PhotoContentType): string {
  return `avatars/${userId}/${newId()}.${EXTENSIONS[contentType]}`;
}

function contentTypeOfKey(key: string): PhotoContentType {
  const extension = key.slice(key.lastIndexOf('.') + 1);
  const match = Object.entries(EXTENSIONS).find(([, value]) => value === extension);
  if (match === undefined) {
    throw notFound('The picture');
  }
  return match[0] as PhotoContentType;
}

avatarRoutes.put('/me/avatar', async (c) => {
  const actor = c.get('user');
  const form = await parseFormBody(c);
  const part = form.get(PHOTO_FORM_FIELDS.file);
  if (!(part instanceof File)) {
    throw invalid('The picture is missing');
  }
  const image = await inspectImage(part, AVATAR_MAX_BYTES, 'picture');
  const key = avatarKey(actor.id, image.contentType);
  await c.env.PHOTOS.put(key, image.bytes, { httpMetadata: { contentType: image.contentType } });
  const updated = await setAvatar(c.env.DB, actor.id, key);
  if (updated === null) {
    throw notFound('User');
  }
  if (actor.avatarKey !== null) {
    await c.env.PHOTOS.delete(actor.avatarKey);
  }
  await audit(c, 'user_updated', { target: updated, detail: 'picture' });
  return c.json({ user: toUser(asMember(updated, actor)) });
});

avatarRoutes.delete('/me/avatar', async (c) => {
  const actor = c.get('user');
  if (actor.avatarKey === null) {
    throw notFound('The picture');
  }
  const updated = await setAvatar(c.env.DB, actor.id, null);
  await c.env.PHOTOS.delete(actor.avatarKey);
  if (updated === null) {
    throw notFound('User');
  }
  await audit(c, 'user_updated', { target: updated, detail: 'picture removed' });
  return c.json({ user: toUser(asMember(updated, actor)) });
});

avatarRoutes.get('/:id/avatar', async (c) => {
  // A member of the organization; another organization's people are not here.
  const user = await getUser(c.env.DB, c.get('organizationId'), c.req.param('id'));
  if (user?.avatarKey === null || user === null) {
    throw notFound('The picture');
  }
  return await serveObject(
    c,
    user.avatarKey,
    contentTypeOfKey(user.avatarKey),
    AVATAR_CACHE_CONTROL,
    'The picture',
  );
});

/** Remove an account's picture from the bucket; for account deletion. */
export async function deleteAvatarObject(bucket: R2Bucket, key: string | null): Promise<void> {
  if (key !== null) {
    await bucket.delete(key);
  }
}
