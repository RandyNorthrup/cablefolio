// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { EMAIL_TOKEN_BYTES, INVITATION_TTL_SECONDS } from '../../shared/constants.ts';
import { sha256Hex } from '../crypto/hex.ts';
import { mintSecret } from '../crypto/secret.ts';
import { newId } from './ids.ts';
import { storedRole } from './memberships.ts';
import { selectAll, selectOne } from './sql.ts';
import { isoAt, nowIso } from './time.ts';
import { foldEmail } from './user-emails.ts';
import type { Invitation, InvitationState } from '../../shared/schemas/invitation.ts';
import type { SeatKind } from '../../shared/schemas/organization.ts';

// Invitations (migration 0109): an address asked to join one organization with
// a role and a client scope. The link carries a random token whose SHA-256
// alone is stored; it lasts INVITATION_TTL_SECONDS, and a resend replaces both
// the token and the date, so an older mail's link stops working. An invitation
// is open until it is accepted or revoked; the organization's managers see the
// open and the expired ones. An invitation chooses a staff seat or a field seat
// (0111): a field seat is stored as the user role with the `field` flag, as a
// membership is (worker/db/memberships.ts `storedRole`); the client role keeps
// its own word in this table (0109).

export type InvitedRole = 'admin' | 'user' | 'client' | 'field';

export interface InvitationRecord extends Invitation {
  readonly organizationId: string;
  readonly role: InvitedRole;
  /** The manager who sent it, while their account exists. */
  readonly invitedBy: string | null;
}

