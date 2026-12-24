// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';
import type { Role } from '../../shared/schemas/user.ts';

// Expiry digest subscriptions (migration 0122): one row per membership that
// asked for the digest, none for anyone who did not. Since 0126 a subscription
// is a person's in one organization: the digest lists that organization's
// records under the scope the person has there, every read and write names the
// organization, and leaving the organization ends its digest with the
// membership.

interface SubscriptionRow {
  user_id: string;
  frequency: 'weekly' | 'monthly';
  origin: string;
  last_period: string | null;
  last_sent_at: string | null;
  last_count: number;
}

export interface Subscription {
  readonly userId: string;
  readonly frequency: 'weekly' | 'monthly';
  readonly origin: string;
  readonly lastPeriod: string | null;
  readonly lastSentAt: string | null;
  readonly lastCount: number;
}

/** A subscription with what the scheduled handler needs of its account and its membership. */
export interface Subscriber extends Subscription {
  readonly username: string;
  readonly displayName: string;
  readonly email: string;
  /** The role and client scope of the membership, in the organization the digest is of. */
  readonly role: Role;
  readonly clientScope: string | null;
}

interface SubscriberRow extends SubscriptionRow {
  username: string;
  display_name: string;
  email: string;
  role: Role;
  client_scope: string | null;
}

const COLUMNS = 'user_id, frequency, origin, last_period, last_sent_at, last_count';

function toSubscription(row: SubscriptionRow): Subscription {
  return {
    userId: row.user_id,
    frequency: row.frequency,
    origin: row.origin,
    lastPeriod: row.last_period,
    lastSentAt: row.last_sent_at,
    lastCount: row.last_count,
  };
}

/** The person's subscription in the organization, or null when they have not opted in there. */
export async function getSubscription(
  db: D1Database,
  organizationId: string,
  userId: string,
): Promise<Subscription | null> {
  const row = await selectOne<SubscriptionRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM digest_subscriptions WHERE organization_id = ?1 AND user_id = ?2`,
      )
      .bind(organizationId, userId),
  );
  return row === null ? null : toSubscription(row);
}

/**
 * Start or change the person's subscription in the organization; the period
 * already sent is kept, so a change never sends twice. The person must be a
 * member there: the row references the membership (0126).
 */
export async function setSubscription(
  db: D1Database,
  organizationId: string,
  userId: string,
  frequency: 'weekly' | 'monthly',
  origin: string,
): Promise<void> {
  const at = nowIso();
  await db
    .prepare(
      `INSERT INTO digest_subscriptions (organization_id, user_id, frequency, origin, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?5)
       ON CONFLICT (organization_id, user_id) DO UPDATE SET frequency = ?3, origin = ?4, updated_at = ?5`,
    )
    .bind(organizationId, userId, frequency, origin, at)
    .run();
}

/** End the person's subscription in the organization, and only there; true when there was one. */
export async function deleteSubscription(
  db: D1Database,
  organizationId: string,
  userId: string,
): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM digest_subscriptions WHERE organization_id = ?1 AND user_id = ?2')
    .bind(organizationId, userId)
    .run();
  return result.meta.changes > 0;
}

/**
 * Every subscription in the organization whose account has an email address and
 * whose membership is not a client's portal sign-in, with that account's name
 * and address and the membership's role and scope.
 */
export async function listSubscribers(
  db: D1Database,
  organizationId: string,
): Promise<Subscriber[]> {
  const rows = await selectAll<SubscriberRow>(
    db
      .prepare(
        `SELECT s.user_id, s.frequency, s.origin, s.last_period, s.last_sent_at, s.last_count,
              u.username, u.display_name, u.email, m.role, m.client_scope
       FROM digest_subscriptions s
       JOIN users u ON u.id = s.user_id
       JOIN memberships m ON m.organization_id = s.organization_id AND m.user_id = s.user_id
       WHERE s.organization_id = ?1 AND u.email <> '' AND m.portal = 0
       ORDER BY s.user_id`,
      )
      .bind(organizationId),
  );
  return rows.map((row) => ({
    ...toSubscription(row),
    username: row.username,
    displayName: row.display_name,
    email: row.email,
    role: row.role,
    clientScope: row.client_scope,
  }));
}

/** Claim `period` for one membership's digest: true for exactly one caller per period. */
export async function claimPeriod(
  db: D1Database,
  organizationId: string,
  userId: string,
  period: string,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE digest_subscriptions SET last_period = ?1
       WHERE organization_id = ?2 AND user_id = ?3 AND (last_period IS NULL OR last_period <> ?1)`,
    )
    .bind(period, organizationId, userId)
    .run();
  return result.meta.changes === 1;
}

/** Stamp a membership's digest that went out, with how many things it listed. */
export async function recordSent(
  db: D1Database,
  organizationId: string,
  userId: string,
  count: number,
): Promise<void> {
  await db
    .prepare(
      `UPDATE digest_subscriptions SET last_sent_at = ?1, last_count = ?2
       WHERE organization_id = ?3 AND user_id = ?4`,
    )
    .bind(nowIso(), count, organizationId, userId)
    .run();
}
