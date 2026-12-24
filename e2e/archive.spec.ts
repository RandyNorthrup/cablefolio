// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { createRoom, expectAccessible, followCrumb, openMoreActions } from './ui.ts';

// Archiving a client: the client leaves the home list until "Show archived" is
// on, every page under it says it is archived, the Worker refuses a change
// there and names the way back, and unarchiving lets the change through again.

test.describe('archive a client', () => {
  test('archived is out of the list, read-only below, and back once unarchived', async ({
    page,
  }, testInfo) => {
    const clientName = `E2E archive ${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, clientName);
    const main = page.getByRole('main');

    // Archive the client from its page.
    await followCrumb(page, clientName);
    await expect(page.getByRole('heading', { level: 1, name: clientName })).toBeVisible();
    await openMoreActions(page);
    await page.getByRole('button', { name: 'Archive client' }).click();
    const confirm = page.getByRole('group', { name: `Confirm: Archive ${clientName}?` });
    await confirm.getByRole('button', { name: 'Archive', exact: true }).click();
    const banner = page.getByRole('region', { name: 'Archived', exact: true });
    await expect(banner).toContainText('This client was archived on');
    await expectAccessible(page);

    // The room below it says so, and a change there is refused with the way back.
    await main.getByRole('link', { name: /Clinic/u }).click();
    await main.getByRole('link', { name: 'Server closet' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Server closet' })).toBeVisible();
    await expect(banner).toContainText(`The client ${clientName} was archived on`);
    await page.getByRole('button', { name: 'Edit room' }).click();
    const edit = page.getByRole('form', { name: 'Save room' });
    await edit.getByLabel('Room name').fill('Plant room');
    await edit.getByRole('button', { name: 'Save room' }).click();
    await expect(edit.getByRole('alert')).toContainText('Unarchive the client');
    // Put the name back so the form is not dirty, and close it.
    await edit.getByLabel('Room name').fill('Server closet');
    await edit.getByRole('button', { name: 'Cancel' }).click();
    await expect(edit).toBeHidden();

    // Home leaves it out until Show archived is on.
    await page.goto('/');
    const table = main.getByRole('table', { name: 'Clients' });
    await main.getByRole('searchbox', { name: 'Find a client' }).fill(clientName);
    await expect(table.getByRole('link', { name: clientName })).toBeHidden();
    await main.getByRole('button', { name: 'Show archived' }).click();
    const row = table.getByRole('row', { name: new RegExp(`^${clientName}`, 'u') });
    await expect(row).toContainText('Archived');

    // Unarchived, the room takes the change.
    await row.getByRole('link', { name: clientName }).click();
    await banner.getByRole('button', { name: 'Unarchive client' }).click();
    await page
      .getByRole('group', { name: `Confirm: Unarchive ${clientName}?` })
      .getByRole('button', { name: 'Unarchive', exact: true })
      .click();
    await expect(banner).toBeHidden();
    await main.getByRole('link', { name: /Clinic/u }).click();
    await main.getByRole('link', { name: 'Server closet' }).click();
    await page.getByRole('button', { name: 'Edit room' }).click();
    await edit.getByLabel('Room name').fill('Plant room');
    await edit.getByRole('button', { name: 'Save room' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Plant room' })).toBeVisible();
  });
});
