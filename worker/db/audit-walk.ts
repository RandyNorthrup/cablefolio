// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { selectAll, selectOne } from './sql.ts';
import type { AuditNode, AuditNodeType, AuditWalk } from '../../shared/schemas/audit-walk.ts';

// The audit walk's rows: the stamp on each room, rack, device, and run
// (`verified_at`, `verified_by`, migration 0097), and the audit itself as three
// columns on the property. A stamp never moves a row's `updated_at`: a check on
// a walk is not an edit, and the history row it comes with reports the node to
// the sync manifest instead.

const TABLE: Readonly<Record<AuditNodeType, string>> = {
  room: 'rooms',
  rack: 'racks',
  item: 'items',
  drop: 'cable_drops',
};

interface NodeRow {
  id: string;
  name: string;
  room_id: string;
  room_name: string;
  verified_at: string | null;
  verified_by: string;
  room_order: number;
  node_order: number;
}

/**
 * Each kind of node the walk passes, as its own statement: D1's SQLite caps
 * the terms of a compound SELECT, so the four are read side by side and put
 * in walking order here. Devices are the ones on site — in a room or a rack,
 * not waiting in stock — and still in service.
 */
const NODE_QUERIES: readonly (readonly [AuditNodeType, string])[] = [
  [
    'room',
    `SELECT r.id, r.name, r.id AS room_id, r.name AS room_name, r.verified_at, r.verified_by,
       r.sort_order AS room_order, 0 AS node_order
     FROM rooms r WHERE r.property_id = ?1`,
  ],
  [
    'rack',
    `SELECT k.id, k.name, r.id AS room_id, r.name AS room_name, k.verified_at, k.verified_by,
       r.sort_order AS room_order, k.sort_order AS node_order
     FROM racks k JOIN rooms r ON r.id = k.room_id WHERE r.property_id = ?1`,
  ],
  [
    'item',
    `SELECT i.id, i.name, r.id AS room_id, r.name AS room_name, i.verified_at, i.verified_by,
       r.sort_order AS room_order, i.sort_order AS node_order
     FROM items i
     LEFT JOIN racks k ON k.id = i.rack_id
     JOIN rooms r ON r.id = coalesce(i.room_id, k.room_id)
     WHERE i.property_id = ?1 AND i.status <> 'retired'`,
  ],
  [
    'drop',
    `SELECT d.id, d.label AS name, r.id AS room_id, r.name AS room_name, d.verified_at,
       d.verified_by, r.sort_order AS room_order, d.sort_order AS node_order
     FROM cable_drops d JOIN rooms r ON r.id = d.room_id WHERE r.property_id = ?1`,
  ],
];

const KIND_ORDER: Readonly<Record<AuditNodeType, number>> = { room: 0, rack: 1, item: 2, drop: 3 };

/** Every node of a property the walk passes, room by room: the room, its racks, devices, runs. */
export async function listAuditNodes(db: D1Database, propertyId: string): Promise<AuditNode[]> {
  const results = await Promise.all(
    NODE_QUERIES.map(async ([type, sql]) => {
      const found = await selectAll<NodeRow>(db.prepare(sql).bind(propertyId));
      return found.map((row) => ({ type, row }));
    }),
  );
  const nodes = results.flat();
  return nodes
    .toSorted(
      (a, b) =>
        a.row.room_order - b.row.room_order ||
        a.row.room_name.localeCompare(b.row.room_name) ||
        a.row.room_id.localeCompare(b.row.room_id) ||
        KIND_ORDER[a.type] - KIND_ORDER[b.type] ||
        a.row.node_order - b.row.node_order ||
        a.row.name.localeCompare(b.row.name),
    )
    .map(({ type, row }) => ({
      type,
      id: row.id,
      name: row.name,
      roomId: row.room_id,
      roomName: row.room_name,
      verifiedAt: row.verified_at,
      verifiedBy: row.verified_by,
    }));
}

/**
 * Stamp one node seen on site at `at` by `by`. A stamp older than the one the
 * node already carries (a scan made offline, landing after a later one) is
 * kept out, so the record always says the latest time the node was seen.
 * Answers whether the stamp was written.
 */
export async function stampVerified(
  db: D1Database,
  type: AuditNodeType,
  id: string,
  at: string,
  by: string,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE ${TABLE[type]} SET verified_at = ?2, verified_by = ?3
       WHERE id = ?1 AND (verified_at IS NULL OR verified_at < ?2)`,
    )
    .bind(id, at, by)
    .run();
  return result.meta.changes > 0;
}

/** One node as the walk lists it, or null when it is not one of the property's. */
export async function getAuditNode(
  db: D1Database,
  propertyId: string,
  type: AuditNodeType,
  id: string,
): Promise<AuditNode | null> {
  const [, sql] = NODE_QUERIES.find(([kind]) => kind === type) ?? [];
  if (sql === undefined) {
    return null;
  }
  const alias = { room: 'r', rack: 'k', item: 'i', drop: 'd' }[type];
  const row = await selectOne<NodeRow>(
    db.prepare(`${sql} AND ${alias}.id = ?2`).bind(propertyId, id),
  );
  return row === null
    ? null
    : {
        type,
        id: row.id,
        name: row.name,
        roomId: row.room_id,
        roomName: row.room_name,
        verifiedAt: row.verified_at,
        verifiedBy: row.verified_by,
      };
}

/** A property's audit, or null when there is no such property. */
export async function getAuditWalk(db: D1Database, propertyId: string): Promise<AuditWalk | null> {
  const row = await selectOne<{
    audit_started_at: string | null;
    audit_started_by: string;
    audited_at: string | null;
  }>(
    db
      .prepare(
        'SELECT audit_started_at, audit_started_by, audited_at FROM properties WHERE id = ?1',
      )
      .bind(propertyId),
  );
  return row === null
    ? null
    : {
        startedAt: row.audit_started_at,
        startedBy: row.audit_started_by,
        finishedAt: row.audited_at,
      };
}

/** Start a property's audit at `at`, by `by`. */
export async function startAuditWalk(
  db: D1Database,
  propertyId: string,
  at: string,
  by: string,
): Promise<void> {
  await db
    .prepare('UPDATE properties SET audit_started_at = ?2, audit_started_by = ?3 WHERE id = ?1')
    .bind(propertyId, at, by)
    .run();
}

/** Finish a property's audit at `at`. */
export async function finishAuditWalk(
  db: D1Database,
  propertyId: string,
  at: string,
): Promise<void> {
  await db
    .prepare('UPDATE properties SET audited_at = ?2 WHERE id = ?1')
    .bind(propertyId, at)
    .run();
}
