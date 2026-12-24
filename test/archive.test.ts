// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../shared/constants.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { addItem, addRoom, createSite, nodeHistory, type Site } from './site.ts';
import type { DanteRoute } from '../shared/dante.ts';
import type { Attention } from '../shared/schemas/attention.ts';
import type { Client } from '../shared/schemas/client.ts';
import type { NodeFlags } from '../shared/schemas/note.ts';
import type { Overview } from '../shared/schemas/overview.ts';
import type { Property } from '../shared/schemas/property.ts';
import type { ResourcePage } from '../shared/schemas/resources.ts';
import type { ClientList } from '../shared/schemas/responses.ts';
import type { SearchResponse } from '../shared/schemas/search.ts';

// Archiving a client or a property against the real Worker: a manager archives
// and unarchives with a history row each; everything under an archived record
// refuses writes with a 409 that names the way back, by its path, by a record's
// own id, or through a body that reaches into it; the dashboard, its attention
// lists, and the Resources tables leave it out unless asked; search, the
// export, and the reads still have it.

let owner: ApiClient;
let member: ApiClient;
let site: Site;
/** A second property of the same client, which stays live throughout. */
let live: Site;
/** A Dante audio route of the site's property. */
let danteRoute: string;

const DANTE_ROUTE = { txDevice: 'MIC-1', txChannel: 'Ch 1', rxDevice: 'DSP-1', rxChannel: 'In 1' };

interface Refusal {
  readonly error: string;
  readonly message: string;
}

async function archive(path: string, action: 'archive' | 'unarchive'): Promise<void> {
  await owner(`${path}/${action}`, { method: 'POST' });
}

beforeAll(async () => {
  owner = apiClient(await login());
  await addAccount(owner, 'archivist', 'archive-phrase-one-1');
  member = apiClient(await signInAs('archivist', 'archive-phrase-one-1'));
  site = await createSite(owner, {
    client: 'Archive Co',
    property: 'Old depot',
    room: 'Cage',
    item: 'Old switch',
  });
  const { route } = await owner<{ route: DanteRoute }>(
    `/api/properties/${site.property}/dante-routes`,
    { method: 'POST', json: DANTE_ROUTE },
    HTTP_STATUS.CREATED,
  );
  danteRoute = route.id;
  // A second, live site under its own client, for the link that reaches across.
  live = await createSite(owner, {
    client: 'Live Co',
    property: 'New depot',
    room: 'Closet',
    item: 'New switch',
  });
});

