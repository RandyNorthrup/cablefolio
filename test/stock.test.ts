// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { createSite, itemHistory, type Site } from './site.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { RecycleBinEntry } from '../shared/schemas/recycle-bin.ts';
import type { StockList, StockPlace } from '../shared/schemas/stock-place.ts';

// Stock and movement against the real Worker: the account's places, the devices
// sitting in them, the movement log on each device, the last leg that clears a
// place as a room or a rack is set, and what a limited account may and may not
// do with the list.

const PASSWORD = 'stock-P@ssw0rd-long-enough-9b2f';

let api: ApiClient;
let site: Site;
let warehouse: StockPlace;
let van: StockPlace;

async function addPlace(
  input: Record<string, unknown>,
  expected: number = HTTP_STATUS.CREATED,
): Promise<StockPlace> {
  const { place } = await api<{ place: StockPlace }>(
    '/api/stock-places',
    { method: 'POST', json: input },
    expected,
  );
  return place;
}

/** Move a device into a place (or out of stock with null) and answer the device. */
async function moveStock(
  itemId: string,
  stockPlaceId: string | null,
  expected: number = HTTP_STATUS.OK,
): Promise<Item> {
  const { item } = await api<{ item: Item }>(
    `/api/items/${itemId}/stock`,
    { method: 'POST', json: { stockPlaceId } },
    expected,
  );
  return item;
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, {
    client: 'Stock Co',
    property: 'Stock Site',
    item: 'Spare switch',
  });
  warehouse = await addPlace({ name: 'Main warehouse', kind: 'warehouse', notes: 'Bay 3' });
  van = await addPlace({ name: 'Van 2', kind: 'van' });
});

