// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import {
  ACTIVITY_WINDOW_SECONDS,
  ATTENTION_RECORD_DAYS,
  ATTENTION_WARRANTY_DAYS,
  MILLISECONDS_PER_SECOND,
  SECONDS_PER_DAY,
  SHOW_ARCHIVED_PARAM,
  SHOW_ARCHIVED_VALUE,
  VERIFY_STALE_MONTHS,
} from '../../shared/constants.ts';
import { canManageUsers } from '../../shared/roles.ts';
import { attention, overview, type OverviewDates } from '../db/overview.ts';
import { estateScope } from '../http/client-scope.ts';
import type { Attention } from '../../shared/schemas/attention.ts';
import type { Overview } from '../../shared/schemas/overview.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// GET /api/overview   the dashboard's figures across every client.
// GET /api/attention  the nodes behind its "Needs attention" counts.
// Archived clients and properties are left out of both unless the request
// carries ?archived=1.

export const overviewRoutes = new Hono<AppEnv>();

const ISO_DATE_LENGTH = 'YYYY-MM-DD'.length;

/** A moment's UTC day as 'YYYY-MM-DD'. */
function utcDay(at: number): string {
  return new Date(at).toISOString().slice(0, ISO_DATE_LENGTH);
}

/**
 * The days the figures are judged against: the chart's first day, today, and
 * the warranty horizon. The expiry digest (worker/routes/digest.ts) judges by
 * the same days, so the mail and the attention page agree.
 */
export function overviewDates(now: number): OverviewDates {
  return {
    activitySince: utcDay(now - ACTIVITY_WINDOW_SECONDS * MILLISECONDS_PER_SECOND),
    today: utcDay(now),
    warrantyHorizon: utcDay(
      now + ATTENTION_WARRANTY_DAYS * SECONDS_PER_DAY * MILLISECONDS_PER_SECOND,
    ),
    recordsHorizon: utcDay(now + ATTENTION_RECORD_DAYS * SECONDS_PER_DAY * MILLISECONDS_PER_SECOND),
    verifiedSince: monthsBefore(now, VERIFY_STALE_MONTHS),
  };
}

/** The moment `months` calendar months before `at`, as an ISO timestamp. */
function monthsBefore(at: number, months: number): string {
  const then = new Date(at);
  then.setUTCMonth(then.getUTCMonth() - months);
  return then.toISOString();
}

/** Whether the account manages backups and so is told when one failed. */
function seesBackups(c: Context<AppEnv>): boolean {
  const user = c.get('user');
  return canManageUsers(user.role) && user.clientScope === null;
}

/** Whether the request asks for archived clients and properties too. */
function withArchived(c: Context<AppEnv>): boolean {
  return c.req.query(SHOW_ARCHIVED_PARAM) === SHOW_ARCHIVED_VALUE;
}

// A limited account's dashboard counts its own client alone.
overviewRoutes.get('/overview', async (c) => {
  const body: Overview = await overview(
    c.env.DB,
    overviewDates(Date.now()),
    estateScope(c),
    withArchived(c),
    seesBackups(c),
  );
  return c.json(body);
});

overviewRoutes.get('/attention', async (c) => {
  const body: Attention = await attention(
    c.env.DB,
    overviewDates(Date.now()),
    estateScope(c),
    withArchived(c),
    seesBackups(c),
  );
  return c.json(body);
});
