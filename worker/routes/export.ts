// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { exportFileName } from '../../shared/report.ts';
import { canManageUsers } from '../../shared/roles.ts';
import { loadExport } from '../db/export.ts';
import { estateScope } from '../http/client-scope.ts';
import { forbidden } from '../http/errors.ts';
import { audit } from './audit.ts';
import type { AppEnv } from '../app-env.ts';

// GET /api/export  the whole map as one JSON download, for admins and the
// owner (shared/roles.ts: the same people who see the accounts). The body
// is worker/db/export.ts's snapshot; the file is named for the deployment
// and the day it was made. The security headers come from the middleware like every other API
// reply, so the download is never cached.

export const exportRoutes = new Hono<AppEnv>();

const ISO_DATE_LENGTH = 'YYYY-MM-DD'.length;

exportRoutes.get('/export', async (c) => {
  if (!canManageUsers(c.get('user').role)) {
    throw forbidden('Only an admin or the owner can export the data');
  }
  // The organization's data alone; a limited manager's export carries its
  // client alone.
  const body = await loadExport(c.env.DB, c.env.APP_NAME, estateScope(c));
  await audit(c, 'export_downloaded');
  const day = body.exportedAt.slice(0, ISO_DATE_LENGTH);
  c.header('Content-Disposition', `attachment; filename="${exportFileName(c.env.APP_NAME, day)}"`);
  return c.json(body);
});
