// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { ITEM_NAME_PREFIX } from '../shared/item-names.ts';
import { isRackOnly, ITEM_TYPES } from '../shared/item-types.ts';
import { DEFAULT_ID_PREFIXES } from '../shared/naming.ts';
import { type ApiClient, apiClient, login } from './helpers.ts';
import { createSite, type Site } from './site.ts';
import type { Item } from '../shared/schemas/item.ts';

// Items saved without a name get the next generated name for their type at
// the property, so the form's preview and the stored name agree.

const itemBase = {
  make: '',
  model: '',
  serial: '',
  ipAddress: '',
  macAddress: '',
  firmware: '',
  locationNote: '',
  details: {},
  extras: [],
};

let api: ApiClient;
let site: Site;

async function add(path: string, type: string, name: string): Promise<Item> {
  const { item } = await api<{ item: Item }>(
    path,
    { method: 'POST', json: { ...itemBase, type, name } },
    HTTP_STATUS.CREATED,
  );
  return item;
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { item: 'Core switch' });
});

describe('generated item names', () => {
  it('numbers blank names per type across the whole property, rooms and racks alike', async () => {
    const first = await add(`/api/rooms/${site.room}/items`, 'access_point', '');
    expect(first.name).toBe('AP 1');
    const second = await add(`/api/rooms/${site.room}/items`, 'access_point', ' '.repeat(3));
    expect(second.name).toBe('AP 2');
    await add(`/api/rooms/${site.room}/items`, 'access_point', 'ap 5');
    const sixth = await add(`/api/rooms/${site.room}/items`, 'access_point', '');
    expect(sixth.name).toBe('AP 6');
    const panel = await add(`/api/racks/${site.rack}/items`, 'patch_panel', '');
    expect(panel.name).toBe('Patch panel 1');
    const rackSwitch = await add(`/api/racks/${site.rack}/items`, 'switch', '');
    expect(rackSwitch.name).toBe('Switch 1');
  });

  it('regenerates a name cleared on edit, ignoring the item itself', async () => {
    const ap = await add(`/api/rooms/${site.room}/items`, 'access_point', '');
    const { item } = await api<{ item: Item }>(`/api/items/${ap.id}`, {
      method: 'PATCH',
      json: { name: '' },
    });
    // The item's own number is free again, so it keeps it: nothing else moved.
    expect(ap.name).toBe('AP 7');
    expect(item.name).toBe('AP 7');
    const { item: renamed } = await api<{ item: Item }>(`/api/items/${ap.id}`, {
      method: 'PATCH',
      json: { name: 'Lobby AP' },
    });
    expect(renamed.name).toBe('Lobby AP');
  });

  it('names and numbers a device of every type the registry knows', async () => {
    // The short ID is allocated by a database trigger that reads the type's
    // prefix out of the stored naming scheme (migrations 0051 and 0081), and
    // `items.identifier` is NOT NULL: a type the scheme does not name cannot
    // be saved at all. Adding one of each is the guard against that.
    for (const type of ITEM_TYPES) {
      const where = isRackOnly(type) ? `/api/racks/${site.rack}` : `/api/rooms/${site.room}`;
      const item = await add(`${where}/items`, type, '');
      // The cases above already numbered some of these types at this
      // property, so the number is whatever is next, not always 1.
      expect(item.name, `${type} took no generated name`).toMatch(
        new RegExp(String.raw`^${ITEM_NAME_PREFIX[type]} \d+$`, 'u'),
      );
      expect(item.identifier, `${type} took no short ID`).toMatch(
        new RegExp(String.raw`^${DEFAULT_ID_PREFIXES[type]}\d+$`, 'u'),
      );
    }
  });
});
