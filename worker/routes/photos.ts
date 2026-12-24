// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import {
  HTTP_STATUS,
  PHOTO_MAX_BYTES,
  PHOTO_THUMB_MAX_BYTES,
  PHOTO_TIMELINE_LIMIT,
  PHOTO_UPLOAD_OVERHEAD_BYTES,
  PHOTO_UPLOADS_PER_HOUR,
  QUOTA_WINDOW_SECONDS,
} from '../../shared/constants.ts';
import { canManageUsers, isPortalAccount } from '../../shared/roles.ts';
import {
  archiveInputSchema,
  captionSchema,
  formatPhotoPoint,
  PHOTO_ANNOTATED_FLAG,
  PHOTO_FORM_FIELDS,
  type Photo,
  photoPatchSchema,
  type PhotoPoint,
  photoTagsSchema,
  pointFieldSchema,
  takenAtFieldSchema,
} from '../../shared/schemas/photo.ts';
import { getClient } from '../db/clients.ts';
import { newId } from '../db/ids.ts';
import { pathFor } from '../db/paths.ts';
import {
  archivePhoto,
  contentTypeOfKey,
  countPhotosUnderProperty,
  createPhoto,
  deletePhoto,
  getPhoto,
  listArchivedPhotosByClient,
  listPhotos,
  listPhotoTimeline,
  photoKeys,
  restorePhoto,
  type StoredPhoto,
  updatePhoto,
} from '../db/photos.ts';
import { getProperty } from '../db/properties.ts';
import { listRoomsByProperty } from '../db/rooms.ts';
import { conflict, forbidden, invalid, notFound, tooLarge } from '../http/errors.ts';
import { PORTAL_REFUSAL } from '../http/portal.ts';
import { assertSameUpload, uploadId } from '../http/preconditions.ts';
import { perAccountQuota } from '../http/quota.ts';
import { serveObject } from '../http/serve-object.ts';
import { parseFormBody, parseJsonBody } from '../http/validate.ts';
import { inspectImage } from '../photos/inspect.ts';
import { logChange, nodeFromParams } from './history.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Photos hang off clients, properties, rooms, racks, items, and cable runs:
//   GET  /api/{clients|properties|rooms|racks|items|drops}/:id/photos   current photos (?archived=1: the archived ones)
//   POST /api/{clients|properties|rooms|racks|items|drops}/:id/photos   upload (multipart: file, thumb, caption, takenAt, tags, annotated)
//   GET  /api/clients/:id/photos/archived       every archived photo under the client, newest first
//   GET  /api/photos/:id/file | /thumb          the bytes, session required (archived ones too)
//   PATCH /api/photos/:id                       caption
//   POST /api/photos/:id/archive { reason }     archive: who, when, why, and the node's name and path
//   POST /api/photos/:id/restore                back to current, while the node still exists
//   DELETE /api/photos/:id                      for good; managers only, archived photos only
// The bytes live in R2 under keys the client never sees; every response
// carries the API's security headers, and images are served with a private,
// immutable cache policy keyed by the photo id.

export const photoRoutes = new Hono<AppEnv>();

const NODE_PATH = '/:kind{clients|properties|rooms|racks|items|drops}/:id/photos';
/** `?archived=1` lists a node's archived photos instead of its current ones. */
const ARCHIVED_QUERY = 'archived';

/** Cache policy for photo bytes: a photo id never changes its content. */
const PHOTO_CACHE_CONTROL = 'private, max-age=31536000, immutable';

function photoId(c: Context<AppEnv>): string {
  return z.parse(z.string(), c.req.param()['id']);
}

async function storedPhoto(c: Context<AppEnv>): Promise<StoredPhoto> {
  const stored = await getPhoto(c.env.DB, photoId(c));
  // To its client, a photo the team has taken off the record is not there.
  if (
    stored === null ||
    (stored.photo.archivedAt !== null && isPortalAccount(c.get('user').role))
  ) {
    throw notFound('Photo');
  }
  return stored;
}

