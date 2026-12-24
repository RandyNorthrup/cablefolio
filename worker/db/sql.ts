// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { nowIso } from './time.ts';

// Small helpers over D1's prepared statements so repositories stay readable.
// Table and column names only ever come from the typed allowlists below; user
// input reaches SQL exclusively through bound parameters.

/**
 * A result column naming the account `idColumn` holds by its display name as
 * it is now: '' when the account has none, or is gone (the key is then null).
 * A row that copied the username when it was written reads this beside it,
 * so a page names the person the way the header names them (`shownName` in
 * shared/schemas/user.ts: the display name, else the username). Both
 * arguments come from the repository's own constants, never from input.
 */
export function displayNameColumn(idColumn: string, alias: string): string {
  return `coalesce((SELECT display_name FROM users WHERE users.id = ${idColumn}), '') AS ${alias}`;
}

export async function selectAll<T>(statement: D1PreparedStatement): Promise<T[]> {
  const { results } = await statement.all<T>();
  return results;
}

export async function selectOne<T>(statement: D1PreparedStatement): Promise<T | null> {
  return await statement.first<T>();
}

/**
 * `IN (…)` over a list of ids bound as one JSON value at `?parameter`. D1 binds
 * at most a hundred values to a statement, so an id per placeholder works until
 * an organization has its hundred and first rack.
 */
export function within(parameter: number): string {
  return `IN (SELECT value FROM json_each(?${String(parameter)}))`;
}

export type ChildTable =
  | 'properties'
  | 'rooms'
  | 'racks'
  | 'rack_reservations'
  | 'items'
  | 'cable_drops'
  | 'pathways'
  | 'vlans'
  | 'wlans'
  | 'circuits'
  | 'dante_routes'
  | 'stock_places'
  | 'checklist_templates';
export type ParentColumn =
  'client_id' | 'property_id' | 'parent_room_id' | 'room_id' | 'rack_id' | 'organization_id';

/**
 * Next sort position among the siblings under one parent (a top-level room's
 * parent room is null). A stock place or a checklist template belongs to its
 * organization rather than to a node (0107), so its siblings are the
 * organization's.
 */
export async function nextSortOrder(
  db: D1Database,
  table: ChildTable,
  parentColumn: ParentColumn,
  parentId: string | null,
): Promise<number> {
  const bound = parentId !== null;
  const where = ` WHERE ${bound ? `${parentColumn} = ?1` : `${parentColumn} IS NULL`}`;
  const statement = db.prepare(
    `SELECT coalesce(max(sort_order), -1) + 1 AS next FROM ${table}${where}`,
  );
  const row = await (bound ? statement.bind(parentId) : statement).first<{
    next: number;
  }>();
  return row?.next ?? 0;
}

/**
 * Build an UPDATE of one row from a patch object. `columns` maps each
 * allowed patch key to its column; keys absent from the patch are left
 * untouched. `updated_at` is set unless `updatedAt` is null, which is how a
 * table that keeps no stamp of its own is written (see `updateUnstamped`).
 *
 * `ifMatch` is the `updated_at` the caller last saw (worker/http/preconditions.ts):
 * when it is given it becomes part of the WHERE clause, so the freshness
 * check and the write are one statement and no other request can land
 * between them. A statement whose WHERE matched nothing wrote nothing, which
 * is what the 412 is built from.
 */
export function buildUpdate(
  patch: Readonly<Record<string, unknown>>,
  columns: Readonly<Record<string, string>>,
  updatedAt: string | null,
  id: string,
  ifMatch: string | null = null,
): { readonly assignments: string; readonly where: string; readonly values: unknown[] } {
  const assignments: string[] = [];
  const values: unknown[] = [];
  for (const [key, column] of Object.entries(columns)) {
    if (Object.hasOwn(patch, key) && patch[key] !== undefined) {
      values.push(patch[key]);
      assignments.push(`${column} = ?${String(values.length)}`);
    }
  }
  if (updatedAt !== null) {
    values.push(updatedAt);
    assignments.push(`updated_at = ?${String(values.length)}`);
  }
  values.push(id);
  const conditions = [`id = ?${String(values.length)}`];
  if (ifMatch !== null) {
    values.push(ifMatch);
    conditions.push(`updated_at = ?${String(values.length)}`);
  }
  return { assignments: assignments.join(', '), where: conditions.join(' AND '), values };
}

