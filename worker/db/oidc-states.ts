// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { OIDC_FLOW_TTL_SECONDS } from '../../shared/constants.ts';
import { sha256Hex } from '../crypto/hex.ts';
import { isoAt } from './time.ts';

// The provider sign-ins whose callback has run (migration 0108). The sign-in
// itself lives in its signed cookie (worker/auth/oidc-flow.ts), which a copy
// could present again for as long as it lasts; remembering each `state` the
// moment its callback consumes it makes the second presentation a replay,
// refused. Only the state's SHA-256 is kept, and only while a cookie naming it
// could still be live.

/**
 * Spend a state: true the first time, false for every presentation after.
 * States older than a cookie's life are forgotten, since no cookie naming
 * them can verify any more.
 */
export async function consumeState(
  db: D1Database,
  state: string,
  nowSeconds: number,
): Promise<boolean> {
  const [inserted] = await db.batch([
    db
      .prepare(
        'INSERT INTO oidc_used_states (state_hash, used_at) VALUES (?1, ?2) ON CONFLICT DO NOTHING',
      )
      .bind(await sha256Hex(state), isoAt(nowSeconds)),
    db
      .prepare('DELETE FROM oidc_used_states WHERE used_at < ?1')
      .bind(isoAt(nowSeconds - OIDC_FLOW_TTL_SECONDS)),
  ]);
  return (inserted?.meta.changes ?? 0) > 0;
}
