// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ScopeType, subtreeCte } from './scope.ts';
import { selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// Encrypted records, one row per owning node: a device's credentials in
// `item_credentials`, a property's access codes in `property_access`. The
// repository never sees a plaintext: it stores and returns the sealed value
// (worker/crypto/aead.ts) and leaves opening it to the route that has the
// key. Both tables have the same shape, so one set of statements serves
// them; the table is named by the caller and the owner column follows.

/** The tables holding one sealed value per owner. */
export type SealedTable = 'item_credentials' | 'property_access';

const OWNER_COLUMN: Readonly<Record<SealedTable, string>> = {
  item_credentials: 'item_id',
  property_access: 'property_id',
};

export interface SealedCredentials {
  /** The item or property the row belongs to. */
  readonly ownerId: string;
  readonly sealed: string;
  readonly updatedAt: string;
}

interface CredentialRow {
  owner_id: string;
  sealed: string;
  updated_at: string;
}

function toSealed(row: CredentialRow): SealedCredentials {
  return { ownerId: row.owner_id, sealed: row.sealed, updatedAt: row.updated_at };
}

function columns(table: SealedTable): string {
  return `${OWNER_COLUMN[table]} AS owner_id, sealed, updated_at`;
}

export async function getSealedCredentials(
  db: D1Database,
  ownerId: string,
  table: SealedTable = 'item_credentials',
): Promise<SealedCredentials | null> {
  const row = await selectOne<CredentialRow>(
    db
      .prepare(`SELECT ${columns(table)} FROM ${table} WHERE ${OWNER_COLUMN[table]} = ?1`)
      .bind(ownerId),
  );
  return row === null ? null : toSealed(row);
}

/**
 * Which devices under a node have credentials stored, and when each was last
 * changed — never the sealed value, and never a plaintext. The item page
 * shows exactly this ("Stored, updated …"), so an offline copy needs it to
 * be able to say the same thing rather than claim there is nothing there.
 */
export async function listSealedItemsUnder(
  db: D1Database,
  type: ScopeType,
  id: string,
): Promise<{ readonly itemId: string; readonly updatedAt: string }[]> {
  const rows = await selectAll<{ item_id: string; updated_at: string }>(
    db
      .prepare(
        `${subtreeCte(type)}
         SELECT item_id, updated_at FROM item_credentials
         WHERE item_id IN (SELECT id FROM item_set) ORDER BY item_id`,
      )
      .bind(id),
  );
  return rows.map((row) => ({ itemId: row.item_id, updatedAt: row.updated_at }));
}

export interface OwnedSealedCredentials extends SealedCredentials {
  readonly organizationId: string;
}

const ORGANIZATION_JOIN: Readonly<Record<SealedTable, string>> = {
  item_credentials: `JOIN items i ON i.id = t.item_id
    JOIN properties p ON p.id = i.property_id
    JOIN clients c ON c.id = p.client_id`,
  property_access: `JOIN properties p ON p.id = t.property_id
    JOIN clients c ON c.id = p.client_id`,
};

/** Every row of a table (or one organization's rows), for re-sealing under a new key. */
export async function listSealedCredentials(
  db: D1Database,
  table: SealedTable = 'item_credentials',
  organizationId?: string,
): Promise<OwnedSealedCredentials[]> {
  const owner = OWNER_COLUMN[table];
  const base = `SELECT t.${owner} AS owner_id, t.sealed, t.updated_at, c.organization_id
    FROM ${table} t ${ORGANIZATION_JOIN[table]}`;
  const statement =
    organizationId === undefined
      ? db.prepare(`${base} ORDER BY t.${owner}`)
      : db.prepare(`${base} WHERE c.organization_id = ?1 ORDER BY t.${owner}`).bind(organizationId);
  const rows = await selectAll<CredentialRow & { organization_id: string }>(statement);
  return rows.map((row) => ({ ...toSealed(row), organizationId: row.organization_id }));
}

/** Insert or replace the sealed value for an owner; returns the row as stored. */
export async function putSealedCredentials(
  db: D1Database,
  ownerId: string,
  sealed: string,
  updatedBy: string,
  table: SealedTable = 'item_credentials',
): Promise<SealedCredentials> {
  const updatedAt = nowIso();
  const owner = OWNER_COLUMN[table];
  await db
    .prepare(
      `INSERT INTO ${table} (${owner}, sealed, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (${owner}) DO UPDATE SET sealed = excluded.sealed, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    )
    .bind(ownerId, sealed, updatedAt, updatedBy)
    .run();
  return { ownerId, sealed, updatedAt };
}

/**
 * Re-seal one row in place without touching who or when it was last edited,
 * only while it still holds `was`: a value saved meanwhile is never put back.
 */
export async function replaceSealedCredentials(
  db: D1Database,
  ownerId: string,
  was: string,
  sealed: string,
  table: SealedTable = 'item_credentials',
): Promise<void> {
  await db
    .prepare(`UPDATE ${table} SET sealed = ?2 WHERE ${OWNER_COLUMN[table]} = ?1 AND sealed = ?3`)
    .bind(ownerId, sealed, was)
    .run();
}

/** Remove the row; true when there was one. */
export async function deleteSealedCredentials(
  db: D1Database,
  ownerId: string,
  table: SealedTable = 'item_credentials',
): Promise<boolean> {
  const result = await db
    .prepare(`DELETE FROM ${table} WHERE ${OWNER_COLUMN[table]} = ?1`)
    .bind(ownerId)
    .run();
  return result.meta.changes > 0;
}
