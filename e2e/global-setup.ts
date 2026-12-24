// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// The journeys deliberately fail a login on every device project, and the
// Worker's rate limit counts those failures in the shared local D1 for 15
// minutes. Repeated runs would lock the form (a 429 the tests correctly do
// not expect), so each run starts from a clean login_attempts table.
//
// Wrangler and the Vite plugin persist the local D1 as a SQLite file under
// .wrangler/state (or PM_STATE_DIR, which the docs screenshot runs point at
// their own directory; see vite.config.ts); it is opened directly rather than
// through the Wrangler CLI, which aborts on exit under Windows libuv often
// enough to be unusable in a setup hook.
const LOCAL_D1_DIR = path.resolve(
  import.meta.dirname,
  '..',
  process.env['PM_STATE_DIR'] ?? path.join('.wrangler', 'state'),
  'v3',
  'd1',
  'miniflare-D1DatabaseObject',
);
const BUSY_TIMEOUT_MS = 5000;

export default function globalSetup(): void {
  // playwright.config.ts loads .env.e2e when present but never throws, so
  // that knip can import it; a missing login is a configuration error that
  // belongs here, before the first confusing 401.
  if (process.env['E2E_USERNAME'] === undefined || process.env['E2E_PASSWORD'] === undefined) {
    throw new Error(
      'Set E2E_USERNAME and E2E_PASSWORD, or run `npm run secrets:generate` to create .env.e2e',
    );
  }
  // Miniflare keeps its own bookkeeping in metadata.sqlite next to the data.
  const files = readdirSync(LOCAL_D1_DIR).filter(
    (name) => name.endsWith('.sqlite') && name !== 'metadata.sqlite',
  );
  if (files.length !== 1) {
    throw new Error(
      `Expected exactly one local D1 database in ${LOCAL_D1_DIR}; found ${String(files.length)}. Run \`npm run db:migrate:local\` first.`,
    );
  }
  const database = new DatabaseSync(path.join(LOCAL_D1_DIR, files[0] ?? ''));
  try {
    database.exec(`PRAGMA busy_timeout = ${String(BUSY_TIMEOUT_MS)}`);
    database.exec('DELETE FROM login_attempts');
  } finally {
    database.close();
  }
}
