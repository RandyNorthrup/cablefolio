// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import {
  AUDIT_EXPORT_MAX_ROWS,
  AUDIT_PAGE_SIZE,
  DEFAULT_ORGANIZATION_ID,
} from '../../shared/constants.ts';
import { type LogFilters } from '../../shared/log-filters.ts';
import { canManageUsers } from '../../shared/roles.ts';
import { shownName } from '../../shared/schemas/user.ts';
import { countAuditEvents, listAuditEvents, recordAuditEvent } from '../db/audit.ts';
import { nowIso } from '../db/time.ts';
import { forbidden, tooLarge } from '../http/errors.ts';
import { requestOrigin } from '../http/origin.ts';
import { logEvent } from '../log.ts';
import { auditPayload, emitWebhookEvent } from '../webhooks/dispatch.ts';
import { csvResponse } from './csv.ts';
import { readLogFilters } from './history.ts';
import type { CsvCell } from '../../shared/csv.ts';
import type { AuditAction } from '../../shared/schemas/audit.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// The security audit log: every auth and account route calls `audit` (or
// `auditAs`, before anyone is signed in) beside the thing it did, and
// admins and the owner read the log newest first. Each entry is also one
// structured log line (`event: "security"`), so Workers Logs can alert on
// failed sign-ins without a database query, and goes out to the webhooks
// subscribed to audit events (worker/webhooks/dispatch.ts).
//
// GET /api/audit/export.csv is the same log with the same filters as a CSV,
// every matching entry up to AUDIT_EXPORT_MAX_ROWS (more is refused with the
// count, never cut short), for the same people. An export is itself an audit
// row (`export_downloaded`, naming what it held), written after the file is
// read so it is never inside it. `auditedCsv` is the path every audited CSV
// download takes (the credential exposure report, T2, answers through it too).
//
// Every entry belongs to the organization it happened in (0107): the signed-in
// account's for `audit`, and the one the caller names for `auditAs` — the
// organization of the account being signed in, of the share or one-time link,
// of the token — or none for an event no organization can be named for (a
// sign-in under a username nobody has, a token nobody issued). An
// organization's managers read only its entries; its webhooks hear only them.

export interface AuditActor {
  readonly id: string | null;
  readonly username: string;
}

export interface AuditExtras {
  readonly target?: AuditActor;
  /** Plain text for a person; never a password, token, or secret. */
  readonly detail?: string;
  /** The record the event is about when it is not an account: a revealed vault entry. */
  readonly subjectId?: string;
}

/**
 * Record an event by an explicit actor (a sign-in attempt, a reset by token) in
 * `organizationId`, or in no organization when null.
 */
export async function auditAs(
  c: Context<AppEnv>,
  actor: AuditActor,
  action: AuditAction,
  extras: AuditExtras,
  organizationId: string | null,
): Promise<void> {
  const origin = requestOrigin(c);
  const event = await recordAuditEvent(c.env.DB, {
    organizationId,
    action,
    actorId: actor.id,
    actorUsername: actor.username,
    targetId: extras.target?.id ?? null,
    targetUsername: extras.target?.username ?? '',
    ip: origin.ip,
    userAgent: origin.userAgent,
    detail: extras.detail ?? '',
    subjectId: extras.subjectId ?? null,
  });
  logEvent({
    level: 'info',
    event: 'security',
    requestId: c.get('requestId'),
    message: action,
    detail: actor.username,
  });
  // A platform event goes to the operator's receivers, as it is read in the
  // default organization's log (worker/db/audit.ts).
  emitWebhookEvent(c, organizationId ?? DEFAULT_ORGANIZATION_ID, 'audit', auditPayload(event));
}

/** Record an event by the signed-in account, in the request's organization. */
export async function audit(
  c: Context<AppEnv>,
  action: AuditAction,
  extras: AuditExtras = {},
): Promise<void> {
  const user = c.get('user');
  await auditAs(
    c,
    { id: user.id, username: user.username },
    action,
    extras,
    c.get('organizationId'),
  );
}

const querySchema = z.object({
  before: z.optional(z.string().check(z.minLength(1))),
});

