// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { zipFixture } from '../shared/zip-fixture.ts';
import {
  ITGLUE_CONFIGURATIONS_CSV,
  ITGLUE_CONTACTS_CSV,
  ITGLUE_DOCUMENT_HTML,
  ITGLUE_LOCATIONS_CSV,
  ITGLUE_ORGANIZATIONS_CSV,
} from '../src/import/fixtures/itglue-export.ts';
import { BITWARDEN_CSV, ITGLUE_PASSWORDS_CSV } from '../src/import/fixtures/passwords.ts';
import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { createClient, expectAccessible, openClient, openPart } from './ui.ts';

// Migrations into the review queue, in the browser: a password export read on
// the device and sealed on arrival, never shown; an IT Glue export's ZIP read
// into clients, sites, devices, and articles; and each import reviewed — every
// row accepted from the keyboard, a record verified, a page that names nothing
// in it that runs.

test.describe('migrations and their review', () => {
  test('imports a Bitwarden export into a client, reviews it from the keyboard, and keeps every password sealed', async ({
    page,
  }, testInfo) => {
    const clientName = `Vault import ${testInfo.project.name} ${String(Date.now())}`;
    await signIn(page);
    await createClient(page, clientName);

    // Settings › Imports › Passwords.
    await page.goto('/settings');
    await page
      .getByRole('main')
      .getByRole('link', { name: /Imports/u })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Imports' })).toBeVisible();
    await page.getByRole('link', { name: /Passwords/u }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Import passwords' })).toBeVisible();
    await page.getByLabel('Exported from').selectOption('bitwarden-csv');
    await page.getByLabel('File', { exact: true }).setInputFiles({
      name: 'bitwarden.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(BITWARDEN_CSV, 'utf8'),
    });
    await page.getByLabel('Into client').selectOption({ label: clientName });
    await page.getByLabel('As of').fill('2026-11-01');
    await page.getByRole('button', { name: 'Read the file' }).click();

    // The logins are listed with whether each has a password; never the password.
    const table = page.getByRole('table');
    await expect(table).toContainText('UniFi controller');
    await expect(table).toContainText('Password, sealed on arrival');
    await expect(page.getByRole('main')).not.toContainText('Ubnt-Admin-7');
    await expect(page.getByText(/A Bitwarden card is not a login/u)).toBeAttached();
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Import 2 rows' }).click();
    await page.getByRole('link', { name: 'Review the import' }).click();

    await expect(
      page.getByRole('heading', { level: 1, name: /Review: Bitwarden \(CSV\)/u }),
    ).toBeVisible();
    await expect(page.getByLabel('Where the rows stand')).toContainText('To review · 2');
    await expect(page.getByRole('main')).not.toContainText('Ubnt-Admin-7');
    await expectAccessible(page);
    // Every row accepted from the keyboard alone.
    const grid = page.getByRole('grid', { name: 'Imported rows' });
    await grid.getByRole('row').first().focus();
    await page.keyboard.press('Shift+A');
    await expect(page.getByLabel('Where the rows stand')).toContainText('To review · 0');
    await expect(page.getByLabel('Where the rows stand')).toContainText('Verified · 2');
    await expect(page.getByText('Nothing left to review.')).toBeVisible();

    // The entries are the vault's now, verified, with no import chip left on them.
    await page.goto('/');
    await openClient(page, clientName);
    await openPart(page, 'Credentials');
    const vault = page.getByRole('main').getByRole('region', { name: /^Vault/u });
    await expect(vault).toContainText('UniFi controller');
    await expect(vault).not.toContainText('Imported, not yet verified');
  });

  test('reads an IT Glue export into clients, sites, devices, and articles, and verifies one by one', async ({
    page,
  }, testInfo) => {
    const stamp = `${testInfo.project.name} ${String(Date.now())}`;
    const acme = `Acme Dental ${stamp}`;
    const bright = `Bright Clinic ${stamp}`;
    const named = (text: string) =>
      text.replaceAll('Acme Dental', acme).replaceAll('Bright Clinic', bright);
    const archive = await zipFixture([
      { name: 'organizations.csv', data: named(ITGLUE_ORGANIZATIONS_CSV) },
      { name: 'locations.csv', data: named(ITGLUE_LOCATIONS_CSV) },
      { name: 'contacts.csv', data: named(ITGLUE_CONTACTS_CSV) },
      { name: 'configurations.csv', data: named(ITGLUE_CONFIGURATIONS_CSV) },
      { name: 'passwords.csv', data: named(ITGLUE_PASSWORDS_CSV) },
      {
        name: 'Documents/Acme/Runbooks/DOC-101-601 Reboot order/Reboot order.html',
        data: ITGLUE_DOCUMENT_HTML,
      },
      { name: '../../escape.csv', data: 'climbs out' },
    ]);
    await signIn(page);
    await page.goto('/imports/new/itglue');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Import an IT Glue export' }),
    ).toBeVisible();
    await page.getByLabel('File', { exact: true }).setInputFiles({
      name: 'itglue-export.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from(archive),
    });
    await page.getByRole('button', { name: 'Read the file' }).click();
    const counts = page.getByLabel('Rows by kind');
    await expect(counts).toContainText('2 clients');
    await expect(counts).toContainText('3 devices');
    await expect(counts).toContainText('1 article');
    // The entry that climbs out of the archive is left out by name, with the reason.
    await expect(page.getByText(/climbs out of the archive/u)).toBeAttached();
    await expectAccessible(page);
    await page.getByRole('button', { name: /^Import \d+ rows$/u }).click();
    await page.getByRole('link', { name: 'Review the import' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: /Review: IT Glue export/u }),
    ).toBeVisible();

    // One device verified with its own button; its page no longer says imported.
    const grid = page.getByRole('grid', { name: 'Imported rows' });
    await grid.getByRole('button', { name: 'Accept Core switch', exact: true }).click();
    await page.getByRole('button', { name: /^Verified · 1$/u }).click();
    await grid.getByRole('link', { name: 'Core switch', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Core switch' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Imported' })).toHaveCount(0);

    // The article came in as words alone: nothing of the document's script.
    await page.goBack();
    await page.getByRole('button', { name: /^To review · \d+$/u }).click();
    await grid.getByRole('link', { name: 'Reboot order' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Reboot order' })).toBeVisible();
    await expect(page.getByRole('main')).toContainText('Modem');
    await expect(page.getByRole('main')).not.toContainText('not an article');
  });
});