function filePart(form: FormData, field: string, what: string): File {
  const part = form.get(field);
  if (!(part instanceof File)) {
    throw invalid(`The ${what} is missing`);
  }
  return part;
}

/** A text part of the upload form; a missing or file part reads as empty. */
function textField(form: FormData, field: string): string {
  const value = form.get(field);
  return typeof value === 'string' ? value : '';
}

/**
 * The tags part, sent as a JSON array. An unparseable value is refused
 * rather than quietly dropped: a client that meant to send tags and got the
 * encoding wrong must hear about it, not save a photo with none.
 */
function parseTags(raw: string): unknown {
  if (raw === '') {
    return [];
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw invalid('The tags must be a JSON array of short labels');
  }
}

/**
 * The `point` part, sent as a JSON object. Like the tags, an unparseable value
 * is refused rather than quietly dropped: a client that meant to record where
 * the photo was taken and got the encoding wrong must hear about it, not file
 * a photo that silently says it was taken nowhere.
 */
function parsePoint(raw: string): PhotoPoint | null {
  if (raw === '') {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw invalid('The location must be JSON with a latitude and a longitude');
  }
  return z.parse(pointFieldSchema, parsed);
}

/** "Photo added (Rack front) tagged before, damage": the tags a new photo carries. */
function withTags(what: string, tags: readonly string[]): string {
  return tags.length === 0 ? what : `${what} tagged ${tags.join(', ')}`;
}

/** "… at 37.77493, -122.41942 ±12 m": the position a new photo carries, when it has one. */
function withPoint(what: string, point: PhotoPoint | null): string {
  return point === null ? what : `${what} at ${formatPhotoPoint(point)}`;
}

/** "Photo archived: reason", with the caption when there is one. */
function withCaption(what: string, photo: Photo, detail = ''): string {
  const subject = photo.caption === '' ? what : `${what} (${photo.caption})`;
  return detail === '' ? subject : `${subject}: ${detail}`;
}

photoRoutes.get(NODE_PATH, async (c) => {
  const node = await nodeFromParams(c);
  const archived = c.req.query(ARCHIVED_QUERY) === '1';
  if (archived && isPortalAccount(c.get('user').role)) {
    throw forbidden(PORTAL_REFUSAL);
  }
  return c.json({ photos: await listPhotos(c.env.DB, node.type, node.id, archived) });
});

// The property photo timeline. It is a read of one property's subtree, so the
// per-client scope middleware already guards it: the leading `/properties/:id`
// is resolved to its client, and an account scoped to another client gets the
// same 404 a missing property would.
photoRoutes.get('/properties/:id/photo-timeline', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  const property = await getProperty(c.env.DB, id);
  if (property === null) {
    throw notFound('Property');
  }
  const rows = await listPhotoTimeline(c.env.DB, id, PHOTO_TIMELINE_LIMIT);
  // The rooms are read once and the names matched here rather than joined a
  // second time per photo; a property has tens of rooms and hundreds of photos.
  const rooms = await listRoomsByProperty(c.env.DB, id);
  const roomNames = new Map(rooms.map((room) => [room.id, room.name]));
  const total = await countPhotosUnderProperty(c.env.DB, id);
  return c.json({
    entries: rows.map((row) => ({
      photo: row.photo,
      placeName: row.placeName,
      roomId: row.roomId,
      roomName: row.roomId === null ? '' : (roomNames.get(row.roomId) ?? ''),
      // Time order as a field record reads it: when the camera said, else
      // when it was filed. One value, so the page, the day headings, and the
      // before/after pair never disagree about which photo came first.
      at: row.photo.takenAt ?? row.photo.createdAt,
    })),
    omitted: Math.max(total - rows.length, 0),
  });
});

