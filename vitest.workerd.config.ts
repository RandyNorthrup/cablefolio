// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { defineConfig } from 'vitest/config';
import base, { COVERAGE_THRESHOLDS, WORKERD_FILES } from './vitest.config.ts';

// The integration suites with coverage: the same projects as vitest.config.ts,
// counting the files that run only inside workerd. `npm run test:coverage` runs
// both passes, each with a report of its own.

/**
 * Lower than the other pass's. This one is newer, and a route's refusals each
 * take a request of their own to reach. Raise it as tests land; never lower it
 * to let a change through.
 */
const WORKERD_BRANCHES = 80;

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    coverage: {
      provider: 'istanbul',
      reporter: ['text', 'html', 'lcov'],
      reportsDirectory: 'coverage/workerd',
      include: WORKERD_FILES,
      exclude: ['**/*.test.ts'],
      thresholds: { ...COVERAGE_THRESHOLDS, branches: WORKERD_BRANCHES },
    },
  },
});
