// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  CONTACT_PER_WINDOW,
  FEEDBACK_PER_WINDOW,
  RATE_ROW_RETENTION_SECONDS,
  RATE_WINDOW_SECONDS,
  WAITLIST_PER_WINDOW,
} from '../constants.ts';

// The per-address limit on the site's three form routes, over a rolling
// hour, kept in D1's `rate_events` (site/migrations/0001_forms.sql). Each
// request is counted before its body is read, valid or not, so a script that
// sends garbage is stopped as quickly as one that sends good forms. The
// address itself is never stored: a row holds the SHA-256 of it, the form,
// and the time, and rows older than a day are deleted as new ones arrive.

const HEX_RADIX = 16;

export type FormName = 'waitlist' | 'contact' | 'feedback';

export const LIMITS: Readonly<Record<FormName, number>> = {
  waitlist: WAITLIST_PER_WINDOW,
  contact: CONTACT_PER_WINDOW,
  feedback: FEEDBACK_PER_WINDOW,
};

export interface RateDecision {
  readonly allowed: boolean;
  /** Seconds until the oldest counted request leaves the window; 0 when allowed. */
  readonly retryAfterSeconds: number;
}

/** The one-way name of a sender: the SHA-256 of its address, hex. */
export async function sourceKey(ip: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(HEX_RADIX).padStart(2, '0'))
    .join('');
}

/**
 * Count this request against the sender's limit for `form`. A request over
 * the limit is refused and not recorded, so a sender who keeps trying is let
 * in again as soon as the window moves past its earlier requests.
 */
export async function takeRateSlot(
  db: D1Database,
  form: FormName,
  source: string,
  nowSeconds: number,
): Promise<RateDecision> {
  const since = nowSeconds - RATE_WINDOW_SECONDS;
  const counted = await db
    .prepare(
      'SELECT COUNT(*) AS n, MIN(at) AS oldest FROM rate_events WHERE form = ? AND source = ? AND at > ?',
    )
    .bind(form, source, since)
    .first<{ n: number; oldest: number | null }>();
  const used = counted?.n ?? 0;
  if (used >= LIMITS[form]) {
    const oldest = counted?.oldest ?? nowSeconds;
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, oldest + RATE_WINDOW_SECONDS - nowSeconds),
    };
  }
  await db.batch([
    db
      .prepare('INSERT INTO rate_events (form, source, at) VALUES (?, ?, ?)')
      .bind(form, source, nowSeconds),
    db
      .prepare('DELETE FROM rate_events WHERE at < ?')
      .bind(nowSeconds - RATE_ROW_RETENTION_SECONDS),
  ]);
  return { allowed: true, retryAfterSeconds: 0 };
}