photoRoutes.get('/clients/:id/photos/archived', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  if ((await getClient(c.env.DB, id)) === null) {
    throw notFound('Client');
  }
  return c.json({ photos: await listArchivedPhotosByClient(c.env.DB, id) });
});

photoRoutes.post(
  NODE_PATH,
  perAccountQuota({
    kind: 'photo_upload',
    max: PHOTO_UPLOADS_PER_HOUR,
    windowSeconds: QUOTA_WINDOW_SECONDS,
    what: 'photo uploads',
  }),
);

photoRoutes.post(NODE_PATH, async (c) => {
  // Refuse a clearly oversized body before buffering any of it.
  const declared = Number(c.req.header('Content-Length') ?? '0');
  if (declared > PHOTO_MAX_BYTES + PHOTO_THUMB_MAX_BYTES + PHOTO_UPLOAD_OVERHEAD_BYTES) {
    throw tooLarge('The upload is larger than the photo limit');
  }
  const node = await nodeFromParams(c);
  const client = node.path[0];
  if (client === undefined) {
    throw new Error(`The ${node.type} has no client above it`);
  }
  const form = await parseFormBody(c);
  const image = await inspectImage(
    filePart(form, PHOTO_FORM_FIELDS.file, 'photo'),
    PHOTO_MAX_BYTES,
    'photo',
  );
  const thumb = await inspectImage(
    filePart(form, PHOTO_FORM_FIELDS.thumb, 'thumbnail'),
    PHOTO_THUMB_MAX_BYTES,
    'thumbnail',
  );
  const caption = z.parse(captionSchema, textField(form, PHOTO_FORM_FIELDS.caption));
  const takenAtField = z.parse(takenAtFieldSchema, textField(form, PHOTO_FORM_FIELDS.takenAt));
  const takenAt = takenAtField === '' ? null : takenAtField;
  const tags = z.parse(photoTagsSchema, parseTags(textField(form, PHOTO_FORM_FIELDS.tags)));
  const point = parsePoint(textField(form, PHOTO_FORM_FIELDS.point));
  const annotated = textField(form, PHOTO_FORM_FIELDS.annotated) === PHOTO_ANNOTATED_FLAG;

  // A queued upload carries the id its offline copy already filed the photo
  // under. Replaying it finds that row and answers with it, rather than
  // filing the same picture twice; an id belonging to another node is a 409,
  // the same answer a JSON create gives.
  const given = uploadId(form, PHOTO_FORM_FIELDS.id);
  const already = given === null ? null : await getPhoto(c.env.DB, given);
  if (already !== null) {
    assertSameUpload(already.photo, node);
    return c.json({ photo: already.photo });
  }
  const id = given ?? newId();
  const keys = photoKeys(
    c.get('organizationId'),
    node.type,
    node.id,
    id,
    image.contentType,
    thumb.contentType,
  );
  await Promise.all([
    c.env.PHOTOS.put(keys.r2Key, image.bytes, {
      httpMetadata: { contentType: image.contentType },
    }),
    c.env.PHOTOS.put(keys.thumbKey, thumb.bytes, {
      httpMetadata: { contentType: thumb.contentType },
    }),
  ]);
  const photo = await createPhoto(c.env.DB, id, {
    nodeType: node.type,
    nodeId: node.id,
    clientId: client.id,
    ...keys,
    contentType: image.contentType,
    sizeBytes: image.bytes.byteLength,
    width: image.width,
    height: image.height,
    caption,
    takenAt,
    tags,
    point,
  });
  const added = annotated ? 'Annotated photo added' : 'Photo added';
  await logChange(c, {
    action: 'photo_added',
    type: node.type,
    id: node.id,
    path: node.path,
    summary: withPoint(withTags(caption === '' ? added : `${added}: ${caption}`, tags), point),
  });
  return c.json({ photo }, HTTP_STATUS.CREATED);
});

