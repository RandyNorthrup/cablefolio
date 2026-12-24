// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  SHARE_PREFIX_LENGTH,
  SHARE_SECRET_BYTES,
  SHARE_SECRET_MAX_LENGTH,
} from '../../shared/constants.ts';
import { sha256Hex } from '../crypto/hex.ts';
import { mintSecret } from '../crypto/secret.ts';
import { newId } from './ids.ts';
import { displayNameColumn, selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';
import type { SecretLink, SecretLinkSource } from '../../shared/schemas/secret-link.ts';

// One-time secret links (migration 0102). The token is minted and looked up
// exactly as a share link's (worker/db/share-links.ts): the secret goes back to
// the route once, for the URL, and only its SHA-256 is written. The row holds
// no secret of any kind — it names the login it reveals, which the route opens
// from that login's own sealed value — and nothing here returns the hash.

interface SecretLinkRow {
  id: string;
  client_id: string;
  source_type: string;
  source_id: string;
  source_name: string;
  prefix: string;
  label: string;
  created_by: string | null;
  created_by_username: string;
  created_by_display_name: string;
  created_at: string;
  expires_at: string;
  viewed_at: string | null;
  revoked_at: string | null;
  expired_at: string | null;
}

/**
 * Every column but `token_hash`, with the name of what the link reveals: the
 * vault entry's label or the device's name, read where it lives now, and the
 * making account's display name as it is now.
 */
const SELECT_LINKS = `SELECT l.id, l.client_id, l.source_type, l.source_id,
    coalesce(v.label, i.name, '') AS source_name, l.prefix, l.label, l.created_by,
    l.created_by_username, ${displayNameColumn('l.created_by', 'created_by_display_name')},
    l.created_at, l.expires_at, l.viewed_at, l.revoked_at, l.expired_at
  FROM secret_links l
  LEFT JOIN client_credentials v ON l.source_type = 'vault' AND v.id = l.source_id
  LEFT JOIN items i ON l.source_type = 'item' AND i.id = l.source_id`;

function toLink(row: SecretLinkRow): SecretLink {
  return {
    id: row.id,
    clientId: row.client_id,
    sourceType: row.source_type as SecretLinkSource,
    sourceId: row.source_id,
    sourceName: row.source_name,
    prefix: row.prefix,
    label: row.label,
    createdBy: row.created_by,
    createdByUsername: row.created_by_username,
    createdByDisplayName: row.created_by_display_name,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    viewedAt: row.viewed_at,
    revokedAt: row.revoked_at,
    expiredAt: row.expired_at,
  };
}

/** A client's links, newest first, so the one a manager just made is at the top. */
export async function listSecretLinks(db: D1Database, clientId: string): Promise<SecretLink[]> {
  const rows = await selectAll<SecretLinkRow>(
    db
      .prepare(`${SELECT_LINKS} WHERE l.client_id = ?1 ORDER BY l.created_at DESC, l.id DESC`)
      .bind(clientId),
  );
  return rows.map((row) => toLink(row));
}

export async function getSecretLink(db: D1Database, id: string): Promise<SecretLink | null> {
  const row = await selectOne<SecretLinkRow>(
    db.prepare(`${SELECT_LINKS} WHERE l.id = ?1`).bind(id),
  );
  return row === null ? null : toLink(row);
}

export interface NewSecretLink {
  readonly clientId: string;
  readonly sourceType: SecretLinkSource;
  readonly sourceId: string;
  readonly label: string;
  readonly expiresAt: string;
  readonly createdBy: string;
  readonly createdByUsername: string;
}

/** Make a link. The secret comes back to the route once, for the URL; only its digest is kept. */
export async function createSecretLink(
  db: D1Database,
  input: NewSecretLink,
): Promise<{ link: SecretLink; secret: string }> {
  const { secret, hash, prefix } = await mintSecret({
    bytes: SHARE_SECRET_BYTES,
    displayLength: SHARE_PREFIX_LENGTH,
  });
  const id = newId();
  await db
    .prepare(
      `INSERT INTO secret_links (id, client_id, source_type, source_id, token_hash, prefix, label, created_by, created_by_username, created_at, expires_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
    )
    .bind(
      id,
      input.clientId,
      input.sourceType,
      input.sourceId,
      hash,
      prefix,
      input.label,
      input.createdBy,
      input.createdByUsername,
      nowIso(),
      input.expiresAt,
    )
    .run();
  const link = await getSecretLink(db, id);
  if (link === null) {
    throw new Error('A one-time link was written and could not be read back');
  }
  return { link, secret };
}

/**
 * The link a presented secret names, in whatever state — the route needs the
 * row to decide, and to name it in the audit entry when it refuses. A secret
 * longer than any this app issues is refused without a query.
 */
export async function findSecretLinkBySecret(
  db: D1Database,
  secret: string,
): Promise<SecretLink | null> {
  if (secret === '' || secret.length > SHARE_SECRET_MAX_LENGTH) {
    return null;
  }
  const row = await selectOne<SecretLinkRow>(
    db.prepare(`${SELECT_LINKS} WHERE l.token_hash = ?1`).bind(await sha256Hex(secret)),
  );
  return row === null ? null : toLink(row);
}

/**
 * Spend a link: stamp it opened, but only if it is still open, unrevoked, and
 * in date at `at`. True for exactly one caller however many arrive at once —
 * the one whose reveal may go ahead.
 */
export async function spendSecretLink(db: D1Database, id: string, at: string): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE secret_links SET viewed_at = ?1
       WHERE id = ?2 AND viewed_at IS NULL AND revoked_at IS NULL AND expired_at IS NULL AND expires_at > ?1`,
    )
    .bind(at, id)
    .run();
  return result.meta.changes > 0;
}

/** Take a link back before it is opened; false when it had already ended. */
export async function revokeSecretLink(db: D1Database, id: string, at: string): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE secret_links SET revoked_at = ?1
       WHERE id = ?2 AND viewed_at IS NULL AND revoked_at IS NULL AND expired_at IS NULL`,
    )
    .bind(at, id)
    .run();
  return result.meta.changes > 0;
}

/** What the expiry sweep tells the audit log about each link it closed. */
export interface ExpiredSecretLink {
  readonly prefix: string;
  readonly label: string;
}

/** Close every link past its date and never opened; what was closed, for the audit log. */
export async function expireSecretLinks(
  db: D1Database,
  organizationId: string,
  at: string,
): Promise<ExpiredSecretLink[]> {
  const rows = await selectAll<{ prefix: string; label: string }>(
    db
      .prepare(
        `UPDATE secret_links SET expired_at = ?1
         WHERE viewed_at IS NULL AND revoked_at IS NULL AND expired_at IS NULL AND expires_at <= ?1
           AND client_id IN (SELECT id FROM clients WHERE organization_id = ?2)
         RETURNING prefix, label`,
      )
      .bind(at, organizationId),
  );
  return rows.map((row) => ({ prefix: row.prefix, label: row.label }));
}
