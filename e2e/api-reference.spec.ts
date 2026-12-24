// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { openSettingsSection, signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { expectAccessible } from './ui.ts';
import type { Locator, Page } from '@playwright/test';

// The API reference through the real UI: the owner opens it from Settings,
// narrows three hundred operations to the client ones with the filter box,
// opens a client's reply, follows a nested record to its fields, and the
// document the page reads is the OpenAPI 3.1 file a script would download.

/** The field row named `name` inside `scope`: its name in the code face, then its type. */
function field(page: Page, scope: Locator, name: string): Locator {
  return scope
    .getByRole('listitem')
    .filter({ has: page.locator('code', { hasText: new RegExp(`^${name}$`, 'u') }) })
    .first();
}

test.describe('API reference', () => {
  test('narrows the operations and opens one to the fields of its reply', async ({ page }) => {
    await signIn(page);
    await openSettingsSection(page, 'API reference');
    await expect(page.getByRole('heading', { level: 1, name: 'API reference' })).toBeVisible();
    // Each group is folded under its name until it is opened, or a filter opens it.
    const operations = page.getByRole('list', { name: 'Clients operations' });
    await expect(operations).toBeHidden();
    await expect(page.getByText('Authorization: Bearer pm_…')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Download openapi.json' })).toHaveAttribute(
      'href',
      '/api/openapi.json',
    );
    await expectAccessible(page);

    await page.getByRole('searchbox', { name: 'Filter operations' }).fill('clients');
    await expect(page.getByText('Delete a device', { exact: true })).toHaveCount(0);
    await expect(page.getByText(/^\d+ of \d+ operations$/u)).toBeVisible();
    await expect(operations).toBeVisible();

    // A client's reply nests its properties as a named record (a shared
    // component, `Property`), followed here to that record's own fields.
    const operation = operations
      .locator('details')
      .filter({ has: page.locator('summary', { hasText: /Get a client with its properties$/u }) });
    await operation.locator('summary').first().click();
    await expect(operation.getByRole('heading', { level: 3, name: 'Responses' })).toBeVisible();
    const properties = field(page, operation, 'properties');
    await expect(properties).toContainText('array of Property');
    await expect(properties).toContainText('required');

    await properties.getByText('Fields of Property').click();
    await expect(field(page, properties, 'name')).toContainText('string');
    await expect(field(page, properties, 'name')).toBeVisible();
    await expect(field(page, properties, 'city')).toBeVisible();
    await expectAccessible(page);
  });

  test('serves the page’s document to the signed-in session as OpenAPI 3.1', async ({ page }) => {
    await signIn(page);
    const reply = await page.request.get('/api/openapi.json');
    expect(reply.status()).toBe(200);
    const document: unknown = await reply.json();
    expect(document).toMatchObject({ openapi: expect.stringMatching(/^3\.1\./u) });
    expect(document).toHaveProperty(['paths', '/api/clients']);
    expect(document).not.toHaveProperty(['paths', '/api/auth/login']);
  });
});
