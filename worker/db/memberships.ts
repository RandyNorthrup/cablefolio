// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';
import type { SeatKind } from '../../shared/schemas/organization.ts';
import type { Role } from '../../shared/schemas/user.ts';

// Memberships (migration 0106): a person's place in one organization — the
// role, the one client the account is limited to, whether it is a client's
// portal sign-in or a field seat (0111), and, for a field seat, whether a
// manager has let it reveal stored secrets. The request context carries the
// membership of the session's organization (worker/http/middleware.ts), and
// every role and scope check reads it from there; worker/db/users.ts joins it
// onto the account wherever an account is read as a member.

/** A role as its row stores it: one of the three staff roles, and the two flags. */
interface StoredRole {
  readonly role: Role;
  readonly portal: number;
  readonly field: number;
}

/**
 * How a role is stored. The `users.role` CHECK names the three staff roles
 * (0005) and cannot be altered in place, so the client role is the user role
 * with the portal flag set (0063), and the field role the user role with the
 * field flag set (0111); memberships and invitations keep the same encoding,
 * and this pair of functions is the one place that knows.
 */
export function storedRole(role: Role): StoredRole {
  if (role === 'client') {
    return { role: 'user', portal: 1, field: 0 };
  }
  return role === 'field' ? { role: 'user', portal: 0, field: 1 } : { role, portal: 0, field: 0 };
}

export function readRole(row: StoredRole): Role {
  if (row.portal === 1) {
    return 'client';
  }
  return row.field === 1 ? 'field' : row.role;
}

/** One person's place in one organization. */
export interface Membership {
  readonly organizationId: string;
  readonly userId: string;
  readonly role: Role;
  /** The one client of the organization the account is limited to, or null. */
  readonly clientScope: string | null;
  /** A field seat a manager has let reveal stored secrets; false for every other role. */
  readonly revealGranted: boolean;
}

interface MembershipRow {
  organization_id: string;
  user_id: string;
  role: Role;
  client_scope: string | null;
  portal: number;
  field: number;
  reveal_granted: number;
}

const COLUMNS = 'organization_id, user_id, role, client_scope, portal, field, reveal_granted';

function toMembership(row: MembershipRow): Membership {
  return {
    organizationId: row.organization_id,
    userId: row.user_id,
    role: readRole(row),
    clientScope: row.client_scope,
    revealGranted: row.reveal_granted === 1,
  };
}

/** The person's membership of `organizationId`, or null when they are not a member. */
export async function getMembership(
  db: D1Database,
  organizationId: string,
  userId: string,
): Promise<Membership | null> {
  const row = await selectOne<MembershipRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM memberships WHERE organization_id = ?1 AND user_id = ?2`)
      .bind(organizationId, userId),
  );
  return row === null ? null : toMembership(row);
}

/**
 * The membership a new session opens into: the person's first, by when they
 * joined. The organization switcher moves a session to another.
 */
export async function firstMembership(db: D1Database, userId: string): Promise<Membership | null> {
  const row = await selectOne<MembershipRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM memberships WHERE user_id = ?1 ORDER BY created_at, organization_id LIMIT 1`,
      )
      .bind(userId),
  );
  return row === null ? null : toMembership(row);
}

/** One organization a person belongs to, with its name: what the switcher lists. */
export interface MembershipSummary extends Membership {
  readonly organizationName: string;
}

/** Every organization the person belongs to, in the order they joined (the first is where a sign-in lands). */
export async function listMemberships(
  db: D1Database,
  userId: string,
): Promise<MembershipSummary[]> {
  const rows = await selectAll<MembershipRow & { name: string }>(
    db
      .prepare(
        `SELECT m.organization_id, m.user_id, m.role, m.client_scope, m.portal, m.field,
           m.reveal_granted, o.name
         FROM memberships m JOIN organizations o ON o.id = m.organization_id
         WHERE m.user_id = ?1 ORDER BY m.created_at, m.organization_id`,
      )
      .bind(userId),
  );
  return rows.map((row) => ({ ...toMembership(row), organizationName: row.name }));
}

/**
 * The organization's seats of a kind in use: staff seats are every member but a
 * client's portal sign-in, which is free, and a field seat, which is counted
 * apart; field seats are the field members.
 */
