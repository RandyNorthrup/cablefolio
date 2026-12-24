// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { CUSTOM_TYPE_DETAIL_KEY, CUSTOM_VALUES_DETAIL_KEY } from '../../shared/constants.ts';
import {
  customTypeSchema,
  customFieldsCompatible,
  customValuesSchema,
  customAssignmentIssues,
  type CustomType,
  type CustomTypeInput,
  type CustomTypePatch,
} from '../../shared/schemas/custom-type.ts';
import { conflict, invalid } from '../http/errors.ts';
import { newId } from './ids.ts';
import { buildUpdate, selectAll, selectOne, updateRow } from './sql.ts';
import { nowIso } from './time.ts';

// Custom asset types (migration 0052): an organization's own layouts (0107),
// read, assigned, and changed only within it. A type id from another
// organization is as unknown as one that does not exist, and a type's name is
// taken only within its own (0141, which left the old installation-wide UNIQUE
// on `retired_name`: every insert fills that column with the row's id).

interface TypeRow {
  id: string;
  name: string;
  target: string;
  fields: string;
  archived: number;
  used: number;
  created_at: string;
  updated_at: string;
}
function toType(row: TypeRow): CustomType {
  const fields: unknown = JSON.parse(row.fields);
  return z.parse(customTypeSchema, {
    id: row.id,
    name: row.name,
    target: row.target,
    fields,
    archived: row.archived === 1,
    used: row.used === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}
/** What the type columns are read as: the row without its organization, which the reader already knows. */
const TYPE_COLUMNS = 'id, name, target, fields, archived, used, created_at, updated_at';

export async function listCustomTypes(
  db: D1Database,
  organizationId: string,
): Promise<CustomType[]> {
  const rows = await selectAll<TypeRow>(
    db
      .prepare(
        `SELECT ${TYPE_COLUMNS} FROM custom_types WHERE organization_id = ?1 ORDER BY name COLLATE NOCASE, id`,
      )
      .bind(organizationId),
  );
  return rows.map((row) => toType(row));
}
/** One of the organization's types; null for another organization's, as for one that is not there. */
export async function getCustomType(
  db: D1Database,
  organizationId: string,
  id: string,
): Promise<CustomType | null> {
  const row = await selectOne<TypeRow>(
    db
      .prepare(`SELECT ${TYPE_COLUMNS} FROM custom_types WHERE id = ?1 AND organization_id = ?2`)
      .bind(id, organizationId),
  );
  return row === null ? null : toType(row);
}
/** The organization of the type holding an id, for a replayed create; null when no type holds it. */
export async function organizationOfCustomType(db: D1Database, id: string): Promise<string | null> {
  const row = await selectOne<{ organization_id: string }>(
    db.prepare('SELECT organization_id FROM custom_types WHERE id = ?1').bind(id),
  );
  return row?.organization_id ?? null;
}
/** Whether the organization already has a type of that name (the index of 0107, over the names of 0141). */
export async function customTypeNameTaken(
  db: D1Database,
  organizationId: string,
  name: string,
  exclude: string | null,
): Promise<boolean> {
  return (
    (await selectOne(
      db
        .prepare(
          `SELECT 1 FROM custom_types
           WHERE organization_id = ?1 AND name = ?2 COLLATE NOCASE AND id IS NOT ?3`,
        )
        .bind(organizationId, name, exclude),
    )) !== null
  );
}
export async function createCustomType(
  db: D1Database,
  organizationId: string,
  input: CustomTypeInput,
  id = newId(),
): Promise<CustomType> {
  const now = nowIso();
  await db
    .prepare(
      'INSERT INTO custom_types (id, retired_name, organization_id, name, target, fields, created_at, updated_at) VALUES (?1, ?1, ?2, ?3, ?4, ?5, ?6, ?6)',
    )
    .bind(id, organizationId, input.name, input.target, JSON.stringify(input.fields), now)
    .run();
  return { ...input, id, archived: false, createdAt: now, updatedAt: now };
}
export async function updateCustomType(
  db: D1Database,
  organizationId: string,
  id: string,
  patch: CustomTypePatch,
  ifMatch: string | null,
): Promise<CustomType | null> {
  const existing = await getCustomType(db, organizationId, id);
  if (existing === null) return null;
  const incompatible =
    patch.fields !== undefined && !customFieldsCompatible(existing.fields, patch.fields);
  if (incompatible && existing.used === true)
    throw conflict(
      'Existing field contracts must be preserved. Add optional fields, rename labels, or add choices; use a new layout for incompatible fields.',
    );
  const stored = {
    ...patch,
    ...(patch.fields === undefined ? {} : { fields: JSON.stringify(patch.fields) }),
    ...(patch.archived === undefined ? {} : { archived: patch.archived ? 1 : 0 }),
  };
  if (incompatible) {
    const { assignments, where, values } = buildUpdate(
      stored,
      { name: 'name', archived: 'archived', fields: 'fields' },
      nowIso(),
      id,
      ifMatch ?? existing.updatedAt,
    );
    const result = await db
      .prepare(`UPDATE custom_types SET ${assignments} WHERE ${where} AND used = 0`)
      .bind(...values)
      .run();
    return result.meta.changes > 0 ? await getCustomType(db, organizationId, id) : null;
  }
  return (await updateRow(
    db,
    'custom_types',
    id,
    stored,
    { name: 'name', archived: 'archived', fields: 'fields' },
    ifMatch ?? existing.updatedAt,
  ))
    ? await getCustomType(db, organizationId, id)
    : null;
}
/**
 * Archive blocks new assignments while existing records retain their exact
 * contract. The type must be one of the organization the record or device
 * belongs to (null when that cannot be found, which knows no type).
 */
export async function validateCustomValues(
  db: D1Database,
  organizationId: string | null,
  target: 'item' | 'record',
  id: string | null | undefined,
  values: unknown,
  previousId?: string | null,
): Promise<void> {
  const parsed = z.safeParse(customValuesSchema, values ?? {});
  if (!parsed.success)
    throw invalid('Custom values must be bounded text, finite numbers, or booleans');
  const definition =
    id == null || organizationId === null ? null : await getCustomType(db, organizationId, id);
  const issues = customAssignmentIssues(definition, target, id, parsed.data, previousId);
  if (issues.length > 0) throw invalid(issues.join('; '));
  if (definition === null) return;
  // Claim the exact field contract before any consumer can persist it. Once
  // assigned, incompatible edits remain blocked even after deletion because
  // historical and queued offline copies still rely on that contract.
  const claimed = await db
    .prepare(
      'UPDATE custom_types SET used = 1 WHERE id = ?1 AND fields = ?2 AND (archived = 0 OR id = ?3)',
    )
    .bind(definition.id, JSON.stringify(definition.fields), previousId ?? null)
    .run();
  if (claimed.meta.changes === 0)
    throw conflict('The custom asset type changed; reload it before saving');
}
export async function validateItemCustomValues(
  db: D1Database,
  organizationId: string | null,
  details: Readonly<Record<string, unknown>>,
  previous?: Readonly<Record<string, unknown>>,
): Promise<void> {
  const id = details[CUSTOM_TYPE_DETAIL_KEY];
  const before = previous?.[CUSTOM_TYPE_DETAIL_KEY];
  if (id !== undefined && typeof id !== 'string')
    throw invalid('Custom asset type must be an identifier');
  await validateCustomValues(
    db,
    organizationId,
    'item',
    id,
    details[CUSTOM_VALUES_DETAIL_KEY],
    typeof before === 'string' ? before : null,
  );
}
