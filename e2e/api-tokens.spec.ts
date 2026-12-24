// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { request as playwrightRequest } from '@playwright/test';
import { openSettingsSection, signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { expectAccessible } from './ui.ts';
import type { APIRequestContext, Page } from '@playwright/test';

// Personal API tokens through the real UI: the owner mints one on the API
// page, sees the secret the one time it is shown, uses it from a client
// that has no cookie jar (the way a script would), revokes it from the
// list, and finds the script turned away. Any token minted here is
// revoked before the test ends, so a run leaves nothing usable behind.

async function openApiPage(page: Page): Promise<void> {
  await openSettingsSection(page, 'API tokens');
  await expect(page.getByRole('heading', { level: 1, name: 'API tokens' })).toBeVisible();
}

/** A tools/call to the MCP server as an AI client sends it, in the 2025-11-25 era. */
async function callMcpTool(script: APIRequestContext, name: string): Promise<number> {
  const response = await script.post('/api/mcp', {
    headers: {
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-11-25',
    },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } },
  });
  return response.status();
}

/** A request client with no cookies: what a script has. */
async function scriptClient(page: Page, secret: string): Promise<APIRequestContext> {
  return await playwrightRequest.newContext({
    baseURL: new URL(page.url()).origin,
    extraHTTPHeaders: { Authorization: `Bearer ${secret}` },
  });
}

test.describe('API tokens', () => {
  test('mints a token, sees it once, uses it without a cookie, and revokes it', async ({
    page,
  }, testInfo) => {
    const name = `e2e ${testInfo.project.name} ${String(Date.now())}`;
    await signIn(page);
    await openApiPage(page);
    await expectAccessible(page);

    await page.getByRole('button', { name: 'Create token' }).click();
    const form = page.getByRole('form', { name: 'Create token' });
    await form.getByLabel('Name').fill(name);
    await form.getByLabel('Access').selectOption('read');
    await form.getByRole('button', { name: 'Create token' }).click();
    const reveal = page.getByRole('group', { name: 'API token' });
    await expect(reveal.getByRole('alert')).toContainText('not shown again');
    const secret = (await reveal.getByLabel('API token value').textContent()) ?? '';
    expect(secret).toMatch(/^pm_[\w-]{43}$/u);
    await expectAccessible(page);
    await reveal.getByRole('button', { name: 'Done' }).click();
    await expect(reveal).toBeHidden();

    // Listed by name and prefix, never by secret.
    const list = page.getByRole('list', { name: 'Personal API tokens' });
    const row = list.getByRole('listitem').filter({ hasText: name });
    await expect(row).toContainText(`${secret.slice(0, 8)}…`);
    await expect(row).toContainText('Read only');
    await expect(page.getByText(secret)).toHaveCount(0);

    // A script reads with it, cannot write with it, and the list says it was used.
    const script = await scriptClient(page, secret);
    const read = await script.get('/api/clients');
    expect(read.status()).toBe(200);
    expect(read.headers()['set-cookie']).toBeUndefined();
    const write = await script.post('/api/clients', { data: { name: 'Scripted' } });
    expect(write.status()).toBe(403);
    expect(((await write.json()) as { error: string }).error).toBe('token_scope');
    // An AI client connects to the MCP server with the same read token.
    expect(await callMcpTool(script, 'list_clients')).toBe(200);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'API tokens' })).toBeVisible();

    // The panel that says how: the server's address, then each client's recipe.
    const panel = page.getByRole('region', { name: 'Connect an AI client' });
    await expect(panel).toContainText(`${new URL(page.url()).origin}/api/mcp`);
    await panel.getByRole('button', { name: 'Claude Code' }).click();
    await expect(panel).toContainText('claude mcp add --transport http');
    await expectAccessible(page);
    await expect(list.getByRole('listitem').filter({ hasText: name })).toContainText(
      'Last used just now',
    );

    // Revoked from the list; the script is turned away from then on.
    await list
      .getByRole('listitem')
      .filter({ hasText: name })
      .getByRole('button', { name: `Revoke ${name}` })
      .click();
    const dialog = page.getByRole('dialog', { name: `Revoke ${name}?` });
    await expectAccessible(page);
    await dialog.getByRole('button', { name: 'Revoke' }).click();
    await expect(dialog).toBeHidden();
    await expect(list.getByRole('listitem').filter({ hasText: name })).toContainText('Revoked');
    const refused = await script.get('/api/clients');
    expect(refused.status()).toBe(401);
    expect(((await refused.json()) as { error: string }).error).toBe('invalid_token');
    expect(await callMcpTool(script, 'list_clients')).toBe(401);
    await script.dispose();
  });
});
