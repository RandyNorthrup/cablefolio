// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import {
  accountButton,
  openSettingsSection,
  signIn,
  signOut,
  submitPassword,
  throwawayUsername,
} from './auth.ts';
import { expect, test } from './fixtures.ts';
import { expectAccessible } from './ui.ts';
import type { Page } from '@playwright/test';

// The second factor through the real UI: a throwaway user enrolls an
// authenticator app (the test plays the app, computing codes from the
// secret the page shows), keeps a recovery code, signs out, signs back in
// through the code step, and turns the factor off again with the password
// and that recovery code. The owner creates and removes the account
// through the API, which is the fixture, not the subject.

const PASSWORD = 'a-throwaway-phrase-2026';
// The Worker's own TOTP code, run under Node: this project carries the DOM
// lib, whose BufferSource type refuses the Worker's Uint8Array parameters,
// so the module is not imported here but run where it type-checks.
const TOTP_SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'totp-code.ts');

/** The code an authenticator app would show now, or `stepOffset` periods later. */
function appCode(secret: string, stepOffset = 0): string {
  return execFileSync(process.execPath, [TOTP_SCRIPT, secret, '--step', String(stepOffset)], {
    encoding: 'utf8',
  }).trim();
}

async function openSecurity(page: Page): Promise<void> {
  await openSettingsSection(page, 'Security');
  await expect(page.getByRole('heading', { level: 1, name: 'Security' })).toBeVisible();
}

/** Same-origin writes through the browser's cookie jar, as the signed-in account. */
function apiHeaders(page: Page): Record<string, string> {
  return { Origin: new URL(page.url()).origin };
}

test.describe('security', () => {
  test('a user enrolls an authenticator app, signs in with a code, and turns it off again', async ({
    page,
  }, testInfo) => {
    const username = throwawayUsername('mfa', testInfo.project.name);
    await signIn(page);
    const created = await page.request.post('/api/users', {
      headers: apiHeaders(page),
      data: { username, email: '', role: 'user', password: PASSWORD, mustChangePassword: false },
    });
    expect(created.status()).toBe(201);
    const { user } = (await created.json()) as { user: { id: string } };
    await signOut(page);

    // The security page: this device is listed, the factor is off.
    await signIn(page, { username, password: PASSWORD });
    await openSecurity(page);
    const devices = page.getByRole('list', { name: 'Signed-in devices' });
    await expect(devices.getByText('This device')).toBeVisible();
    const factor = page.getByRole('region', { name: 'Second factor' });
    await expect(factor).toContainText('Off');
    await expectAccessible(page);

    // Enroll: the secret from the page, the first code from the "app".
    await factor.getByRole('button', { name: 'Add an authenticator app' }).click();
    const enrol = factor.getByRole('form', { name: 'Turn on' });
    await expect(
      enrol.getByRole('img', { name: 'Scan with your authenticator app' }),
    ).toBeVisible();
    const secret = (await enrol.getByLabel('Secret', { exact: true }).textContent()) ?? '';
    expect(secret).toMatch(/^[A-Z2-7]{32}$/u);
    await expectAccessible(page);
    await enrol.getByLabel('Code from the app').fill('000000');
    await enrol.getByRole('button', { name: 'Turn on' }).click();
    await expect(enrol.getByRole('alert')).toHaveText('That code is not right');
    await enrol.getByLabel('Code from the app').fill(appCode(secret));
    await enrol.getByRole('button', { name: 'Turn on' }).click();
    const codes = page.getByRole('group', { name: 'Recovery codes' });
    await expect(codes.getByRole('listitem')).toHaveCount(10);
    const recoveryCode = (await codes.getByRole('listitem').first().textContent()) ?? '';
    expect(recoveryCode).toMatch(/^[a-z2-7]{4}-[a-z2-7]{4}$/u);
    await codes.getByRole('button', { name: 'I have saved these' }).click();
    await expect(factor).toContainText('On · 10 recovery codes left');
    await signOut(page);

    // Sign in again: the password alone is not enough now.
    await submitPassword(page, { username, password: PASSWORD });
    const code = page.getByLabel('Code', { exact: true });
    await expect(code).toBeVisible();
    await expect(page.getByLabel('Password')).toHaveCount(0);
    await expectAccessible(page);
    await code.fill('000000');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('alert')).toHaveText('That code is not right');
    // One period on from the enrollment code, which the Worker refuses to see twice.
    await code.fill(appCode(secret, 1));
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(accountButton(page)).toBeVisible();

    // Turn it off with the password and the recovery code that was kept.
    await openSecurity(page);
    await factor.getByRole('button', { name: 'Turn off' }).click();
    const dialog = page.getByRole('dialog', { name: 'Turn off the second factor?' });
    await dialog.getByLabel('Password').fill(PASSWORD);
    await dialog.getByLabel('Code', { exact: true }).fill(recoveryCode);
    await dialog.getByRole('button', { name: 'Turn off' }).click();
    await expect(dialog).toBeHidden();
    await expect(factor).toContainText('Off');
    await signOut(page);
    await signIn(page, { username, password: PASSWORD });
    await signOut(page);

    // The owner removes the throwaway account.
    await signIn(page);
    const removed = await page.request.delete(`/api/users/${user.id}`, {
      headers: apiHeaders(page),
    });
    expect(removed.status()).toBe(204);
  });
});
