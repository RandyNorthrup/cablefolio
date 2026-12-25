// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  DEFAULT_ORGANIZATION_ID,
  SECONDS_PER_MINUTE,
  SERVICE_NOTICE_CLAIM_SECONDS,
  SERVICE_NOTICE_RETRY_MINUTES,
  SERVICE_NOTICES_LISTED,
} from '../../shared/constants.ts';
import { displayNameColumn, selectAll, selectOne } from './sql.ts';
import { isoAt } from './time.ts';
import { MANAGES_ORGANIZATION } from './users.ts';
import type {
  ServiceNotice,
  ServiceNoticeAudience,
  ServiceNoticeDetail,
  ServiceNoticeInput,
  ServiceNoticeKind,
} from '../../shared/schemas/service-notice.ts';

// Service notices and their deliveries (migration 0142). A notice is written
// with a delivery for each person it is addressed to, in one batch, and the
// scheduled job (worker/routes/service-notices.ts) sends them. A delivery is
// claimed before its mail is sent and settled after, and a claim that was never
// settled is failed rather than sent again: whatever stops a run, or however
// many overlap, nobody gets a notice twice.

/**
 * Who a notice is for: each membership that manages an organization other than
 * the installation's own (?1), of an account with a confirmed address. A person
 * who manages several is in here once for each, so what reads this counts and
 * inserts them distinctly.
 */
const ADDRESSED = `memberships m
  JOIN user_emails e ON e.user_id = m.user_id AND e.verified_at IS NOT NULL
  WHERE m.organization_id <> ?1 AND ${MANAGES_ORGANIZATION}`;

/** Whom a notice would reach if it were sent now. */
export async function countNoticeAudience(db: D1Database): Promise<ServiceNoticeAudience> {
  const row = await selectOne<{ people: number; organizations: number; everyone: number }>(
    db
      .prepare(
        `SELECT count(DISTINCT m.user_id) AS people, count(DISTINCT m.organization_id) AS organizations,
           (SELECT count(*) FROM organizations WHERE id <> ?1) AS everyone
         FROM ${ADDRESSED}`,
      )
      .bind(DEFAULT_ORGANIZATION_ID),
  );
  const { people = 0, organizations = 0, everyone = 0 } = row ?? {};
  return { people, organizations, unreached: everyone - organizations };
}

/**
 * Write a notice and a delivery for everybody it is addressed to. False when
 * its id was already taken: the batch is then undone whole, so a request sent
 * twice adds nobody to the notice it made the first time.
 */
export async function createServiceNotice(
  db: D1Database,
  input: ServiceNoticeInput,
  sender: { readonly id: string; readonly username: string },
  now: number,
): Promise<boolean> {
  const at = isoAt(now);
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO service_notices
             (id, kind, subject, body, created_by, created_by_username, created_at, organizations, recipients)
           SELECT ?2, ?3, ?4, ?5, ?6, ?7, ?8, count(DISTINCT m.organization_id), count(DISTINCT m.user_id)
           FROM ${ADDRESSED}`,
        )
        .bind(
          DEFAULT_ORGANIZATION_ID,
          input.id,
          input.kind,
          input.subject,
          input.body,
          sender.id,
          sender.username,
          at,
        ),
      db
        .prepare(
          `INSERT INTO service_notice_deliveries (notice_id, user_id, next_attempt_at)
           SELECT DISTINCT ?2, m.user_id, ?3 FROM ${ADDRESSED}`,
        )
        .bind(DEFAULT_ORGANIZATION_ID, input.id, at),
    ]);
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE constraint failed')) {
      return false;
    }
    throw error;
  }
}

interface NoticeRow {
  id: string;
  kind: ServiceNoticeKind;
  subject: string;
  created_by_username: string;
  created_by_display_name: string;
  created_at: string;
  organizations: number;
  recipients: number;
  sent: number;
  failed: number;
  waiting: number;
}

/** A notice as it is listed, with how many of its deliveries are still to be settled. */
const NOTICE_COLUMNS = `id, kind, subject, created_by_username,
  ${displayNameColumn('service_notices.created_by', 'created_by_display_name')},
  created_at, organizations, recipients, sent, failed,
  (SELECT count(*) FROM service_notice_deliveries d
     WHERE d.notice_id = service_notices.id AND d.status IN ('waiting', 'sending')) AS waiting`;

function toNotice(row: NoticeRow): ServiceNotice {
  return {
    id: row.id,
    kind: row.kind,
    subject: row.subject,
    createdByUsername: row.created_by_username,
    createdByDisplayName: row.created_by_display_name,
    createdAt: row.created_at,
    organizations: row.organizations,
    recipients: row.recipients,
    sent: row.sent,
    waiting: row.waiting,
    failed: row.failed,
    // Whoever is left: skipped, or gone with their account and its delivery.
    skipped: row.recipients - row.sent - row.waiting - row.failed,
  };
}

/** The notices sent, newest first, without their words. */
export async function listServiceNotices(db: D1Database): Promise<ServiceNotice[]> {
  const rows = await selectAll<NoticeRow>(
    db
      .prepare(
        `SELECT ${NOTICE_COLUMNS} FROM service_notices ORDER BY created_at DESC, id LIMIT ?1`,
      )
      .bind(SERVICE_NOTICES_LISTED),
  );
  return rows.map((row) => toNotice(row));
}

/** One notice with its words, or null. */
export async function getServiceNotice(
  db: D1Database,
  id: string,
): Promise<ServiceNoticeDetail | null> {
  const row = await selectOne<NoticeRow & { body: string }>(
    db.prepare(`SELECT ${NOTICE_COLUMNS}, body FROM service_notices WHERE id = ?1`).bind(id),
  );
  return row === null ? null : { ...toNotice(row), body: row.body };
}

/** One person's delivery of one notice, as the scheduled job takes it up. */
export interface NoticeDelivery {
  readonly noticeId: string;
  readonly userId: string;
  /** Attempts made before this one. */
  readonly attempts: number;
}

/** The deliveries whose turn has come, longest waiting first. */
export async function listDueNoticeDeliveries(
  db: D1Database,
  now: number,
  limit: number,
): Promise<NoticeDelivery[]> {
  const rows = await selectAll<{ notice_id: string; user_id: string; attempts: number }>(
    db
      .prepare(
        `SELECT notice_id, user_id, attempts FROM service_notice_deliveries
         WHERE status = 'waiting' AND next_attempt_at <= ?1
         ORDER BY next_attempt_at, notice_id, user_id LIMIT ?2`,
      )
      .bind(isoAt(now), limit),
  );
  return rows.map((row) => ({
    noticeId: row.notice_id,
    userId: row.user_id,
    attempts: row.attempts,
  }));
}

/** Take a due delivery for one attempt: true for exactly one run, however many saw it was due. */
export async function claimNoticeDelivery(
  db: D1Database,
  { noticeId, userId }: NoticeDelivery,
  now: number,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE service_notice_deliveries
       SET status = 'sending', attempts = attempts + 1, claimed_at = ?3
       WHERE notice_id = ?1 AND user_id = ?2 AND status = 'waiting' AND next_attempt_at <= ?3`,
    )
    .bind(noticeId, userId, isoAt(now))
    .run();
  return result.meta.changes === 1;
}

