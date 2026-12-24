// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readAppName } from '../scripts/vite-app-name.ts';
import { expect, test } from './fixtures.ts';

/** The deployment's name, as wrangler.jsonc sets it and the app shows it. */
const APP_NAME = readAppName();

test.describe('application shell', () => {
  test('does not overflow horizontally at this viewport', async ({ page }) => {
    await page.goto('/login');
    const overflows = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflows).toBe(false);
  });

  test('serves the health endpoint through the Worker', async ({ request }) => {
    const response = await request.get('/api/health');
    expect(response.status()).toBe(200);
    const body = (await response.json()) as {
      status: string;
      app: string;
      version: string;
      database: string;
    };
    expect(body).toMatchObject({ status: 'ok', app: APP_NAME, database: 'ok' });
    expect(body.version).toMatch(/^\d+\.\d+\.\d+$/u);
    expect(response.headers()['x-request-id']).toMatch(/^[0-9a-f-]{36}$/u);
  });

  test('refuses API data without a session', async ({ request }) => {
    const response = await request.get('/api/anything');
    expect(response.status()).toBe(401);
  });

  test('serves the web app manifest and the service worker script', async ({ request }) => {
    const manifest = await request.get('/manifest.webmanifest');
    expect(manifest.status()).toBe(200);
    expect(await manifest.json()).toMatchObject({
      name: APP_NAME,
      short_name: APP_NAME,
      start_url: '/',
      display: 'standalone',
      icons: [{ src: '/icons/icon-192.png' }, { src: '/icons/icon-512.png' }],
    });
    const worker = await request.get('/sw.mjs');
    expect(worker.status()).toBe(200);
    expect(worker.headers()['content-type']).toContain('javascript');
    const icon = await request.get('/icons/icon-512.png');
    expect(icon.status()).toBe(200);
    expect(icon.headers()['content-type']).toBe('image/png');
  });

  test('draws the theme this device chose from the first load, whatever the system says', async ({
    page,
  }) => {
    // Chosen on an earlier visit; the system asks for the other one.
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.addInitScript(() => {
      localStorage.setItem('project-map.theme', 'light');
    });
    await page.goto('/login');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });
});