photoRoutes.get('/photos/:id/file', async (c) => {
  const stored = await storedPhoto(c);
  return await serveObject(
    c,
    stored.r2Key,
    stored.photo.contentType,
    PHOTO_CACHE_CONTROL,
    'The photo file',
  );
});

photoRoutes.get('/photos/:id/thumb', async (c) => {
  const stored = await storedPhoto(c);
  return await serveObject(
    c,
    stored.thumbKey,
    contentTypeOfKey(stored.thumbKey),
    PHOTO_CACHE_CONTROL,
    'The photo file',
  );
});

photoRoutes.patch('/photos/:id', async (c) => {
  const patch = await parseJsonBody(c, photoPatchSchema);
  const before = await storedPhoto(c);
  const photo = await updatePhoto(c.env.DB, before.photo.id, patch);
  if (photo === null) {
    throw notFound('Photo');
  }
  if (before.photo.caption !== photo.caption) {
    await logChange(c, {
      action: 'photo_changed',
      type: photo.nodeType,
      id: photo.nodeId,
      // An archived photo's node may be gone; its captured path is the record.
      path: photo.archivedAt === null ? null : photo.path,
      summary: 'Caption changed',
      fields: [{ label: 'Caption', before: before.photo.caption, after: photo.caption }],
    });
  }
  return c.json({ photo });
});

photoRoutes.post('/photos/:id/archive', async (c) => {
  const { reason } = await parseJsonBody(c, archiveInputSchema);
  const before = await storedPhoto(c);
  if (before.photo.archivedAt !== null) {
    throw conflict('The photo is already archived');
  }
  const path = await pathFor(c.env.DB, before.photo.nodeType, before.photo.nodeId);
  const node = path?.at(-1);
  if (path === null || node === undefined) {
    throw conflict(`The ${before.photo.nodeType} this photo belongs to no longer exists`);
  }
  const user = c.get('user');
  const photo = await archivePhoto(c.env.DB, before.photo.id, {
    userId: user.id,
    username: user.username,
    reason,
    nodeName: node.name,
    path,
  });
  if (photo === null) {
    throw conflict('The photo is already archived');
  }
  await logChange(c, {
    action: 'photo_archived',
    type: photo.nodeType,
    id: photo.nodeId,
    path,
    summary: withCaption('Photo archived', photo, reason),
  });
  return c.json({ photo });
});

photoRoutes.post('/photos/:id/restore', async (c) => {
  const before = await storedPhoto(c);
  if (before.photo.archivedAt === null) {
    throw conflict('The photo is not archived');
  }
  if ((await pathFor(c.env.DB, before.photo.nodeType, before.photo.nodeId)) === null) {
    throw conflict(
      `The ${before.photo.nodeType} this photo belonged to no longer exists, so the photo cannot be restored`,
    );
  }
  const photo = await restorePhoto(c.env.DB, before.photo.id);
  if (photo === null) {
    throw conflict('The photo is not archived');
  }
  await logChange(c, {
    action: 'photo_restored',
    type: photo.nodeType,
    id: photo.nodeId,
    summary: withCaption('Photo restored', photo),
  });
  return c.json({ photo });
});

photoRoutes.delete('/photos/:id', async (c) => {
  if (!canManageUsers(c.get('user').role)) {
    throw forbidden('Only an admin or the owner can delete a photo for good');
  }
  const before = await storedPhoto(c);
  if (before.photo.archivedAt === null) {
    throw conflict('Archive the photo first; only an archived photo can be deleted for good');
  }
  const stored = await deletePhoto(c.env.DB, before.photo.id);
  if (stored === null) {
    throw notFound('Photo');
  }
  await c.env.PHOTOS.delete([stored.r2Key, stored.thumbKey]);
  await logChange(c, {
    action: 'photo_removed',
    type: stored.photo.nodeType,
    id: stored.photo.nodeId,
    path: stored.photo.path,
    summary: withCaption('Photo deleted for good', stored.photo),
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
