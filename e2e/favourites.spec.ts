// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { createClient, expectAccessible } from './ui.ts';

// Starred and recently viewed places: a client visited joins the recents, a
// star puts it on the home page's Pinned strip and first in the Go to palette,
// and each comes off again from where it is shown.

test.describe('starred and recent places', () => {
  test('star a client, find it first on the home strip and in Go to, then unstar it', async ({
    page,
  }, testInfo) => {
    const clientName = `E2E star ${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createClient(page, clientName);

    const star = page.getByRole('button', { name: `Star ${clientName}` });
    await expect(star).toHaveAttribute('aria-pressed', 'false');
    await star.click();
    await expect(star).toHaveAttribute('aria-pressed', 'true');

    // Home: the Pinned strip holds it, and it was viewed lately too.
    await page.goto('/');
    const pinned = page.getByRole('region', { name: 'Pinned' });
    await expect(pinned.getByRole('list', { name: 'Starred' })).toContainText(clientName);
    await expect(pinned.getByRole('list', { name: 'Recently viewed' })).toContainText(clientName);
    await expectAccessible(page);

    // Go to: the starred place leads the list.
    await page.keyboard.press('ControlOrMeta+k');
    const palette = page.getByRole('dialog', { name: 'Go to' });
    await expect(palette.getByRole('option').first()).toContainText(clientName);
    await page.keyboard.press('Escape');

    // Unstarred from the strip, it is gone from it; the recents clear on request.
    await pinned.getByRole('button', { name: `Unstar ${clientName}` }).click();
    await expect(pinned.getByRole('list', { name: 'Starred' })).toBeHidden();
    await pinned.getByRole('button', { name: 'Clear recently viewed' }).click();
    await expect(pinned.getByRole('list', { name: 'Recently viewed' })).toBeHidden();
  });
});
