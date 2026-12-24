// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { EMAIL_TOKEN_BYTES, VERIFY_TOKEN_TTL_SECONDS } from '../../shared/constants.ts';
import { sha256Hex } from '../crypto/hex.ts';
import { mintSecret } from '../crypto/secret.ts';
import { newId } from './ids.ts';
import { selectOne } from './sql.ts';
import { isoAt, nowIso } from './time.ts';
import { foldEmail } from './user-emails.ts';
import type { SignupPlan } from '../../shared/schemas/organization.ts';

// The links that prove a mailbox (migration 0108), on the pattern of a password
// reset: a random token in the mail, only its SHA-256 stored, one use,
// VERIFY_TOKEN_TTL_SECONDS of life. Two kinds share the table: a sign-up
// waiting for its link — the account does not exist until the link is opened,
// so it carries what the account and its organization will be made from, the
// plan it starts on among them (0111) — and a new address on an existing
// account.

export interface PendingSignup {
  readonly email: string;
  /** The password the person chose, already hashed. */
  readonly passwordHash: string;
  readonly organizationName: string;
  readonly displayName: string;
  /** What the organization starts on: the trial, or the Free plan. */
  readonly plan: SignupPlan;
}

/** A live, unused link: a sign-up's (no account yet) or an address's (the account). */
export type Verification =
  | ({ readonly id: string; readonly kind: 'signup' } & PendingSignup)
  | {
      readonly id: string;
      readonly kind: 'address';
      readonly email: string;
      readonly userId: string;
    };

interface VerificationRow {
  id: string;
  email: string;
  user_id: string | null;
  password_hash: string | null;
  organization_name: string | null;
  display_name: string;
  signup_plan: SignupPlan | null;
}

async function insert(
  db: D1Database,
  fields: {
    readonly email: string;
    readonly userId: string | null;
    readonly passwordHash: string | null;
    readonly organizationName: string | null;
    readonly displayName: string;
    readonly plan: SignupPlan | null;
  },
  nowSeconds: number,
): Promise<string> {
  const minted = await mintSecret({ bytes: EMAIL_TOKEN_BYTES, displayLength: 0 });
  await db
    .prepare(
      `INSERT INTO email_verifications (id, token_hash, email, user_id, password_hash, organization_name, display_name, signup_plan, expires_at, used_at, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?10, ?8, NULL, ?9)`,
    )
    .bind(
      newId(),
      minted.hash,
      foldEmail(fields.email),
      fields.userId,
      fields.passwordHash,
      fields.organizationName,
      fields.displayName,
      isoAt(nowSeconds + VERIFY_TOKEN_TTL_SECONDS),
      nowIso(),
      fields.plan,
    )
    .run();
  return minted.secret;
}

/** A sign-up waiting for its link; the raw token goes into the mail. */
export async function createSignupVerification(
  db: D1Database,
  signup: PendingSignup,
  nowSeconds: number,
): Promise<string> {
  return await insert(db, { ...signup, userId: null }, nowSeconds);
}

/** A link that proves `email` for the account `userId`. */
export async function createAddressVerification(
  db: D1Database,
  userId: string,
  email: string,
  nowSeconds: number,
): Promise<string> {
  return await insert(
    db,
    { email, userId, passwordHash: null, organizationName: null, displayName: '', plan: null },
    nowSeconds,
  );
}

/** The link a token opens, while it is live and unused; null otherwise. */
export async function findVerification(
  db: D1Database,
  token: string,
  nowSeconds: number,
): Promise<Verification | null> {
  const row = await selectOne<VerificationRow>(
    db
      .prepare(
        'SELECT id, email, user_id, password_hash, organization_name, display_name, signup_plan FROM email_verifications WHERE token_hash = ?1 AND used_at IS NULL AND expires_at > ?2',
      )
      .bind(await sha256Hex(token), isoAt(nowSeconds)),
  );
  if (row === null) {
    return null;
  }
  if (row.user_id !== null) {
    return { id: row.id, kind: 'address', email: row.email, userId: row.user_id };
  }
  if (row.password_hash === null || row.organization_name === null) {
    // 0108's CHECK makes this impossible; a row that breaks it is corruption.
    throw new Error(`Verification ${row.id} is neither a sign-up nor an address`);
  }
  return {
    id: row.id,
    kind: 'signup',
    email: row.email,
    passwordHash: row.password_hash,
    organizationName: row.organization_name,
    displayName: row.display_name,
    // A link made before 0111 chose nothing: it starts on the trial, as it was promised.
    plan: row.signup_plan ?? 'trial',
  };
}

/**
 * Spend a link: true for the request that marked it used, false for any
 * other (a second tab, a replay), so a link does its work once. Links past
 * their life by more than a lifetime are dropped.
 */
export async function consumeVerification(
  db: D1Database,
  id: string,
  nowSeconds: number,
): Promise<boolean> {
  const [used] = await db.batch([
    db
      .prepare('UPDATE email_verifications SET used_at = ?1 WHERE id = ?2 AND used_at IS NULL')
      .bind(isoAt(nowSeconds), id),
    db
      .prepare('DELETE FROM email_verifications WHERE expires_at < ?1')
      .bind(isoAt(nowSeconds - VERIFY_TOKEN_TTL_SECONDS)),
  ]);
  return (used?.meta.changes ?? 0) > 0;
}
