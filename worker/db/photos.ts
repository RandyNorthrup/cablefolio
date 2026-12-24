// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { type PathEntry, pathSchema } from '../../shared/schemas/common.ts';
import {
  type ArchivedPhoto,
  type Photo,
  photoContentTypeSchema,
  type PhotoNodeType,
  photoNodeTypeSchema,
  type PhotoPatch,
  type PhotoPoint,
  photoTagsSchema,
} from '../../shared/schemas/photo.ts';
import { organizationKey } from '../photos/image-keys.ts';
import { type ScopeType, subtreeCte, subtreeNodes } from './scope.ts';
import { displayNameColumn, selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// One repository for the photos table. A photo is "current" while
// archived_at is null and "archived" afterwards; an archived row keeps its
// bytes in R2 and a copy of the node's name and path, so it still reads
// once the node has been deleted (which is what archives most photos).

interface PhotoRow {
  id: string;
  node_type: string;
  node_id: string;
  r2_key: string;
  thumb_key: string;
  content_type: string;
  size_bytes: number;
  width: number;
  height: number;
  caption: string;
  taken_at: string | null;
  tags: string;
  latitude: number | null;
  longitude: number | null;
  accuracy_m: number | null;
  created_at: string;
  archived_at: string | null;
  archived_by: string | null;
  archived_by_username: string;
  archived_by_display_name: string;
  archive_reason: string;
  node_name: string;
  path: string;
}

/** A photo row plus the R2 keys of its bytes, which never leave the Worker. */
export interface StoredPhoto {
  readonly photo: Photo;
  readonly r2Key: string;
  readonly thumbKey: string;
}

export interface NewPhoto {
  readonly nodeType: PhotoNodeType;
  readonly nodeId: string;
  /** The client above the node, kept on the row so archived photos stay listable. */
  readonly clientId: string;
  readonly r2Key: string;
  readonly thumbKey: string;
  readonly contentType: Photo['contentType'];
  readonly sizeBytes: number;
  readonly width: number;
  readonly height: number;
  readonly caption: string;
  /** EXIF DateTimeOriginal the browser read before re-encoding; null when there was none. */
  readonly takenAt: string | null;
  readonly tags: readonly string[];
  /** Where the device was at capture; null when no position was allowed or found. */
  readonly point: PhotoPoint | null;
}

/** Who archived a photo and why; the node's name and path are captured beside it. */
export interface ArchiveRecord {
  readonly userId: string;
  readonly username: string;
  readonly reason: string;
  readonly nodeName: string;
  readonly path: readonly PathEntry[];
}

/** The archive columns a photos or attachments row carries (migrations 0027 and 0031). */
export interface ArchiveRow {
  archived_at: string | null;
  archived_by: string | null;
  archived_by_username: string;
  archived_by_display_name: string;
  archive_reason: string;
  node_name: string;
  path: string;
}

/** The archive block as the API states it; the record fields of a photo or a file. */
export type ArchiveState = Pick<
  Photo,
  | 'archivedAt'
  | 'archivedBy'
  | 'archivedByUsername'
  | 'archivedByDisplayName'
  | 'archiveReason'
  | 'nodeName'
  | 'path'
>;

/** A row's archive block, decoded. */
export function archiveState(row: ArchiveRow): ArchiveState {
  return {
    archivedAt: row.archived_at,
    archivedBy: row.archived_by,
    archivedByUsername: row.archived_by_username,
    archivedByDisplayName: row.archived_by_display_name,
    archiveReason: row.archive_reason,
    nodeName: row.node_name,
    path: z.parse(pathSchema, JSON.parse(row.path)),
  };
}

/** The archive block of a row that has never been archived. */
export const UNARCHIVED: ArchiveState = {
  archivedAt: null,
  archivedBy: null,
  archivedByUsername: '',
  archivedByDisplayName: '',
  archiveReason: '',
  nodeName: '',
  path: [],
};

/** The values ARCHIVE_SET binds as ?1–?6: now, who, why, and the node as it was. */
export function archiveBindings(
  record: ArchiveRecord,
): [string, string, string, string, string, string] {
  return [
    nowIso(),
    record.userId,
    record.username,
    record.reason,
    record.nodeName,
    JSON.stringify(record.path),
  ];
}

const COLUMNS = `id, node_type, node_id, r2_key, thumb_key, content_type, size_bytes, width, height, caption, taken_at, tags, latitude, longitude, accuracy_m, created_at, archived_at, archived_by, archived_by_username, archive_reason, node_name, path,
  ${displayNameColumn('photos.archived_by', 'archived_by_display_name')}`;
const ORDER = 'ORDER BY created_at, id';
/**
 * Time order as a field record reads it: the moment the camera recorded,
 * falling back to the moment the photo was filed for a picture whose file
 * carried no EXIF date. `id` breaks a tie so the order is stable across reads.
 */
const TAKEN_ORDER = 'ORDER BY COALESCE(taken_at, created_at), id';
/**
 * TAKEN_ORDER reversed exactly, ties included, so the first N rows under it
 * are the last N of the timeline: where a capped list chooses which photos
 * to keep (the newest) before it lists them in time order.
 */
const NEWEST_FIRST = 'ORDER BY COALESCE(taken_at, created_at) DESC, id DESC';
/** A photo that recorded where it was taken; the pair is written together or not at all. */
const PLACED = 'latitude IS NOT NULL AND longitude IS NOT NULL';
/** Archived lists read newest archive first. */
const ARCHIVED_ORDER = 'ORDER BY archived_at DESC, id';
const CURRENT = 'archived_at IS NULL';
const ARCHIVED = 'archived_at IS NOT NULL';

/** The SET clause of an archive, taking archiveBindings as ?1–?6; shared with attachments. */
export const ARCHIVE_SET =
  'archived_at = ?1, archived_by = ?2, archived_by_username = ?3, archive_reason = ?4, node_name = ?5, path = ?6';

const EXTENSIONS: Readonly<Record<Photo['contentType'], string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** Object keys for a new photo's bytes, under its organization: one for the image, one for its thumbnail. */
export function photoKeys(
  organizationId: string,
  nodeType: PhotoNodeType,
  nodeId: string,
  id: string,
  contentType: Photo['contentType'],
  thumbType: Photo['contentType'],
): { readonly r2Key: string; readonly thumbKey: string } {
  const prefix = organizationKey(organizationId, `photos/${nodeType}/${nodeId}/${id}`);
  return {
    r2Key: `${prefix}.${EXTENSIONS[contentType]}`,
    thumbKey: `${prefix}.thumb.${EXTENSIONS[thumbType]}`,
  };
}

/** The content type an object key was written with (see photoKeys). */
export function contentTypeOfKey(key: string): Photo['contentType'] {
  const extension = key.slice(key.lastIndexOf('.') + 1);
  const match = Object.entries(EXTENSIONS).find(([, value]) => value === extension);
  return z.parse(photoContentTypeSchema, match?.[0]);
}

/**
 * A row's position, or null. The two coordinates are only ever written
 * together (migration 0060), so one of them alone would be a row no writer of
 * this table can produce; it is read as "no position" rather than as half a
 * place.
 */
function pointOf(row: Pick<PhotoRow, 'latitude' | 'longitude' | 'accuracy_m'>): PhotoPoint | null {
  if (row.latitude === null || row.longitude === null) {
    return null;
  }
  return { latitude: row.latitude, longitude: row.longitude, accuracyMeters: row.accuracy_m };
}

function rowToStored(row: PhotoRow): StoredPhoto {
  return {
    photo: {
      id: row.id,
      nodeType: z.parse(photoNodeTypeSchema, row.node_type),
      nodeId: row.node_id,
      contentType: z.parse(photoContentTypeSchema, row.content_type),
      sizeBytes: row.size_bytes,
      width: row.width,
      height: row.height,
      caption: row.caption,
      takenAt: row.taken_at,
      tags: z.parse(photoTagsSchema, JSON.parse(row.tags)),
      point: pointOf(row),
      createdAt: row.created_at,
      ...archiveState(row),
    },
    r2Key: row.r2_key,
    thumbKey: row.thumb_key,
  };
}

/** A node's photos: the current ones oldest first, or its archived ones newest archive first. */
export async function listPhotos(
  db: D1Database,
  nodeType: PhotoNodeType,
  nodeId: string,
  archived: boolean,
): Promise<Photo[]> {
  const rows = await selectAll<PhotoRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM photos WHERE node_type = ?1 AND node_id = ?2 AND ${archived ? ARCHIVED : CURRENT} ${archived ? ARCHIVED_ORDER : ORDER}`,
      )
      .bind(nodeType, nodeId),
  );
  return rows.map((row) => rowToStored(row).photo);
}

/** Whether the node a photo hangs off is still there (1) or has been deleted (0). */
const NODE_EXISTS = `CASE node_type
  WHEN 'client' THEN EXISTS (SELECT 1 FROM clients WHERE id = photos.node_id)
  WHEN 'property' THEN EXISTS (SELECT 1 FROM properties WHERE id = photos.node_id)
  WHEN 'room' THEN EXISTS (SELECT 1 FROM rooms WHERE id = photos.node_id)
  WHEN 'rack' THEN EXISTS (SELECT 1 FROM racks WHERE id = photos.node_id)
  WHEN 'item' THEN EXISTS (SELECT 1 FROM items WHERE id = photos.node_id)
  WHEN 'drop' THEN EXISTS (SELECT 1 FROM cable_drops WHERE id = photos.node_id)
  ELSE 0 END`;

/**
 * Every archived photo that belonged under a client, newest archive first,
 * each saying whether its node is still there to restore to.
 */
export async function listArchivedPhotosByClient(
  db: D1Database,
  clientId: string,
): Promise<ArchivedPhoto[]> {
  const rows = await selectAll<PhotoRow & { node_exists: number }>(
    db
      .prepare(
        `SELECT ${COLUMNS}, ${NODE_EXISTS} AS node_exists FROM photos
         WHERE client_id = ?1 AND ${ARCHIVED} ${ARCHIVED_ORDER}`,
      )
      .bind(clientId),
  );
  return rows.map((row) => ({ ...rowToStored(row).photo, nodeExists: row.node_exists === 1 }));
}

export async function getPhoto(db: D1Database, id: string): Promise<StoredPhoto | null> {
  const row = await selectOne<PhotoRow>(
    db.prepare(`SELECT ${COLUMNS} FROM photos WHERE id = ?1`).bind(id),
  );
  return row === null ? null : rowToStored(row);
}

export async function createPhoto(db: D1Database, id: string, input: NewPhoto): Promise<Photo> {
  const createdAt = nowIso();
  await db
    .prepare(
      `INSERT INTO photos (id, node_type, node_id, client_id, r2_key, thumb_key, content_type, size_bytes, width, height, caption, taken_at, tags, latitude, longitude, accuracy_m, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)`,
    )
    .bind(
      id,
      input.nodeType,
      input.nodeId,
      input.clientId,
      input.r2Key,
      input.thumbKey,
      input.contentType,
      input.sizeBytes,
      input.width,
      input.height,
      input.caption,
      input.takenAt,
      JSON.stringify(input.tags),
      input.point?.latitude ?? null,
      input.point?.longitude ?? null,
      input.point?.accuracyMeters ?? null,
      createdAt,
    )
    .run();
  const { clientId: _clientId, r2Key: _r2Key, thumbKey: _thumbKey, ...photo } = input;
  return { id, ...photo, tags: [...input.tags], point: input.point, createdAt, ...UNARCHIVED };
}

export async function updatePhoto(
  db: D1Database,
  id: string,
  patch: PhotoPatch,
): Promise<Photo | null> {
  await db.prepare('UPDATE photos SET caption = ?2 WHERE id = ?1').bind(id, patch.caption).run();
  const stored = await getPhoto(db, id);
  return stored?.photo ?? null;
}

/** Archive one current photo; null when there is no such photo or it is archived already. */
export async function archivePhoto(
  db: D1Database,
  id: string,
  record: ArchiveRecord,
): Promise<Photo | null> {
  const result = await db
    .prepare(`UPDATE photos SET ${ARCHIVE_SET} WHERE id = ?7 AND ${CURRENT}`)
    .bind(...archiveBindings(record), id)
    .run();
  if (result.meta.changes === 0) {
    return null;
  }
  const stored = await getPhoto(db, id);
  return stored?.photo ?? null;
}

/** Make an archived photo current again; null when there is no such photo or it is not archived. */
export async function restorePhoto(db: D1Database, id: string): Promise<Photo | null> {
  const result = await db
    .prepare(
      `UPDATE photos SET archived_at = NULL, archived_by = NULL, archived_by_username = '', archive_reason = '', node_name = '', path = '[]'
       WHERE id = ?1 AND ${ARCHIVED}`,
    )
    .bind(id)
    .run();
  if (result.meta.changes === 0) {
    return null;
  }
  const stored = await getPhoto(db, id);
  return stored?.photo ?? null;
}

/** Remove the row for good; the caller deletes the returned keys from R2. */
export async function deletePhoto(db: D1Database, id: string): Promise<StoredPhoto | null> {
  const stored = await getPhoto(db, id);
  if (stored === null) {
    return null;
  }
  await db.prepare('DELETE FROM photos WHERE id = ?1').bind(id).run();
  return stored;
}

/** What the report embeds for one photo. */
export interface SubtreePhoto {
  readonly id: string;
  readonly nodeId: string;
  readonly thumbKey: string;
  readonly caption: string;
  /** When the picture was taken, for the line under its caption; null when unknown. */
  readonly takenAt: string | null;
  /** Where it was taken, for the line beside the date; null when unknown. */
  readonly point: PhotoPoint | null;
  readonly width: number;
  readonly height: number;
}

/** Current photos attached to anything under a node, oldest first; archived ones stay out of the report. */
export async function listPhotosUnder(
  db: D1Database,
  type: ScopeType,
  id: string,
): Promise<SubtreePhoto[]> {
  const rows = await selectAll<{
    id: string;
    node_id: string;
    thumb_key: string;
    caption: string;
    taken_at: string | null;
    latitude: number | null;
    longitude: number | null;
    accuracy_m: number | null;
    width: number;
    height: number;
  }>(
    db
      .prepare(
        `${subtreeCte(type)}
         SELECT id, node_id, thumb_key, caption, taken_at, latitude, longitude, accuracy_m, width, height FROM photos
         WHERE ${subtreeNodes(type)} AND ${CURRENT} ${ORDER}`,
      )
      .bind(id),
  );
  return rows.map((row) => ({
    id: row.id,
    nodeId: row.node_id,
    thumbKey: row.thumb_key,
    caption: row.caption,
    takenAt: row.taken_at,
    point: pointOf(row),
    width: row.width,
    height: row.height,
  }));
}

/**
 * Every current photo on anything under a node, whole rows and oldest
 * first, bounded by `limit`. The report's `listPhotosUnder` reads the few
 * columns a page needs; an offline copy needs the same rows the per-node
 * list answers with, since it stands in for that list while there is no
 * signal.
 */
export async function listCurrentPhotosUnder(
  db: D1Database,
  type: ScopeType,
  id: string,
  limit: number,
): Promise<Photo[]> {
  const stored = await listStoredPhotosUnder(db, type, id, limit);
  return stored.map((entry) => entry.photo);
}

/**
 * As `listCurrentPhotosUnder`, with each photo's object keys: what a zip of a
 * property's photos and files reads its bytes by. The keys never leave the
 * Worker.
 */
export async function listStoredPhotosUnder(
  db: D1Database,
  type: ScopeType,
  id: string,
  limit: number,
): Promise<StoredPhoto[]> {
  const rows = await selectAll<PhotoRow>(
    db
      .prepare(
        `${subtreeCte(type)}
         SELECT ${COLUMNS} FROM photos WHERE ${subtreeNodes(type)} AND ${CURRENT} ${ORDER} LIMIT ?2`,
      )
      .bind(id, limit),
  );
  return rows.map((row) => rowToStored(row));
}

/**
 * The name of the node a photo hangs off, and the room it sits under, for
 * every node kind a photo can hang off. A rack is in a room; a device is in a
 * room or in a rack that is in a room; a run is in a room; the property itself
 * is under none, which is what a null room means on the timeline.
 */
const TIMELINE_PLACE = "COALESCE(pr.name, rm.name, rk.name, it.name, cd.label, '')";
const TIMELINE_ROOM = 'COALESCE(rm.id, rk.room_id, it.room_id, irk.room_id, cd.room_id)';
const TIMELINE_JOINS = `LEFT JOIN properties pr ON timeline.node_type = 'property' AND pr.id = timeline.node_id
  LEFT JOIN rooms rm ON timeline.node_type = 'room' AND rm.id = timeline.node_id
  LEFT JOIN racks rk ON timeline.node_type = 'rack' AND rk.id = timeline.node_id
  LEFT JOIN items it ON timeline.node_type = 'item' AND it.id = timeline.node_id
  LEFT JOIN racks irk ON irk.id = it.rack_id
  LEFT JOIN cable_drops cd ON timeline.node_type = 'drop' AND cd.id = timeline.node_id`;

/** One photo on a property's timeline, with the place it hangs off resolved. */
export interface TimelineRow {
  readonly photo: Photo;
  readonly placeName: string;
  readonly roomId: string | null;
  /** The thumbnail's object key, for the shared gallery that embeds its bytes. */
  readonly thumbKey: string;
}

/**
 * The current photos under a property in the order they were taken, each
 * carrying the node it hangs off by name and the room it sits under. Past
 * `limit` it keeps the newest and leaves out the oldest, which is what the
 * timeline page and the shared gallery say they left out. The room's own name
 * is looked up by the caller, which already has the property's rooms, rather
 * than joined a second time here.
 */
export async function listPhotoTimeline(
  db: D1Database,
  propertyId: string,
  limit: number,
): Promise<TimelineRow[]> {
  const rows = await selectAll<PhotoRow & { place_name: string; room_id: string | null }>(
    db
      .prepare(
        `${subtreeCte('property')},
         timeline AS (
           SELECT ${COLUMNS} FROM photos
           WHERE ${subtreeNodes('property')} AND ${CURRENT}
           ${NEWEST_FIRST} LIMIT ?2
         )
         SELECT timeline.*, ${TIMELINE_PLACE} AS place_name, ${TIMELINE_ROOM} AS room_id
         FROM timeline ${TIMELINE_JOINS}
         ORDER BY COALESCE(timeline.taken_at, timeline.created_at), timeline.id`,
      )
      .bind(propertyId, limit),
  );
  return rows.map((row) => {
    const stored = rowToStored(row);
    return {
      photo: stored.photo,
      placeName: row.place_name,
      roomId: row.room_id,
      thumbKey: stored.thumbKey,
    };
  });
}

/** How many current photos the property holds, so the timeline can say what it left out. */
export async function countPhotosUnderProperty(
  db: D1Database,
  propertyId: string,
): Promise<number> {
  const row = await selectOne<{ total: number }>(
    db
      .prepare(
        `${subtreeCte('property')}
         SELECT count(*) AS total FROM photos WHERE ${subtreeNodes('property')} AND ${CURRENT}`,
      )
      .bind(propertyId),
  );
  return row?.total ?? 0;
}

/** One current photo under a property that recorded where it was taken. */
export interface PlacedPhoto {
  readonly id: string;
  readonly caption: string;
  readonly point: PhotoPoint;
}

/**
 * The current photos under a property that recorded a position, among the
 * newest `within` of them — the photos the timeline lists when it is capped at
 * `within` — in the same time order the timeline lists them, at most `limit` of
 * them: so the numbers on the map picture and the numbers in the timeline's
 * legend name the same photos.
 */
export async function listPlacedPhotos(
  db: D1Database,
  propertyId: string,
  limit: number,
  within: number,
): Promise<PlacedPhoto[]> {
  const rows = await selectAll<{
    id: string;
    caption: string;
    latitude: number | null;
    longitude: number | null;
    accuracy_m: number | null;
  }>(
    db
      .prepare(
        `${subtreeCte('property')},
         recent AS (
           SELECT id, caption, latitude, longitude, accuracy_m, taken_at, created_at FROM photos
           WHERE ${subtreeNodes('property')} AND ${CURRENT}
           ${NEWEST_FIRST} LIMIT ?3
         )
         SELECT id, caption, latitude, longitude, accuracy_m FROM recent
         WHERE ${PLACED} ${TAKEN_ORDER} LIMIT ?2`,
      )
      .bind(propertyId, limit, within),
  );
  return rows.flatMap((row) => {
    const point = pointOf(row);
    // The PLACED predicate already excludes a half point; this keeps the
    // narrowing honest rather than asserting it.
    return point === null ? [] : [{ id: row.id, caption: row.caption, point }];
  });
}

/** A node beneath a subtree root that has at least one current photo. */
export interface PhotoNode {
  readonly type: PhotoNodeType;
  readonly id: string;
}

/** The distinct nodes under a root that carry current photos, so each can be archived with its path. */
export async function photoNodesUnder(
  db: D1Database,
  type: ScopeType,
  id: string,
): Promise<PhotoNode[]> {
  const rows = await selectAll<{ node_type: string; node_id: string }>(
    db
      .prepare(
        `${subtreeCte(type)}
         SELECT DISTINCT node_type, node_id FROM photos WHERE ${subtreeNodes(type)} AND ${CURRENT}`,
      )
      .bind(id),
  );
  return rows.map((row) => ({
    type: z.parse(photoNodeTypeSchema, row.node_type),
    id: row.node_id,
  }));
}

/** Statement archiving every current photo of one node, for a transactional batch. */
export function archiveNodePhotos(
  db: D1Database,
  node: PhotoNode,
  record: ArchiveRecord,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE photos SET ${ARCHIVE_SET} WHERE node_type = ?7 AND node_id = ?8 AND ${CURRENT}`,
    )
    .bind(...archiveBindings(record), node.type, node.id);
}
