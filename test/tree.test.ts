// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import type { CableDrop } from '../shared/schemas/cable-drop.ts';
import type { Client } from '../shared/schemas/client.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { Property } from '../shared/schemas/property.ts';
import type { Rack } from '../shared/schemas/rack.ts';
import type {
  CascadeCounts,
  ClientDetail,
  ClientTree,
  DropDetail,
  ItemDetail,
  PropertyDetail,
  RackDetail,
  RoomDetail,
} from '../shared/schemas/responses.ts';
import type { Room } from '../shared/schemas/room.ts';

let cookie = '';
let api: ApiClient;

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

const dropBase = {
  lengthValue: 50,
  lengthUnit: 'ft',
  cableType: 'cat6',
  terminationType: 'rj45_keystone',
  fromLocationText: '',
  fromNode: null,
};

interface Fixture {
  client: Client;
  property: Property;
  otherProperty: Property;
  room: Room;
  subRoom: Room;
  otherRoom: Room;
  rack: Rack;
  switchInRack: Item;
  panel: Item;
  apInRoom: Item;
  drop: CableDrop;
}

async function buildFixture(): Promise<Fixture> {
  const { client } = await api<{ client: Client }>(
    '/api/clients',
    { method: 'POST', json: { name: 'Acme Dental' } },
    HTTP_STATUS.CREATED,
  );
  const propertyInput = {
    addressLine1: '1 Main St',
    addressLine2: '',
    city: 'Springfield',
    region: 'OR',
    postalCode: '97477',
  };
  const { property } = await api<{ property: Property }>(
    `/api/clients/${client.id}/properties`,
    { method: 'POST', json: { ...propertyInput, name: 'Clinic' } },
    HTTP_STATUS.CREATED,
  );
  const { property: otherProperty } = await api<{ property: Property }>(
    `/api/clients/${client.id}/properties`,
    { method: 'POST', json: { ...propertyInput, name: 'Warehouse' } },
    HTTP_STATUS.CREATED,
  );
  const { room } = await api<{ room: Room }>(
    `/api/properties/${property.id}/rooms`,
    { method: 'POST', json: { name: 'Server closet', floor: '1' } },
    HTTP_STATUS.CREATED,
  );
  const { room: subRoom } = await api<{ room: Room }>(
    `/api/rooms/${room.id}/rooms`,
    { method: 'POST', json: { name: 'Under the desk', floor: '' } },
    HTTP_STATUS.CREATED,
  );
  const { room: otherRoom } = await api<{ room: Room }>(
    `/api/properties/${otherProperty.id}/rooms`,
    { method: 'POST', json: { name: 'Dock office', floor: '' } },
    HTTP_STATUS.CREATED,
  );
  const { rack } = await api<{ rack: Rack }>(
    `/api/rooms/${room.id}/racks`,
    { method: 'POST', json: { name: 'Rack 1', depth: '18 in', mountType: 'Wall' } },
    HTTP_STATUS.CREATED,
  );
  const { item: switchInRack } = await api<{ item: Item }>(
    `/api/racks/${rack.id}/items`,
    {
      method: 'POST',
      json: {
        ...itemBase,
        type: 'switch',
        name: 'Core switch',
        details: { portCount: 24, poe: true, managed: true, ports: [] },
      },
    },
    HTTP_STATUS.CREATED,
  );
  const { item: panel } = await api<{ item: Item }>(
    `/api/racks/${rack.id}/items`,
    {
      method: 'POST',
      json: { ...itemBase, type: 'patch_panel', name: 'Panel A', details: { portCount: 24 } },
    },
    HTTP_STATUS.CREATED,
  );
  const { item: apInRoom } = await api<{ item: Item }>(
    `/api/rooms/${subRoom.id}/items`,
    {
      method: 'POST',
      json: {
        ...itemBase,
        type: 'access_point',
        name: 'AP Lobby',
        details: { mountLocation: 'Ceiling' },
      },
    },
    HTTP_STATUS.CREATED,
  );
  const { drop } = await api<{ drop: CableDrop }>(
    `/api/rooms/${subRoom.id}/drops`,
    {
      method: 'POST',
      json: {
        ...dropBase,
        label: 'D-01',
        fromNode: { type: 'item', id: panel.id, port: null },
        fromLocationText: 'Port 1',
      },
    },
    HTTP_STATUS.CREATED,
  );
  return {
    client,
    property,
    otherProperty,
    room,
    subRoom,
    otherRoom,
    rack,
    switchInRack,
    panel,
    apInRoom,
    drop,
  };
}

let f: Fixture;

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  f = await buildFixture();
});

