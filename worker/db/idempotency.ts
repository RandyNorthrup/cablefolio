// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { IDEMPOTENCY_TTL_SECONDS } from '../../shared/constants.ts';
import { selectOne } from './sql.ts';
import { isoAt } from './time.ts';

// Stored replies for writes that carried an `Idempotency-Key` (migration
// 0040, extended by 0055). A queued edit that is sent twice either replays
// its bound completed result or reports a pending/uncertain claim. It never
// enters the handler twice while that claim or completed reply is retained.

/** A reply kept for replay. */
export interface StoredReply {
  readonly status: number;
  /** The body exactly as it was sent; empty for a 204. */
  readonly response: string;
}

interface ReplyRow {
  readonly method: string;
  readonly path: string;
  readonly requestHash: string | null;
  readonly authContext: string | null;
  readonly state: 'pending' | 'complete';
  readonly status: number | null;
  readonly response: string | null;
}

interface ReplayRequest {
  readonly method: string;
  readonly path: string;
  readonly requestHash: string;
  readonly authContext: string;
}

/**
 * Only one request may enter the route for an account/key pair. The claim is
 * filed under the organization the request acts in (0107), and is only ever
 * replayed there.
 */
export async function claimReply(
  db: D1Database,
  organizationId: string,
  userId: string,
  key: string,
  request: ReplayRequest,
  now: number,
): Promise<boolean> {
  const results = await db.batch([
    db
      .prepare(
        "DELETE FROM idempotency_keys WHERE user_id = ?1 AND key = ?2 AND state = 'complete' AND expires_at <= ?3",
      )
      .bind(userId, key, isoAt(now)),
    db
      .prepare(
        `INSERT INTO idempotency_keys
      (key, user_id, method, path, request_hash, auth_context, state, created_at, expires_at, organization_id)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'pending', ?7, ?8, ?9)
      ON CONFLICT (user_id, key) DO NOTHING`,
      )
      .bind(
        key,
        userId,
        request.method,
        request.path,
        request.requestHash,
        request.authContext,
        isoAt(now),
        isoAt(now + IDEMPOTENCY_TTL_SECONDS),
        organizationId,
      ),
  ]);
  return results[1]?.meta.changes === 1;
}

/**
 * The reply already stored for this account under this key in this
 * organization, or null. A row belonging to another account, or made in another
 * organization, is not ours to replay. Completed replies expire; pending claims
 * remain until their outcome is explicitly resolved.
 */
export async function findStoredReply(
  db: D1Database,
  organizationId: string,
  userId: string,
  key: string,
  now: number,
): Promise<ReplyRow | null> {
  return await selectOne<ReplyRow>(
    db
      .prepare(
        `SELECT method, path, request_hash AS requestHash, auth_context AS authContext,
          state, status, response FROM idempotency_keys
          WHERE key = ?1 AND user_id = ?2 AND organization_id = ?4
            AND (state = 'pending' OR expires_at > ?3)`,
      )
      .bind(key, userId, isoAt(now), organizationId),
  );
}

/**
 * Complete the pending claim for this exact account and request. A failed
 * claim completion is explicit; it must never look like a protected write.
 */
export async function storeReply(
  db: D1Database,
  userId: string,
  key: string,
  request: ReplayRequest,
  reply: StoredReply,
  now: number,
): Promise<void> {
  const result = await db
    .prepare(
      `UPDATE idempotency_keys SET state = 'complete', status = ?5, response = ?6, expires_at = ?7
       WHERE key = ?1 AND user_id = ?2 AND method = ?3 AND path = ?4
         AND request_hash = ?8 AND auth_context = ?9 AND state = 'pending'`,
    )
    .bind(
      key,
      userId,
      request.method,
      request.path,
      reply.status,
      reply.response,
      isoAt(now + IDEMPOTENCY_TTL_SECONDS),
      request.requestHash,
      request.authContext,
    )
    .run();
  if (result.meta.changes !== 1) throw new Error('The replay claim could not be completed');
}

/** Release only an operation whose handler was proven not to have started. */
export async function releaseUnexecutedClaim(
  db: D1Database,
  userId: string,
  key: string,
  request: ReplayRequest,
): Promise<void> {
  const result = await db
    .prepare(
      `DELETE FROM idempotency_keys
    WHERE user_id = ?1 AND key = ?2 AND request_hash = ?3 AND auth_context = ?4 AND state = 'pending'`,
    )
    .bind(userId, key, request.requestHash, request.authContext)
    .run();
  if (result.meta.changes !== 1)
    throw new Error('The unexecuted replay claim could not be released');
}

/** Remove the organization's expired completed replies, retaining all uncertain claims. */
export async function sweepExpiredKeys(
  db: D1Database,
  organizationId: string,
  now: number,
): Promise<number> {
  const result = await db
    .prepare(
      "DELETE FROM idempotency_keys WHERE organization_id = ?2 AND state = 'complete' AND expires_at <= ?1",
    )
    .bind(isoAt(now), organizationId)
    .run();
  return result.meta.changes;
}
