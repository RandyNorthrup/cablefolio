// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  GUEST_PASS_LIST_LIMIT,
  SHARE_PREFIX_LENGTH,
  SHARE_SECRET_BYTES,
  SHARE_SECRET_MAX_LENGTH,
} from '../../shared/constants.ts';
import {
  type GuestPass,
  type GuestPassPermission,
  guestPassPermissionSchema,
} from '../../shared/schemas/guest-pass.ts';
import { sha256Hex } from '../crypto/hex.ts';
import { mintSecret } from '../crypto/secret.ts';
import { newId } from './ids.ts';
import { displayNameColumn, selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// Time-limited guest contributor passes on one property (migration 0136, SaaS
// Business tier). Mirrors `worker/db/share-links.ts`: only the SHA-256 digest
// of the secret is kept (`token_hash`), and no query in this repository ever
// returns `token_hash`.

interface GuestPassRow {
  id: string;
  property_id: string;
  prefix: string;
  guest_name: string;
  guest_email: string;
  scope_note: string;
  permissions: string;
  created_by: string | null;
  created_by_username: string;
  created_by_display_name: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  revoked_by: string | null;
  revoked_by_username: string;
  last_used_at: string | null;
  contribution_count: number;
}

const COLUMNS = `id, property_id, prefix, guest_name, guest_email, scope_note, permissions,
  created_by, created_by_username, created_at, expires_at,
  revoked_at, revoked_by, revoked_by_username, last_used_at, contribution_count,
  ${displayNameColumn('guest_passes.created_by', 'created_by_display_name')}`;

function toGuestPass(row: GuestPassRow): GuestPass {
  return {
    id: row.id,
    propertyId: row.property_id,
    prefix: row.prefix,
    guestName: row.guest_name,
    guestEmail: row.guest_email,
    scopeNote: row.scope_note,
    permissions: z.parse(guestPassPermissionSchema, row.permissions),
    createdBy: row.created_by,
    createdByUsername: row.created_by_username,
    createdByDisplayName: row.created_by_display_name,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    revokedBy: row.revoked_by,
    revokedByUsername: row.revoked_by_username,
    lastUsedAt: row.last_used_at,
    contributionCount: row.contribution_count,
  };
}

/** List a property's guest passes, newest first. */
export async function listGuestPasses(db: D1Database, propertyId: string): Promise<GuestPass[]> {
  const rows = await selectAll<GuestPassRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM guest_passes
         WHERE property_id = ?1
         ORDER BY created_at DESC, id DESC
         LIMIT ?2`,
      )
      .bind(propertyId, GUEST_PASS_LIST_LIMIT),
  );
  return rows.map((row) => toGuestPass(row));
}

export async function getGuestPass(db: D1Database, id: string): Promise<GuestPass | null> {
  const row = await selectOne<GuestPassRow>(
    db.prepare(`SELECT ${COLUMNS} FROM guest_passes WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toGuestPass(row);
}

export interface NewGuestPass {
  readonly propertyId: string;
  readonly guestName: string;
  readonly guestEmail: string;
  readonly scopeNote: string;
  readonly permissions: GuestPassPermission;
  readonly expiresAt: string;
  readonly createdBy: string;
  readonly createdByUsername: string;
  readonly createdByDisplayName: string;
}

/** Mint a guest contributor pass. The raw `secret` is returned once and never stored. */
export async function createGuestPass(
  db: D1Database,
  input: NewGuestPass,
  createdAt: string = nowIso(),
): Promise<{ readonly guest: GuestPass; readonly secret: string }> {
  const { secret, hash, prefix } = await mintSecret({
    bytes: SHARE_SECRET_BYTES,
    displayLength: SHARE_PREFIX_LENGTH,
  });
  const id = newId();
  await db
    .prepare(
      `INSERT INTO guest_passes
         (id, property_id, token_hash, prefix, guest_name, guest_email, scope_note, permissions,
          created_by, created_by_username, created_at, expires_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
    )
    .bind(
      id,
      input.propertyId,
      hash,
      prefix,
      input.guestName,
      input.guestEmail,
      input.scopeNote,
      input.permissions,
      input.createdBy,
      input.createdByUsername,
      createdAt,
      input.expiresAt,
    )
    .run();
  return {
    secret,
    guest: {
      id,
      propertyId: input.propertyId,
      prefix,
      guestName: input.guestName,
      guestEmail: input.guestEmail,
      scopeNote: input.scopeNote,
      permissions: input.permissions,
      createdBy: input.createdBy,
      createdByUsername: input.createdByUsername,
      createdByDisplayName: input.createdByDisplayName,
      createdAt,
      expiresAt: input.expiresAt,
      revokedAt: null,
      revokedBy: null,
      revokedByUsername: '',
      lastUsedAt: null,
      contributionCount: 0,
    },
  };
}

/** Look up a guest pass by the secret presented in `/share/guest/:secret`. */
export async function findGuestPassBySecret(
  db: D1Database,
  secret: string,
): Promise<GuestPass | null> {
  if (secret === '' || secret.length > SHARE_SECRET_MAX_LENGTH) {
    return null;
  }
  const hash = await sha256Hex(secret);
  const row = await selectOne<GuestPassRow>(
    db.prepare(`SELECT ${COLUMNS} FROM guest_passes WHERE token_hash = ?1`).bind(hash),
  );
  return row === null ? null : toGuestPass(row);
}

/** Revoke an active guest pass. Returns false when absent or already revoked. */
export async function revokeGuestPass(
  db: D1Database,
  id: string,
  revokedBy: string,
  revokedByUsername: string,
  revokedAt: string = nowIso(),
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE guest_passes
       SET revoked_at = ?2, revoked_by = ?3, revoked_by_username = ?4
       WHERE id = ?1 AND revoked_at IS NULL`,
    )
    .bind(id, revokedAt, revokedBy, revokedByUsername)
    .run();
  return result.meta.changes > 0;
}

/** Record one accepted guest contribution against the pass. */
export async function recordGuestContribution(
  db: D1Database,
  id: string,
  at: string = nowIso(),
): Promise<void> {
  await db
    .prepare(
      `UPDATE guest_passes
       SET contribution_count = contribution_count + 1, last_used_at = ?2
       WHERE id = ?1`,
    )
    .bind(id, at)
    .run();
}
