// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { customValuesSchema } from '../../shared/schemas/custom-type.ts';
import {
  type ExpiringRecord,
  type RecordInput,
  type RecordKind,
  type RecordPatch,
  recordKindSchema,
} from '../../shared/schemas/record.ts';
import { organizationOfClient } from './clients.ts';
import { validateCustomValues } from './custom-types.ts';
import { newId } from './ids.ts';
import { buildUpdate, selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// The records table: one row per expiring thing that is not a device — an SSL
// certificate, a domain, a license, a contract, a warranty. Each belongs to a
// client by foreign key, so a client delete takes its records with it
// (migration 0042). The list leads with what expires soonest, so the row that
// needs a word is at the top.

interface RecordRow {
  id: string;
  client_id: string;
  property_id: string | null;
  custom_type_id: string | null;
  custom_values: string;
  kind: string;
  name: string;
  identifier: string;
  expires_on: string;
  renewal_notes: string;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  'id, client_id, kind, name, identifier, expires_on, renewal_notes, created_at, updated_at, property_id, custom_type_id, custom_values';
const ORDER = "ORDER BY (expires_on = ''), expires_on, lower(name), id";
const PATCH_COLUMNS = {
  customTypeId: 'custom_type_id',
  customValues: 'custom_values',
  kind: 'kind',
  name: 'name',
  identifier: 'identifier',
  expiresOn: 'expires_on',
  renewalNotes: 'renewal_notes',
} as const;

function toRecord(row: RecordRow): ExpiringRecord {
  return {
    id: row.id,
    clientId: row.client_id,
    propertyId: row.property_id,
    customTypeId: row.custom_type_id,
    customValues: z.parse(customValuesSchema, JSON.parse(row.custom_values)),
    kind: z.parse(recordKindSchema, row.kind),
    name: row.name,
    identifier: row.identifier,
    expiresOn: row.expires_on,
    renewalNotes: row.renewal_notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** A client's expiring records, the soonest to expire first. */
export async function listRecords(
  db: D1Database,
  clientId: string,
  propertyId: string | null = null,
): Promise<ExpiringRecord[]> {
  const rows = await selectAll<RecordRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM records WHERE client_id = ?1 AND property_id IS ?2 ${ORDER}`)
      .bind(clientId, propertyId),
  );
  return rows.map((row) => toRecord(row));
}

export async function getRecord(db: D1Database, id: string): Promise<ExpiringRecord | null> {
  const row = await selectOne<RecordRow>(
    db.prepare(`SELECT ${COLUMNS} FROM records WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toRecord(row);
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createRecord(
  db: D1Database,
  clientId: string,
  input: RecordInput,
  recordId: string = newId(),
  propertyId: string | null = null,
): Promise<ExpiringRecord> {
  await validateCustomValues(
    db,
    await organizationOfClient(db, clientId),
    'record',
    input.customTypeId,
    input.customValues,
  );
  const id = recordId;
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO records (${COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?9, ?10, ?11)`,
    )
    .bind(
      id,
      clientId,
      input.kind,
      input.name,
      input.identifier,
      input.expiresOn,
      input.renewalNotes,
      now,
      propertyId,
      input.customTypeId ?? null,
      JSON.stringify(input.customValues ?? {}),
    )
    .run();
  return {
    id,
    clientId,
    propertyId,
    ...input,
    customTypeId: input.customTypeId ?? null,
    customValues: input.customValues ?? {},
    createdAt: now,
    updatedAt: now,
  };
}

/** Apply a patch; null when no row matched, which `ifMatch` makes mean "stale". */
export async function updateRecord(
  db: D1Database,
  id: string,
  patch: RecordPatch,
  ifMatch: string | null = null,
): Promise<ExpiringRecord | null> {
  const existing = await getRecord(db, id);
  if (existing === null) {
    return null;
  }
  await validateCustomValues(
    db,
    await organizationOfClient(db, existing.clientId),
    'record',
    patch.customTypeId === undefined ? existing.customTypeId : patch.customTypeId,
    patch.customValues ?? existing.customValues,
    existing.customTypeId,
  );
  const stored = {
    ...patch,
    ...(patch.customValues === undefined
      ? {}
      : { customValues: JSON.stringify(patch.customValues) }),
  };
  const { assignments, where, values } = buildUpdate(stored, PATCH_COLUMNS, nowIso(), id, ifMatch);
  const result = await db
    .prepare(`UPDATE records SET ${assignments} WHERE ${where}`)
    .bind(...values)
    .run();
  return result.meta.changes > 0 ? await getRecord(db, id) : null;
}

/** Remove one record; the row as it was, or null when there was none. */
export async function deleteRecord(db: D1Database, id: string): Promise<ExpiringRecord | null> {
  const record = await getRecord(db, id);
  if (record === null) {
    return null;
  }
  await db.prepare('DELETE FROM records WHERE id = ?1').bind(id).run();
  return record;
}

/** The record of this kind and name filed at this client or property, whatever its case, or null. */
export async function recordIdNamed(
  db: D1Database,
  clientId: string,
  propertyId: string | null,
  kind: RecordKind,
  name: string,
): Promise<string | null> {
  const row = await selectOne<{ id: string }>(
    db
      .prepare(
        `SELECT id FROM records WHERE client_id = ?1 AND property_id IS ?2 AND kind = ?3
           AND lower(trim(name)) = lower(trim(?4)) ORDER BY created_at, id LIMIT 1`,
      )
      .bind(clientId, propertyId, kind, name),
  );
  return row?.id ?? null;
}
