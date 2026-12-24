// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { test as base } from '@playwright/test';

// Every spec gets an API request log attached to the report when it fails,
// so a stalled or missing request can be read straight from the artifacts.

const LOG_TAIL = 60;

function stamp(): string {
  return new Date().toISOString().slice(11, 23);
}

export const test = base.extend<{ apiLog: string[] }>({
  apiLog: [
    async ({ page }, use, testInfo) => {
      const log: string[] = [];
      page.on('request', (request) => {
        if (request.url().includes('/api/')) {
          log.push(`${stamp()} → ${request.method()} ${new URL(request.url()).pathname}`);
        }
      });
      page.on('response', (response) => {
        if (response.url().includes('/api/')) {
          log.push(
            `${stamp()} ← ${response.request().method()} ${new URL(response.url()).pathname} ${String(response.status())}`,
          );
        }
      });
      page.on('requestfailed', (request) => {
        if (request.url().includes('/api/')) {
          log.push(
            `${stamp()} ✗ ${request.method()} ${new URL(request.url()).pathname} ${request.failure()?.errorText ?? ''}`,
          );
        }
      });
      page.on('pageerror', (error) => {
        log.push(`${stamp()} pageerror: ${error.message}`);
      });
      await use(log);
      if (testInfo.status !== testInfo.expectedStatus) {
        const tail = log.slice(-LOG_TAIL).join('\n');
        await testInfo.attach('api-log', { body: tail, contentType: 'text/plain' });
        console.info(`API log for "${testInfo.title}" (${testInfo.project.name}):\n${tail}`);
      }
    },
    { auto: true },
  ],
});

export { expect } from '@playwright/test';