describe('reading the tree', () => {
  it('lists clients with what each holds, and returns a client with its properties and a one-entry path', async () => {
    const list = await api<{ clients: (Client & { summary: Record<string, number> })[] }>(
      '/api/clients',
    );
    const mine = list.clients.find((client) => client.id === f.client.id);
    expect(mine?.summary).toEqual({ properties: 2, residential: 0, rooms: 3, items: 3, drops: 1 });
    const detail = await api<ClientDetail>(`/api/clients/${f.client.id}`);
    expect(detail.properties.map((property) => property.name)).toEqual(['Clinic', 'Warehouse']);
    expect(detail.path).toEqual([
      { type: 'client', id: f.client.id, name: 'Acme Dental', identifier: 'CL01' },
    ]);
  });

  it('returns a property with its top-level rooms and path', async () => {
    const detail = await api<PropertyDetail>(`/api/properties/${f.property.id}`);
    expect(detail.rooms.map((room) => room.id)).toEqual([f.room.id]);
    expect(detail.path.map((entry) => entry.type)).toEqual(['client', 'property']);
  });

  it('records whether a property is a business or a home, businesses by default', async () => {
    const { property: home } = await api<{ property: Property }>(
      `/api/clients/${f.client.id}/properties`,
      {
        method: 'POST',
        json: {
          name: 'Owner residence',
          kind: 'residential',
          addressLine1: '',
          addressLine2: '',
          city: '',
          region: '',
          postalCode: '',
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(home.kind).toBe('residential');
    const homeDetail = await api<PropertyDetail>(`/api/properties/${home.id}`);
    expect(homeDetail.property.kind).toBe('residential');
    // The existing property never said, so it is a business; the client list counts homes.
    const officeDetail = await api<PropertyDetail>(`/api/properties/${f.property.id}`);
    expect(officeDetail.property.kind).toBe('business');
    const list = await api<{ clients: (Client & { summary: Record<string, number> })[] }>(
      '/api/clients',
    );
    const mine = list.clients.find((client) => client.id === f.client.id);
    expect(mine?.summary).toMatchObject({ properties: 3, residential: 1 });
    // A wrong kind is refused; a change is recorded in the history with its label.
    await api(
      `/api/properties/${home.id}`,
      { method: 'PATCH', json: { kind: 'castle' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    const { property: changed } = await api<{ property: Property }>(`/api/properties/${home.id}`, {
      method: 'PATCH',
      json: { kind: 'business' },
    });
    expect(changed.kind).toBe('business');
    const history = await api<{
      changes: { fields: { label: string; before: string; after: string }[] }[];
    }>(`/api/properties/${home.id}/history`);
    expect(history.changes[0]?.fields).toEqual([
      { label: 'Type', before: 'Residential', after: 'Business' },
    ]);
    const report = await call(`/api/properties/${home.id}/report`, { cookie });
    expect(await report.text()).toContain('Business');
    await api(`/api/properties/${home.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('creates an external location and remembers its type', async () => {
    const { room: pole } = await api<{ room: Room }>(
      `/api/properties/${f.property.id}/rooms`,
      {
        method: 'POST',
        json: { name: 'Utility pole', spaceType: 'external', floor: '' },
      },
      HTTP_STATUS.CREATED,
    );
    expect(pole.spaceType).toBe('external');
    const detail = await api<RoomDetail>(`/api/rooms/${pole.id}`);
    expect(detail.room.spaceType).toBe('external');
    // A room with no type given stays interior.
    const { room: plain } = await api<{ room: Room }>(
      `/api/properties/${f.property.id}/rooms`,
      { method: 'POST', json: { name: 'Back office', floor: '' } },
      HTTP_STATUS.CREATED,
    );
    expect(plain.spaceType).toBe('interior');
    // Leave the shared site as it was, so later counts still hold.
    await api(`/api/rooms/${pole.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(`/api/rooms/${plain.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('adds an item to inventory, lists it, and assigns it to a room', async () => {
    const { item } = await api<{ item: Item }>(
      `/api/properties/${f.property.id}/items`,
      {
        method: 'POST',
        json: { ...itemBase, type: 'access_point', name: 'Spare AP', details: {} },
      },
      HTTP_STATUS.CREATED,
    );
    expect(item.roomId).toBeNull();
    expect(item.rackId).toBeNull();
    const inventory = await api<{ items: Item[] }>(`/api/properties/${f.property.id}/inventory`);
    expect(inventory.items.map((entry) => entry.id)).toContain(item.id);
    // Assigning is the existing move; the item stays in the property's inventory.
    const moved = await api<{ item: Item }>(
      `/api/items/${item.id}/move`,
      { method: 'POST', json: { roomId: f.room.id } },
      HTTP_STATUS.OK,
    );
    expect(moved.item.roomId).toBe(f.room.id);
    const after = await api<{ items: Item[] }>(`/api/properties/${f.property.id}/inventory`);
    expect(after.items.find((entry) => entry.id === item.id)?.roomId).toBe(f.room.id);
    // Leave the shared site as it was.
    await api(`/api/items/${item.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('returns a sub-room with its contents and the full breadcrumb', async () => {
    const detail = await api<RoomDetail>(`/api/rooms/${f.subRoom.id}`);
    expect(detail.room.parentRoomId).toBe(f.room.id);
    expect(detail.items.map((item) => item.name)).toEqual(['AP Lobby']);
    expect(detail.drops.map((drop) => drop.label)).toEqual(['D-01']);
    expect(detail.path.map((entry) => entry.name)).toEqual([
      'Acme Dental',
      'Clinic',
      'Server closet',
      'Under the desk',
    ]);
  });

  it('returns a rack with its items in order and a path through the room', async () => {
    const detail = await api<RackDetail>(`/api/racks/${f.rack.id}`);
    expect(detail.items.map((item) => item.name)).toEqual(['Core switch', 'Panel A']);
    expect(detail.path.at(-1)).toEqual({
      type: 'rack',
      id: f.rack.id,
      name: 'Rack 1',
      identifier: 'RK01',
    });
  });

  it('returns an item with typed details and a drop with its origin name', async () => {
    const item = await api<ItemDetail>(`/api/items/${f.switchInRack.id}`);
    expect(item.item.details).toMatchObject({ portCount: 24, poe: true });
    expect(item.path.map((entry) => entry.type)).toEqual([
      'client',
      'property',
      'room',
      'rack',
      'item',
    ]);
    const drop = await api<DropDetail>(`/api/drops/${f.drop.id}`);
    expect(drop.fromNodeName).toBe('Panel A');
    expect(drop.drop.fromNode).toEqual({ type: 'item', id: f.panel.id, port: null });
  });

  it('assembles the whole client tree', async () => {
    const tree = await api<ClientTree>(`/api/clients/${f.client.id}/tree`);
    const clinic = tree.properties.find((entry) => entry.property.id === f.property.id);
    const closet = clinic?.rooms[0];
    expect(closet?.room.name).toBe('Server closet');
    expect(closet?.racks[0]?.items.map((item) => item.name)).toEqual(['Core switch', 'Panel A']);
    expect(closet?.rooms[0]?.room.name).toBe('Under the desk');
    expect(closet?.rooms[0]?.items[0]?.name).toBe('AP Lobby');
    expect(closet?.rooms[0]?.drops[0]?.label).toBe('D-01');
  });

  it('answers 404 for unknown ids everywhere', async () => {
    for (const path of [
      '/api/clients/nope',
      '/api/properties/nope',
      '/api/rooms/nope',
      '/api/racks/nope',
      '/api/items/nope',
      '/api/drops/nope',
      '/api/clients/nope/tree',
      '/api/rooms/nope/counts',
    ]) {
      const body = await api<{ error: string }>(path, {}, HTTP_STATUS.NOT_FOUND);
      expect(body.error).toBe(API_ERROR.NOT_FOUND);
    }
  });
});

describe('rules the schema cannot express', () => {
  it('refuses a rack-only part directly in a room', async () => {
    const body = await api<{ message: string }>(
      `/api/rooms/${f.room.id}/items`,
      { method: 'POST', json: { ...itemBase, type: 'shelf', name: 'Shelf' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(body.message).toContain('only be placed in a rack');
  });

  it('refuses details that do not belong to the type', async () => {
    const body = await api<{ message: string }>(
      `/api/rooms/${f.room.id}/items`,
      {
        method: 'POST',
        json: { ...itemBase, type: 'ups', name: 'UPS', details: { portCount: 8 } },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(body.message).toContain('Details do not match');
  });

  it('validates bodies and rejects non-JSON', async () => {
    const invalid = await api<{ error: string; issues: { path: string }[] }>(
      '/api/clients',
      { method: 'POST', json: { name: '' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(invalid.error).toBe(API_ERROR.VALIDATION);
    expect(invalid.issues.map((issue) => issue.path)).toEqual(expect.arrayContaining(['name']));
    const response = await call('/api/clients', {
      method: 'POST',
      cookie,
      headers: { 'Content-Type': 'application/json' },
      body: '{not json',
    });
    expect(response.status).toBe(HTTP_STATUS.BAD_REQUEST);
  });

  it('keeps cable-drop origins inside the property', async () => {
    const elsewhere = await api<{ message: string }>(
      `/api/rooms/${f.room.id}/drops`,
      {
        method: 'POST',
        json: { ...dropBase, label: 'X', fromNode: { type: 'room', id: f.otherRoom.id } },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(elsewhere.message).toContain('same property');
    const missing = await api<{ message: string }>(
      `/api/rooms/${f.room.id}/drops`,
      {
        method: 'POST',
        json: { ...dropBase, label: 'X', fromNode: { type: 'rack', id: crypto.randomUUID() } },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(missing.message).toContain('does not exist');
  });

  it('moves an item between room and rack within the property, never across', async () => {
    const toRack = await api<{ item: Item }>(`/api/items/${f.apInRoom.id}/move`, {
      method: 'POST',
      json: { rackId: f.rack.id },
    });
    expect(toRack.item.rackId).toBe(f.rack.id);
    expect(toRack.item.roomId).toBeNull();
    const back = await api<{ item: Item }>(`/api/items/${f.apInRoom.id}/move`, {
      method: 'POST',
      json: { roomId: f.subRoom.id },
    });
    expect(back.item.roomId).toBe(f.subRoom.id);
    const across = await api<{ message: string }>(
      `/api/items/${f.apInRoom.id}/move`,
      { method: 'POST', json: { roomId: f.otherRoom.id } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(across.message).toContain('same property');
    const panelToRoom = await api<{ message: string }>(
      `/api/items/${f.panel.id}/move`,
      { method: 'POST', json: { roomId: f.room.id } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(panelToRoom.message).toContain('only be placed in a rack');
  });

  it('reorders a rack only with a complete permutation', async () => {
    const reordered = await api<{ items: Item[] }>(`/api/racks/${f.rack.id}/order`, {
      method: 'PUT',
      json: { itemIds: [f.panel.id, f.switchInRack.id] },
    });
    expect(reordered.items.map((item) => item.name)).toEqual(['Panel A', 'Core switch']);
    await api(
      `/api/racks/${f.rack.id}/order`,
      { method: 'PUT', json: { itemIds: [f.panel.id] } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await api(
      `/api/racks/${f.rack.id}/order`,
      { method: 'PUT', json: { itemIds: [f.panel.id, f.panel.id] } },
      HTTP_STATUS.BAD_REQUEST,
    );
  });

  it('re-validates details against a changed type on patch', async () => {
    await api(
      `/api/items/${f.switchInRack.id}`,
      { method: 'PATCH', json: { type: 'ups' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    const patched = await api<{ item: Item }>(`/api/items/${f.switchInRack.id}`, {
      method: 'PATCH',
      json: { name: 'Core switch 2', extras: [{ key: 'Warranty', value: '2028' }] },
    });
    expect(patched.item.name).toBe('Core switch 2');
    expect(patched.item.details).toMatchObject({ portCount: 24 });
    expect(patched.item.extras).toEqual([{ key: 'Warranty', value: '2028' }]);
  });

  it('patches only the fields sent', async () => {
    const { property } = await api<{ property: Property }>(`/api/properties/${f.property.id}`, {
      method: 'PATCH',
      json: { city: 'Eugene' },
    });
    expect(property.name).toBe('Clinic');
    expect(property.addressLine1).toBe('1 Main St');
    expect(property.city).toBe('Eugene');
    expect(property.updatedAt >= property.createdAt).toBe(true);
  });
});

describe('cascade counts and deletion', () => {
  it('counts what a delete would remove at every level', async () => {
    expect(await api<CascadeCounts>(`/api/clients/${f.client.id}/counts`)).toEqual({
      properties: 2,
      rooms: 3,
      racks: 1,
      items: 3,
      drops: 1,
      photos: 0,
      checklists: 0,
    });
    expect(await api<CascadeCounts>(`/api/properties/${f.property.id}/counts`)).toMatchObject({
      rooms: 2,
      racks: 1,
      items: 3,
      drops: 1,
    });
    expect(await api<CascadeCounts>(`/api/rooms/${f.room.id}/counts`)).toMatchObject({
      rooms: 1,
      racks: 1,
      items: 3,
      drops: 1,
    });
    expect(await api<CascadeCounts>(`/api/racks/${f.rack.id}/counts`)).toMatchObject({ items: 2 });
    expect(await api<CascadeCounts>(`/api/items/${f.panel.id}/counts`)).toMatchObject({
      photos: 0,
    });
  });

  it('deletes a sub-room and everything under it', async () => {
    await expect(
      api(`/api/rooms/${f.subRoom.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT),
    ).resolves.toBeUndefined();
    await api(`/api/items/${f.apInRoom.id}`, {}, HTTP_STATUS.NOT_FOUND);
    await api(`/api/drops/${f.drop.id}`, {}, HTTP_STATUS.NOT_FOUND);
    await api(`/api/rooms/${f.subRoom.id}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
  });

  it('deletes a client and its whole subtree', async () => {
    await expect(
      api(`/api/clients/${f.client.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT),
    ).resolves.toBeUndefined();
    await api(`/api/properties/${f.property.id}`, {}, HTTP_STATUS.NOT_FOUND);
    await api(`/api/racks/${f.rack.id}`, {}, HTTP_STATUS.NOT_FOUND);
    await api(`/api/items/${f.switchInRack.id}`, {}, HTTP_STATUS.NOT_FOUND);
  });
});
