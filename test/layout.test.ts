// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, login } from './helpers.ts';
import { createSite, linkPorts, patchRefusal, type Site } from './site.ts';
import type { Connection } from '../shared/schemas/connection.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { Rack } from '../shared/schemas/rack.ts';
import type { RackDetail, RoomDetail } from '../shared/schemas/responses.ts';
import type { Room } from '../shared/schemas/room.ts';

// The rack as an elevation, against the real Worker: heights on racks and
// items, shelves that hold devices, moves that break the links the rules no
// longer allow, and copies of items, racks, and rooms.

let api: ApiClient;
let site: Site;
let shelf: Item;
let panel: Item;

const DEVICE = {
  make: '',
  model: '',
  serial: '',
  ipAddress: '',
  macAddress: '',
  firmware: '',
  locationNote: '',
  extras: [],
};

async function addToRack(
  rackId: string,
  body: Record<string, unknown>,
  expected: number = HTTP_STATUS.CREATED,
) {
  return await api<{ item: Item; message?: string }>(
    `/api/racks/${rackId}/items`,
    { method: 'POST', json: { ...DEVICE, details: {}, ...body } },
    expected,
  );
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Layout Co', room: 'Closet', item: 'Core' });
  await api(`/api/items/${site.item}`, {
    method: 'PATCH',
    json: { details: { portCount: 8 }, units: 1 },
  });
  ({ item: panel } = await addToRack(site.rack, {
    type: 'patch_panel',
    name: 'Panel',
    details: { portCount: 4 },
    units: 1,
  }));
  ({ item: shelf } = await addToRack(site.rack, { type: 'shelf', name: 'Shelf 1', units: 2 }));
});

