// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { PNG_1X1_BASE64 } from '../test/images.ts';
import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import {
  addViaSection,
  createRoom,
  keepClinicOffline,
  localDay,
  openPart,
  rowList,
  rowsIn,
} from './ui.ts';
import type { Locator } from '@playwright/test';

// Offline editing, end to end: keep a property on the device, cut the
// connection with `context.setOffline(true)`, work as a technician does in a
// plant room — rename the room, add a device, write a note, run three cables
// from a pattern, take a photo — see all of it on the page with no signal,
// the photo's own picture included, then let the connection back and watch
// the queue drain into the server.
//
// Only desktop-chromium and mobile-chromium run it: WebKit's driver does not
// honor `setOffline` on the context the way Chromium does, so the same
// journey there would prove nothing about being offline.

const OFFLINE_PROJECTS = new Set(['desktop-chromium', 'mobile-chromium']);

/** What every queued write says about itself; a batch adds how many it queued. */
const OFFLINE_SAVED = 'Saved offline; will sync';

/**
 * Whether an `<img>` has real pixels in it. A src that 404s, or bytes the
 * browser could not decode, leaves `naturalWidth` at 0 while the element
 * itself is perfectly visible — so this, not visibility, is what says the
 * picture is on the screen.
 */
async function drawn(image: Locator): Promise<boolean> {
  return await image.evaluate(
    (element: HTMLImageElement) => element.complete && element.naturalWidth > 0,
  );
}

test.describe('a dropped request', () => {
  test('a save the connection drops is sent again by itself', async ({ page }, testInfo) => {
    await signIn(page);
    await createRoom(page, `E2E dropped ${testInfo.project.name}-${String(Date.now())}`);
    const main = page.getByRole('main');
    const waiting = page
      .getByRole('region', { name: 'App status' })
      .getByRole('link', { name: /waiting to sync/u });

    // One request lost on the way, on a phone that never says it is offline.
    let dropped = 0;
    await page.route('**/api/rooms/*/items', async (route) => {
      if (route.request().method() === 'POST' && dropped === 0) {
        dropped += 1;
        await route.abort('connectionreset');
        return;
      }
      await route.continue();
    });
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Name').fill('Sent twice');
    });
    await expect(page.getByText(OFFLINE_SAVED, { exact: true })).toBeVisible();
    // Nobody touches the page: the change goes out, and the list shows it once.
    await expect(main.getByRole('link', { name: /Sent twice/u })).toHaveCount(1);
    await expect(waiting).toBeHidden();
    expect(dropped).toBe(1);
  });
});

