// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { shownAccountName, signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { createRoom, expectAccessible, followCrumb, openHistory, openPart } from './ui.ts';

// Change history: an edit shows up on the node's page field by field, and
// the client above lists what was added beneath it.

test.describe('history', () => {
  test('lists who changed what on the node and on the client above it', async ({ page }) => {
    await signIn(page);
    // History names the account as the header does: display name, else username.
    const username = await shownAccountName(page);
    const clientName = `Ledger Dental ${String(Date.now())}`;
    await createRoom(page, clientName);

    // The room's History part already says it was added
    const history = await openHistory(page);
    await expect(history).toContainText(`${username} added this room`);
    await openPart(page, 'Overview');

    // An edit is listed with the field that moved. The story a room sits on is
    // a floor of the property's plan now, chosen from a list and blank until
    // one is drawn, so the second field moved here is the kind of space — a
    // dropdown, read back by the words its list uses.
    await page.getByRole('button', { name: 'Edit room' }).click();
    const form = page.getByRole('form', { name: 'Save room' });
    await form.getByLabel('Room name').fill('Rack room');
    await form.getByLabel('Type').selectOption('external');
    await form.getByRole('button', { name: 'Save room' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Rack room' })).toBeVisible();
    await openPart(page, 'History');
    await expect(history).toContainText(`${username} edited this room · Name, Type`);
    const fields = history.getByRole('list', { name: 'Changed fields' }).first();
    await expect(fields).toContainText('Name: Server closet → Rack room');
    await expect(fields).toContainText('Type: Interior room → External location');

    // A note goes on the running log with its author and time, and into the history
    await openPart(page, 'Overview');
    const notes = page.getByRole('region', { name: 'Notes' });
    await expect(notes).toContainText('No notes yet.');
    await notes.getByRole('button', { name: 'Write a note' }).click();
    await notes.getByLabel('New note').fill('Key is in the lockbox');
    await notes.getByRole('button', { name: 'Add note' }).click();
    const entry = notes.getByRole('list', { name: 'Notes' }).getByRole('listitem').first();
    await expect(entry).toContainText('Key is in the lockbox');
    await expect(entry.locator('time')).toBeVisible();
    await expect(notes.getByLabel('New note')).toHaveValue('');
    await expectAccessible(page);
    await openPart(page, 'History');
    await expect(history).toContainText(
      `${username} added a note to this room · Key is in the lockbox`,
    );
    await openPart(page, 'Overview');

    // The author can take it back, after a confirm; the history keeps what was said
    await entry.getByRole('button', { name: /^Remove note from/u }).click();
    await page
      .getByRole('group', { name: 'Confirm: Remove note?' })
      .getByRole('button', { name: 'Remove' })
      .click();
    await expect(notes).toContainText('No notes yet.');
    await openPart(page, 'History');
    await expect(history).toContainText(
      `${username} removed a note from this room · Key is in the lockbox`,
    );

    // The client sees the same changes, naming the room and where it sits
    await followCrumb(page, clientName);
    await expect(page.getByRole('heading', { level: 1, name: clientName })).toBeVisible();
    const clientHistory = await openHistory(page);
    await expect(clientHistory).toContainText(`${username} edited Rack room · Name, Type`);
    await expect(clientHistory).toContainText(`${username} added a note to Rack room`);
    await expect(clientHistory).toContainText(`${username} added this client · Client added`);
    // The edit and both note entries each link the room; any of them will do.
    await clientHistory.getByRole('link', { name: 'Rack room' }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Rack room' })).toBeVisible();

    // A contact on the property: a call link, a star, and a history entry
    await followCrumb(page, 'Clinic');
    await expect(page.getByRole('heading', { level: 1, name: 'Clinic' })).toBeVisible();
    const contacts = page.getByRole('region', { name: 'Contacts' });
    await expect(contacts).toContainText('No contacts yet');
    await contacts.getByRole('button', { name: 'Add contact' }).click();
    const contactForm = page.getByRole('form', { name: 'Add contact' });
    await contactForm.getByLabel('Name').fill('Sam Lee');
    await contactForm.getByLabel('Role').fill('Office manager');
    await contactForm.getByLabel('Phone').fill('555-0199');
    await contactForm.getByLabel(/Preferred contact/u).check();
    await contactForm.getByRole('button', { name: 'Add contact' }).click();
    await expect(contactForm).toBeHidden();
    const row = contacts.getByRole('list', { name: 'Contacts' }).getByRole('listitem').first();
    await expect(row).toContainText('Sam Lee');
    await expect(row).toContainText('(preferred)');
    await expect(row.getByRole('link', { name: '555-0199' })).toHaveAttribute(
      'href',
      'tel:555-0199',
    );
    const propertyHistory = await openHistory(page);
    await expect(propertyHistory).toContainText(
      `${username} added a contact to this property · Sam Lee`,
    );
    await openPart(page, 'Overview');

    // The property's access facts show once set, beside the address in the header's card
    const main = page.getByRole('main');
    await expect(main.getByText('Lot behind the clinic')).toHaveCount(0);
    await page.getByRole('button', { name: 'Edit property' }).click();
    const propertyForm = page.getByRole('form', { name: 'Save property' });
    await propertyForm.getByLabel('Parking').fill('Lot behind the clinic');
    await propertyForm.getByRole('button', { name: 'Save property' }).click();
    await expect(propertyForm).toBeHidden();
    // The header card's value, not the history entry that may already name it.
    await expect(
      main.getByRole('definition').filter({ hasText: 'Lot behind the clinic' }),
    ).toBeVisible();
    await openPart(page, 'History');
    await expect(propertyHistory).toContainText(`${username} edited this property · Parking`);
    await expectAccessible(page);
  });
});
