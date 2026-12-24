// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readFile } from 'node:fs/promises';
import { e2eCredentials, openSettingsSection, shownAccountName, signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { expectAccessible } from './ui.ts';

// The audit log as CSV: the owner filters the log to sign-ins, downloads it,
// gets a spreadsheet-safe CSV of exactly those entries, and the export itself
// appears in the log. The credential exposure report is reached from an
// account's row and from the log's offboarding preset.

test.describe('audit log export', () => {
  test('downloads the filtered audit log as CSV, and the export is in the log', async ({
    page,
  }) => {
    await signIn(page);
    await openSettingsSection(page, 'Audit log');
    await expect(page.getByRole('heading', { level: 1, name: 'Audit log' })).toBeVisible();
    const log = page.getByRole('main');
    await log.getByLabel('Action').selectOption('login_succeeded');
    await expect(log.getByRole('list', { name: 'Audit log' })).toContainText('signed in');
    await expectAccessible(page);

    const download = page.waitForEvent('download');
    await log.getByRole('button', { name: 'Download CSV' }).click();
    const csv = await download;
    expect(csv.suggestedFilename()).toMatch(/^audit-log-\d{4}-\d{2}-\d{2}\.csv$/u);
    const text = await readFile(await csv.path(), 'utf8');
    expect(text).toContain('When (UTC),Action,Who');
    expect(text).toContain(',login_succeeded,');
    expect(text).not.toContain(',export_downloaded,');

    await log.getByLabel('Action').selectOption('export_downloaded');
    await expect(log.getByRole('list', { name: 'Audit log' })).toContainText(
      'The audit log as CSV:',
    );
  });

  test('opens an account’s credential exposure report from its row and from the audit preset', async ({
    page,
  }) => {
    const { username } = e2eCredentials();
    await signIn(page);
    await openSettingsSection(page, 'Accounts');
    await expect(page.getByRole('heading', { level: 1, name: 'Accounts' })).toBeVisible();
    await page.getByRole('link', { name: `Exposure report: ${username}` }).click();
    // The report names the account as every page does: its display name, else its username.
    const heading = page.getByRole('heading', {
      level: 1,
      name: `Credential exposure: ${await shownAccountName(page)}`,
    });
    await expect(heading).toBeVisible();
    const accountId = new URL(page.url()).pathname.split('/', 3)[2] ?? '';
    await expect(page.getByRole('region', { name: /^Unchanged since revealed/u })).toBeVisible();
    await expectAccessible(page);

    await openSettingsSection(page, 'Audit log');
    const presets = page.getByRole('group', { name: 'Audit presets' });
    // The preset offers each account by display name and username; the choice is its id.
    await presets.getByLabel('Exposure of').selectOption(accountId);
    await presets.getByRole('link', { name: 'Open exposure report' }).click();
    await expect(heading).toBeVisible();
  });
});
