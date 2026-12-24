// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  type ServiceEntry,
  type ServiceEntryInput,
  type ServiceEntryPatch,
  serviceKindSchema,
  serviceStatusSchema,
} from '../../shared/schemas/service-entry.ts';
import { newId } from './ids.ts';
import { type ScopeType, subtreeCte } from './scope.ts';
import { buildUpdate, selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// Service entries on a device: visits, inspections, repairs, and deficiencies.
// One row per entry, keyed by the device it is about and taken with it by the
// foreign key — there is nothing for the cascade to do. The writer is kept as
// the account id for joins plus the username and display name copied at the
// time, so the row still reads once the account is gone (the shape work_orders
// uses).

interface ServiceRow {
  id: string;
  item_id: string;
  kind: string;
  status: string;
  occurred_on: string | null;
  summary: string;
  notes: string;
  technician: string;
  user_id: string | null;
  username: string;
  display_name: string;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  'id, item_id, kind, status, occurred_on, summary, notes, technician, user_id, username, display_name, created_at, updated_at';
/** The newest work first; an entry with no date sits after the dated ones. */
const ORDER = 'ORDER BY (occurred_on IS NULL), occurred_on DESC, created_at DESC, id';
const PATCH_COLUMNS = {
  kind: 'kind',
  status: 'status',
  occurredOn: 'occurred_on',
  summary: 'summary',
  notes: 'notes',
  technician: 'technician',
} as const;

function toEntry(row: ServiceRow): ServiceEntry {
  return {
    id: row.id,
    itemId: row.item_id,
    kind: z.parse(serviceKindSchema, row.kind),
    status: z.parse(serviceStatusSchema, row.status),
    occurredOn: row.occurred_on,
    summary: row.summary,
    notes: row.notes,
    technician: row.technician,
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** A device's service history, the most recent work first. */
export async function listServiceEntries(db: D1Database, itemId: string): Promise<ServiceEntry[]> {
  const rows = await selectAll<ServiceRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM item_service_entries WHERE item_id = ?1 ${ORDER}`)
      .bind(itemId),
  );
  return rows.map((row) => toEntry(row));
}

export async function getServiceEntry(db: D1Database, id: string): Promise<ServiceEntry | null> {
  const row = await selectOne<ServiceRow>(
    db.prepare(`SELECT ${COLUMNS} FROM item_service_entries WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toEntry(row);
}

/** Who wrote the entry: the account, with its name copied for when it is gone. */
export interface ServiceAuthor {
  readonly userId: string;
  readonly username: string;
  readonly displayName: string;
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createServiceEntry(
  db: D1Database,
  itemId: string,
  input: ServiceEntryInput,
  author: ServiceAuthor,
  entryId: string = newId(),
): Promise<ServiceEntry> {
  const id = entryId;
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO item_service_entries (${COLUMNS})
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)`,
    )
    .bind(
      id,
      itemId,
      input.kind,
      input.status,
      input.occurredOn,
      input.summary,
      input.notes,
      input.technician,
      author.userId,
      author.username,
      author.displayName,
      now,
    )
    .run();
  return {
    id,
    itemId,
    ...input,
    userId: author.userId,
    username: author.username,
    displayName: author.displayName,
    createdAt: now,
    updatedAt: now,
  };
}

/** Apply a patch; null when no row matched, which `ifMatch` makes mean "stale". */
export async function updateServiceEntry(
  db: D1Database,
  id: string,
  patch: ServiceEntryPatch,
  ifMatch: string | null = null,
): Promise<ServiceEntry | null> {
  const { assignments, where, values } = buildUpdate(patch, PATCH_COLUMNS, nowIso(), id, ifMatch);
  const result = await db
    .prepare(`UPDATE item_service_entries SET ${assignments} WHERE ${where}`)
    .bind(...values)
    .run();
  return result.meta.changes > 0 ? await getServiceEntry(db, id) : null;
}

/** Remove one entry; the row as it was, or null when there was none. */
export async function deleteServiceEntry(db: D1Database, id: string): Promise<ServiceEntry | null> {
  const entry = await getServiceEntry(db, id);
  if (entry === null) {
    return null;
  }
  await db.prepare('DELETE FROM item_service_entries WHERE id = ?1').bind(id).run();
  return entry;
}

/**
 * Every service entry on a device under the node, for the report. The
 * subtree CTE gives the properties, and a device belongs to one outright.
 */
export async function listServiceEntriesUnder(
  db: D1Database,
  type: ScopeType,
  id: string,
): Promise<ServiceEntry[]> {
  const rows = await selectAll<ServiceRow>(
    db
      .prepare(
        `${subtreeCte(type)}
         SELECT ${COLUMNS} FROM item_service_entries
         WHERE item_id IN (SELECT id FROM items WHERE property_id IN (SELECT id FROM property_set))
         ${ORDER}`,
      )
      .bind(id),
  );
  return rows.map((row) => toEntry(row));
}