/** What a delivery's mail is made of: the notice, and the person as they are now. */
export interface AddressedNotice {
  readonly kind: ServiceNoticeKind;
  readonly subject: string;
  readonly body: string;
  readonly email: string;
  /** The names of the organizations the person manages. */
  readonly organizations: readonly string[];
}

/**
 * Read a delivery's notice and where it goes, or null when the person no longer
 * manages any organization or has no confirmed address any more.
 */
export async function readAddressedNotice(
  db: D1Database,
  { noticeId, userId }: NoticeDelivery,
): Promise<AddressedNotice | null> {
  const rows = await selectAll<{
    kind: ServiceNoticeKind;
    subject: string;
    body: string;
    email: string;
    organization: string;
  }>(
    db
      .prepare(
        `SELECT n.kind, n.subject, n.body, e.email,
           (SELECT name FROM organizations WHERE id = m.organization_id) AS organization
         FROM service_notices n, ${ADDRESSED} AND n.id = ?2 AND m.user_id = ?3
         ORDER BY lower(organization)`,
      )
      .bind(DEFAULT_ORGANIZATION_ID, noticeId, userId),
  );
  const [first] = rows;
  return first === undefined
    ? null
    : {
        kind: first.kind,
        subject: first.subject,
        body: first.body,
        email: first.email,
        organizations: rows.map((row) => row.organization),
      };
}

/** What came of an attempt: the mail went, was refused, or had nobody to go to any more. */
export type NoticeOutcome = 'sent' | 'refused' | 'skipped';

/**
 * Settle a claimed delivery. A refused one waits for its next attempt, and has
 * failed once there is none left. The notice's own counts follow in the same
 * statement (the trigger of migration 0142).
 */
export async function settleNoticeDelivery(
  db: D1Database,
  { noticeId, userId, attempts }: NoticeDelivery,
  outcome: NoticeOutcome,
  now: number,
): Promise<void> {
  const wait = outcome === 'refused' ? SERVICE_NOTICE_RETRY_MINUTES[attempts] : undefined;
  const where = "WHERE notice_id = ?1 AND user_id = ?2 AND status = 'sending'";
  await (
    wait === undefined
      ? db
          .prepare(
            `UPDATE service_notice_deliveries SET status = ?3, settled_at = ?4, claimed_at = NULL ${where}`,
          )
          .bind(noticeId, userId, outcome === 'refused' ? 'failed' : outcome, isoAt(now))
      : db
          .prepare(
            `UPDATE service_notice_deliveries SET status = 'waiting', next_attempt_at = ?3, claimed_at = NULL ${where}`,
          )
          .bind(noticeId, userId, isoAt(now + wait * SECONDS_PER_MINUTE))
  ).run();
}

/** Fail every delivery a run claimed and never settled: its mail may have gone, so it is not sent again. */
export async function failAbandonedNoticeDeliveries(db: D1Database, now: number): Promise<void> {
  await db
    .prepare(
      `UPDATE service_notice_deliveries SET status = 'failed', settled_at = ?1, claimed_at = NULL
       WHERE status = 'sending' AND claimed_at <= ?2`,
    )
    .bind(isoAt(now), isoAt(now - SERVICE_NOTICE_CLAIM_SECONDS))
    .run();
}
