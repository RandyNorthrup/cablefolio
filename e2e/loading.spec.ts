// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { addRackSwitch, createRoom, openNewRack, openRackDevice, settled } from './ui.ts';
import type { Page } from '@playwright/test';

// A page opened cold reads its sections one by one, and none may push what is
// already on screen out from under the finger reaching for it. Measured as
// browsers measure it, by cumulative layout shift. Chromium alone reports it;
// the layout it measures is every browser's.

/** The most a page may move while it loads and still count as good (web.dev/cls). */
const GOOD_LAYOUT_SHIFT = 0.1;

/** A layout-shift entry, which TypeScript's DOM library does not describe. */
interface LayoutShift extends PerformanceEntry {
  readonly value: number;
}

/** Open a page afresh and add up how far its content moved while it landed. */
async function shiftWhileLoading(page: Page, path: string): Promise<number> {
  await page.goto(path);
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
  await settled(page);
  return await page.evaluate(
    async () =>
      await new Promise<number>((resolve) => {
        new PerformanceObserver((list, observer) => {
          observer.disconnect();
          const shifts = list.getEntries() as LayoutShift[];
          resolve(shifts.reduce((total, shift) => total + shift.value, 0));
        }).observe({ type: 'layout-shift', buffered: true });
        // No entry, no callback: a page that never moved answers for itself.
        setTimeout(() => {
          resolve(0);
        }, 1000);
      }),
  );
}

test.describe('loading', () => {
  test('the first loading line stands in the middle of the screen', async ({ page }) => {
    await page.route('**/api/auth/session', () => {
      // Never answered, so the line stays up to be measured.
    });
    await page.goto('/');
    const line = page.getByRole('status').filter({ hasText: 'Checking your session' });
    await expect(line).toBeVisible();
    const box = await line.boundingBox();
    const width = await page.evaluate(() => document.documentElement.clientWidth);
    const before = box?.x ?? 0;
    const after = width - before - (box?.width ?? 0);
    expect(before).toBeGreaterThan(0);
    expect(Math.abs(before - after)).toBeLessThanOrEqual(1);
    expect(box?.y ?? 0).toBeGreaterThan(100);
  });

  test('pages keep their place while their sections land', async ({
    page,
    browserName,
  }, testInfo) => {
    test.skip(browserName !== 'chromium', 'only Chromium reports layout shifts');
    await signIn(page);
    await createRoom(page, `Loading ${testInfo.project.name}-${String(Date.now())}`);
    const room = new URL(page.url()).pathname;
    const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
    const property = await crumbs.getByRole('link', { name: 'Clinic' }).getAttribute('href');
    await openNewRack(page, 'Rack L', '12');
    const rack = new URL(page.url()).pathname;
    await addRackSwitch(page, 'Core', '24');
    await openRackDevice(page, 'Core');
    const device = new URL(page.url()).pathname;
    const client = await crumbs.getByRole('link').nth(1).getAttribute('href');
    const parts = [
      `${client ?? ''}/network`,
      `${client ?? ''}/credentials`,
      `${client ?? ''}/topology`,
      `${property ?? ''}/network`,
      `${device}/connections`,
    ];
    const settings = ['/security', '/naming', '/users', '/presets', '/templates', '/backups'];
    for (const path of [
      '/',
      client ?? '',
      property ?? '',
      room,
      rack,
      device,
      ...parts,
      ...settings,
    ]) {
      const shift = await shiftWhileLoading(page, path);
      expect.soft(shift, `layout shift on ${path}`).toBeLessThan(GOOD_LAYOUT_SHIFT);
    }
  });
});
