// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { createSite, type Site } from './site.ts';
import type { TopologyView, TopologyViewInput } from '../shared/schemas/topology-view.ts';

// Saved topology views against the real Worker: named, unique per client,
// tied to the client's own property and rooms, and gone with the client.

let api: ApiClient;
let site: Site;

function view(overrides: Partial<TopologyViewInput> = {}): TopologyViewInput {
  return {
    name: 'Closet only',
    propertyId: null,
    roomIds: [],
    media: [],
    passthrough: false,
    runStates: [],
    positions: {},
    ...overrides,
  };
}

async function listed(): Promise<TopologyView[]> {
  const { views } = await api<{ views: TopologyView[] }>(`/api/clients/${site.client}/views`);
  return views;
}

async function listedNames(): Promise<string[]> {
  const views = await listed();
  return views.map((entry) => entry.name);
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Views Co', property: 'Annex', room: 'Closet' });
});

describe('topology views', () => {
  it('saves a view of the client with its rooms and media, and lists by name', async () => {
    const anonymous = await call(`/api/clients/${site.client}/views`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(await listed()).toEqual([]);

    const { view: saved } = await api<{ view: TopologyView }>(
      `/api/clients/${site.client}/views`,
      {
        method: 'POST',
        json: view({
          propertyId: site.property,
          roomIds: [site.room],
          media: ['cable', 'fiber'],
          passthrough: true,
        }),
      },
      HTTP_STATUS.CREATED,
    );
    expect(saved).toMatchObject({
      clientId: site.client,
      name: 'Closet only',
      propertyId: site.property,
      roomIds: [site.room],
      media: ['cable', 'fiber'],
      passthrough: true,
    });
    await api(
      `/api/clients/${site.client}/views`,
      { method: 'POST', json: view({ name: 'All wireless', media: ['mesh'] }) },
      HTTP_STATUS.CREATED,
    );
    expect(await listedNames()).toEqual(['All wireless', 'Closet only']);
  });

  it('keeps a manual layout with the view, resets it, and refuses a place off the sheet', async () => {
    const { view: arranged } = await api<{ view: TopologyView }>(
      `/api/clients/${site.client}/views`,
      {
        method: 'POST',
        json: view({ name: 'Arranged', positions: { 'i-core': { x: 120.5, y: 400 } } }),
      },
      HTTP_STATUS.CREATED,
    );
    expect(arranged.positions).toEqual({ 'i-core': { x: 120.5, y: 400 } });
    // A view saved before H2, or one never arranged, reads as the automatic layout.
    const plain = await listed();
    expect(plain.find((entry) => entry.name === 'Closet only')?.positions).toEqual({});

    // "Reset layout" is an empty object, and it is written rather than ignored.
    const { view: reset } = await api<{ view: TopologyView }>(`/api/views/${arranged.id}`, {
      method: 'PATCH',
      json: { positions: {} },
    });
    expect(reset.positions).toEqual({});

    // A place outside the sheet, or one that is not a point, is refused.
    await api(
      `/api/views/${arranged.id}`,
      { method: 'PATCH', json: { positions: { 'i-core': { x: -1, y: 0 } } } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await api(
      `/api/views/${arranged.id}`,
      { method: 'PATCH', json: { positions: { 'i-core': { x: 10 } } } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await api(`/api/views/${arranged.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('refuses a duplicate name, a property or room of another client, and a missing client', async () => {
    const duplicate = await api<{ message: string }>(
      `/api/clients/${site.client}/views`,
      { method: 'POST', json: view({ name: 'closet ONLY' }) },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(duplicate.message).toContain('already exists');

    const other = await createSite(api, { client: 'Other Co' });
    const foreignProperty = await api<{ message: string }>(
      `/api/clients/${site.client}/views`,
      { method: 'POST', json: view({ name: 'Wrong property', propertyId: other.property }) },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(foreignProperty.message).toContain('property');
    const foreignRoom = await api<{ message: string }>(
      `/api/clients/${site.client}/views`,
      { method: 'POST', json: view({ name: 'Wrong room', roomIds: [other.room] }) },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(foreignRoom.message).toContain('room');

    await api(
      '/api/clients/00000000-0000-4000-8000-000000000000/views',
      { method: 'POST', json: view({ name: 'Nowhere' }) },
      HTTP_STATUS.NOT_FOUND,
    );
  });

  it('renames and refilters a view, keeps its own name, and deletes it', async () => {
    const [first] = await listed();
    if (first === undefined) {
      throw new Error('no view to change');
    }
    const { view: changed } = await api<{ view: TopologyView }>(`/api/views/${first.id}`, {
      method: 'PATCH',
      json: { name: first.name, media: ['vpn'], passthrough: false },
    });
    expect(changed.media).toEqual(['vpn']);
    expect(changed.passthrough).toBe(false);
    expect(changed.name).toBe(first.name);

    const clash = await api<{ message: string }>(
      `/api/views/${first.id}`,
      { method: 'PATCH', json: { name: 'Closet only' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(clash.message).toContain('already exists');

    await api(`/api/views/${first.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(`/api/views/${first.id}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
    expect(await listedNames()).toEqual(['Closet only']);
  });

  it('forgets a removed property and goes with the client', async () => {
    const { view: scoped } = await api<{ view: TopologyView }>(
      `/api/clients/${site.client}/views`,
      { method: 'POST', json: view({ name: 'Annex', propertyId: site.property }) },
      HTTP_STATUS.CREATED,
    );
    await api(`/api/properties/${site.property}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const views = await listed();
    const kept = views.find((entry) => entry.id === scoped.id);
    expect(kept?.propertyId).toBeNull();

    await api(`/api/clients/${site.client}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(`/api/views/${scoped.id}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
  });
});
