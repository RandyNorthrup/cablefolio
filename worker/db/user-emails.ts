// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// The address each account signs in with (migration 0108): one per account,
// case-folded, unique across the service, verified once a link to it has been
// opened or a provider has vouched for it. `users.email` is the same address as
// the API shows it and a reset is sent to it, so this module writes both in one
// batch and nothing else writes either. An address two accounts shared before
// 0108 is claimed by neither and stays only on `users.email`, until one of them
// saves it again.

export interface EmailClaim {
  readonly userId: string;
  readonly email: string;
  /** When the mailbox was proven, or null while it has not been. */
  readonly verifiedAt: string | null;
}

interface ClaimRow {
  user_id: string;
  email: string;
  verified_at: string | null;
}

function toClaim(row: ClaimRow): EmailClaim {
  return { userId: row.user_id, email: row.email, verifiedAt: row.verified_at };
}

/** The one form of an address every comparison uses. */
export function foldEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** The account's claimed address, or null when it has none. */
export async function getEmailClaim(db: D1Database, userId: string): Promise<EmailClaim | null> {
  const row = await selectOne<ClaimRow>(
    db
      .prepare('SELECT user_id, email, verified_at FROM user_emails WHERE user_id = ?1')
      .bind(userId),
  );
  return row === null ? null : toClaim(row);
}

/** Who claims an address, in any case; null when nobody does. */
export async function emailHolder(db: D1Database, email: string): Promise<EmailClaim | null> {
  const row = await selectOne<ClaimRow>(
    db
      .prepare('SELECT user_id, email, verified_at FROM user_emails WHERE email = ?1')
      .bind(foldEmail(email)),
  );
  return row === null ? null : toClaim(row);
}

/**
 * The statements that give an account `email` (or take its address away,
 * for ''): the claim and `users.email` together. A new address starts
 * unverified unless `verified` says the caller has just proven it; the same
 * address saved again keeps the proof it had. A reset link already mailed to
 * the address before it stops working: it proves that mailbox, not this one.
 */
export function setEmailStatements(
  db: D1Database,
  userId: string,
  email: string,
  verified: boolean,
): D1PreparedStatement[] {
  const folded = foldEmail(email);
  const at = nowIso();
  const account = [
    db
      .prepare(
        'DELETE FROM password_resets WHERE user_id = ?1 AND EXISTS (SELECT 1 FROM users WHERE id = ?1 AND email <> ?2)',
      )
      .bind(userId, folded),
    db
      .prepare('UPDATE users SET email = ?1, updated_at = ?2 WHERE id = ?3')
      .bind(folded, at, userId),
  ];
  if (folded === '') {
    return [db.prepare('DELETE FROM user_emails WHERE user_id = ?1').bind(userId), ...account];
  }
  return [
    db
      .prepare(
        `INSERT INTO user_emails (user_id, email, verified_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?4)
         ON CONFLICT (user_id) DO UPDATE SET
           email = excluded.email,
           verified_at = CASE
             WHEN excluded.verified_at IS NOT NULL THEN excluded.verified_at
             WHEN user_emails.email = excluded.email THEN user_emails.verified_at
             ELSE NULL
           END,
           updated_at = excluded.updated_at`,
      )
      .bind(userId, folded, verified ? at : null, at),
    ...account,
  ];
}

/** What proving an address for the first time took off the account. */
export interface AddressProof {
  readonly identities: number;
  readonly apiTokens: number;
}

/**
 * Mark the account's address proven, if it is still `email`; null when it
 * has moved on. The first proof is the first word from the mailbox's owner,
 * and whoever had the account until then need not be the same person: the
 * provider sign-ins linked and the API tokens made before it are taken off,
 * so an account someone else made for this address opens to them no more. An
 * address already proven keeps everything.
 */
export async function markEmailVerified(
  db: D1Database,
  userId: string,
  email: string,
): Promise<AddressProof | null> {
  const at = nowIso();
  const folded = foldEmail(email);
  const firstProof =
    'EXISTS (SELECT 1 FROM user_emails WHERE user_id = ?1 AND email = ?2 AND verified_at IS NULL)';
  const [identities, tokens, claim] = await db.batch([
    db
      .prepare(`DELETE FROM user_identities WHERE user_id = ?1 AND ${firstProof}`)
      .bind(userId, folded),
    db
      .prepare(
        `UPDATE api_tokens SET revoked_at = ?3 WHERE user_id = ?1 AND revoked_at IS NULL AND ${firstProof}`,
      )
      .bind(userId, folded, at),
    db
      .prepare(
        'UPDATE user_emails SET verified_at = coalesce(verified_at, ?3), updated_at = ?3 WHERE user_id = ?1 AND email = ?2',
      )
      .bind(userId, folded, at),
  ]);
  return (claim?.meta.changes ?? 0) === 0
    ? null
    : {
        identities: identities?.meta.changes ?? 0,
        apiTokens: tokens?.meta.changes ?? 0,
      };
}

function counted(count: number, one: string): string {
  return `${String(count)} ${one}${count === 1 ? '' : 's'}`;
}

/** An audit row's words for what was taken off an account: 'unlinked 1 provider sign-in; revoked 2 API tokens'. */
export function describeRemoved({ identities, apiTokens }: AddressProof): string {
  return [
    ...(identities === 0 ? [] : [`unlinked ${counted(identities, 'provider sign-in')}`]),
    ...(apiTokens === 0 ? [] : [`revoked ${counted(apiTokens, 'API token')}`]),
  ].join('; ');
}

/** True when the account has a confirmed email address (`verified_at IS NOT NULL`). */
export async function hasVerifiedEmail(db: D1Database, userId: string): Promise<boolean> {
  const claim = await getEmailClaim(db, userId);
  return claim !== null && claim.verifiedAt !== null;
}