export async function countMembers(
  db: D1Database,
  organizationId: string,
  kind: SeatKind,
): Promise<number> {
  const row = await selectOne<{ n: number }>(
    db
      .prepare(
        `SELECT count(*) AS n FROM memberships WHERE organization_id = ?1 AND ${kind === 'field' ? 'field = 1' : 'portal = 0 AND field = 0'}`,
      )
      .bind(organizationId),
  );
  return row?.n ?? 0;
}

/** Whether anybody belongs to the organization, whatever their role. */
export async function hasMembers(db: D1Database, organizationId: string): Promise<boolean> {
  const row = await selectOne<{ user_id: string }>(
    db
      .prepare('SELECT user_id FROM memberships WHERE organization_id = ?1 LIMIT 1')
      .bind(organizationId),
  );
  return row !== null;
}

export interface NewMembership {
  readonly organizationId: string;
  readonly userId: string;
  readonly role: Role;
  readonly clientScope: string | null;
  /** Who added the person; null for the owner the first sign-in seeds. */
  readonly invitedBy: string | null;
}

/** The statement that adds a membership, for a batch that also writes the account. */
export function addMembershipStatement(db: D1Database, input: NewMembership): D1PreparedStatement {
  const stored = storedRole(input.role);
  return db
    .prepare(
      `INSERT INTO memberships (${COLUMNS}, invited_by, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?8, ?8)`,
    )
    .bind(
      input.organizationId,
      input.userId,
      stored.role,
      input.clientScope,
      stored.portal,
      stored.field,
      input.invitedBy,
      nowIso(),
    );
}

/**
 * Change a member's role, the client they are limited to, and — for a field
 * seat — whether they may reveal stored secrets. A role that is not a field
 * seat carries no grant, so moving off one takes the grant with it.
 */
export async function setMembership(
  db: D1Database,
  organizationId: string,
  userId: string,
  role: Role,
  clientScope: string | null,
  revealGranted: boolean,
): Promise<void> {
  const stored = storedRole(role);
  await db
    .prepare(
      'UPDATE memberships SET role = ?1, portal = ?2, field = ?3, reveal_granted = ?4, client_scope = ?5, updated_at = ?6 WHERE organization_id = ?7 AND user_id = ?8',
    )
    .bind(
      stored.role,
      stored.portal,
      stored.field,
      stored.field === 1 && revealGranted ? 1 : 0,
      clientScope,
      nowIso(),
      organizationId,
      userId,
    )
    .run();
}

/** Whether the person belongs to an organization besides `organizationId`. */
export async function memberElsewhere(
  db: D1Database,
  organizationId: string,
  userId: string,
): Promise<boolean> {
  const row = await selectOne<{ n: number }>(
    db
      .prepare('SELECT count(*) AS n FROM memberships WHERE user_id = ?1 AND organization_id <> ?2')
      .bind(userId, organizationId),
  );
  return (row?.n ?? 0) > 0;
}

/** Take the person out of one organization; false when they were not in it. */
export async function removeMembership(
  db: D1Database,
  organizationId: string,
  userId: string,
): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM memberships WHERE organization_id = ?1 AND user_id = ?2')
    .bind(organizationId, userId)
    .run();
  return result.meta.changes > 0;
}

/**
 * How many members are limited to `clientId`. A client with any may not be
 * removed: the column's ON DELETE SET NULL would leave those accounts unscoped,
 * which is the widest access there is (0056, 0106).
 */
export async function countMembersScopedTo(db: D1Database, clientId: string): Promise<number> {
  const row = await selectOne<{ n: number }>(
    db.prepare('SELECT count(*) AS n FROM memberships WHERE client_scope = ?1').bind(clientId),
  );
  return row?.n ?? 0;
}

/** The organization's owner becomes an admin and `toId` its owner, in one batch. */
export async function transferOwnership(
  db: D1Database,
  organizationId: string,
  fromId: string,
  toId: string,
): Promise<void> {
  const at = nowIso();
  const set = (role: Role, userId: string) =>
    db
      .prepare(
        'UPDATE memberships SET role = ?1, updated_at = ?2 WHERE organization_id = ?3 AND user_id = ?4',
      )
      .bind(role, at, organizationId, userId);
  await db.batch([set('admin', fromId), set('owner', toId)]);
}