test.describe('offline editing', () => {
  test('keep a property, edit it with no signal, and sync when it comes back', async ({
    page,
    context,
  }, testInfo) => {
    test.skip(
      !OFFLINE_PROJECTS.has(testInfo.project.name),
      'setOffline is honored on Chromium contexts only',
    );
    const clientName = `E2E offline ${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, clientName);
    const main = page.getByRole('main');
    const status = page.getByRole('region', { name: 'App status' });

    // Keep the property this room belongs to, from the property page.
    await keepClinicOffline(page);

    await main.getByRole('link', { name: 'Server closet' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Server closet' })).toBeVisible();

    // --- no signal from here -------------------------------------------
    await context.setOffline(true);
    await expect(status.getByText(/You.re offline/u)).toBeVisible();

    // Rename the room.
    await page.getByRole('button', { name: 'Edit room' }).click();
    const edit = page.getByRole('form', { name: 'Save room' });
    await edit.getByLabel('Room name').fill('Plant room');
    await edit.getByRole('button', { name: 'Save room' }).click();
    await expect(page.getByText(OFFLINE_SAVED, { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Plant room' })).toBeVisible();
    const drops = rowList(page, 'Cable runs');

    // Add a device.
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Name').fill('Offline switch');
    });
    await expect(main.getByRole('link', { name: /Offline switch/u })).toBeVisible();

    // Write a note.
    const notes = page.getByRole('region', { name: 'Notes' });
    await notes.getByRole('button', { name: 'Write a note' }).click();
    await notes.getByLabel('New note').fill('Fitted with no signal');
    await notes.getByRole('button', { name: 'Add note' }).click();
    await expect(notes).toContainText('Fitted with no signal');

    // Run three cables from a pattern. The batch route is not reachable, so
    // the pattern is worked out here and queued as one "Add run" each.
    await page.getByRole('button', { name: 'Add runs from a pattern' }).click();
    const runs = page.getByRole('form', { name: 'Add runs' });
    await runs.getByRole('textbox', { name: 'How many' }).fill('3');
    await expect(runs.getByTestId('batch-preview')).toHaveText('Makes PP1-01, PP1-02, PP1-03');
    await runs.getByRole('button', { name: 'Add runs' }).click();
    await expect(runs).toBeHidden();
    // One notice for the whole batch, saying how many are waiting.
    await expect(page.getByText(`${OFFLINE_SAVED} (3 runs)`, { exact: true })).toBeVisible();
    await expect(rowsIn(drops)).toHaveCount(3);
    await expect(drops).toContainText('PP1-01');
    await expect(drops).toContainText('PP1-03');

    // A pattern that repeats a label the room already has is refused here,
    // in the words the route would have used, and queues nothing.
    await page.getByRole('button', { name: 'Add runs from a pattern' }).click();
    const again = page.getByRole('form', { name: 'Add runs' });
    await again.getByRole('textbox', { name: 'How many' }).fill('2');
    await again.getByRole('button', { name: 'Add runs' }).click();
    await expect(again.getByRole('alert')).toContainText('PP1-01 already exists');
    await again.getByRole('button', { name: 'Cancel' }).click();
    await expect(rowsIn(drops)).toHaveCount(3);

    // Take a photo.
    await openPart(page, 'Photos & files');
    await main.getByLabel('Choose photos').setInputFiles({
      name: 'offline.png',
      mimeType: 'image/png',
      buffer: Buffer.from(PNG_1X1_BASE64, 'base64'),
    });
    const upload = page.getByRole('form', { name: 'Add photo' });
    await upload.getByLabel('Caption').fill('Taken offline');
    await upload.getByRole('button', { name: 'Upload photo' }).click();
    await expect(main.getByText('Taken offline')).toBeVisible();

    // The picture, not only the record: the thumbnail is drawn from the
    // bytes waiting in the queue, since the server has never seen this
    // photo and its own route would answer 404.
    const thumb = main.getByRole('button', { name: 'Open photo: Taken offline' }).locator('img');
    await thumb.scrollIntoViewIfNeeded();
    await expect(thumb).toHaveAttribute('src', /^blob:/u);
    await expect.poll(async () => await drawn(thumb)).toBe(true);

    // The banner counts what is waiting and offers the page that shows it.
    await expect(status.getByRole('link', { name: /waiting to sync/u })).toBeVisible();

    // --- the signal comes back ------------------------------------------
    await context.setOffline(false);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('online'));
    });
    await expect(status.getByRole('link', { name: /waiting to sync/u })).toBeHidden({
      timeout: 30_000,
    });

    // The server has all of it: a reload reads it back from the API.
    await openPart(page, 'Overview');
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Plant room' })).toBeVisible();
    await expect(main.getByRole('link', { name: /Offline switch/u })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Notes' })).toContainText(
      'Fitted with no signal',
    );
    // The three runs the pattern made are the server's now, one each.
    await expect(rowsIn(drops)).toHaveCount(3);
    await expect(drops).toContainText('PP1-01');
    await expect(drops).toContainText('PP1-03');
    // Exactly one of each: the queue sent every change once.
    await expect(main.getByRole('link', { name: /Offline switch/u })).toHaveCount(1);
    // And the photo is served from the server's own route, still drawn.
    await openPart(page, 'Photos & files');
    const synced = main.getByRole('button', { name: 'Open photo: Taken offline' }).locator('img');
    await synced.scrollIntoViewIfNeeded();
    await expect(synced).toHaveAttribute('src', /^\/api\/photos\/[\da-f-]+\/thumb$/u);
    await expect.poll(async () => await drawn(synced)).toBe(true);
    await expect(synced).toHaveCount(1);
  });

  test('a change made while the room moved under it waits for a decision', async ({
    page,
    context,
    browser,
  }, testInfo) => {
    test.skip(
      !OFFLINE_PROJECTS.has(testInfo.project.name),
      'setOffline is honored on Chromium contexts only',
    );
    const clientName = `E2E clash ${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, clientName);
    const status = page.getByRole('region', { name: 'App status' });

    await page.getByRole('link', { name: 'Clinic', exact: true }).click();
    await page.getByRole('button', { name: 'Keep offline' }).click();
    await expect(page.getByText(`Kept offline ${await localDay(page)}`)).toBeVisible();
    await page.getByRole('main').getByRole('link', { name: 'Server closet' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Server closet' })).toBeVisible();
    const roomUrl = page.url();

    // This device loses signal and renames the room.
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Edit room' }).click();
    const edit = page.getByRole('form', { name: 'Save room' });
    await edit.getByLabel('Room name').fill('Mine');
    await edit.getByRole('button', { name: 'Save room' }).click();
    await expect(page.getByText(OFFLINE_SAVED, { exact: true })).toBeVisible();

    // Somebody else renames it while this one is still holding the change.
    const second = await browser.newContext();
    const elsewhere = await second.newPage();
    await signIn(elsewhere);
    await elsewhere.goto(roomUrl);
    await elsewhere.getByRole('button', { name: 'Edit room' }).click();
    const theirEdit = elsewhere.getByRole('form', { name: 'Save room' });
    await theirEdit.getByLabel('Room name').fill('Theirs');
    await theirEdit.getByRole('button', { name: 'Save room' }).click();
    await expect(elsewhere.getByRole('heading', { level: 1, name: 'Theirs' })).toBeVisible();

    // The signal comes back and the queued change is refused as stale.
    await context.setOffline(false);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('online'));
    });
    const conflict = status.getByRole('link', { name: /conflict/u });
    await expect(conflict).toBeVisible({ timeout: 30_000 });
    await conflict.click();

    // "Take theirs" drops the change and leaves the server's name standing.
    const waiting = page.getByRole('list', { name: 'Waiting to sync' });
    await expect(waiting.getByText(/Changed elsewhere while it waited/u)).toBeVisible();
    await expect(waiting.getByText(/Theirs/u)).toBeVisible();
    await waiting.getByRole('button', { name: 'Take theirs' }).click();
    await expect(status.getByRole('link', { name: /conflict/u })).toBeHidden();
    await page.goto(roomUrl);
    await expect(page.getByRole('heading', { level: 1, name: 'Theirs' })).toBeVisible();

    // The other way round: the same conflict settled by keeping the edit.
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Edit room' }).click();
    await page.getByRole('form', { name: 'Save room' }).getByLabel('Room name').fill('Mine again');
    await page
      .getByRole('form', { name: 'Save room' })
      .getByRole('button', { name: 'Save room' })
      .click();
    await expect(page.getByText(OFFLINE_SAVED, { exact: true })).toBeVisible();
    await elsewhere.goto(roomUrl);
    await elsewhere.getByRole('button', { name: 'Edit room' }).click();
    await elsewhere
      .getByRole('form', { name: 'Save room' })
      .getByLabel('Room name')
      .fill('Theirs again');
    await elsewhere
      .getByRole('form', { name: 'Save room' })
      .getByRole('button', { name: 'Save room' })
      .click();
    await expect(elsewhere.getByRole('heading', { level: 1, name: 'Theirs again' })).toBeVisible();
    await context.setOffline(false);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('online'));
    });
    await expect(status.getByRole('link', { name: /conflict/u })).toBeVisible({
      timeout: 30_000,
    });
    await status.getByRole('link', { name: /conflict/u }).click();
    await page
      .getByRole('list', { name: 'Waiting to sync' })
      .getByRole('button', { name: 'Keep mine' })
      .click();
    await expect(status.getByRole('link', { name: /conflict/u })).toBeHidden({ timeout: 30_000 });
    await page.goto(roomUrl);
    await expect(page.getByRole('heading', { level: 1, name: 'Mine again' })).toBeVisible();
    await second.close();
  });
});
