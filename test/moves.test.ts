// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import {
  BLANK_LINK_DETAILS,
  type ConnectionInput,
  type Connection,
} from '../shared/schemas/connection.ts';
import { addAccount, type ApiClient, apiClient, login, signInAs } from './helpers.ts';
import { addItem, addRoom, createSite, type Site } from './site.ts';
import type { CableDrop } from '../shared/schemas/cable-drop.ts';
import type { Client } from '../shared/schemas/client.ts';
import type { Contact } from '../shared/schemas/contact.ts';
import type { Change } from '../shared/schemas/history.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { MoveSummary } from '../shared/schemas/move.ts';
import type { PowerFeed } from '../shared/schemas/power.ts';
import type { Property } from '../shared/schemas/property.ts';
import type { RoomDetail } from '../shared/schemas/responses.ts';
import type { Room } from '../shared/schemas/room.ts';
import type { Vlan } from '../shared/schemas/vlan.ts';
import type { Wlan } from '../shared/schemas/wlan.ts';

// Moving a room to another property and a property to another client against
// the real Worker: the preview says what the move does, the move does exactly
// that — links cut, the short ID and cable ID clashes resolved, the VLAN
// copied, the run end and the feed across the boundary forgotten, the tag
// re-pointed — and one history row sits under the new path and the old.

const USER_PASSWORD = 'moving phrase one 1';
const CAMERAS = 20;
const ADDRESS = { addressLine1: '', addressLine2: '', city: '', region: '', postalCode: '' };
/** A VLAN with nothing beyond its tag and name. */
const BLANK_VLAN = {
  subnet: '',
  gateway: '',
  purpose: '',
  notes: '',
  subnet6: '',
  gateway6: '',
  dhcpStart: '',
  dhcpEnd: '',
};

let cookie = '';
let api: ApiClient;
let alpha: Site;
let closet: Room;
let hall: Room;
let apCloset: Item;
let apHall: Item;
let beta: Client;
let clinic: Property;
let front: Room;
let mesh: Connection;

function link(input: Partial<ConnectionInput>): ConnectionInput {
  return {
    a: { itemId: alpha.item, port: 1 },
    b: { itemId: apCloset.id, port: null },
    medium: 'cable',
    fiberMode: null,
    termination: 'rj45',
    dropId: null,
    ...BLANK_LINK_DETAILS,
    notes: '',
    ...input,
  };
}

async function addDrop(roomId: string, label: string, cableId: string, fromNode: unknown) {
  const { drop } = await api<{ drop: CableDrop }>(
    `/api/rooms/${roomId}/drops`,
    {
      method: 'POST',
      json: {
        label,
        cableId,
        lengthValue: 10,
        lengthUnit: 'ft',
        cableType: 'cat6',
        terminationType: 'rj45_keystone',
        fromLocationText: '',
        fromNode,
      },
    },
    HTTP_STATUS.CREATED,
  );
  return drop;
}

async function preview(path: string, expected: number = HTTP_STATUS.OK) {
  return await api<{ summary: MoveSummary; message?: string }>(path, {}, expected);
}

