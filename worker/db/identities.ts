// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';
import type { Identity, OidcProvider } from '../../shared/schemas/identity.ts';

// Google and Microsoft sign-ins linked to an account (migration 0108): the
// provider's stable subject for the person — Google's `sub`, Microsoft's `oid`
// within its `tid` — names one account, and an account has at most one link per
// provider.

interface IdentityRow {
  provider: OidcProvider;
  user_id: string;
  email: string;
  created_at: string;
}

/** The account a provider's subject is linked to, or null. */
export async function identityOwner(
  db: D1Database,
  provider: OidcProvider,
  subject: string,
): Promise<string | null> {
  const row = await selectOne<{ user_id: string }>(
    db
      .prepare('SELECT user_id FROM user_identities WHERE provider = ?1 AND subject = ?2')
      .bind(provider, subject),
  );
  return row?.user_id ?? null;
}

/** The account's linked sign-ins, Google first. */
export async function listIdentities(db: D1Database, userId: string): Promise<Identity[]> {
  const rows = await selectAll<IdentityRow>(
    db
      .prepare(
        'SELECT provider, user_id, email, created_at FROM user_identities WHERE user_id = ?1 ORDER BY provider',
      )
      .bind(userId),
  );
  return rows.map((row) => ({
    provider: row.provider,
    email: row.email,
    createdAt: row.created_at,
  }));
}

/** What linking came to. */
export type LinkResult = 'linked' | 'taken' | 'already_linked';

/**
 * Link a provider's subject to an account: 'taken' when the subject is
 * another account's, 'already_linked' when the account has another sign-in
 * of the same provider, and nothing is written either way.
 */
export async function linkIdentity(
  db: D1Database,
  link: {
    readonly provider: OidcProvider;
    readonly subject: string;
    readonly userId: string;
    readonly email: string;
  },
): Promise<LinkResult> {
  const owner = await identityOwner(db, link.provider, link.subject);
  if (owner !== null) {
    return owner === link.userId ? 'linked' : 'taken';
  }
  const result = await db
    .prepare(
      `INSERT INTO user_identities (provider, subject, user_id, email, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT DO NOTHING`,
    )
    .bind(link.provider, link.subject, link.userId, link.email, nowIso())
    .run();
  if (result.meta.changes > 0) {
    return 'linked';
  }
  return (await identityOwner(db, link.provider, link.subject)) === null
    ? 'already_linked'
    : 'taken';
}

/** Take a provider's sign-in off an account; false when it had none. */
export async function unlinkIdentity(
  db: D1Database,
  userId: string,
  provider: OidcProvider,
): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM user_identities WHERE user_id = ?1 AND provider = ?2')
    .bind(userId, provider)
    .run();
  return result.meta.changes > 0;
}
