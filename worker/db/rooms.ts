// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { newId } from './ids.ts';
import { savedIdentifier } from './naming-schemes.ts';
import { nextSortOrder, selectAll, selectOne, updateRow } from './sql.ts';
import { nowIso } from './time.ts';
import type { Room, RoomInput, RoomPatch } from '../../shared/schemas/room.ts';

interface RoomRow {
  id: string;
  property_id: string;
  parent_room_id: string | null;
  name: string;
  identifier: string;
  space_type: string;
  floor_id: string | null;
  floor: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
  verified_at: string | null;
  verified_by: string;
}

const COLUMNS =
  'id, property_id, parent_room_id, name, identifier, space_type, floor_id, floor, sort_order, created_at, updated_at, verified_at, verified_by';
const ORDER = 'ORDER BY sort_order, name COLLATE NOCASE';
const PATCH_COLUMNS = {
  identifier: 'identifier',
  name: 'name',
  spaceType: 'space_type',
  floorId: 'floor_id',
  floor: 'floor',
} as const;

function toRoom(row: RoomRow): Room {
  return {
    id: row.id,
    propertyId: row.property_id,
    parentRoomId: row.parent_room_id,
    name: row.name,
    identifier: row.identifier,
    spaceType: row.space_type === 'external' ? 'external' : 'interior',
    floorId: row.floor_id,
    floor: row.floor,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    verifiedAt: row.verified_at,
    verifiedBy: row.verified_by,
  };
}

/** Rooms directly under a property (no parent room). */
export async function listTopLevelRooms(db: D1Database, propertyId: string): Promise<Room[]> {
  const rows = await selectAll<RoomRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM rooms WHERE property_id = ?1 AND parent_room_id IS NULL ${ORDER}`,
      )
      .bind(propertyId),
  );
  return rows.map((row) => toRoom(row));
}

export async function listSubRooms(db: D1Database, parentRoomId: string): Promise<Room[]> {
  const rows = await selectAll<RoomRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM rooms WHERE parent_room_id = ?1 ${ORDER}`)
      .bind(parentRoomId),
  );
  return rows.map((row) => toRoom(row));
}

/** Every room of one property, nesting and all, for naming a room without walking the tree. */
export async function listRoomsByProperty(db: D1Database, propertyId: string): Promise<Room[]> {
  const rows = await selectAll<RoomRow>(
    db.prepare(`SELECT ${COLUMNS} FROM rooms WHERE property_id = ?1 ${ORDER}`).bind(propertyId),
  );
  return rows.map((row) => toRoom(row));
}

/** Every room of every property of one client, for the tree. */
export async function listRoomsByClient(db: D1Database, clientId: string): Promise<Room[]> {
  const rows = await selectAll<RoomRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM rooms WHERE property_id IN (SELECT id FROM properties WHERE client_id = ?1) ${ORDER}`,
      )
      .bind(clientId),
  );
  return rows.map((row) => toRoom(row));
}

export async function getRoom(db: D1Database, id: string): Promise<Room | null> {
  const row = await selectOne<RoomRow>(
    db.prepare(`SELECT ${COLUMNS} FROM rooms WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toRoom(row);
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createRoom(
  db: D1Database,
  propertyId: string,
  parentRoomId: string | null,
  input: RoomInput,
  id: string = newId(),
): Promise<Room> {
  const now = nowIso();
  const sortOrder =
    parentRoomId === null
      ? await nextSortOrder(db, 'rooms', 'property_id', propertyId)
      : await nextSortOrder(db, 'rooms', 'parent_room_id', parentRoomId);
  await db
    .prepare(
      `INSERT INTO rooms (id, property_id, parent_room_id, name, space_type, floor_id, floor, sort_order, created_at, updated_at, identifier)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?10)`,
    )
    .bind(
      id,
      propertyId,
      parentRoomId,
      input.name,
      input.spaceType,
      input.floorId,
      input.floor,
      sortOrder,
      now,
      input.identifier ?? '',
    )
    .run();
  return {
    id,
    propertyId,
    parentRoomId,
    ...input,
    sortOrder,
    createdAt: now,
    updatedAt: now,
    // A new node has not been seen on an audit walk yet.
    verifiedAt: null,
    verifiedBy: '',
    identifier: await savedIdentifier(db, 'rooms', id),
  };
}

/** Apply a patch; null when no row matched, which `ifMatch` makes mean "stale". */
export async function updateRoom(
  db: D1Database,
  id: string,
  patch: RoomPatch,
  ifMatch: string | null = null,
): Promise<Room | null> {
  return (await updateRow(db, 'rooms', id, patch, PATCH_COLUMNS, ifMatch))
    ? await getRoom(db, id)
    : null;
}

/** A property's top-level room of this name, whatever its case, or null; an import reuses it. */
export async function topRoomIdNamed(
  db: D1Database,
  propertyId: string,
  name: string,
): Promise<string | null> {
  const row = await selectOne<{ id: string }>(
    db
      .prepare(
        `SELECT id FROM rooms WHERE property_id = ?1 AND parent_room_id IS NULL
           AND lower(trim(name)) = lower(trim(?2)) ORDER BY created_at, id LIMIT 1`,
      )
      .bind(propertyId, name),
  );
  return row?.id ?? null;
}
