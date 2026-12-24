// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { APP_VERSION } from '../../shared/version.ts';
import { describeError, logEvent } from '../log.ts';
import type { HealthReport } from '../../shared/schemas/health.ts';
import type { AppEnv } from '../app-env.ts';

/** A round trip to D1; the reason for a failure goes to the log, not the reply. */
async function checkDatabase(db: D1Database, requestId: string): Promise<'ok' | 'error'> {
  try {
    await db.prepare('SELECT 1').first();
    return 'ok';
  } catch (error: unknown) {
    logEvent({ level: 'error', event: 'database', requestId, ...describeError(error) });
    return 'error';
  }
}

export const healthRoutes = new Hono<AppEnv>();

// Unauthenticated on purpose: an uptime monitor needs it. It says which
// release is running and whether the database answers, and nothing else
// (no counts, no names, no configuration).
healthRoutes.get('/', async (c) => {
  const database = await checkDatabase(c.env.DB, c.get('requestId'));
  const report: HealthReport = {
    status: database === 'ok' ? 'ok' : 'degraded',
    app: c.env.APP_NAME,
    version: APP_VERSION,
    database,
  };
  return c.json(report, report.status === 'ok' ? HTTP_STATUS.OK : HTTP_STATUS.SERVICE_UNAVAILABLE);
});
