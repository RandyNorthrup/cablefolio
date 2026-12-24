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
import type { ShareLink } from '../../shared/schemas/share-link.ts';

// Read-only share links to one property's report (migration 0036). The
// secret exists exactly once, in the URL the create route answers with:
// this module stores its SHA-256 and never sees it again except to look a
// presented one up. Nothing here returns a secret, and no query joins the
// hash into a reply.

interface ShareLinkRow {
  id: string;
  property_id: string;
  prefix: string;
  label: string;
  created_by: string | null;
  created_by_username: string;
  created_by_display_name: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  last_viewed_at: string | null;
  view_count: number;
}

/**
 * Every column but `token_hash`, which never leaves this module, and the
 * making account's display name as it is now.
 */
const COLUMNS = `id, property_id, prefix, label, created_by, created_by_username, created_at, expires_at, revoked_at, last_viewed_at, view_count,
  ${displayNameColumn('share_links.created_by', 'created_by_display_name')}`;

function rowToShareLink(row: ShareLinkRow): ShareLink {
  return {
    id: row.id,
    propertyId: row.property_id,
    prefix: row.prefix,
    label: row.label,
    createdBy: row.created_by,
    createdByUsername: row.created_by_username,
    createdByDisplayName: row.created_by_display_name,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    lastViewedAt: row.last_viewed_at,
    viewCount: row.view_count,
  };
}

/** Newest first, so the link a manager just made is at the top of the list. */
export async function listShareLinks(db: D1Database, propertyId: string): Promise<ShareLink[]> {
  const rows = await selectAll<ShareLinkRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM share_links WHERE property_id = ?1 ORDER BY created_at DESC, id DESC`,
      )
      .bind(propertyId),
  );
  return rows.map((row) => rowToShareLink(row));
}

export async function getShareLink(db: D1Database, id: string): Promise<ShareLink | null> {
  const row = await selectOne<ShareLinkRow>(
    db.prepare(`SELECT ${COLUMNS} FROM share_links WHERE id = ?1`).bind(id),
  );
  return row === null ? null : rowToShareLink(row);
}

export interface NewShareLink {
  readonly propertyId: string;
  readonly label: string;
  readonly expiresAt: string;
  readonly createdBy: string;
  readonly createdByUsername: string;
  /** The making account's display name now, for the reply (a read takes it from the account). */
  readonly createdByDisplayName: string;
}

/**
 * Make a link. The secret comes back to the route once, to be put in the
 * URL and forgotten; only its digest is written.
 */
export async function createShareLink(
  db: D1Database,
  input: NewShareLink,
): Promise<{ share: ShareLink; secret: string }> {
  // The same minting as an API token, from the same module: random bytes,
  // their digest for the row, the opening characters for the list. A share
  // secret carries no `pm_` label — it travels in a URL, not a header.
  const { secret, hash, prefix } = await mintSecret({
    bytes: SHARE_SECRET_BYTES,
    displayLength: SHARE_PREFIX_LENGTH,
  });
  const share: ShareLink = {
    id: newId(),
    propertyId: input.propertyId,
    prefix,
    label: input.label,
    createdBy: input.createdBy,
    createdByUsername: input.createdByUsername,
    createdByDisplayName: input.createdByDisplayName,
    createdAt: nowIso(),
    expiresAt: input.expiresAt,
    revokedAt: null,
    lastViewedAt: null,
    viewCount: 0,
  };
  await db
    .prepare(
      `INSERT INTO share_links (id, property_id, token_hash, prefix, label, created_by, created_by_username, created_at, expires_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
    )
    .bind(
      share.id,
      share.propertyId,
      hash,
      share.prefix,
      share.label,
      share.createdBy,
      share.createdByUsername,
      share.createdAt,
      share.expiresAt,
    )
    .run();
  return { share, secret };
}

/**
 * The link a presented secret names, whatever state it is in — the route
 * needs the row to decide whether it is live, and to name it in the audit
 * entry when it is not. A secret longer than any this app issues is
 * refused without a query.
 */
export async function findShareLinkBySecret(
  db: D1Database,
  secret: string,
): Promise<ShareLink | null> {
  if (secret === '' || secret.length > SHARE_SECRET_MAX_LENGTH) {
    return null;
  }
  const row = await selectOne<ShareLinkRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM share_links WHERE token_hash = ?1`)
      .bind(await sha256Hex(secret)),
  );
  return row === null ? null : rowToShareLink(row);
}

/** Take one link back. Already-revoked links keep their original moment. */
export async function revokeShareLink(db: D1Database, id: string, at: string): Promise<boolean> {
  const result = await db
    .prepare('UPDATE share_links SET revoked_at = ?1 WHERE id = ?2 AND revoked_at IS NULL')
    .bind(at, id)
    .run();
  return result.meta.changes > 0;
}

/**
 * Take back every link of the organization that still opens, across every one
 * of its properties: the runbook's answer to a leaked or over-shared URL. Links
 * that were already revoked or have expired are left as they are, so the count
 * is the number of links this actually closed; another organization's links are
 * never touched.
 */
export async function revokeAllShareLinks(
  db: D1Database,
  organizationId: string,
  at: string,
): Promise<number> {
  const result = await db
    .prepare(
      `UPDATE share_links SET revoked_at = ?1 WHERE revoked_at IS NULL AND expires_at > ?1
         AND property_id IN (SELECT p.id FROM properties p JOIN clients c ON c.id = p.client_id
                             WHERE c.organization_id = ?2)`,
    )
    .bind(at, organizationId)
    .run();
  return result.meta.changes;
}

/** Count a view: one more, and when it happened. */
export async function recordShareView(db: D1Database, id: string, at: string): Promise<void> {
  await db
    .prepare(
      'UPDATE share_links SET view_count = view_count + 1, last_viewed_at = ?1 WHERE id = ?2',
    )
    .bind(at, id)
    .run();
}

/**
 * How many of the organization's share links are live — neither revoked nor
 * past their date — at `at` (the plan's cap on active links).
 */
export async function countLiveShareLinks(
  db: D1Database,
  organizationId: string,
  at: string,
): Promise<number> {
  const row = await selectOne<{ n: number }>(
    db
      .prepare(
        `SELECT count(*) AS n FROM share_links s
           JOIN properties p ON p.id = s.property_id
           JOIN clients c ON c.id = p.client_id
         WHERE c.organization_id = ?1 AND s.revoked_at IS NULL AND s.expires_at > ?2`,
      )
      .bind(organizationId, at),
  );
  return row?.n ?? 0;
}
