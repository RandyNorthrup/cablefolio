// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { nodeTypeSchema } from '../../shared/schemas/common.ts';
import {
  type SyncEntry,
  type SyncNodeType,
  type SyncRemoval,
  syncNodeTypeSchema,
} from '../../shared/schemas/sync.ts';
import { type EstateScope, scopedPrepare } from './scope.ts';
import { selectAll } from './sql.ts';

// What has moved since a moment, for a device refreshing a copy it keeps.
//
// Everything a signed-in account may read, it may read all of: this is one
// technician's own map, and no route filters rows by account (roles decide
// who may delete or manage, never who may see). So the manifest is the whole
// map's recent movement, and the client keeps only the properties it asked
// for.

/** The table behind each node type the manifest reports by version. */
const VERSIONED_TABLES: Readonly<Record<SyncNodeType, string>> = {
  client: 'clients',
  property: 'properties',
  room: 'rooms',
  rack: 'racks',
  item: 'items',
  drop: 'cable_drops',
  vlan: 'vlans',
  contact: 'contacts',
  checklist: 'checklists',
};

/**
 * The actions that stand for a row moving in a table the manifest already
 * reads by version. Everything else on a node — a note, a photo, a file, a
 * link, a power feed — leaves its row untouched. These are the app's own
 * words, not anything a request carries, so they go into the statement as
 * written rather than as bound parameters.
 */
const OWN_ROW_ACTIONS = ['created', 'updated', 'deleted'];
const OWN_ROW_ACTION_LIST = OWN_ROW_ACTIONS.map((action) => `'${action}'`).join(', ');

interface ChangedRow {
  type: string;
  id: string;
  updated_at: string;
}

/**
 * Every versioned row whose `updated_at` is after `since`, oldest change
 * first, at most `limit` of them. Oldest first matters: a truncated answer
 * is still a prefix a client can act on and ask again from.
 *
 * One statement per table rather than one compound SELECT over all nine:
 * D1's SQLite refuses a compound of this many terms ("too many terms in
 * compound SELECT"). They go in a single `db.batch`, so it is still one
 * round trip, and each is answered by the table's own index on `updated_at`.
 */
export async function changedSince(
  db: D1Database,
  since: string,
  limit: number,
  scope: EstateScope,
): Promise<SyncEntry[]> {
  const prepare = scopedPrepare(db, scope);
  const tables = Object.entries(VERSIONED_TABLES);
  const results = await db.batch<ChangedRow>(
    tables.map(([type, table]) =>
      prepare(
        `SELECT '${type}' AS type, id, updated_at FROM ${table}
           WHERE updated_at > ?1 ORDER BY updated_at, id LIMIT ?2`,
      ).bind(since, limit),
    ),
  );
  const rows = results.flatMap((result) => result.results);
  rows.sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id));
  return rows.slice(0, limit).map((row) => ({
    type: z.parse(syncNodeTypeSchema, row.type),
    id: row.id,
    updatedAt: row.updated_at,
  }));
}

interface RemovalRow {
  node_type: string;
  node_id: string;
  at: string;
}

/**
 * Every node a delete removed since `since`. A cascade writes one row for
 * the node it was asked to remove and none for what went with it, so a
 * client that keeps a subtree drops the whole of it when its root appears
 * here.
 */
export async function deletedSince(
  db: D1Database,
  since: string,
  limit: number,
  scope: EstateScope,
): Promise<SyncRemoval[]> {
  const prepare = scopedPrepare(db, scope);
  const rows = await selectAll<RemovalRow>(
    prepare(
      `SELECT node_type, node_id, at FROM changes
         WHERE action = 'deleted' AND at > ?1 ORDER BY at, id LIMIT ?2`,
    ).bind(since, limit),
  );
  return rows.map((row) => ({
    type: z.parse(nodeTypeSchema, row.node_type),
    id: row.node_id,
    at: row.at,
  }));
}

/**
 * The nodes something changed under since `since` without moving a row the
 * manifest reads: a note, photo, file, link, or power feed added, archived,
 * or removed. A kept copy holding one of these refreshes its property in
 * full, because there is no version to compare instead.
 */
export async function touchedSince(
  db: D1Database,
  since: string,
  limit: number,
  scope: EstateScope,
): Promise<string[]> {
  const prepare = scopedPrepare(db, scope);
  const rows = await selectAll<{ node_id: string }>(
    prepare(
      `SELECT DISTINCT node_id FROM changes
         WHERE at > ?1 AND action NOT IN (${OWN_ROW_ACTION_LIST})
         UNION SELECT property_id AS node_id FROM items WHERE json_extract(details, '$.customType') IN (SELECT id FROM custom_types WHERE updated_at > ?1)
         UNION SELECT property_id AS node_id FROM records WHERE property_id IS NOT NULL AND custom_type_id IN (SELECT id FROM custom_types WHERE updated_at > ?1)
         LIMIT ?2`,
    ).bind(since, limit),
  );
  return rows.map((row) => row.node_id);
}
