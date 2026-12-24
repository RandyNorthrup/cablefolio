// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { HTTP_STATUS } from '../shared/constants.ts';
import { BLANK_LINK_DETAILS, type Connection } from '../shared/schemas/connection.ts';
import { call, sessionTokenFrom } from './helpers.ts';
import type { Change } from '../shared/schemas/history.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { Property } from '../shared/schemas/property.ts';
import type { Room } from '../shared/schemas/room.ts';
import type { User } from '../shared/schemas/user.ts';
import type { ApiClient } from './helpers.ts';

// A small site built through the real API, for tests that need something
// to attach photos to or to report on: one client, property, room, rack,
// and one item in the rack.

export interface Site {
  readonly client: string;
  readonly property: string;
  readonly room: string;
  readonly rack: string;
  readonly item: string;
}

export interface SiteNames {
  readonly client?: string;
  readonly property?: string;
  readonly room?: string;
  readonly rack?: string;
  readonly item?: string;
}

export async function createSite(api: ApiClient, names: SiteNames = {}): Promise<Site> {
  const { client } = await api<{ client: { id: string } }>(
    '/api/clients',
    { method: 'POST', json: { name: names.client ?? 'Photo Co' } },
    HTTP_STATUS.CREATED,
  );
  const property = await addProperty(api, client.id, names.property ?? 'Studio');
  const room = await addRoom(api, property.id, names.room ?? 'Closet');
  const { rack } = await api<{ rack: { id: string } }>(
    `/api/rooms/${room.id}/racks`,
    { method: 'POST', json: { name: names.rack ?? 'Rack A', depth: '', mountType: '' } },
    HTTP_STATUS.CREATED,
  );
  const { item } = await api<{ item: { id: string } }>(
    `/api/racks/${rack.id}/items`,
    {
      method: 'POST',
      json: {
        type: 'switch',
        name: names.item ?? 'Core switch',
        make: '',
        model: '',
        serial: '',
        ipAddress: '',
        macAddress: '',
        firmware: '',
        locationNote: '',
        details: {},
        extras: [],
      },
    },
    HTTP_STATUS.CREATED,
  );
  return { client: client.id, property: property.id, room: room.id, rack: rack.id, item: item.id };
}

/** Add a property with no address to a client through the API. */
export async function addProperty(
  api: ApiClient,
  clientId: string,
  name: string,
): Promise<Property> {
  const { property } = await api<{ property: Property }>(
    `/api/clients/${clientId}/properties`,
    {
      method: 'POST',
      json: { name, addressLine1: '', addressLine2: '', city: '', region: '', postalCode: '' },
    },
    HTTP_STATUS.CREATED,
  );
  return property;
}

/** Add a room to a property through the API. */
export async function addRoom(api: ApiClient, propertyId: string, name: string): Promise<Room> {
  const { room } = await api<{ room: Room }>(
    `/api/properties/${propertyId}/rooms`,
    { method: 'POST', json: { name, floor: '' } },
    HTTP_STATUS.CREATED,
  );
  return room;
}

/** Add a plain user account through the API and sign it in; the session token. */
export async function createUserSession(
  api: ApiClient,
  username: string,
  password: string,
): Promise<string> {
  const { user } = await api<{ user: User }>(
    '/api/users',
    {
      method: 'POST',
      json: { username, email: '', role: 'user', password, mustChangePassword: false },
    },
    HTTP_STATUS.CREATED,
  );
  return sessionTokenFrom(
    await call('/api/auth/login', {
      method: 'POST',
      json: { username: user.username, password },
    }),
  );
}

/** Multipart body of a photo upload; null parts are left out on purpose. */
export function photoForm(
  file: Uint8Array | null,
  thumb: Uint8Array | null,
  caption?: string,
  declaredType = 'image/jpeg',
  /** The upload's other text parts: takenAt, tags, annotated. */
  extra: Readonly<Record<string, string>> = {},
): FormData {
  const data = new FormData();
  if (file !== null) {
    data.set('file', new File([file], 'photo.bin', { type: declaredType }));
  }
  if (thumb !== null) {
    data.set('thumb', new File([thumb], 'thumb.bin', { type: declaredType }));
  }
  if (caption !== undefined) {
    data.set('caption', caption);
  }
  for (const [field, value] of Object.entries(extra)) {
    data.set(field, value);
  }
  return data;
}