describe('rack layout', () => {
  it('records heights on the rack and its items', async () => {
    const { rack } = await api<{ rack: Rack }>(`/api/racks/${site.rack}`, {
      method: 'PATCH',
      json: { units: 12 },
    });
    expect(rack.units).toBe(12);
    const detail = await api<RackDetail>(`/api/racks/${site.rack}`);
    expect(detail.rack.units).toBe(12);
    expect(detail.items.map((item) => [item.name, item.units])).toEqual([
      ['Core', 1],
      ['Panel', 1],
      ['Shelf 1', 2],
    ]);
    await api(
      `/api/racks/${site.rack}`,
      { method: 'PATCH', json: { units: 500 } },
      HTTP_STATUS.BAD_REQUEST,
    );
  });

  it('puts devices inside a shelf, never a holder in a holder or across racks', async () => {
    const { item: nvr } = await addToRack(site.rack, {
      type: 'nvr',
      name: 'NVR',
      parentItemId: shelf.id,
    });
    expect(nvr.parentItemId).toBe(shelf.id);
    const nested = await addToRack(
      site.rack,
      { type: 'drawer', name: 'Drawer', parentItemId: shelf.id },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(nested.message).toBe('Drawer cannot go inside a shelf or drawer');
    const { rack: other } = await api<{ rack: Rack }>(
      `/api/rooms/${site.room}/racks`,
      {
        method: 'POST',
        json: { name: 'Rack B', depth: '', mountType: '', units: null },
      },
      HTTP_STATUS.CREATED,
    );
    const elsewhere = await addToRack(
      other.id,
      { type: 'ups', name: 'UPS', parentItemId: shelf.id },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(elsewhere.message).toBe('The shelf or drawer must be in the same rack');
    // A room item never has a holder, whatever the body says.
    const { item: inRoom } = await api<{ item: Item }>(
      `/api/rooms/${site.room}/items`,
      {
        method: 'POST',
        json: { ...DEVICE, details: {}, type: 'camera', name: 'Cam', parentItemId: shelf.id },
      },
      HTTP_STATUS.CREATED,
    );
    expect(inRoom.parentItemId).toBeNull();
  });

  it('moves a device into a shelf and out again', async () => {
    const { item: ups } = await addToRack(site.rack, { type: 'ups', name: 'UPS', units: 2 });
    const inside = await api<{ item: Item; brokenLinks: number }>(`/api/items/${ups.id}/move`, {
      method: 'POST',
      json: { rackId: site.rack, parentItemId: shelf.id },
    });
    expect(inside.item.parentItemId).toBe(shelf.id);
    expect(inside.brokenLinks).toBe(0);
    const out = await api<{ item: Item }>(`/api/items/${ups.id}/move`, {
      method: 'POST',
      json: { rackId: site.rack },
    });
    expect(out.item.parentItemId).toBeNull();
    await api(
      `/api/items/${shelf.id}/move`,
      { method: 'POST', json: { rackId: site.rack, parentItemId: shelf.id } },
      HTTP_STATUS.BAD_REQUEST,
    );
  });

  it('judges an edited holder on the edit over the stored row, as a move is', async () => {
    const { item: ups } = await addToRack(site.rack, { type: 'ups', name: 'UPS edit', units: 2 });
    // Rack B, from the holder test above; the room's racks are counted later.
    const { racks } = await api<RoomDetail>(`/api/rooms/${site.room}`);
    const other = racks.find((rack) => rack.name === 'Rack B');
    if (other === undefined) {
      throw new Error('Rack B was not made by the holder test');
    }
    const { item: farShelf } = await addToRack(other.id, { type: 'shelf', name: 'Far shelf' });
    const refused = async (id: string, json: unknown) => await patchRefusal(api, id, json);
    expect(await refused(ups.id, { parentItemId: farShelf.id })).toBe(
      'The shelf or drawer must be in the same rack',
    );
    expect(await refused(ups.id, { parentItemId: ups.id })).toBe('A device cannot hold itself');
    // Into the shelf and back out through an edit, which the form also allows.
    const inside = await api<{ item: Item }>(`/api/items/${ups.id}`, {
      method: 'PATCH',
      json: { parentItemId: shelf.id },
    });
    expect(inside.item.parentItemId).toBe(shelf.id);
    // A held device cannot become a holder while it is held.
    expect(await refused(ups.id, { type: 'drawer', details: {} })).toBe(
      'Drawer cannot go inside a shelf or drawer',
    );
    const out = await api<{ item: Item }>(`/api/items/${ups.id}`, {
      method: 'PATCH',
      json: { parentItemId: null },
    });
    expect(out.item.parentItemId).toBeNull();
    // A room item never has a holder, whatever the edit says.
    const { item: cam } = await api<{ item: Item }>(
      `/api/rooms/${site.room}/items`,
      { method: 'POST', json: { ...DEVICE, details: {}, type: 'camera', name: 'Cam edit' } },
      HTTP_STATUS.CREATED,
    );
    expect(await refused(cam.id, { parentItemId: shelf.id })).toBe(
      'Only a device in a rack can sit in a shelf or drawer',
    );
    // Leave the room as the duplicate test below expects to find it.
    await api(`/api/items/${cam.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(`/api/items/${ups.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(`/api/items/${farShelf.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('breaks the links a move leaves invalid and says how many', async () => {
    await linkPorts(
      api,
      site.client,
      { itemId: site.item, port: 1 },
      { itemId: panel.id, port: 1 },
    );
    const { room: reception } = await api<{ room: Room }>(
      `/api/properties/${site.property}/rooms`,
      { method: 'POST', json: { name: 'Reception', floor: '' } },
      HTTP_STATUS.CREATED,
    );
    const moved = await api<{ item: Item; brokenLinks: number }>(`/api/items/${site.item}/move`, {
      method: 'POST',
      json: { roomId: reception.id },
    });
    expect(moved.brokenLinks).toBe(1);
    const { connections } = await api<{ connections: Connection[] }>(
      `/api/clients/${site.client}/connections`,
    );
    expect(connections).toEqual([]);
    await api(`/api/items/${site.item}/move`, { method: 'POST', json: { rackId: site.rack } });
  });

  it('duplicates an item with what its shelf holds, under fresh names', async () => {
    const { item: copy } = await api<{ item: Item }>(
      `/api/items/${shelf.id}/duplicate`,
      { method: 'POST' },
      HTTP_STATUS.CREATED,
    );
    expect(copy.name).toBe('Shelf 2');
    expect(copy.units).toBe(2);
    const detail = await api<RackDetail>(`/api/racks/${site.rack}`);
    const held = detail.items.filter((item) => item.parentItemId === copy.id);
    expect(held.map((item) => item.name)).toEqual(['NVR (copy)']);
  });

  it('duplicates a rack with its items and a room with everything in it', async () => {
    const { rack } = await api<{ rack: Rack }>(
      `/api/racks/${site.rack}/duplicate`,
      { method: 'POST' },
      HTTP_STATUS.CREATED,
    );
    expect(rack.name).toBe('Rack A (copy)');
    expect(rack.units).toBe(12);
    const original = await api<RackDetail>(`/api/racks/${site.rack}`);
    const copied = await api<RackDetail>(`/api/racks/${rack.id}`);
    expect(copied.items).toHaveLength(original.items.length);
    expect(copied.items.every((item) => item.rackId === rack.id)).toBe(true);

    await api(
      `/api/rooms/${site.room}/drops`,
      {
        method: 'POST',
        json: {
          label: 'D-01',
          lengthValue: 10,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: 'Panel port 3',
          fromNode: { type: 'item', id: panel.id, port: 3 },
        },
      },
      HTTP_STATUS.CREATED,
    );
    const { room } = await api<{ room: Room }>(
      `/api/rooms/${site.room}/duplicate`,
      { method: 'POST' },
      HTTP_STATUS.CREATED,
    );
    expect(room.name).toBe('Closet (copy)');
    const roomCopy = await api<RoomDetail>(`/api/rooms/${room.id}`);
    expect(roomCopy.racks.map((entry) => entry.name)).toEqual([
      'Rack A',
      'Rack B',
      'Rack A (copy)',
    ]);
    expect(roomCopy.items.map((item) => item.name)).toEqual(['Cam (copy)']);
    expect(roomCopy.drops.map((drop) => [drop.label, drop.fromNode])).toEqual([['D-01', null]]);
    const { connections } = await api<{ connections: Connection[] }>(
      `/api/clients/${site.client}/connections`,
    );
    expect(connections).toEqual([]);
  });
});
