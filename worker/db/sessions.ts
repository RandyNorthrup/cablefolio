// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  MILLISECONDS_PER_SECOND,
  SESSION_IDLE_TIMEOUT_SECONDS,
  SESSION_MAX_AGE_SECONDS,
  SESSION_USER_AGENT_MAX_LENGTH,
} from '../../shared/constants.ts';
import { describeUserAgent } from '../../shared/user-agent.ts';
import { newId } from './ids.ts';
import { selectAll, selectOne } from './sql.ts';
import { isoAt } from './time.ts';
import type { SessionEntry } from '../../shared/schemas/user.ts';

// Server-side sessions (migration 0019). A row is the session; the cookie only
// names it. `resolveSession` in worker/http/middleware.ts is the one reader on
// the request path; everything else here serves the account's session list and
// the sign-out routes. A session opens into one organization (0106), whose
// membership the request then acts under.

export interface SessionRecord {
  readonly id: string;
  readonly userId: string;
  /** The organization the session acts in. */
  readonly organizationId: string;
  readonly createdAt: string;
  readonly lastSeenAt: string;
  readonly expiresAt: string;
  readonly userAgent: string;
  readonly ip: string;
}

interface SessionRow {
  id: string;
  user_id: string;
  organization_id: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  user_agent: string;
  ip: string;
}

const COLUMNS =
  'id, user_id, organization_id, created_at, last_seen_at, expires_at, user_agent, ip';

function toRecord(row: SessionRow): SessionRecord {
  return {
    id: row.id,
    userId: row.user_id,
    organizationId: row.organization_id,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    expiresAt: row.expires_at,
    userAgent: row.user_agent,
    ip: row.ip,
  };
}

export interface SessionOrigin {
  readonly userAgent: string;
  readonly ip: string;
}

/** Open a session for the account in one of its organizations; the caller signs its id into the cookie. */
export async function createSession(
  db: D1Database,
  userId: string,
  organizationId: string,
  origin: SessionOrigin,
  nowSeconds: number,
): Promise<SessionRecord> {
  const record: SessionRecord = {
    id: newId(),
    userId,
    organizationId,
    createdAt: isoAt(nowSeconds),
    lastSeenAt: isoAt(nowSeconds),
    expiresAt: isoAt(nowSeconds + SESSION_MAX_AGE_SECONDS),
    userAgent: origin.userAgent.slice(0, SESSION_USER_AGENT_MAX_LENGTH),
    ip: origin.ip,
  };
  await db
    .prepare(`INSERT INTO sessions (${COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`)
    .bind(
      record.id,
      record.userId,
      record.organizationId,
      record.createdAt,
      record.lastSeenAt,
      record.expiresAt,
      record.userAgent,
      record.ip,
    )
    .run();
  return record;
}

export async function getSession(db: D1Database, id: string): Promise<SessionRecord | null> {
  const row = await selectOne<SessionRow>(
    db.prepare(`SELECT ${COLUMNS} FROM sessions WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toRecord(row);
}

/** Whether the row is still within both its absolute and its idle limit. */
export function isSessionLive(session: SessionRecord, nowSeconds: number): boolean {
  const now = nowSeconds * MILLISECONDS_PER_SECOND;
  const idleLimit =
    Date.parse(session.lastSeenAt) + SESSION_IDLE_TIMEOUT_SECONDS * MILLISECONDS_PER_SECOND;
  return Date.parse(session.expiresAt) > now && idleLimit > now;
}

/**
 * Move a session of the account into another of its organizations (the
 * switcher); 0106's trigger refuses one it does not belong to whatever the
 * caller checked. False when the session is not the account's.
 */
export async function setSessionOrganization(
  db: D1Database,
  userId: string,
  sessionId: string,
  organizationId: string,
): Promise<boolean> {
  const result = await db
    .prepare('UPDATE sessions SET organization_id = ?1 WHERE id = ?2 AND user_id = ?3')
    .bind(organizationId, sessionId, userId)
    .run();
  return result.meta.changes > 0;
}

/** Record activity, so the idle clock restarts. */
export async function touchSession(db: D1Database, id: string, nowSeconds: number): Promise<void> {
  await db
    .prepare('UPDATE sessions SET last_seen_at = ?1 WHERE id = ?2')
    .bind(isoAt(nowSeconds), id)
    .run();
}

/** The account's live sessions, newest activity first, for its session list. */
export async function listSessions(
  db: D1Database,
  userId: string,
  currentId: string,
  nowSeconds: number,
): Promise<SessionEntry[]> {
  const rows = await selectAll<SessionRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM sessions WHERE user_id = ?1 ORDER BY last_seen_at DESC`)
      .bind(userId),
  );
  return rows
    .map((row) => toRecord(row))
    .filter((session) => isSessionLive(session, nowSeconds))
    .map((session) => ({
      id: session.id,
      createdAt: session.createdAt,
      lastSeenAt: session.lastSeenAt,
      expiresAt: session.expiresAt,
      userAgent: session.userAgent,
      device: describeUserAgent(session.userAgent),
      ip: session.ip,
      current: session.id === currentId,
    }));
}

/** End one session of the account; false when it is not theirs or already gone. */
export async function deleteSession(db: D1Database, userId: string, id: string): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM sessions WHERE id = ?1 AND user_id = ?2')
    .bind(id, userId)
    .run();
  return result.meta.changes > 0;
}

/** End every session of the account except `keepId` (none kept when null). */
export async function deleteUserSessions(
  db: D1Database,
  userId: string,
  keepId: string | null,
): Promise<number> {
  const result =
    keepId === null
      ? await db.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(userId).run()
      : await db
          .prepare('DELETE FROM sessions WHERE user_id = ?1 AND id <> ?2')
          .bind(userId, keepId)
          .run();
  return result.meta.changes;
}

/**
 * End every session the account has in one organization: what a manager may do
 * to a member, who keeps any session they have in another organization.
 */
export async function deleteMemberSessions(
  db: D1Database,
  organizationId: string,
  userId: string,
): Promise<number> {
  const result = await db
    .prepare('DELETE FROM sessions WHERE user_id = ?1 AND organization_id = ?2')
    .bind(userId, organizationId)
    .run();
  return result.meta.changes;
}

/** Drop rows past their absolute or idle limit; run on every login. */
export async function pruneSessions(db: D1Database, nowSeconds: number): Promise<void> {
  await db
    .prepare('DELETE FROM sessions WHERE expires_at <= ?1 OR last_seen_at <= ?2')
    .bind(isoAt(nowSeconds), isoAt(nowSeconds - SESSION_IDLE_TIMEOUT_SECONDS))
    .run();
}
