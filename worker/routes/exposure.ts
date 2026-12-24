// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { LABEL_PATH_SEPARATOR } from '../../shared/labels.ts';
import { plural } from '../../shared/plural.ts';
import { safeFileName } from '../../shared/report.ts';
import { canManageUsers } from '../../shared/roles.ts';
import { EXPOSURE_KIND_LABELS, type ExposureReport } from '../../shared/schemas/exposure.ts';
import { listExposure } from '../db/exposure.ts';
import { getUser } from '../db/users.ts';
import { forbidden, notFound } from '../http/errors.ts';
import { auditedCsv } from './audit.ts';
import type { CsvCell } from '../../shared/csv.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// The credential exposure report, for offboarding:
//   GET /api/users/:id/exposure      every stored secret the account revealed
//                                    that has not changed since, with where
//                                    it lives and when it was revealed
//   GET /api/users/:id/exposure.csv  the same list as CSV, an audited export
// For the people who manage accounts, like the audit log; under /api/users,
// so an account limited to one client is refused it outright
// (worker/http/client-scope.ts). It names secrets, never their values:
// nothing it reads is sealed, and no reveal is made to build it. Viewing the
// report is not audited (it holds no secret); downloading it is, as every
// export is.

export const exposureRoutes = new Hono<AppEnv>();

const CSV_HEADER = [
  'Kind',
  'Secret',
  'Where',
  'Last revealed (UTC)',
  'Times revealed',
  'Traced by',
];

async function reportFor(c: Context<AppEnv>): Promise<ExposureReport> {
  if (!canManageUsers(c.get('user').role)) {
    throw forbidden('Only an admin or the owner reads the credential exposure report');
  }
  const account = await getUser(c.env.DB, c.get('organizationId'), c.req.param('id') ?? '');
  if (account === null) {
    throw notFound('Account');
  }
  return {
    account: { id: account.id, username: account.username, displayName: account.displayName },
    entries: await listExposure(c.env.DB, c.get('organizationId'), account.id),
  };
}

exposureRoutes.get('/users/:id/exposure', async (c) => {
  const body: ExposureReport = await reportFor(c);
  return c.json(body);
});

exposureRoutes.get('/users/:id/exposure.csv', async (c) => {
  const report = await reportFor(c);
  const rows = report.entries.map((entry): CsvCell[] => [
    EXPOSURE_KIND_LABELS[entry.kind],
    entry.name,
    entry.path.map((place) => place.name).join(LABEL_PATH_SEPARATOR),
    entry.revealedAt,
    entry.reveals,
    entry.tracedByName ? 'Its name (revealed before reveals named their entry)' : 'Its id',
  ]);
  return await auditedCsv(
    c,
    {
      name: `${safeFileName(report.account.username, 'account')}-credential-exposure.csv`,
      header: CSV_HEADER,
      rows,
    },
    {
      detail: `Credential exposure report of ${report.account.username}: ${plural(report.entries.length, 'secret', 'secrets')}`,
    },
  );
});