describe('stock places', () => {
  it('keeps the account list, refuses a second place of the same name, and edits one', async () => {
    const { places } = await api<StockList>('/api/stock-places');
    expect(places.map((place) => place.name)).toEqual(
      expect.arrayContaining(['Main warehouse', 'Van 2']),
    );
    // The kind is filled in when the form leaves it out.
    expect(places.find((place) => place.id === van.id)).toMatchObject({ kind: 'van', notes: '' });

    await addPlace({ name: 'main WAREHOUSE' }, HTTP_STATUS.CONFLICT);
    await addPlace({ name: ' '.repeat(3) }, HTTP_STATUS.BAD_REQUEST);
    await addPlace({ name: 'Shed', kind: 'barn' }, HTTP_STATUS.BAD_REQUEST);

    const { place } = await api<{ place: StockPlace }>(`/api/stock-places/${van.id}`, {
      method: 'PATCH',
      json: { notes: 'Reg WX21 ABC' },
    });
    expect(place).toMatchObject({ name: 'Van 2', notes: 'Reg WX21 ABC' });
    const missing = await api<{ message: string }>(
      '/api/stock-places/00000000-0000-4000-8000-000000000000',
      { method: 'PATCH', json: { notes: 'Nowhere' } },
      HTTP_STATUS.NOT_FOUND,
    );
    expect(missing.message).toContain('Stock place');
  });

  it('moves a device between places, names both ends in its history, and lists what is in each', async () => {
    const intoStock = await moveStock(site.item, warehouse.id);
    expect(intoStock.stockPlaceId).toBe(warehouse.id);
    expect(await itemHistory(api, site.item)).toContain(
      'stock_moved: From nowhere to Main warehouse',
    );

    const loaded = await moveStock(site.item, van.id);
    expect(loaded.stockPlaceId).toBe(van.id);
    expect(await itemHistory(api, site.item)).toContain(
      'stock_moved: From Main warehouse to Van 2',
    );

    // The device is still the property's: stock says where it is, not whose.
    const { items } = await api<StockList>('/api/stock-places');
    const row = items.find((entry) => entry.id === site.item);
    expect(row).toMatchObject({
      stockPlaceId: van.id,
      clientId: site.client,
      propertyId: site.property,
      name: 'Spare switch',
    });
    expect(row?.propertyName).toBe('Stock Site');

    // A move that does not move it records nothing more.
    const before = await itemHistory(api, site.item);
    await moveStock(site.item, van.id);
    expect(await itemHistory(api, site.item)).toEqual(before);
  });

  it('refuses a place that is not there and a device that is not there', async () => {
    await moveStock(site.item, '00000000-0000-4000-8000-000000000000', HTTP_STATUS.NOT_FOUND);
    const missing = await api<{ message: string }>(
      '/api/items/00000000-0000-4000-8000-000000000000/stock',
      { method: 'POST', json: { stockPlaceId: null } },
      HTTP_STATUS.NOT_FOUND,
    );
    expect(missing.message).toContain('Device');
    await api(
      `/api/items/${site.item}/stock`,
      { method: 'POST', json: { stockPlaceId: 'Van 2' } },
      HTTP_STATUS.BAD_REQUEST,
    );
  });

  it('clears the place when a room or a rack is set, and keeps it out of stock after', async () => {
    const moving = await createSite(api, { client: 'Journey Co', property: 'Journey Site' });
    await moveStock(moving.item, warehouse.id);
    await moveStock(moving.item, van.id);

    // The last leg: the device arrives and is fitted in a room.
    const { item } = await api<{ item: Item }>(`/api/items/${moving.item}/move`, {
      method: 'POST',
      json: { roomId: moving.room },
    });
    expect(item.stockPlaceId).toBeNull();
    const { items } = await api<StockList>('/api/stock-places');
    expect(items.map((entry) => entry.id)).not.toContain(moving.item);
    // The journey is readable end to end on the device itself.
    const log = await itemHistory(api, moving.item);
    expect(log.filter((line) => line.startsWith('stock_moved'))).toEqual([
      'stock_moved: From Main warehouse to Van 2',
      'stock_moved: From nowhere to Main warehouse',
    ]);
  });

  it('takes a device out of stock on its own, and frees the rest when the place goes', async () => {
    const other = await createSite(api, { client: 'Empty Co', property: 'Empty Site' });
    const shelf = await addPlace({ name: 'Office shelf', kind: 'office' });
    await moveStock(other.item, shelf.id);
    const takenOut = await moveStock(other.item, null);
    expect(takenOut.stockPlaceId).toBeNull();
    expect(await itemHistory(api, other.item)).toContain(
      'stock_moved: From Office shelf to nowhere',
    );

    await moveStock(other.item, shelf.id);
    await api(`/api/stock-places/${shelf.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    // The device stays; only its place is gone.
    const { item } = await api<{ item: Item }>(`/api/items/${other.item}`);
    expect(item.stockPlaceId).toBeNull();
    const left = await env.DB.prepare('SELECT count(*) AS n FROM stock_places WHERE id = ?1')
      .bind(shelf.id)
      .first<{ n: number }>();
    expect(left?.n).toBe(0);
  });

  it('carries the places and the column in the export bundle', async () => {
    const exported = await api<{ tables: Record<string, Record<string, unknown>[]> }>(
      '/api/export',
    );
    expect(exported.tables['stock_places']?.map((row) => row['name'])).toEqual(
      expect.arrayContaining(['Main warehouse', 'Van 2']),
    );
    const device = exported.tables['items']?.find((row) => row['id'] === site.item);
    expect(device?.['stockPlaceId']).toBe(van.id);
  });

  it('restores a binned device into its place, and without one when the place has gone', async () => {
    const kept = await createSite(api, { client: 'Bin Keeps Co', property: 'Bin Keeps Site' });
    await moveStock(kept.item, warehouse.id);
    await api(`/api/items/${kept.item}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const { entries } = await api<{ entries: RecycleBinEntry[] }>('/api/recycle-bin');
    const keptEntry = entries.find((entry) => entry.nodeId === kept.item);
    expect(keptEntry).toBeDefined();
    await api(`/api/recycle-bin/${keptEntry?.id ?? ''}/restore`, { method: 'POST' });
    const { item } = await api<{ item: Item }>(`/api/items/${kept.item}`);
    expect(item.stockPlaceId).toBe(warehouse.id);

    // The same, with the place removed while the device sat in the bin: the
    // device comes back out of stock rather than being left out of the restore.
    const doomed = await addPlace({ name: 'Temporary van', kind: 'van' });
    const lost = await createSite(api, { client: 'Bin Loses Co', property: 'Bin Loses Site' });
    await moveStock(lost.item, doomed.id);
    await api(`/api/items/${lost.item}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(`/api/stock-places/${doomed.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const { entries: after } = await api<{ entries: RecycleBinEntry[] }>('/api/recycle-bin');
    const lostEntry = after.find((entry) => entry.nodeId === lost.item);
    await api(`/api/recycle-bin/${lostEntry?.id ?? ''}/restore`, { method: 'POST' });
    const { item: back } = await api<{ item: Item }>(`/api/items/${lost.item}`);
    expect(back.stockPlaceId).toBeNull();
  });
});

describe('stock places and the accounts that may change them', () => {
  it('lets a plain user read the list but not change it', async () => {
    await addAccount(api, 'stockuser', PASSWORD, 'user');
    const user = apiClient(await signInAs('stockuser', PASSWORD));
    const { places } = await user<StockList>('/api/stock-places');
    expect(places.length).toBeGreaterThan(0);
    const refused = await user<{ message: string }>(
      '/api/stock-places',
      { method: 'POST', json: { name: 'A user cannot add this' } },
      HTTP_STATUS.FORBIDDEN,
    );
    expect(refused.message).toContain('admin');
    await user(
      `/api/stock-places/${van.id}`,
      { method: 'PATCH', json: { notes: 'nope' } },
      HTTP_STATUS.FORBIDDEN,
    );
  });

  it('refuses the writes to an account limited to one client, and narrows what it sees', async () => {
    const scopedAccount = await addAccount(api, 'stockscoped', PASSWORD, 'admin');
    const elsewhere = await createSite(api, { client: 'Far Stock Co', property: 'Far Site' });
    await moveStock(elsewhere.item, warehouse.id);
    await env.DB.prepare('UPDATE memberships SET client_scope = ?2 WHERE user_id = ?1')
      .bind(scopedAccount.id, site.client)
      .run();
    const cookie = await signInAs('stockscoped', PASSWORD);
    const scoped = apiClient(cookie);

    // It reads the places — it needs their names — but only its own devices.
    const { places, items } = await scoped<StockList>('/api/stock-places');
    expect(places.map((place) => place.id)).toEqual(expect.arrayContaining([warehouse.id, van.id]));
    expect(items.map((entry) => entry.id)).toContain(site.item);
    expect(items.map((entry) => entry.id)).not.toContain(elsewhere.item);

    for (const [method, path] of [
      ['POST', '/api/stock-places'],
      ['PATCH', `/api/stock-places/${van.id}`],
      ['DELETE', `/api/stock-places/${van.id}`],
    ] as const) {
      const response = await call(path, { method, cookie, json: { name: 'Nope' } });
      expect(response.status, `${method} ${path} as a limited account`).toBe(HTTP_STATUS.FORBIDDEN);
    }
    // Its own device's stock still moves: that is a write on the device.
    const { item } = await scoped<{ item: Item }>(`/api/items/${site.item}/stock`, {
      method: 'POST',
      json: { stockPlaceId: warehouse.id },
    });
    expect(item.stockPlaceId).toBe(warehouse.id);
  });
});
