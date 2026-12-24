// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { nodeHref, RECORD_SECTIONS, sectionHref } from '../shared/navigation.ts';
import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { settled } from './ui.ts';
import type { NodeType } from '../shared/schemas/common.ts';
import type { ClientTree } from '../shared/schemas/responses.ts';
import type { Page } from '@playwright/test';

// A name is up to 200 characters and may hold no space to break at. A chip or
// a tab that will not break widens the whole page on a phone: everything on it
// slides sideways, and a press lands on what is next to the button. Each page
// is opened with every name in the API's answers made long, which needs no
// record of its own and leaves none behind.

const LONG = 'Wolfeschlegelsteinhausenbergerdorff-Headquarters-North-Campus-Building-Twelve';

/** The fields a person types a name into, in any answer. */
const NAMES = new Set([
  'address',
  'assignee',
  'authorName',
  'clientName',
  'displayName',
  'itemName',
  'label',
  'make',
  'model',
  'name',
  'person',
  'propertyName',
  'provider',
  'rackName',
  'roomName',
  'ssid',
  'title',
  'username',
]);

/** The value with every name in it, at any depth, made long. */
function lengthened(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => lengthened(entry, key));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([name, entry]) => [name, lengthened(entry, name)]),
    );
  }
  return typeof value === 'string' && value !== '' && NAMES.has(key) ? `${value}-${LONG}` : value;
}

async function readJson<T>(page: Page, path: string): Promise<T> {
  const response = await page.request.get(path);
  expect(response.ok(), path).toBe(true);
  return (await response.json()) as T;
}

/** One record of each kind under a client: its first rack and cable run, and what holds them. */
async function oneOfEach(page: Page, clientId: string): Promise<Record<NodeType, string>> {
  const { properties } = await readJson<ClientTree>(page, `/api/clients/${clientId}/tree`);
  const place = properties[0];
  const rooms = place?.rooms ?? [];
  const room = rooms.find((entry) => entry.racks.length > 0);
  const rack = room?.racks[0];
  const ids = {
    client: clientId,
    property: place?.property.id,
    room: room?.room.id,
    rack: rack?.rack.id,
    item: rack?.items[0]?.id,
    drop: rooms.flatMap((entry) => entry.drops)[0]?.id,
  };
  for (const [kind, id] of Object.entries(ids)) {
    expect(id, `the sample client has a ${kind}`).toBeTruthy();
  }
  return ids as Record<NodeType, string>;
}

test.use({ serviceWorkers: 'block' });

test('no page scrolls sideways on a phone when every name is long', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'a wide screen has the room');
  test.slow();
  await signIn(page);
  const headers = { Origin: new URL(page.url()).origin };
  const { sample } = await readJson<{ sample: { clientId: string } | null }>(
    page,
    '/api/first-run',
  );
  if (sample === null) {
    const added = await page.request.post('/api/sample-client', { headers });
    expect(added.ok()).toBe(true);
  }
  try {
    const known = await readJson<{ sample: { clientId: string } }>(page, '/api/first-run');
    const ids = await oneOfEach(page, known.sample.clientId);
    // The API alone: the dev server also serves the app's own modules under /src/api/.
    const isApi = (url: URL) => url.pathname.startsWith('/api/');
    await page.route(isApi, async (route) => {
      if (route.request().method() !== 'GET') {
        await route.continue();
        return;
      }
      const response = await route.fetch();
      const isJson = response.headers()['content-type']?.includes('json') === true;
      await route.fulfill({
        response,
        ...(isJson ? { json: lengthened(await response.json()) } : {}),
      });
    });
    const records = (Object.keys(RECORD_SECTIONS) as NodeType[]).flatMap((type) => [
      nodeHref(type, ids[type]),
      ...RECORD_SECTIONS[type].map((section) => sectionHref(type, ids[type], section)),
    ]);
    for (const path of [
      '/',
      '/attention',
      '/racks',
      '/stock',
      '/presets',
      '/users',
      '/resources/devices',
      `${nodeHref('client', ids.client)}/topology`,
      `${nodeHref('item', ids.item)}/ports`,
      ...records,
    ]) {
      await page.goto(path);
      await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
      await settled(page);
      const past = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect.soft(past, `${path} runs past the screen`).toBe(0);
    }
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    if (sample === null) {
      await page.request.delete('/api/sample-client', { headers });
    }
  }
});
