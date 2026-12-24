// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// The docs and visual-QC harness: `npm run docs:seed`, `npm run docs:shots`,
// and `npm run qc:shots` all come through here. Each run gets its own dev
// server (started and stopped by Playwright's webServer) on its own port,
// persisting to its own state directory, so the developer's .wrangler/state
// and the server on 5173 are never touched. The docs project in
// playwright.config.ts exists only while DOCS_SHOTS is set.
//
//   seed  migrate .wrangler/docs-state and build the demo estate into it
//   docs  the curated README/wiki set → docs/images/screens/ (+ index.json)
//   qc    every route at 393/1280/1920/3440 × light/dark → temp/qc/<date>/
//   site  the public website's screenshots, both themes → site/public/screens/

const STATE_DIR = '.wrangler/docs-state';
const DEV_PORT = '5174';
const SPECS = {
  seed: 'e2e/docs/seed.spec.ts',
  docs: 'e2e/docs/screenshots.spec.ts',
  qc: 'e2e/docs/screenshots.spec.ts',
  site: 'e2e/docs/screenshots.spec.ts',
} as const;
type Mode = keyof typeof SPECS;

function isMode(value: string | undefined): value is Mode {
  return value !== undefined && Object.hasOwn(SPECS, value);
}

const mode = process.argv[2];
if (isMode(mode)) {
  const cli = fileURLToPath(import.meta.resolve('@playwright/test/cli'));
  const result = spawnSync(
    process.execPath,
    [cli, 'test', '--project=docs', SPECS[mode], ...process.argv.slice(3)],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        DOCS_SHOTS: '1',
        DOCS_MODE: mode,
        // A parallel worktree passes its own pair so two runs never share a
        // server or a database.
        PM_STATE_DIR: process.env['PM_STATE_DIR'] ?? STATE_DIR,
        PM_DEV_PORT: process.env['PM_DEV_PORT'] ?? DEV_PORT,
      },
    },
  );
  process.exitCode = result.status ?? 1;
} else {
  console.error('Usage: node e2e/docs/run.ts <seed|docs|qc|site> [playwright options]');
  process.exitCode = 2;
}
