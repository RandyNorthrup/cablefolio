// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// Per-organization wrapped data encryption keys (migration 0128). The
// repository never sees plaintext key bytes: it stores and returns values
// sealed under the platform CREDENTIAL_KEY (`v1.<iv>.<ct>`). Concurrent first
// writes race cleanly via INSERT OR IGNORE + re-select. Key rotation is
// crash-safe: `beginOrganizationKeyRotation` writes the new wrapped key while
// keeping the prior one in `previous_key_sealed` only when no rotation is
// already in flight, so retrying after an interrupted Worker resumes re-sealing
// onto the current version without discarding the old key.

export interface OrganizationKeyRecord {
  readonly organizationId: string;
  readonly keySealed: string;
  readonly previousKeySealed: string | null;
  readonly version: number;
  readonly createdAt: string;
  readonly rotatedAt: string;
}

interface OrganizationKeyRow {
  organization_id: string;
  key_sealed: string;
  previous_key_sealed: string | null;
  version: number;
  created_at: string;
  rotated_at: string;
}

const COLUMNS = 'organization_id, key_sealed, previous_key_sealed, version, created_at, rotated_at';

function toRecord(row: OrganizationKeyRow): OrganizationKeyRecord {
  return {
    organizationId: row.organization_id,
    keySealed: row.key_sealed,
    previousKeySealed: row.previous_key_sealed,
    version: row.version,
    createdAt: row.created_at,
    rotatedAt: row.rotated_at,
  };
}

/** One organization's wrapped data key row, or null before its first secret (or after shredding). */
export async function getOrganizationKey(
  db: D1Database,
  organizationId: string,
): Promise<OrganizationKeyRecord | null> {
  const row = await selectOne<OrganizationKeyRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM organization_keys WHERE organization_id = ?1`)
      .bind(organizationId),
  );
  return row === null ? null : toRecord(row);
}

/** Every organization's wrapped data key, for platform KEK rotation. */
export async function listOrganizationKeys(db: D1Database): Promise<OrganizationKeyRecord[]> {
  const rows = await selectAll<OrganizationKeyRow>(
    db.prepare(`SELECT ${COLUMNS} FROM organization_keys ORDER BY organization_id`),
  );
  return rows.map((row) => toRecord(row));
}

/** When the organization's key was crypto-shredded, or null when active (or missing). */
export async function getOrganizationKeyShreddedAt(
  db: D1Database,
  organizationId: string,
): Promise<string | null> {
  const row = await selectOne<{ key_shredded_at: string | null }>(
    db.prepare('SELECT key_shredded_at FROM organizations WHERE id = ?1').bind(organizationId),
  );
  return row?.key_shredded_at ?? null;
}

/** Whether the organization's encryption key has been permanently destroyed. */
export async function isOrganizationKeyShredded(
  db: D1Database,
  organizationId: string,
): Promise<boolean> {
  return (await getOrganizationKeyShreddedAt(db, organizationId)) !== null;
}

/**
 * Store the organization's initial wrapped data key unless one already exists
 * (race-safe under concurrent first writes) or the organization was shredded.
 * Returns the winning row, or null when the organization does not exist or its
 * key was shredded.
 */
export async function insertOrganizationKey(
  db: D1Database,
  organizationId: string,
  keySealed: string,
): Promise<OrganizationKeyRecord | null> {
  const at = nowIso();
  await db
    .prepare(
      `INSERT OR IGNORE INTO organization_keys
         (organization_id, key_sealed, previous_key_sealed, version, created_at, rotated_at)
       SELECT ?1, ?2, NULL, 1, ?3, ?3
       FROM organizations
       WHERE id = ?1 AND key_shredded_at IS NULL`,
    )
    .bind(organizationId, keySealed, at)
    .run();
  return await getOrganizationKey(db, organizationId);
}

/**
 * Start a per-organization rotation by moving `key_sealed` into
 * `previous_key_sealed`, installing `nextKeySealed`, and bumping `version`.
 * If a previous rotation was interrupted (`previous_key_sealed IS NOT NULL`),
 * the existing in-flight state is kept untouched and returned so the caller
 * resumes moving rows onto the current key without dropping the prior one.
 * Returns null if the organization has no key row yet.
 */
export async function beginOrganizationKeyRotation(
  db: D1Database,
  organizationId: string,
  nextKeySealed: string,
): Promise<OrganizationKeyRecord | null> {
  const at = nowIso();
  await db
    .prepare(
      `UPDATE organization_keys
       SET previous_key_sealed = key_sealed,
           key_sealed = ?2,
           version = version + 1,
           rotated_at = ?3
       WHERE organization_id = ?1 AND previous_key_sealed IS NULL`,
    )
    .bind(organizationId, nextKeySealed, at)
    .run();
  return await getOrganizationKey(db, organizationId);
}

/**
 * Clear `previous_key_sealed` once every readable row is sealed under key
 * `version`, the one the rotation began. A run that ends late, after another
 * rotation has begun, clears nothing: the key kept then is the one that
 * rotation's rows still need.
 */
export async function finishOrganizationKeyRotation(
  db: D1Database,
  organizationId: string,
  version: number,
): Promise<void> {
  await db
    .prepare(
      'UPDATE organization_keys SET previous_key_sealed = NULL WHERE organization_id = ?1 AND version = ?2',
    )
    .bind(organizationId, version)
    .run();
}

/**
 * Replace the wrapped key ciphertexts during a platform KEK rotation without
 * changing version, only while they are still the ones `read` holds. False
 * when a rotation of the organization's own key got in between: writing then
 * would throw away the key it installed, and all that is sealed under it.
 */
export async function replaceWrappedOrganizationKey(
  db: D1Database,
  read: OrganizationKeyRecord,
  keySealed: string,
  previousKeySealed: string | null,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE organization_keys
       SET key_sealed = ?2, previous_key_sealed = ?3
       WHERE organization_id = ?1 AND key_sealed = ?4 AND previous_key_sealed IS ?5`,
    )
    .bind(read.organizationId, keySealed, previousKeySealed, read.keySealed, read.previousKeySealed)
    .run();
  return result.meta.changes === 1;
}

/**
 * Permanently destroy the organization's wrapped data key and record the
 * shredding timestamp atomically (crypto-shredding).
 */
export async function shredOrganizationKey(
  db: D1Database,
  organizationId: string,
  at: string = nowIso(),
): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM organization_keys WHERE organization_id = ?1').bind(organizationId),
    db
      .prepare('UPDATE organizations SET key_shredded_at = ?2, updated_at = ?2 WHERE id = ?1')
      .bind(organizationId, at),
  ]);
}
