// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { expect, test } from '../fixtures.ts';
import { buildDemoEstate } from './demo-estate.ts';

// `npm run docs:seed`: fill the docs run's own, freshly migrated database with
// the demo estate. Several hundred API calls through the local workerd, a few
// photos drawn in the page, and one sign-in: minutes, not the suite's two.
const SEED_TIMEOUT_MS = 600_000;

test('builds the demo estate on an empty local database', async ({ page, baseURL }) => {
  test.setTimeout(SEED_TIMEOUT_MS);
  const estate = await buildDemoEstate(page, baseURL ?? '');
  // The estate is real: the clinic's failing run carries its failed reading.
  const readings = await page.request.get(`/api/drops/${estate.drops.failing}/readings`);
  expect(readings.ok()).toBe(true);
  expect(JSON.stringify(await readings.json())).toContain('"result":"fail"');
});