interface InvitationRow {
  id: string;
  organization_id: string;
  email: string;
  role: 'admin' | 'user' | 'client';
  field: number;
  client_scope: string | null;
  invited_by: string | null;
  invited_by_username: string;
  expires_at: string;
  accepted_at: string | null;
  revoked_at: string | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  'id, organization_id, email, role, field, client_scope, invited_by, invited_by_username, expires_at, accepted_at, revoked_at, created_at, updated_at';
/** The same columns read through the alias a join gives the table. */
const QUALIFIED = COLUMNS.split(', ')
  .map((column) => `i.${column}`)
  .join(', ');
/** Open: neither accepted nor revoked (it may have expired). */
const OPEN = 'accepted_at IS NULL AND revoked_at IS NULL';

function stateOf(row: InvitationRow, nowSeconds: number): InvitationState {
  if (row.accepted_at !== null) {
    return 'accepted';
  }
  if (row.revoked_at !== null) {
    return 'revoked';
  }
  return row.expires_at > isoAt(nowSeconds) ? 'open' : 'expired';
}

function toRecord(row: InvitationRow, nowSeconds: number): InvitationRecord {
  return {
    id: row.id,
    organizationId: row.organization_id,
    email: row.email,
    role: row.field === 1 ? 'field' : row.role,
    clientScope: row.client_scope,
    invitedBy: row.invited_by,
    invitedByUsername: row.invited_by_username,
    state: stateOf(row, nowSeconds),
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** The API's view: never the organization id or anything of the token. */
export function toInvitation(record: InvitationRecord): Invitation {
  return {
    id: record.id,
    email: record.email,
    role: record.role,
    clientScope: record.clientScope,
    invitedByUsername: record.invitedByUsername,
    state: record.state,
    expiresAt: record.expiresAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

/** The organization's open invitations, live and expired, newest first. */
export async function listInvitations(
  db: D1Database,
  organizationId: string,
  nowSeconds: number,
): Promise<InvitationRecord[]> {
  const rows = await selectAll<InvitationRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM invitations WHERE organization_id = ?1 AND ${OPEN} ORDER BY created_at DESC, id`,
      )
      .bind(organizationId),
  );
  return rows.map((row) => toRecord(row, nowSeconds));
}

/** One of the organization's invitations; null for another organization's, as for a missing one. */
export async function getInvitation(
  db: D1Database,
  organizationId: string,
  id: string,
  nowSeconds: number,
): Promise<InvitationRecord | null> {
  const row = await selectOne<InvitationRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM invitations WHERE id = ?1 AND organization_id = ?2`)
      .bind(id, organizationId),
  );
  return row === null ? null : toRecord(row, nowSeconds);
}

/** The organization's open invitation of an address, live or expired; null when there is none. */
export async function openInvitationFor(
  db: D1Database,
  organizationId: string,
  email: string,
  nowSeconds: number,
): Promise<InvitationRecord | null> {
  const row = await selectOne<InvitationRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM invitations WHERE organization_id = ?1 AND email = ?2 AND ${OPEN}`,
      )
      .bind(organizationId, foldEmail(email)),
  );
  return row === null ? null : toRecord(row, nowSeconds);
}

/**
 * Seats of a kind the organization's live invitations hold: staff seats are
 * every open one but a client's portal sign-in and a field seat; field seats
 * are the open field invitations.
 */
export async function countOpenInvitations(
  db: D1Database,
  organizationId: string,
  nowSeconds: number,
  kind: SeatKind,
): Promise<number> {
  const which = kind === 'field' ? 'field = 1' : "role <> 'client' AND field = 0";
  const row = await selectOne<{ n: number }>(
    db
      .prepare(
        `SELECT count(*) AS n FROM invitations WHERE organization_id = ?1 AND ${OPEN} AND ${which} AND expires_at > ?2`,
      )
      .bind(organizationId, isoAt(nowSeconds)),
  );
  return row?.n ?? 0;
}

export interface NewInvitation {
  readonly email: string;
  readonly role: InvitedRole;
  readonly clientScope: string | null;
  readonly invitedBy: { readonly id: string; readonly username: string };
}

/** A new invitation and the raw token for its link (only the hash is kept). */
export async function createInvitation(
  db: D1Database,
  organizationId: string,
  input: NewInvitation,
  nowSeconds: number,
): Promise<{ readonly invitation: InvitationRecord; readonly token: string }> {
  const id = newId();
  const at = nowIso();
  const minted = await mintSecret({ bytes: EMAIL_TOKEN_BYTES, displayLength: 0 });
  const { field } = storedRole(input.role);
  await db
    .prepare(
      `INSERT INTO invitations (id, organization_id, email, role, field, client_scope, invited_by, invited_by_username, token_hash, expires_at, accepted_at, accepted_by, revoked_at, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?11, ?5, ?6, ?7, ?8, ?9, NULL, NULL, NULL, ?10, ?10)`,
    )
    .bind(
      id,
      organizationId,
      foldEmail(input.email),
      field === 1 ? 'user' : input.role,
      input.clientScope,
      input.invitedBy.id,
      input.invitedBy.username,
      minted.hash,
      isoAt(nowSeconds + INVITATION_TTL_SECONDS),
      at,
      field,
    )
    .run();
  const invitation = await getInvitation(db, organizationId, id, nowSeconds);
  if (invitation === null) {
    throw new Error(`Invitation ${id} vanished after insert`);
  }
  return { invitation, token: minted.secret };
}

/**
 * A fresh token and date for an open invitation, so its mail can be sent
 * again: the old link stops working. Null when it is not open.
 */
export async function reissueInvitation(
  db: D1Database,
  organizationId: string,
  id: string,
  nowSeconds: number,
): Promise<{ readonly invitation: InvitationRecord; readonly token: string } | null> {
  const minted = await mintSecret({ bytes: EMAIL_TOKEN_BYTES, displayLength: 0 });
  const result = await db
    .prepare(
      `UPDATE invitations SET token_hash = ?1, expires_at = ?2, updated_at = ?3 WHERE id = ?4 AND organization_id = ?5 AND ${OPEN}`,
    )
    .bind(minted.hash, isoAt(nowSeconds + INVITATION_TTL_SECONDS), nowIso(), id, organizationId)
    .run();
  if (result.meta.changes === 0) {
    return null;
  }
  const invitation = await getInvitation(db, organizationId, id, nowSeconds);
  return invitation === null ? null : { invitation, token: minted.secret };
}

/** Close an open invitation so its link stops working; false when it was not open. */
export async function revokeInvitation(
  db: D1Database,
  organizationId: string,
  id: string,
): Promise<boolean> {
  const at = nowIso();
  const result = await db
    .prepare(
      `UPDATE invitations SET revoked_at = ?1, updated_at = ?1 WHERE id = ?2 AND organization_id = ?3 AND ${OPEN}`,
    )
    .bind(at, id, organizationId)
    .run();
  return result.meta.changes > 0;
}

/** The invitation a link's token opens while it is open and live, with its organization's name. */
export async function findInvitationByToken(
  db: D1Database,
  token: string,
  nowSeconds: number,
): Promise<(InvitationRecord & { readonly organizationName: string }) | null> {
  const row = await selectOne<InvitationRow & { organization_name: string }>(
    db
      .prepare(
        `SELECT ${QUALIFIED}, o.name AS organization_name FROM invitations i JOIN organizations o ON o.id = i.organization_id WHERE i.token_hash = ?1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ?2`,
      )
      .bind(await sha256Hex(token), isoAt(nowSeconds)),
  );
  return row === null
    ? null
    : { ...toRecord(row, nowSeconds), organizationName: row.organization_name };
}

/** The statement that marks an invitation accepted by `userId`, for the batch that joins them. */
export function acceptInvitationStatement(
  db: D1Database,
  id: string,
  userId: string,
): D1PreparedStatement {
  const at = nowIso();
  return db
    .prepare(
      `UPDATE invitations SET accepted_at = ?1, accepted_by = ?2, updated_at = ?1 WHERE id = ?3 AND ${OPEN}`,
    )
    .bind(at, userId, id);
}
