// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { USERNAME_MAX_LENGTH } from '../shared/constants.ts';
import { TEST_USERNAME } from './fixtures.ts';
import { type ApiClient, apiClient, login } from './helpers.ts';
import { createSite } from './site.ts';
import type { Change, History } from '../shared/schemas/history.ts';

// The change-history filters: the same log the app always answered, narrowable
// by date range, action, resource type, and user, with the unfiltered request
// unchanged.

let api: ApiClient;

async function history(query = ''): Promise<Change[]> {
  const { changes } = await api<History>(`/api/history${query}`);
  return changes;
}

beforeAll(async () => {
  api = apiClient(await login());
  // Creating a site records a "created" change for the client, property,
  // room, rack, and item, all by the test user and all of "now".
  await createSite(api, { client: 'Filter Co', property: 'Site', room: 'Closet', rack: 'Rack' });
});

describe('GET /api/history with filters', () => {
  it('returns changes unfiltered by default', async () => {
    const all = await history();
    expect(all.length).toBeGreaterThan(0);
    expect(all.some((change) => change.nodeType === 'item')).toBe(true);
  });

  it('narrows to one resource type, and to none for a type with no changes', async () => {
    const items = await history('?nodeType=item');
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((change) => change.nodeType === 'item')).toBe(true);
    // No cable runs were made, so the drop type has nothing.
    expect(await history('?nodeType=drop')).toEqual([]);
  });

  it('narrows to one action', async () => {
    const created = await history('?action=created');
    expect(created.length).toBeGreaterThan(0);
    expect(created.every((change) => change.action === 'created')).toBe(true);
    expect(await history('?action=deleted')).toEqual([]);
  });

  it('narrows to a user by a substring of the username', async () => {
    const mine = await history(`?user=${encodeURIComponent(TEST_USERNAME.slice(0, 3))}`);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((change) => change.username === TEST_USERNAME)).toBe(true);
    expect(await history('?user=nobody-here')).toEqual([]);
    expect(await history(`?user=${'n'.repeat(USERNAME_MAX_LENGTH)}`)).toEqual([]);
  });

  it('combines a resource type and an action', async () => {
    const combined = await history('?nodeType=item&action=created');
    expect(combined.length).toBeGreaterThan(0);
    expect(
      combined.every((change) => change.nodeType === 'item' && change.action === 'created'),
    ).toBe(true);
  });

  it('narrows by a date range, keeping a wide range equal to the default', async () => {
    const all = await history();
    const wide = await history('?from=2000-01-01&to=2999-12-31');
    expect(wide.length).toBe(all.length);
    // Everything happened in the present, so a past window and a future one are empty.
    expect(await history('?to=2000-01-01')).toEqual([]);
    expect(await history('?from=2999-01-01')).toEqual([]);
  });
});