/** Multipart body of a file upload: the file as the browser would name it, its kind, and a title. */
export function attachmentForm(
  bytes: Uint8Array | null,
  filename: string,
  kind?: string,
  title?: string,
  declaredType = 'application/octet-stream',
  /** A memo's run time in whole seconds; left off for anything else. */
  duration?: string,
): FormData {
  const data = new FormData();
  if (bytes !== null) {
    data.set('file', new File([bytes], filename, { type: declaredType }));
  }
  if (kind !== undefined) {
    data.set('kind', kind);
  }
  if (title !== undefined) {
    data.set('title', title);
  }
  if (duration !== undefined) {
    data.set('duration', duration);
  }
  return data;
}

/** A device with nothing filled in beyond its type and name. */
export const DEVICE = {
  make: '',
  model: '',
  serial: '',
  ipAddress: '',
  macAddress: '',
  firmware: '',
  locationNote: '',
  extras: [],
};

/** Add a device to a room, a rack, or the property's unplaced list through the API. */
export async function addItem(
  api: ApiClient,
  container: `/api/racks/${string}` | `/api/rooms/${string}` | `/api/properties/${string}`,
  type: string,
  name: string,
  details: Record<string, unknown> = {},
): Promise<Item> {
  const { item } = await api<{ item: Item }>(
    `${container}/items`,
    { method: 'POST', json: { ...DEVICE, type, name, details } },
    HTTP_STATUS.CREATED,
  );
  return item;
}

/** The message a device edit is refused with (400), for the rule tests. */
export async function patchRefusal(api: ApiClient, itemId: string, json: unknown): Promise<string> {
  const { message } = await api<{ message: string }>(
    `/api/items/${itemId}`,
    { method: 'PATCH', json },
    HTTP_STATUS.BAD_REQUEST,
  );
  return message;
}

/** "action: summary" for every change under a node, newest first. */
export async function nodeHistory(
  api: ApiClient,
  kind: 'clients' | 'properties' | 'rooms' | 'racks' | 'items' | 'drops',
  id: string,
): Promise<string[]> {
  const { changes } = await api<{ changes: Change[] }>(`/api/${kind}/${id}/history`);
  return changes.map((change) => `${change.action}: ${change.summary}`);
}

/** "action: summary" for every change under an item, newest first. */
export async function itemHistory(api: ApiClient, itemId: string): Promise<string[]> {
  return await nodeHistory(api, 'items', itemId);
}

/** Link one device's port to another's with a plain RJ45 patch cord, over no run. */
export async function linkPorts(
  api: ApiClient,
  clientId: string,
  a: { readonly itemId: string; readonly port: number },
  b: { readonly itemId: string; readonly port: number },
): Promise<Connection> {
  const { connection } = await api<{ connection: Connection }>(
    `/api/clients/${clientId}/connections`,
    {
      method: 'POST',
      json: {
        a,
        b,
        medium: 'cable',
        fiberMode: null,
        termination: 'rj45',
        dropId: null,
        ...BLANK_LINK_DETAILS,
        notes: '',
      },
    },
    HTTP_STATUS.CREATED,
  );
  return connection;
}

/** Every link of a client. */
export async function listLinks(api: ApiClient, clientId: string): Promise<Connection[]> {
  const { connections } = await api<{ connections: Connection[] }>(
    `/api/clients/${clientId}/connections`,
  );
  return connections;
}

export interface PanelSite {
  readonly site: Site;
  /** A 12-port patch panel in the rack. */
  readonly panel: Item;
  /** A second room of the property. */
  readonly office: Room;
  /** An access point in that second room. */
  readonly ap: Item;
}

/** A site with a patch panel in its rack and an access point in a second room. */
export async function createPanelSite(api: ApiClient, names: SiteNames): Promise<PanelSite> {
  const site = await createSite(api, names);
  const panel = await addItem(api, `/api/racks/${site.rack}`, 'patch_panel', 'Panel A', {
    portCount: 12,
  });
  const office = await addRoom(api, site.property, 'Office');
  const ap = await addItem(api, `/api/rooms/${office.id}`, 'access_point', 'AP', {});
  return { site, panel, office, ap };
}
