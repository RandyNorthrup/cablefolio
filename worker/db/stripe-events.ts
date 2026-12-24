// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// The Stripe events already answered (migration 0110): Stripe delivers an event
// at least once, and again whenever an answer did not reach it, so each id is
// recorded in the same batch as what the event changed. A delivery whose id is
// here is acknowledged and not applied again; two deliveries of one event
// racing each other both reach the batch, and the second one's insert fails on
// the primary key, taking its copy of the change with it.

/** What became of an event: written into the organization, older than what it holds, or not for billing. */
export type StripeEventOutcome = 'applied' | 'stale' | 'ignored';

export interface StripeEventRecord {
  readonly id: string;
  readonly type: string;
  readonly created: number;
}

/** Whether an event with this id was already answered. */
export async function stripeEventSeen(db: D1Database, id: string): Promise<boolean> {
  return (
    (await selectOne(db.prepare('SELECT 1 AS seen FROM stripe_events WHERE id = ?1').bind(id))) !==
    null
  );
}

/** The statement recording an event as answered, for the batch that applies it. */
export function stripeEventStatement(
  db: D1Database,
  event: StripeEventRecord,
  organizationId: string | null,
  outcome: StripeEventOutcome,
): D1PreparedStatement {
  return db
    .prepare(
      'INSERT INTO stripe_events (id, type, created, organization_id, outcome, received_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)',
    )
    .bind(event.id, event.type, event.created, organizationId, outcome, nowIso());
}
