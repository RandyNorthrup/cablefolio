// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';

// The reply of GET /api/health (worker/routes/health.ts): which release is
// running and whether the database answers, and nothing else. An uptime monitor
// reads it, the About page reads it to say whether the server runs the same
// release as the app the browser loaded, and the API reference documents it.

export const healthReportSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  /** The deployment's name (APP_NAME in wrangler.jsonc). */
  app: z.string(),
  /** The release the Worker was built from. */
  version: z.string(),
  /** Whether the database answered a trivial query. */
  database: z.enum(['ok', 'error']),
});
export type HealthReport = z.infer<typeof healthReportSchema>;
