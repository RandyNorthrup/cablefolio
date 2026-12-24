// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { addViaSection, createClient, expectAccessible, rowList } from './ui.ts';

test.describe('Tags, responsibility, relationships and location cards', () => {
  test('keeps annotations through reload and filters accessible cards', async ({
    page,
  }, testInfo) => {
    const name = `Annotations ${testInfo.project.name}-${String(Date.now())}`;
    // The responsible person is named for this run too: the client cards are
    // paged and one local database holds every client every run has ever made,
    // so the filter that brings this run's card into view has to be one only
    // this run's client answers to.
    const lead = `Ana ${name}`;
    await signIn(page);
    await createClient(page, name);
    const clientUrl = page.url();
    const clientId = new URL(clientUrl).pathname.split('/').at(-1);
    if (clientId === undefined) throw new Error('Client page has no identifier');

    await addViaSection(page, 'Add tag', async (form) => {
      await form.getByLabel('Tag name').fill('Critical');
      await form.getByLabel('Color').selectOption('red');
    });
    await expect(page.getByRole('list', { name: 'Tags', exact: true })).toContainText('Critical');
    await addViaSection(page, 'Add contact', async (form) => {
      await form.getByLabel('Name', { exact: true }).fill(lead);
    });
    await page.getByRole('button', { name: 'Assign responsibility' }).click();
    const assignment = page.getByRole('form', { name: 'Save responsible person' });
    await assignment.getByLabel('Responsible person').selectOption({ label: `${lead} (contact)` });
    await assignment.getByRole('button', { name: 'Save responsible person' }).click();
    await expect(assignment).toBeHidden();
    await expect(
      page.getByRole('region', { name: 'Responsible person', exact: true }),
    ).toContainText(lead);

    await addViaSection(page, 'Add property', async (form) => {
      await form.getByLabel('Property name').fill('West office');
      await form.getByLabel('City').fill('Portland');
    });
    await page
      .getByRole('region', { name: /^Properties/u })
      .getByRole('link', { name: /West office/u })
      .click();
    await addViaSection(page, 'Add tag', async (form) => {
      await form.getByLabel('Tag name').fill('Critical');
      await form.getByLabel('Color').selectOption('blue');
    });
    await addViaSection(page, 'Add relationship', async (form) => {
      await form.getByLabel('Relationship', { exact: true }).selectOption('part_of');
      await form.getByLabel('Find related record').fill(name);
      const record = form.getByLabel('Related record', { exact: true });
      await expect(record.getByRole('option', { name: new RegExp(name, 'u') })).toHaveCount(1);
      await record.selectOption(`client:${clientId}`);
    });
    await page.reload();
    await expect(page.getByRole('list', { name: 'Relationships', exact: true })).toContainText(
      'part of',
    );
    await expect(page.getByRole('list', { name: 'Tags', exact: true })).toContainText('Critical');
    await expectAccessible(page);

    await page.goto(clientUrl);
    await expect(page.getByRole('list', { name: 'Relationships', exact: true })).toContainText(
      'contains',
    );
    // The view pickers are segmented controls on each list's toolbar.
    await page
      .getByRole('group', { name: 'Property view' })
      .getByRole('button', { name: 'Cards' })
      .click();
    const properties = page.getByRole('region', { name: /^Properties/u });
    const cards = properties.getByRole('list', { name: 'Property cards' });
    await expect(cards).toContainText('Portland');
    await expect(cards).toContainText('0 floors');
    // One box finds a row by its name, its tags, or its responsible person.
    const findProperty = properties.getByRole('searchbox', {
      name: 'Filter by name, tag, or person',
    });
    await findProperty.fill('missing-tag');
    await expect(cards).toBeHidden();
    await findProperty.fill('critical');
    await expect(cards).toBeVisible();
    await expectAccessible(page);
    await page.screenshot({ path: testInfo.outputPath('location-cards.png'), fullPage: true });
    await page
      .getByRole('group', { name: 'Property view' })
      .getByRole('button', { name: 'List' })
      .click();
    await expect(rowList(properties, /^Properties/u)).toBeVisible();
    await page.goto('/');
    await page
      .getByRole('group', { name: 'Client view' })
      .getByRole('button', { name: 'Cards' })
      .click();
    const allClients = page.getByRole('region', { name: /^All clients/u });
    const clientCards = allClients.getByRole('list', { name: 'Client cards' });
    const ownCard = clientCards
      .getByRole('listitem')
      .filter({ has: page.getByRole('link', { name, exact: true }) });
    // The filter runs over every client before the page of cards is drawn,
    // so asking for this run's own responsible person brings its card back
    // however many clients sort in front of it.
    const findClient = allClients.getByRole('searchbox', {
      name: 'Find a client by name, tag, or person',
    });
    await findClient.fill(lead);
    await expect(ownCard).toContainText(lead);
    await expect(ownCard).toContainText('Portland');
    await findClient.fill('nobody-matches');
    await expect(clientCards).toBeHidden();
    await findClient.fill(lead);
    await expect(ownCard).toBeVisible();
    await expectAccessible(page);
    // The cards themselves, not the whole home page: every project shares one
    // local database and every run adds clients to it, so the page below the
    // filtered cards grows without limit and a full-page shot on a phone has
    // passed the 32767px a browser will draw.
    await allClients.screenshot({ path: testInfo.outputPath('client-cards.png') });
    await page
      .getByRole('group', { name: 'Client view' })
      .getByRole('button', { name: 'Table' })
      .click();
    await expect(allClients.getByRole('table', { name: 'Clients' })).toBeVisible();
  });
});