async function historyOf(kind: 'rooms' | 'properties', id: string): Promise<Change[]> {
  const { changes } = await api<{ changes: Change[] }>(`/api/${kind}/${id}/history`);
  return changes;
}

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  alpha = await createSite(api, {
    client: 'Alpha',
    property: 'Studio',
    room: 'Closet',
    item: 'Core',
  });
  ({ room: closet } = await api<RoomDetail>(`/api/rooms/${alpha.room}`));
  // The switch names VLAN 20 on a port; the property defines it.
  await api(`/api/items/${alpha.item}`, {
    method: 'PATCH',
    json: {
      details: {
        portCount: 8,
        ports: [{ number: 1, label: '', vlan: String(CAMERAS), connectedTo: '', poe: false }],
      },
    },
  });
  await api(
    `/api/properties/${alpha.property}/vlans`,
    {
      method: 'POST',
      json: { tag: CAMERAS, name: 'Cameras', ...BLANK_VLAN },
    },
    HTTP_STATUS.CREATED,
  );
  apCloset = await addItem(api, `/api/rooms/${alpha.room}`, 'access_point', 'AP closet');
  // The AP broadcasts a wireless network of Alpha's.
  const { wlan: office } = await api<{ wlan: Wlan }>(
    `/api/clients/${alpha.client}/wlans`,
    {
      method: 'POST',
      json: { ssid: 'Office', band: '', security: '', vlanId: null, hidden: false, notes: '' },
    },
    HTTP_STATUS.CREATED,
  );
  await api(`/api/items/${apCloset.id}`, {
    method: 'PATCH',
    json: { details: { ssids: [office.id] } },
  });
  hall = await addRoom(api, alpha.property, 'Hall');
  apHall = await addItem(api, `/api/rooms/${hall.id}`, 'access_point', 'AP hall');
  // A cable link inside the closet, and a mesh link out to the hall.
  await api(
    `/api/clients/${alpha.client}/connections`,
    { method: 'POST', json: link({}) },
    HTTP_STATUS.CREATED,
  );
  ({ connection: mesh } = await api<{ connection: Connection }>(
    `/api/clients/${alpha.client}/connections`,
    {
      method: 'POST',
      json: link({
        a: { itemId: apCloset.id, port: null },
        b: { itemId: apHall.id, port: null },
        medium: 'mesh',
        termination: null,
      }),
    },
    HTTP_STATUS.CREATED,
  ));
  // A run in the closet that comes from the hall's AP, and a feed from the hall's UPS.
  await addDrop(alpha.room, 'Run 1', 'CBL-0001', { type: 'item', id: apHall.id, port: null });
  const { rack: hallRack } = await api<{ rack: { id: string } }>(
    `/api/rooms/${hall.id}/racks`,
    { method: 'POST', json: { name: 'Hall rack', depth: '', mountType: '' } },
    HTTP_STATUS.CREATED,
  );
  const ups = await addItem(api, `/api/racks/${hallRack.id}`, 'ups', 'UPS', { outlets: 4 });
  await api(
    `/api/clients/${alpha.client}/power`,
    { method: 'POST', json: { sourceItemId: ups.id, outlet: 1, fedItemId: alpha.item } },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/annotations/room/${alpha.room}/tags`,
    { method: 'POST', json: { name: 'Urgent', color: 'red' } },
    HTTP_STATUS.CREATED,
  );
  // The other client, with a property whose first room and first run clash on their IDs.
  ({ client: beta } = await api<{ client: Client }>(
    '/api/clients',
    { method: 'POST', json: { name: 'Beta' } },
    HTTP_STATUS.CREATED,
  ));
  ({ property: clinic } = await api<{ property: Property }>(
    `/api/clients/${beta.id}/properties`,
    { method: 'POST', json: { name: 'Clinic', ...ADDRESS } },
    HTTP_STATUS.CREATED,
  ));
  front = await addRoom(api, clinic.id, 'Front');
  await addDrop(front.id, 'Clinic run', 'CBL-0001', null);
});

describe('moving a room to another property', () => {
  it('previews the links cut, the ID and cable ID clashes, the VLAN the destination lacks, and what the boundary clears', async () => {
    const { summary } = await preview(`/api/rooms/${alpha.room}/move?propertyId=${clinic.id}`);
    expect(summary.destination).toBe('Clinic (Beta)');
    expect(summary.crossClient).toBe(true);
    expect(front.identifier).toBe(closet.identifier);
    expect(summary.identifier).toMatchObject({ current: closet.identifier, taken: true });
    expect(summary.identifier.suggested).not.toBe(closet.identifier);
    expect(summary.cableIds).toHaveLength(1);
    expect(summary.cableIds[0]).toMatchObject({ label: 'Run 1', from: 'CBL-0001' });
    expect(summary.cableIds[0]?.to).not.toBe('CBL-0001');
    expect(summary.cutLinks.map((entry) => entry.id)).toEqual([mesh.id]);
    expect(summary.cutLinks[0]?.description).toContain('AP hall');
    expect(summary.vlans).toEqual([{ tag: CAMERAS, name: 'Cameras' }]);
    expect(summary.wlans).toEqual([{ ssid: 'Office', copied: true }]);
    expect(summary.circuits).toEqual([]);
    expect(summary.cleared).toMatchObject({ runEnds: 1, feeds: 1, portParents: 0 });
    // Nowhere to move: its own property, a property that is not there, or none named.
    await preview(
      `/api/rooms/${alpha.room}/move?propertyId=${alpha.property}`,
      HTTP_STATUS.BAD_REQUEST,
    );
    await preview(
      `/api/rooms/${alpha.room}/move?propertyId=${crypto.randomUUID()}`,
      HTTP_STATUS.NOT_FOUND,
    );
    await preview(`/api/rooms/${alpha.room}/move`, HTTP_STATUS.BAD_REQUEST);
  });

  it('refuses the move while the short ID is taken and no other is chosen', async () => {
    const { message } = await api<{ message: string }>(
      `/api/rooms/${alpha.room}/move`,
      { method: 'POST', json: { propertyId: clinic.id } },
      HTTP_STATUS.CONFLICT,
    );
    expect(message).toContain('is already used in Clinic (Beta)');
    const still = await api<RoomDetail>(`/api/rooms/${alpha.room}`);
    expect(still.room.propertyId).toBe(alpha.property);
  });

  it('moves the room with everything in it, does what the preview said, and files one history row under both paths', async () => {
    const { room, summary } = await api<{ room: Room; summary: MoveSummary }>(
      `/api/rooms/${alpha.room}/move`,
      {
        method: 'POST',
        json: { propertyId: clinic.id, identifier: 'RM09', vlans: { [String(CAMERAS)]: 'copy' } },
      },
    );
    expect(room).toMatchObject({ propertyId: clinic.id, parentRoomId: null, identifier: 'RM09' });
    expect(summary.cutLinks).toHaveLength(1);
    // The VLAN is copied; the cable link traveled to Beta, the mesh link is gone.
    const { vlans } = await api<{ vlans: Vlan[] }>(`/api/properties/${clinic.id}/vlans`);
    expect(vlans.map((vlan) => [vlan.tag, vlan.name])).toEqual([[CAMERAS, 'Cameras']]);
    const alphaLinks = await api<{ connections: Connection[] }>(
      `/api/clients/${alpha.client}/connections`,
    );
    const betaLinks = await api<{ connections: Connection[] }>(
      `/api/clients/${beta.id}/connections`,
    );
    expect(alphaLinks.connections).toEqual([]);
    expect(betaLinks.connections.map((entry) => entry.medium)).toEqual(['cable']);
    // The run was renumbered and its far end, left behind, forgotten; the feed is gone.
    const detail = await api<RoomDetail>(`/api/rooms/${alpha.room}`);
    expect(detail.path.map((entry) => entry.name)).toEqual(['Beta', 'Clinic', 'Closet']);
    expect(detail.drops.map((drop) => [drop.cableId, drop.fromNode])).toEqual([
      [summary.cableIds[0]?.to, null],
    ]);
    const { feeds } = await api<{ feeds: PowerFeed[] }>(`/api/clients/${alpha.client}/power`);
    expect(feeds).toEqual([]);
    // The tag came along as Beta's own, and so did the wireless network the AP broadcasts.
    const tags = await api<unknown>(`/api/annotations/room/${alpha.room}/tags`);
    expect(JSON.stringify(tags)).toContain('Urgent');
    const { wlans: betaWlans } = await api<{ wlans: Wlan[] }>(`/api/clients/${beta.id}/wlans`);
    expect(betaWlans.map((wlan) => [wlan.ssid, wlan.clientId])).toEqual([['Office', beta.id]]);
    const { item: ap } = await api<{ item: Item }>(`/api/items/${apCloset.id}`);
    expect(ap.details['ssids']).toEqual([betaWlans[0]?.id]);
    // One row, under the room's new path and under the property it left.
    const [latest] = await historyOf('rooms', alpha.room);
    expect(latest).toMatchObject({ action: 'moved' });
    expect(latest?.summary).toContain('From Studio to Clinic (Beta)');
    expect(latest?.summary).toContain('1 link removed');
    expect(latest?.summary).toContain('1 cable ID renumbered (CBL-0001 → ');
    expect(latest?.summary).toContain('1 run end forgotten');
    expect(latest?.summary).toContain('1 power feed removed');
    expect(latest?.summary).toContain('1 wireless network copied (Office)');
    expect(latest?.summary).toContain('short ID now RM09');
    const old = await historyOf('properties', alpha.property);
    expect(old.some((change) => change.summary === latest?.summary)).toBe(true);
  });

  it('shows a scoped account no destination outside its client', async () => {
    const user = await addAccount(api, 'mover-scoped', USER_PASSWORD);
    await api(`/api/users/${user.id}`, { method: 'PATCH', json: { clientScope: beta.id } });
    const scoped = apiClient(await signInAs(user.username, USER_PASSWORD));
    // The closet is Beta's now; Studio is Alpha's, so to this account it is not there.
    await scoped(
      `/api/rooms/${alpha.room}/move?propertyId=${alpha.property}`,
      {},
      HTTP_STATUS.NOT_FOUND,
    );
    await scoped(
      `/api/rooms/${alpha.room}/move`,
      { method: 'POST', json: { propertyId: alpha.property } },
      HTTP_STATUS.NOT_FOUND,
    );
    const detail = await scoped<RoomDetail>(`/api/rooms/${alpha.room}`);
    expect(detail.room.propertyId).toBe(clinic.id);
  });
});

describe('moving a property to another client', () => {
  it('previews the ID clash and moves the property with its links, numbering it afresh when the ID is left blank', async () => {
    const { summary } = await preview(`/api/properties/${clinic.id}/move?clientId=${alpha.client}`);
    // Alpha still has its own "Office", so the AP's network is matched, not copied.
    expect(summary).toMatchObject({
      destination: 'Alpha',
      crossClient: true,
      cutLinks: [],
      vlans: [],
      cableIds: [],
      wlans: [{ ssid: 'Office', copied: false }],
    });
    expect(summary.identifier.taken).toBe(true);
    await preview(`/api/properties/${clinic.id}/move?clientId=${beta.id}`, HTTP_STATUS.BAD_REQUEST);
    const { property } = await api<{ property: Property }>(`/api/properties/${clinic.id}/move`, {
      method: 'POST',
      json: { clientId: alpha.client, identifier: '' },
    });
    expect(property.clientId).toBe(alpha.client);
    expect(property.identifier).not.toBe('');
    expect(property.identifier).not.toBe(clinic.identifier);
    const { connections } = await api<{ connections: Connection[] }>(
      `/api/clients/${alpha.client}/connections`,
    );
    expect(connections.map((entry) => entry.medium)).toEqual(['cable']);
    const [latest] = await historyOf('properties', clinic.id);
    expect(latest).toMatchObject({ action: 'moved' });
    expect(latest?.summary).toContain('From Beta to Alpha');
    expect(latest?.summary).toContain(`short ID now ${property.identifier}`);
  });
});

describe('a VLAN of the client a property leaves', () => {
  it.each([
    { choice: 'copy', copied: [[CAMERAS, 'Cameras']], port: String(CAMERAS) },
    { choice: 'keep', copied: [], port: String(CAMERAS) },
    { choice: 'clear', copied: [], port: '' },
  ])('is dealt with as chosen: $choice', async ({ choice, copied, port }) => {
    const from = await createSite(api, { client: `Leaving ${choice}`, property: 'Annex' });
    const { client: to } = await api<{ client: Client }>(
      '/api/clients',
      { method: 'POST', json: { name: `Joining ${choice}` } },
      HTTP_STATUS.CREATED,
    );
    // The VLAN is the client's own, shared by its properties, so it stays behind.
    await api(
      `/api/clients/${from.client}/vlans`,
      { method: 'POST', json: { tag: CAMERAS, name: 'Cameras', ...BLANK_VLAN } },
      HTTP_STATUS.CREATED,
    );
    await api(`/api/items/${from.item}`, {
      method: 'PATCH',
      json: {
        details: {
          portCount: 8,
          ports: [{ number: 1, label: '', vlan: String(CAMERAS), connectedTo: '', poe: false }],
        },
      },
    });
    const path = `/api/properties/${from.property}/move`;
    const { summary } = await preview(`${path}?clientId=${to.id}`);
    expect(summary.vlans).toEqual([{ tag: CAMERAS, name: 'Cameras' }]);
    await api(path, {
      method: 'POST',
      json: { clientId: to.id, identifier: '', vlans: { [String(CAMERAS)]: choice } },
    });
    const { vlans } = await api<{ vlans: Vlan[] }>(`/api/clients/${to.id}/vlans`);
    expect(vlans.map((vlan) => [vlan.tag, vlan.name])).toEqual(copied);
    const { item } = await api<{ item: Item }>(`/api/items/${from.item}`);
    expect(item.details['ports']).toMatchObject([{ number: 1, vlan: port }]);
  });
});

describe('the vendor contact across a move', () => {
  it('clears the vendor contact of a device moved to another client', async () => {
    // A site of its own, so the move above is not disturbed: one client with
    // a vendor contact, a device that names it, and another client to move to.
    const from = await createSite(api, { client: 'Vendor Co', property: 'Vendor Site' });
    const { client: to } = await api<{ client: Client }>(
      '/api/clients',
      { method: 'POST', json: { name: 'Vendor Co Two' } },
      HTTP_STATUS.CREATED,
    );
    const { contact } = await api<{ contact: Contact }>(
      `/api/clients/${from.client}/contacts`,
      {
        method: 'POST',
        json: { name: 'Ingram Micro', role: 'Vendor', phone: '', email: '', preferred: false },
      },
      HTTP_STATUS.CREATED,
    );
    await api<{ item: Item }>(`/api/items/${from.item}`, {
      method: 'PATCH',
      json: { supplier: 'Ingram', supplierContactId: contact.id },
    });

    // The preview counts it before the move happens.
    const { summary } = await preview(`/api/properties/${from.property}/move?clientId=${to.id}`);
    expect(summary.cleared.supplierContacts).toBe(1);

    await api<{ property: Property }>(`/api/properties/${from.property}/move`, {
      method: 'POST',
      json: { clientId: to.id, identifier: '' },
    });
    // The contact stayed with its client, so the reference is cleared; the
    // supplier the device wrote down is its own and travels with it.
    const { item } = await api<{ item: Item }>(`/api/items/${from.item}`);
    expect(item).toMatchObject({ supplierContactId: null, supplier: 'Ingram' });
  });
});
