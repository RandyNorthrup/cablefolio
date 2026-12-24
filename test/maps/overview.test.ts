// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS, MAP_STYLES } from '../../shared/constants.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from '../helpers.ts';
import {
  FAKE_MAP_BYTES,
  mapAttributionOf,
  mapPathOf,
  mapStyleOf,
  NOWHERE_STREET,
} from './fake-mapbox.ts';
import type { MapProperty } from '../../shared/schemas/map.ts';
import type { Property } from '../../shared/schemas/property.ts';

// The map of every property (GET /api/map) through the real Worker with the
// fake Mapbox answering: the list beneath it names every property of every
// client with the client's name and whether it was placed, the picture is
// proxied once at least one property has a point, and 404 before that; an
// account limited to one client lists and is drawn that client's alone.

const SCOPED_PASSWORD = 'scoped-map-phrase-7';
/** A property's marker in a drawn path: the small red pin (worker/routes/place.ts). */
const MAP_PIN_MARK = 'pin-s+d33(';

let api: ApiClient;
let cookie: string;

async function newClient(name: string): Promise<string> {
  const { client } = await api<{ client: { id: string } }>(
    '/api/clients',
    { method: 'POST', json: { name } },
    HTTP_STATUS.CREATED,
  );
  return client.id;
}

async function newProperty(clientId: string, name: string, street: string): Promise<Property> {
  const { property } = await api<{ property: Property }>(
    `/api/clients/${clientId}/properties`,
    {
      method: 'POST',
      json: {
        name,
        addressLine1: street,
        addressLine2: '',
        city: 'Springfield',
        region: 'OR',
        postalCode: '97477',
      },
    },
    HTTP_STATUS.CREATED,
  );
  return property;
}

async function mapProperties(): Promise<MapProperty[]> {
  const { properties } = await api<{ properties: MapProperty[] }>('/api/map/properties');
  return properties;
}

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
});

describe('the map of every property', () => {
  it('404s the picture while no property has a point, and still lists them', async () => {
    const client = await newClient('Overview Co');
    const lost = await newProperty(client, 'Lost', `1 ${NOWHERE_STREET} St`);
    expect(lost.latitude).toBeNull();
    const listed = await mapProperties();
    expect(listed.filter((property) => property.clientName === 'Overview Co')).toEqual([
      expect.objectContaining({ id: lost.id, name: 'Lost', latitude: null }),
    ]);
    // Only this test's properties can be placed so far: every earlier one in
    // this file's database is unplaced, so there is nothing to draw.
    const picture = await call('/api/map', { cookie });
    expect(picture.status).toBe(HTTP_STATUS.NOT_FOUND);
  });

  it('draws every placed property across every client, with the client named in the list', async () => {
    const acme = await newClient('Acme');
    const zed = await newClient('Zed');
    const clinic = await newProperty(acme, 'Clinic', '1 Main St');
    const depot = await newProperty(zed, 'Depot', '2 Main St');
    expect(clinic.latitude).not.toBeNull();
    const picture = await call('/api/map', { cookie });
    expect(picture.status).toBe(HTTP_STATUS.OK);
    expect(picture.headers.get('Content-Type')).toBe('image/png');
    expect(picture.headers.get('Cache-Control')).toContain('private');
    expect(await picture.text()).toContain(FAKE_MAP_BYTES);
    const listed = await mapProperties();
    const names = listed.map((property) => `${property.clientName}: ${property.name}`);
    expect(names).toContain('Acme: Clinic');
    expect(names).toContain('Zed: Depot');
    expect(names.indexOf('Acme: Clinic')).toBeLessThan(names.indexOf('Zed: Depot'));
    expect(listed.find((property) => property.id === depot.id)?.latitude).not.toBeNull();
  });

  it('draws and lists only its own client’s properties for an account limited to one', async () => {
    const own = await newClient('Scoped Map Co');
    const theirs = await newClient('Other Map Co');
    const home = await newProperty(own, 'Home office', '3 Main St');
    const away = await newProperty(theirs, 'Their office', '4 Main St');
    const account = await addAccount(api, 'scopedmap', SCOPED_PASSWORD);
    await api(`/api/users/${account.id}`, { method: 'PATCH', json: { clientScope: own } });
    const scopedCookie = await signInAs(account.username, SCOPED_PASSWORD);

    const { properties } = await apiClient(scopedCookie)<{ properties: MapProperty[] }>(
      '/api/map/properties',
    );
    expect(properties.map((property) => property.id)).toEqual([home.id]);
    const everyone = await mapProperties();
    expect(everyone.map((property) => property.id)).toEqual(
      expect.arrayContaining([home.id, away.id]),
    );

    // One pin, at street level: the other client's placed office is not drawn.
    const picture = await call('/api/map', { cookie: scopedCookie });
    expect(picture.status).toBe(HTTP_STATUS.OK);
    const drawn = mapPathOf(await picture.text());
    expect(drawn.split(MAP_PIN_MARK).length - 1).toBe(1);
    const owners = await call('/api/map', { cookie });
    const whole = mapPathOf(await owners.text());
    expect(whole.split(MAP_PIN_MARK).length - 1).toBeGreaterThan(1);
  });

  it('draws Mapbox’s dark style for a dark page, and the streets style otherwise', async () => {
    const client = await newClient('Night Co');
    await newProperty(client, 'Night office', '5 Main St');
    const dark = await call('/api/map?theme=dark', { cookie });
    expect(dark.status).toBe(HTTP_STATUS.OK);
    const darkBody = await dark.text();
    expect(mapStyleOf(darkBody)).toBe(MAP_STYLES.dark);
    expect(mapPathOf(darkBody)).toContain(MAP_PIN_MARK);
    // The license's words are the page's caption, legible at a phone's width,
    // so Mapbox is asked not to print them a second time in the picture.
    expect(mapAttributionOf(darkBody)).toBe('false');
    for (const query of ['', '?theme=light', '?theme=sepia']) {
      const light = await call(`/api/map${query}`, { cookie });
      expect({ query, style: mapStyleOf(await light.text()) }).toEqual({
        query,
        style: MAP_STYLES.light,
      });
    }
  });

  it('needs a session', async () => {
    const picture = await call('/api/map');
    expect(picture.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const list = await call('/api/map/properties');
    expect(list.status).toBe(HTTP_STATUS.UNAUTHORIZED);
  });
});
