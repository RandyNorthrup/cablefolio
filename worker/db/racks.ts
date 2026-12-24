// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { rackNumberingSchema } from '../../shared/schemas/rack.ts';
import { newId } from './ids.ts';
import { savedIdentifier } from './naming-schemes.ts';
import { nextSortOrder, selectAll, selectOne, updateRow } from './sql.ts';
import { nowIso } from './time.ts';
import type { Rack, RackInput, RackPatch } from '../../shared/schemas/rack.ts';

interface RackRow {
  id: string;
  room_id: string;
  name: string;
  identifier: string;
  depth: string;
  mount_type: string;
  kind: string;
  role: string;
  units: number | null;
  numbering: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
  verified_at: string | null;
  verified_by: string;
}

const COLUMNS =
  'id, room_id, name, identifier, depth, mount_type, kind, role, units, numbering, sort_order, created_at, updated_at, verified_at, verified_by';
const ORDER = 'ORDER BY sort_order, name COLLATE NOCASE';
const PATCH_COLUMNS = {
  identifier: 'identifier',
  name: 'name',
  depth: 'depth',
  mountType: 'mount_type',
  kind: 'kind',
  role: 'role',
  units: 'units',
  numbering: 'numbering',
} as const;

function toRack(row: RackRow): Rack {
  return {
    id: row.id,
    roomId: row.room_id,
    name: row.name,
    identifier: row.identifier,
    depth: row.depth,
    mountType: row.mount_type,
    kind: row.kind as Rack['kind'],
    role: row.role,
    units: row.units,
    // The CHECK holds the column to RACK_NUMBERINGS; the parse says so out loud.
    numbering: z.parse(rackNumberingSchema, row.numbering),
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    verifiedAt: row.verified_at,
    verifiedBy: row.verified_by,
  };
}

export async function listRacksByRoom(db: D1Database, roomId: string): Promise<Rack[]> {
  const rows = await selectAll<RackRow>(
    db.prepare(`SELECT ${COLUMNS} FROM racks WHERE room_id = ?1 ${ORDER}`).bind(roomId),
  );
  return rows.map((row) => toRack(row));
}

export async function listRacksByClient(db: D1Database, clientId: string): Promise<Rack[]> {
  const rows = await selectAll<RackRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM racks WHERE room_id IN (SELECT id FROM rooms WHERE property_id IN (SELECT id FROM properties WHERE client_id = ?1)) ${ORDER}`,
      )
      .bind(clientId),
  );
  return rows.map((row) => toRack(row));
}

export async function getRack(db: D1Database, id: string): Promise<Rack | null> {
  const row = await selectOne<RackRow>(
    db.prepare(`SELECT ${COLUMNS} FROM racks WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toRack(row);
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createRack(
  db: D1Database,
  roomId: string,
  input: RackInput,
  id: string = newId(),
): Promise<Rack> {
  const now = nowIso();
  const sortOrder = await nextSortOrder(db, 'racks', 'room_id', roomId);
  await db
    .prepare(
      `INSERT INTO racks (id, room_id, name, depth, mount_type, kind, role, units, sort_order, created_at, updated_at, identifier, numbering)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10, ?11, ?12)`,
    )
    .bind(
      id,
      roomId,
      input.name,
      input.depth,
      input.mountType,
      input.kind,
      input.role,
      input.units,
      sortOrder,
      now,
      input.identifier ?? '',
      input.numbering,
    )
    .run();
  return {
    id,
    roomId,
    ...input,
    sortOrder,
    createdAt: now,
    updatedAt: now,
    // A new node has not been seen on an audit walk yet.
    verifiedAt: null,
    verifiedBy: '',
    identifier: await savedIdentifier(db, 'racks', id),
  };
}

/** Apply a patch; null when no row matched, which `ifMatch` makes mean "stale". */
export async function updateRack(
  db: D1Database,
  id: string,
  patch: RackPatch,
  ifMatch: string | null = null,
): Promise<Rack | null> {
  return (await updateRow(db, 'racks', id, patch, PATCH_COLUMNS, ifMatch))
    ? await getRack(db, id)
    : null;
}

/**
 * Stamp the rack as changed. Reordering writes only to its items, so without
 * this the rack's own `updatedAt` — the version an `If-Match` on the reorder
 * route quotes, and what the sync manifest reads — would never move.
 */
export async function touchRack(
  db: D1Database,
  id: string,
  ifMatch: string | null = null,
): Promise<Rack | null> {
  return await updateRack(db, id, {}, ifMatch);
}

/** A rack of this name in any room of the property, whatever its case, or null; an import matches by it. */
export async function rackIdNamedInProperty(
  db: D1Database,
  propertyId: string,
  name: string,
): Promise<string | null> {
  const row = await selectOne<{ id: string }>(
    db
      .prepare(
        `SELECT k.id FROM racks k JOIN rooms r ON r.id = k.room_id
         WHERE r.property_id = ?1 AND lower(trim(k.name)) = lower(trim(?2))
         ORDER BY k.created_at, k.id LIMIT 1`,
      )
      .bind(propertyId, name),
  );
  return row?.id ?? null;
}
