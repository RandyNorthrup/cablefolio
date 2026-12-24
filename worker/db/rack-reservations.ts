// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { newId } from './ids.ts';
import { nextSortOrder, selectAll, selectOne, updateRow } from './sql.ts';
import { nowIso } from './time.ts';
import type {
  RackReservation,
  RackReservationInput,
  RackReservationPatch,
} from '../../shared/schemas/rack-reservation.ts';

// Reservations of a rack's units (migration 0046). One table, one repository,
// the same shape as racks.ts: a plain row mapped to the shared schema, listed
// in unit order, created with the next sort order, and patched by column.

interface ReservationRow {
  id: string;
  rack_id: string;
  start_unit: number;
  end_unit: number;
  label: string;
  owner: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  'id, rack_id, start_unit, end_unit, label, owner, sort_order, created_at, updated_at';
// Highest units first, the way the elevation is drawn from the top down.
const ORDER = 'ORDER BY end_unit DESC, start_unit DESC, sort_order';
const PATCH_COLUMNS = {
  startUnit: 'start_unit',
  endUnit: 'end_unit',
  label: 'label',
  owner: 'owner',
} as const;

function toReservation(row: ReservationRow): RackReservation {
  return {
    id: row.id,
    rackId: row.rack_id,
    startUnit: row.start_unit,
    endUnit: row.end_unit,
    label: row.label,
    owner: row.owner,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listReservationsByRack(
  db: D1Database,
  rackId: string,
): Promise<RackReservation[]> {
  const rows = await selectAll<ReservationRow>(
    db.prepare(`SELECT ${COLUMNS} FROM rack_reservations WHERE rack_id = ?1 ${ORDER}`).bind(rackId),
  );
  return rows.map((row) => toReservation(row));
}

export async function getReservation(db: D1Database, id: string): Promise<RackReservation | null> {
  const row = await selectOne<ReservationRow>(
    db.prepare(`SELECT ${COLUMNS} FROM rack_reservations WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toReservation(row);
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createReservation(
  db: D1Database,
  rackId: string,
  input: RackReservationInput,
  id: string = newId(),
): Promise<RackReservation> {
  const now = nowIso();
  const sortOrder = await nextSortOrder(db, 'rack_reservations', 'rack_id', rackId);
  await db
    .prepare(
      `INSERT INTO rack_reservations
        (id, rack_id, start_unit, end_unit, label, owner, sort_order, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)`,
    )
    .bind(id, rackId, input.startUnit, input.endUnit, input.label, input.owner, sortOrder, now)
    .run();
  return { id, rackId, ...input, sortOrder, createdAt: now, updatedAt: now };
}

/** Apply a patch; null when no row matched, which `ifMatch` makes mean "stale". */
export async function updateReservation(
  db: D1Database,
  id: string,
  patch: RackReservationPatch,
  ifMatch: string | null = null,
): Promise<RackReservation | null> {
  return (await updateRow(db, 'rack_reservations', id, patch, PATCH_COLUMNS, ifMatch))
    ? await getReservation(db, id)
    : null;
}

export async function deleteReservation(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM rack_reservations WHERE id = ?1').bind(id).run();
  return result.meta.changes > 0;
}
