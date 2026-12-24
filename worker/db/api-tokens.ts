// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { MILLISECONDS_PER_SECOND } from '../../shared/constants.ts';
import { newId } from './ids.ts';
import { selectAll, selectOne } from './sql.ts';
import { isoAt } from './time.ts';
import type { ApiToken, ApiTokenScope } from '../../shared/schemas/api-token.ts';

// Personal API tokens (migration 0033). The repository only ever sees the hash:
// minting happens in worker/auth/api-token.ts, the lookup on every bearer
// request in worker/http/middleware.ts. A token acts in the organization it was
// made in (0107), under its account's membership there, and an account's tokens
// are listed and revoked per organization.

export interface ApiTokenRecord extends ApiToken {
  readonly userId: string;
  readonly organizationId: string;
}

interface ApiTokenRow {
  id: string;
  user_id: string;
  organization_id: string;
  name: string;
  prefix: string;
  scope: ApiTokenScope;
  expires_at: string | null;
  last_used_at: string | null;
  created_at: string;
  revoked_at: string | null;
}

const COLUMNS =
  'id, user_id, organization_id, name, prefix, scope, expires_at, last_used_at, created_at, revoked_at';

function toRecord(row: ApiTokenRow): ApiTokenRecord {
  return {
    id: row.id,
    userId: row.user_id,
    organizationId: row.organization_id,
    name: row.name,
    prefix: row.prefix,
    scope: row.scope,
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
  };
}

/** The API's view: everything but whose it is (the route knows). */
export function toApiToken(record: ApiTokenRecord): ApiToken {
  const { userId: _userId, organizationId: _organizationId, ...token } = record;
  return token;
}

export interface NewApiToken {
  readonly userId: string;
  readonly organizationId: string;
  readonly name: string;
  readonly hash: string;
  readonly prefix: string;
  readonly scope: ApiTokenScope;
  /** Seconds until expiry, or null for never. */
  readonly expiresInSeconds: number | null;
}

export async function createApiToken(
  db: D1Database,
  input: NewApiToken,
  nowSeconds: number,
): Promise<ApiTokenRecord> {
  const record: ApiTokenRecord = {
    id: newId(),
    userId: input.userId,
    organizationId: input.organizationId,
    name: input.name,
    prefix: input.prefix,
    scope: input.scope,
    expiresAt: input.expiresInSeconds === null ? null : isoAt(nowSeconds + input.expiresInSeconds),
    lastUsedAt: null,
    createdAt: isoAt(nowSeconds),
    revokedAt: null,
  };
  await db
    .prepare(
      `INSERT INTO api_tokens (${COLUMNS}, token_hash) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, ?8, NULL, ?9)`,
    )
    .bind(
      record.id,
      record.userId,
      record.organizationId,
      record.name,
      record.prefix,
      record.scope,
      record.expiresAt,
      record.createdAt,
      input.hash,
    )
    .run();
  return record;
}

/** The token behind a secret's hash, whatever its state; the caller judges revoked and expired. */
export async function findApiTokenByHash(
  db: D1Database,
  hash: string,
): Promise<ApiTokenRecord | null> {
  const row = await selectOne<ApiTokenRow>(
    db.prepare(`SELECT ${COLUMNS} FROM api_tokens WHERE token_hash = ?1`).bind(hash),
  );
  return row === null ? null : toRecord(row);
}

/** Whether a token may still be presented: not revoked, and not past its expiry. */
export function isApiTokenLive(token: ApiTokenRecord, nowSeconds: number): boolean {
  return (
    token.revokedAt === null &&
    (token.expiresAt === null || Date.parse(token.expiresAt) > nowSeconds * MILLISECONDS_PER_SECOND)
  );
}

/** The account's tokens in one organization, newest first, revoked ones included for the record. */
export async function listApiTokens(
  db: D1Database,
  organizationId: string,
  userId: string,
): Promise<ApiTokenRecord[]> {
  const rows = await selectAll<ApiTokenRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM api_tokens WHERE organization_id = ?1 AND user_id = ?2 ORDER BY created_at DESC`,
      )
      .bind(organizationId, userId),
  );
  return rows.map((row) => toRecord(row));
}

/** How many of the account's tokens could still be presented now. */
export async function countLiveApiTokens(
  db: D1Database,
  userId: string,
  nowSeconds: number,
): Promise<number> {
  const row = await selectOne<{ total: number }>(
    db
      .prepare(
        'SELECT count(*) AS total FROM api_tokens WHERE user_id = ?1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?2)',
      )
      .bind(userId, isoAt(nowSeconds)),
  );
  return row?.total ?? 0;
}

/** Record that the token was presented, so the list can say when it was last used. */
export async function touchApiToken(db: D1Database, id: string, nowSeconds: number): Promise<void> {
  await db
    .prepare('UPDATE api_tokens SET last_used_at = ?1 WHERE id = ?2')
    .bind(isoAt(nowSeconds), id)
    .run();
}

/** Revoke every live token of the account, in whatever organization; how many there were. */
export async function revokeAllApiTokens(
  db: D1Database,
  userId: string,
  nowSeconds: number,
): Promise<number> {
  const result = await db
    .prepare('UPDATE api_tokens SET revoked_at = ?1 WHERE user_id = ?2 AND revoked_at IS NULL')
    .bind(isoAt(nowSeconds), userId)
    .run();
  return result.meta.changes;
}

/**
 * Revoke one of the account's live tokens in one organization; the row stays.
 * Null when there is no such live token of theirs there (unknown, someone
 * else's, another organization's, or already revoked).
 */
export async function revokeApiToken(
  db: D1Database,
  organizationId: string,
  userId: string,
  id: string,
  nowSeconds: number,
): Promise<ApiTokenRecord | null> {
  const result = await db
    .prepare(
      'UPDATE api_tokens SET revoked_at = ?1 WHERE id = ?2 AND user_id = ?3 AND organization_id = ?4 AND revoked_at IS NULL',
    )
    .bind(isoAt(nowSeconds), id, userId, organizationId)
    .run();
  if (result.meta.changes === 0) {
    return null;
  }
  const row = await selectOne<ApiTokenRow>(
    db.prepare(`SELECT ${COLUMNS} FROM api_tokens WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toRecord(row);
}