/** Tables a row of which is patched field by field through `patchRow`. */
export type PatchableTable = 'items' | 'item_presets';

/** Tables a row of which is patched field by field through `updateRow`. */
export type UpdatableTable =
  | 'custom_types'
  | 'connections'
  | 'clients'
  | 'properties'
  | 'rooms'
  | 'racks'
  | 'rack_reservations'
  | 'cable_drops'
  | 'vlans'
  | 'wlans'
  | 'circuits'
  | 'dante_routes'
  | 'ip_reservations'
  | 'topology_views'
  | 'stock_places'
  | 'checklist_templates'
  | 'backup_destinations';

/**
 * Apply a patch to one row by id, guarded by `ifMatch`, and say whether a
 * row was written. Every node repository patches its table the same way, so
 * the statement is written once here rather than eight times.
 */
export async function updateRow(
  db: D1Database,
  table: UpdatableTable,
  id: string,
  patch: Readonly<Record<string, unknown>>,
  columns: Readonly<Record<string, string>>,
  ifMatch: string | null = null,
): Promise<boolean> {
  const { assignments, where, values } = buildUpdate(patch, columns, nowIso(), id, ifMatch);
  const result = await db
    .prepare(`UPDATE ${table} SET ${assignments} WHERE ${where}`)
    .bind(...values)
    .run();
  return result.meta.changes > 0;
}

/**
 * Tables whose rows keep no `updated_at` of their own: a checklist step and a
 * work-order line are stamped through the list above them, which is the row a
 * reader's precondition is checked against.
 */
export type UnstampedTable = 'checklist_items' | 'work_order_lines';

/**
 * Apply a patch to one row of a table with no `updated_at` column. `columns`
 * maps each patch key to its column exactly as `updateRow` does; a patch that
 * names no column writes nothing rather than a statement with an empty SET.
 * There is no `ifMatch` here: these rows are read and guarded through their
 * parent, so there is no stamp of their own to check against.
 */
export async function updateUnstamped(
  db: D1Database,
  table: UnstampedTable,
  id: string,
  patch: Readonly<Record<string, unknown>>,
  columns: Readonly<Record<string, string>>,
): Promise<void> {
  const { assignments, where, values } = buildUpdate(patch, columns, null, id);
  if (assignments === '') {
    return;
  }
  await db
    .prepare(`UPDATE ${table} SET ${assignments} WHERE ${where}`)
    .bind(...values)
    .run();
}

/**
 * Update one row by id from a patch object: the named fields are stringified
 * on the way to their JSON columns, fields the patch does not mention are
 * left alone, and `updated_at` is stamped. An item and a preset record the
 * same typed `details` and `extras`, so they share this statement rather
 * than each writing it out. Answers whether a row was written, which is
 * false when `ifMatch` named a version the row no longer has.
 */
export async function patchRow(
  db: D1Database,
  table: PatchableTable,
  id: string,
  patch: Readonly<Record<string, unknown>>,
  columns: Readonly<Record<string, string>>,
  jsonFields: readonly string[],
  ifMatch: string | null = null,
): Promise<boolean> {
  const stored: Record<string, unknown> = { ...patch };
  for (const field of jsonFields) {
    if (patch[field] !== undefined) {
      stored[field] = JSON.stringify(patch[field]);
    }
  }
  const { assignments, where, values } = buildUpdate(stored, columns, nowIso(), id, ifMatch);
  const result = await db
    .prepare(`UPDATE ${table} SET ${assignments} WHERE ${where}`)
    .bind(...values)
    .run();
  return result.meta.changes > 0;
}