describe('archive', () => {
  it('lets only a manager archive, and records it once on the node', async () => {
    const refused = await member<Refusal>(
      `/api/properties/${site.property}/archive`,
      { method: 'POST' },
      HTTP_STATUS.FORBIDDEN,
    );
    expect(refused.error).toBe(API_ERROR.FORBIDDEN);
    const { property } = await owner<{ property: Property }>(
      `/api/properties/${site.property}/archive`,
      { method: 'POST' },
    );
    expect(property.archivedAt).not.toBeNull();
    expect(property.archivedBy).not.toBe('');
    // Asking again changes nothing and records nothing.
    await archive(`/api/properties/${site.property}`, 'archive');
    const history = await nodeHistory(owner, 'properties', site.property);
    expect(history.filter((line) => line.startsWith('archived:'))).toHaveLength(1);
  });

  it('refuses every write under an archived property, naming the way back', async () => {
    const attempts: [string, string, unknown][] = [
      ['PATCH', `/api/rooms/${site.room}`, { name: 'Renamed' }],
      ['POST', `/api/items/${site.item}/notes`, { body: 'A note' }],
      ['DELETE', `/api/racks/${site.rack}`, undefined],
      ['POST', `/api/rooms/${site.room}/racks`, { name: 'Rack B', depth: '', mountType: '' }],
      ['PATCH', `/api/properties/${site.property}`, { name: 'Renamed depot' }],
      ['POST', `/api/properties/${site.property}/dante-routes`, DANTE_ROUTE],
      [
        'POST',
        `/api/properties/${site.property}/dante-routes/import`,
        { replace: true, routes: [DANTE_ROUTE] },
      ],
      ['PATCH', `/api/dante-routes/${danteRoute}`, { notes: 'Changed' }],
      ['DELETE', `/api/dante-routes/${danteRoute}`, undefined],
    ];
    for (const [method, path, json] of attempts) {
      const refusal = await owner<Refusal>(
        path,
        { method, ...(json === undefined ? {} : { json }) },
        HTTP_STATUS.CONFLICT,
      );
      expect(refusal.error).toBe(API_ERROR.ARCHIVED);
      expect(refusal.message).toBe(
        'The property “Old depot” is archived and read-only. Unarchive the property to change anything in it.',
      );
    }
    // Reading is untouched.
    const { room } = await owner<{ room: { name: string } }>(`/api/rooms/${site.room}`);
    expect(room.name).toBe('Cage');
  });

  it('refuses a write that reaches into an archived property through its body', async () => {
    const { client } = await owner<{ client: Client }>(`/api/clients/${site.client}`);
    // A device of a second, live property of the same client.
    const { property: second } = await owner<{ property: Property }>(
      `/api/clients/${client.id}/properties`,
      {
        method: 'POST',
        json: {
          name: 'Annex',
          addressLine1: '',
          addressLine2: '',
          city: '',
          region: '',
          postalCode: '',
        },
      },
      HTTP_STATUS.CREATED,
    );
    const annexRoom = await addRoom(owner, second.id, 'Annex room');
    const ap = await addItem(owner, `/api/rooms/${annexRoom.id}`, 'access_point', 'Annex AP', {});
    const refusal = await owner<Refusal>(
      `/api/clients/${site.client}/connections`,
      {
        method: 'POST',
        json: {
          a: { itemId: ap.id, port: null },
          b: { itemId: site.item, port: null },
          medium: 'vpn',
          fiberMode: null,
          termination: null,
          dropId: null,
          notes: '',
        },
      },
      HTTP_STATUS.CONFLICT,
    );
    expect(refusal.error).toBe(API_ERROR.ARCHIVED);
  });

  it('leaves the archived property out of attention, overview, and Resources unless asked', async () => {
    const devices = await owner<ResourcePage>('/api/resources/devices');
    expect(devices.rows.map((row) => row.id)).not.toContain(site.item);
    expect(devices.rows.map((row) => row.id)).toContain(live.item);
    const withArchived = await owner<ResourcePage>('/api/resources/devices?archived=1');
    expect(withArchived.rows.map((row) => row.id)).toContain(site.item);
    const properties = await owner<ResourcePage>('/api/resources/properties');
    expect(properties.rows.map((row) => row.id)).not.toContain(site.property);

    const hidden = await owner<Attention>('/api/attention');
    const shown = await owner<Attention>('/api/attention?archived=1');
    // The site's switch has no IP address: a gap, but only when archived records count.
    expect(hidden.devicesWithoutIp.rows.map((row) => row.id)).not.toContain(site.item);
    expect(shown.devicesWithoutIp.rows.map((row) => row.id)).toContain(site.item);
    const overview = await owner<Overview>('/api/overview');
    const overviewAll = await owner<Overview>('/api/overview?archived=1');
    expect(overviewAll.items - overview.items).toBeGreaterThan(0);
  });

  it('keeps it in search, marked, and in the client list and export as it was', async () => {
    const { results } = await owner<SearchResponse>('/api/search?q=Old%20switch');
    const hit = results.find((result) => result.id === site.item);
    expect(hit?.archived).toBe(true);
    const fresh = await owner<SearchResponse>('/api/search?q=New%20switch');
    expect(fresh.results.find((result) => result.id === live.item)?.archived).toBe(false);
    const { clients } = await owner<ClientList>('/api/clients');
    expect(clients.map((entry) => entry.id)).toContain(site.client);
    const response = await call('/api/export', { cookie: await login() });
    const body = await response.json<{
      tables: { properties: { id: string; archivedAt: string | null }[] };
    }>();
    expect(
      body.tables.properties.find((row) => row.id === site.property)?.archivedAt,
    ).not.toBeNull();
  });

  it('tells every page below an archived record what is archived, for its banner', async () => {
    const { archived } = await owner<NodeFlags>(`/api/items/${site.item}/flags`);
    expect(archived).toMatchObject({ type: 'property', id: site.property, name: 'Old depot' });
    const elsewhere = await owner<NodeFlags>(`/api/items/${live.item}/flags`);
    expect(elsewhere.archived).toBeNull();
  });

  it('holds a property under an archived client, and brings both back', async () => {
    await archive(`/api/clients/${site.client}`, 'archive');
    const onClient = await owner<NodeFlags>(`/api/items/${site.item}/flags`);
    // The client is named first when both are archived.
    expect(onClient.archived?.type).toBe('client');
    const held = await owner<Refusal>(
      `/api/properties/${site.property}/unarchive`,
      { method: 'POST' },
      HTTP_STATUS.CONFLICT,
    );
    expect(held.message).toContain('Unarchive the client');
    await archive(`/api/clients/${site.client}`, 'unarchive');
    await archive(`/api/properties/${site.property}`, 'unarchive');
    await owner(`/api/rooms/${site.room}`, { method: 'PATCH', json: { name: 'Cage 2' } });
    const history = await nodeHistory(owner, 'clients', site.client);
    expect(history).toContain('unarchived: Unarchived');
    expect(history.filter((line) => line.startsWith('archived:'))).toHaveLength(2);
  });
});

describe('archive and the devices a body names (security review 2026-11-10)', () => {
  it('refuses a stack or a port group of switches in an archived property, and takes them once it is back', async () => {
    const first = await addItem(owner, `/api/rooms/${site.room}`, 'switch', 'Stack A', {
      portCount: 8,
    });
    const second = await addItem(owner, `/api/rooms/${site.room}`, 'switch', 'Stack B', {
      portCount: 8,
    });
    const stack = {
      name: 'Old stack',
      members: [
        { itemId: first.id, position: 1, master: true },
        { itemId: second.id, position: 2, master: false },
      ],
    };
    const group = { itemId: first.id, kind: 'lag', memberPorts: [1, 2], notes: '' };
    await archive(`/api/properties/${site.property}`, 'archive');
    const stackRefusal = await owner<Refusal>(
      `/api/clients/${site.client}/stacks`,
      { method: 'POST', json: stack },
      HTTP_STATUS.CONFLICT,
    );
    expect(stackRefusal.message).toContain('archived');
    await owner(
      `/api/clients/${site.client}/port-groups`,
      { method: 'POST', json: group },
      HTTP_STATUS.CONFLICT,
    );
    await archive(`/api/properties/${site.property}`, 'unarchive');
    await owner(
      `/api/clients/${site.client}/stacks`,
      { method: 'POST', json: stack },
      HTTP_STATUS.CREATED,
    );
    await owner(
      `/api/clients/${site.client}/port-groups`,
      { method: 'POST', json: group },
      HTTP_STATUS.CREATED,
    );
  });
});
