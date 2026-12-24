// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { expectAccessible } from './ui.ts';

// Backups end to end through the real Worker: a manager adds a destination (the
// secret and the passphrase never come back), its row says where and when it
// writes, testing it against a bucket that cannot be reached says so plainly,
// and removing it leaves the bucket alone. The dev server reaches no real
// bucket, so the archive itself is proven by the Worker tests against a fake S3
// that checks every signature.

const PASSPHRASE = 'a passphrase only the manager keeps';

test.describe('backups', () => {
  test('adds a destination, tests it, and removes it', async ({ page }, testInfo) => {
    await signIn(page);
    await page.goto('/backups');
    await expect(page.getByRole('heading', { level: 1, name: 'Backups' })).toBeVisible();
    const name = `Offsite ${testInfo.project.name} ${String(Date.now())}`;
    await page.getByRole('button', { name: 'Add destination' }).click();
    const form = page.getByRole('form', { name: 'Add destination' });
    await form.getByLabel('Name').fill(name);
    await form.getByLabel('Bucket').fill('docs-backups');
    await form.getByLabel('Endpoint').fill('https://s3.backups.invalid');
    await form.getByLabel('Access key ID').fill('AKIDEXAMPLE');
    await form.getByLabel('Secret access key').fill('not-a-real-secret');
    await form.getByLabel('Passphrase', { exact: true }).fill(PASSPHRASE);
    await form.getByLabel('Passphrase again').fill(PASSPHRASE);
    await form.getByRole('button', { name: 'Add destination' }).click();
    await expect(form).toBeHidden();

    const row = page
      .getByRole('list', { name: 'Backup destinations' })
      .getByRole('listitem')
      .filter({
        hasText: name,
      });
    await expect(row).toContainText('docs-backups/backups/ at s3.backups.invalid');
    await expect(row).toContainText('Keeps 7');
    await expect(row).toContainText('No backup yet');
    await expect(page.getByRole('main')).not.toContainText('not-a-real-secret');
    await expectAccessible(page);

    await row.getByRole('button', { name: `Test ${name}` }).click();
    await expect(page.getByText(/The test did not pass/u)).toBeVisible();

    await row.getByRole('button', { name: `More actions: ${name}` }).click();
    await row.getByRole('button', { name: `Remove ${name}` }).click();
    const sheet = page.getByRole('dialog', { name: 'Remove this backup destination?' });
    await expect(sheet).toContainText('The backups already in the bucket stay there');
    await sheet.getByRole('button', { name: 'Remove' }).click();
    await expect(row).toBeHidden();
  });
});
