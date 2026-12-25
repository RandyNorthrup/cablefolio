// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { MILLISECONDS_PER_SECOND } from '../../shared/constants.ts';
import { FORM_RETENTION_MONTHS, RATE_ROW_RETENTION_SECONDS } from '../constants.ts';
import type { ContactInput, FeedbackInput, WaitlistInput } from './schemas.ts';

// The site's one repository: the rows its forms write to SITE_DB
// (site/migrations/0001_forms.sql). Only validated input reaches it.

export type StoredKind = 'waitlist' | 'contact_messages';

/**
 * Add an address to the waitlist. An address already on it keeps its row (its
 * company and role are refreshed when given); `created` says which happened,
 * so the owner is told of a new address once, while the person sees the same
 * answer either way and cannot learn whether an address was already listed.
 */
export async function addToWaitlist(
  db: D1Database,
  input: WaitlistInput,
  now: string,
): Promise<{ readonly id: string; readonly created: boolean }> {
  const id = crypto.randomUUID();
  const row = await db
    .prepare(
      `INSERT INTO waitlist (id, email, company, role, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?5)
       ON CONFLICT (email) DO UPDATE SET
         company = CASE WHEN excluded.company = '' THEN waitlist.company ELSE excluded.company END,
         role = CASE WHEN excluded.role = '' THEN waitlist.role ELSE excluded.role END,
         updated_at = excluded.updated_at
       RETURNING id`,
    )
    .bind(id, input.email, input.company, input.role, now)
    .first<{ id: string }>();
  if (row === null) {
    throw new Error('The waitlist insert returned no row');
  }
  return { id: row.id, created: row.id === id };
}

/** Store a contact message; its id is quoted in the owner's mail. */
export async function addContactMessage(
  db: D1Database,
  input: ContactInput,
  now: string,
): Promise<string> {
  const id = crypto.randomUUID();
  await db
    .prepare(
      'INSERT INTO contact_messages (id, name, email, topic, message, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .bind(id, input.name, input.email, input.topic, input.message, now)
    .run();
  return id;
}

/** Store one "Was this helpful?" answer: the page and yes or no, nothing about who. */
export async function addFeedback(
  db: D1Database,
  input: FeedbackInput,
  now: string,
): Promise<void> {
  await db
    .prepare('INSERT INTO article_feedback (id, path, helpful, created_at) VALUES (?, ?, ?, ?)')
    .bind(crypto.randomUUID(), input.path, input.helpful ? 1 : 0, now)
    .run();
}

/** Record that the owner's notification for a row was handed to Email Service. */
export async function markNotified(
  db: D1Database,
  kind: StoredKind,
  id: string,
  now: string,
): Promise<void> {
  await db.prepare(MARK_NOTIFIED[kind]).bind(now, id).run();
}

/** One fixed statement per table: no table name is ever built from a value. */
const MARK_NOTIFIED: Readonly<Record<StoredKind, string>> = {
  waitlist: 'UPDATE waitlist SET notified_at = ? WHERE id = ?',
  contact_messages: 'UPDATE contact_messages SET notified_at = ? WHERE id = ?',
};

/**
 * Delete what the privacy policy says is no longer kept: early-access requests
 * and contact messages FORM_RETENTION_MONTHS after they were last sent, and
 * rate-limit rows past their day. The Worker's daily run calls it, so it holds
 * on a site nobody writes to as well.
 */
export async function deleteExpired(db: D1Database, now: Date): Promise<number> {
  const oldest = new Date(now);
  oldest.setUTCMonth(oldest.getUTCMonth() - FORM_RETENTION_MONTHS);
  const before = oldest.toISOString();
  const results = await db.batch([
    db.prepare('DELETE FROM waitlist WHERE updated_at < ?').bind(before),
    db.prepare('DELETE FROM contact_messages WHERE created_at < ?').bind(before),
    db
      .prepare('DELETE FROM rate_events WHERE at < ?')
      .bind(Math.floor(now.getTime() / MILLISECONDS_PER_SECOND) - RATE_ROW_RETENTION_SECONDS),
  ]);
  let deleted = 0;
  for (const { meta } of results) {
    deleted += meta.changes;
  }
  return deleted;
}