/** The fields a change names, in words, for an entry's note: 'display name, title'. */
export function fieldsInWords(fields: readonly string[]): string {
  return fields
    .map((field) => field.replaceAll(/[A-Z]/gu, (letter) => ` ${letter.toLowerCase()}`))
    .join(', ');
}

export const auditRoutes = new Hono<AppEnv>();

function assertReadsLog(c: Context<AppEnv>): void {
  if (!canManageUsers(c.get('user').role)) {
    throw forbidden('Only an admin or the owner reads the audit log');
  }
}

auditRoutes.get('/audit', async (c) => {
  assertReadsLog(c);
  const { before } = z.parse(querySchema, c.req.query());
  return c.json(
    await listAuditEvents(
      c.env.DB,
      c.get('organizationId'),
      before ?? null,
      AUDIT_PAGE_SIZE,
      readLogFilters(c),
    ),
  );
});

/** A CSV download that is itself an audit row: the file is answered, and the row says what it held. */
export async function auditedCsv(
  c: Context<AppEnv>,
  file: {
    readonly name: string;
    readonly header: readonly string[];
    readonly rows: readonly (readonly CsvCell[])[];
  },
  extras: AuditExtras & { readonly detail: string },
): Promise<Response> {
  await audit(c, 'export_downloaded', extras);
  return csvResponse(c, file.name, file.header, file.rows);
}

/**
 * The columns of the audit log as CSV; `What happened` reads after `Who`, as
 * the log does. Each person is named as the page names them (the display
 * name, else the username), then by the username the row was written with and
 * the account id: a display name is the person's own to change, so the export
 * keeps the names an investigation can rely on beside it.
 */
const AUDIT_CSV_HEADER = [
  'When (UTC)',
  'Action',
  'Who',
  'Who (username)',
  'Who (account id)',
  'What happened',
  'To whom',
  'To whom (username)',
  'To whom (account id)',
  'Detail',
  'Address',
  'Device',
  'Browser (user agent)',
];

/** "from 2026-01-01, action login_failed, user bob": the filters an export was made with. */
function describeFilters(filters: LogFilters): string {
  const parts = [
    filters.from.trim() === '' ? '' : `from ${filters.from.trim()}`,
    filters.to.trim() === '' ? '' : `to ${filters.to.trim()}`,
    filters.action.trim() === '' ? '' : `action ${filters.action.trim()}`,
    filters.user.trim() === '' ? '' : `user ${filters.user.trim()}`,
  ].filter((part) => part !== '');
  return parts.length === 0 ? 'every entry' : parts.join(', ');
}

/** The day a file is made, for its name. */
const ISO_DAY_LENGTH = 'YYYY-MM-DD'.length;

auditRoutes.get('/audit/export.csv', async (c) => {
  assertReadsLog(c);
  const filters = readLogFilters(c);
  const { events, truncated } = await listAuditEvents(
    c.env.DB,
    c.get('organizationId'),
    null,
    AUDIT_EXPORT_MAX_ROWS,
    filters,
  );
  if (truncated) {
    const count = await countAuditEvents(c.env.DB, c.get('organizationId'), filters);
    throw tooLarge(
      `${String(count)} audit entries match these filters; one download carries at most ${String(AUDIT_EXPORT_MAX_ROWS)}. Narrow the dates and download the rest separately.`,
    );
  }
  const rows = events.map((event): CsvCell[] => [
    event.at,
    event.action,
    shownName({ username: event.actorUsername, displayName: event.actorDisplayName }),
    event.actorUsername,
    event.actorId,
    event.label,
    shownName({ username: event.targetUsername, displayName: event.targetDisplayName }),
    event.targetUsername,
    event.targetId,
    event.detail,
    event.ip,
    event.device,
    event.userAgent,
  ]);
  return await auditedCsv(
    c,
    { name: `audit-log-${nowIso().slice(0, ISO_DAY_LENGTH)}.csv`, header: AUDIT_CSV_HEADER, rows },
    {
      detail: `The audit log as CSV: ${String(events.length)} ${events.length === 1 ? 'entry' : 'entries'} (${describeFilters(filters)})`,
    },
  );
});
