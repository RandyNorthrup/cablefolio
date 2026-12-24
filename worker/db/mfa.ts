// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { newId } from './ids.ts';
import { selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// Second-factor storage (migration 0022). Everything secret here is sealed
// text; the routes (worker/routes/mfa.ts) seal and open it.

export interface MfaRecord {
  readonly userId: string;
  readonly secretSealed: string;
  /** Null while enrollment is pending. */
  readonly enabledAt: string | null;
  readonly lastStep: number;
}

interface MfaRow {
  user_id: string;
  secret_sealed: string;
  enabled_at: string | null;
  last_step: number;
}

export interface RecoveryCodeRecord {
  readonly id: string;
  readonly codeSealed: string;
  readonly usedAt: string | null;
}

interface RecoveryCodeRow {
  id: string;
  code_sealed: string;
  used_at: string | null;
}

export async function getMfa(db: D1Database, userId: string): Promise<MfaRecord | null> {
  const row = await selectOne<MfaRow>(
    db
      .prepare(
        'SELECT user_id, secret_sealed, enabled_at, last_step FROM user_mfa WHERE user_id = ?1',
      )
      .bind(userId),
  );
  return row === null
    ? null
    : {
        userId: row.user_id,
        secretSealed: row.secret_sealed,
        enabledAt: row.enabled_at,
        lastStep: row.last_step,
      };
}

/** Whether the account has an enabled second factor (a pending enrollment is not one). */
export async function isMfaEnabled(db: D1Database, userId: string): Promise<boolean> {
  const row = await selectOne<{ enabled: number }>(
    db
      .prepare(
        'SELECT count(*) AS enabled FROM user_mfa WHERE user_id = ?1 AND enabled_at IS NOT NULL',
      )
      .bind(userId),
  );
  return (row?.enabled ?? 0) > 0;
}

/** Start (or restart) enrollment: a pending row with a fresh sealed secret. */
export async function startMfa(
  db: D1Database,
  userId: string,
  secretSealed: string,
): Promise<void> {
  await db
    .prepare(
      'INSERT INTO user_mfa (user_id, secret_sealed, enabled_at, last_step, created_at) VALUES (?1, ?2, NULL, 0, ?3) ON CONFLICT (user_id) DO UPDATE SET secret_sealed = excluded.secret_sealed, enabled_at = NULL, last_step = 0, created_at = excluded.created_at',
    )
    .bind(userId, secretSealed, nowIso())
    .run();
}

/** Confirm enrollment after the first code, remembering the step it was for. */
export async function enableMfa(db: D1Database, userId: string, lastStep: number): Promise<void> {
  await db
    .prepare('UPDATE user_mfa SET enabled_at = ?1, last_step = ?2 WHERE user_id = ?3')
    .bind(nowIso(), lastStep, userId)
    .run();
}

/**
 * Spend the step of a code that matched, so it cannot be replayed: true for
 * exactly one caller however many present the same code at once.
 */
export async function spendMfaStep(db: D1Database, userId: string, step: number): Promise<boolean> {
  const result = await db
    .prepare('UPDATE user_mfa SET last_step = ?1 WHERE user_id = ?2 AND last_step < ?1')
    .bind(step, userId)
    .run();
  return result.meta.changes > 0;
}

/** Remove the second factor and every recovery code. */
export async function deleteMfa(db: D1Database, userId: string): Promise<boolean> {
  const [removed] = await db.batch([
    db.prepare('DELETE FROM user_mfa WHERE user_id = ?1').bind(userId),
    db.prepare('DELETE FROM mfa_recovery_codes WHERE user_id = ?1').bind(userId),
  ]);
  return (removed?.meta.changes ?? 0) > 0;
}

/** Re-seal the secret under the current key (rotation). */
export async function replaceMfaSecret(
  db: D1Database,
  userId: string,
  secretSealed: string,
): Promise<void> {
  await db
    .prepare('UPDATE user_mfa SET secret_sealed = ?1 WHERE user_id = ?2')
    .bind(secretSealed, userId)
    .run();
}

/** Every enrollment, pending or enabled, for the rotation pass. */
export async function listMfaSecrets(db: D1Database): Promise<MfaRecord[]> {
  const rows = await selectAll<MfaRow>(
    db.prepare('SELECT user_id, secret_sealed, enabled_at, last_step FROM user_mfa'),
  );
  return rows.map((row) => ({
    userId: row.user_id,
    secretSealed: row.secret_sealed,
    enabledAt: row.enabled_at,
    lastStep: row.last_step,
  }));
}

/** Replace the account's recovery codes with a fresh sealed set. */
export async function replaceRecoveryCodes(
  db: D1Database,
  userId: string,
  sealedCodes: readonly { id: string; sealed: string }[],
): Promise<void> {
  const at = nowIso();
  await db.batch([
    db.prepare('DELETE FROM mfa_recovery_codes WHERE user_id = ?1').bind(userId),
    ...sealedCodes.map((code) =>
      db
        .prepare(
          'INSERT INTO mfa_recovery_codes (id, user_id, code_sealed, used_at, created_at) VALUES (?1, ?2, ?3, NULL, ?4)',
        )
        .bind(code.id, userId, code.sealed, at),
    ),
  ]);
}

/** Every recovery code row of the account, used or not. */
export async function listRecoveryCodes(
  db: D1Database,
  userId: string,
): Promise<RecoveryCodeRecord[]> {
  const rows = await selectAll<RecoveryCodeRow>(
    db
      .prepare(
        'SELECT id, code_sealed, used_at FROM mfa_recovery_codes WHERE user_id = ?1 ORDER BY created_at, id',
      )
      .bind(userId),
  );
  return rows.map((row) => ({ id: row.id, codeSealed: row.code_sealed, usedAt: row.used_at }));
}

/** Spend one recovery code: true for exactly one caller, false once it has been used. */
export async function useRecoveryCode(db: D1Database, id: string): Promise<boolean> {
  const result = await db
    .prepare('UPDATE mfa_recovery_codes SET used_at = ?1 WHERE id = ?2 AND used_at IS NULL')
    .bind(nowIso(), id)
    .run();
  return result.meta.changes > 0;
}

/** Re-seal one recovery code under the current key (rotation). */
export async function replaceRecoveryCodeSealed(
  db: D1Database,
  id: string,
  sealed: string,
): Promise<void> {
  await db
    .prepare('UPDATE mfa_recovery_codes SET code_sealed = ?1 WHERE id = ?2')
    .bind(sealed, id)
    .run();
}

/** A fresh id for a recovery code row, so the route can seal against it. */
export function newRecoveryCodeId(): string {
  return newId();
}
