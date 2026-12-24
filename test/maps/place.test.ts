// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  HTTP_STATUS,
  MILLISECONDS_PER_SECOND,
  PLACE_RETRY_SECONDS,
} from '../../shared/constants.ts';
import { type ApiClient, apiClient, call, login } from '../helpers.ts';
import { jpegHeader } from '../images.ts';
import { photoForm } from '../site.ts';
import {
  BROKEN_STREET,
  FAKE_MAP_BYTES,
  FAKE_POINT,
  FARAWAY_STREET,
  mapPathOf,
  NOWHERE_STREET,
} from './fake-mapbox.ts';
import type { Property } from '../../shared/schemas/property.ts';

// Where a property is, through the real Worker with a Mapbox token and the
// fake Mapbox answering (vitest.config.ts, `worker-maps`). Proves the whole
// lookup path: a save geocodes, a row that was never looked up (from before
// migration 0025, or after a failed lookup) is placed on its first read and
// kept, a failed lookup pauses before it is retried, and the map picture
// is proxied for a placed property.

let api: ApiClient;
let client: string;

/** A square test image, big enough for the header reader and small enough to be cheap. */
const PHOTO_EDGE = 64;

async function newProperty(name: string, street = '1 Main St'): Promise<Property> {
  const { property } = await api<{ property: Property }>(
    `/api/clients/${client}/properties`,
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

async function readProperty(id: string): Promise<Property> {
  const { property } = await api<{ property: Property }>(`/api/properties/${id}`);
  return property;
}

/** A moment safely past the retry pause, as the row would record it. */
const STALE_LOOKUP = new Date(
  Date.now() - (PLACE_RETRY_SECONDS + 1) * MILLISECONDS_PER_SECOND,
).toISOString();

/** Make a row look like one from before migration 0025: address, no point, last tried at `placedAt`. */
async function forgetPlace(id: string, placedAt: string | null): Promise<void> {
  await env.DB.prepare(
    'UPDATE properties SET latitude = NULL, longitude = NULL, placed_at = ?1 WHERE id = ?2',
  )
    .bind(placedAt, id)
    .run();
}

async function placedAtOf(id: string): Promise<string | null> {
  const row = await env.DB.prepare('SELECT placed_at FROM properties WHERE id = ?1')
    .bind(id)
    .first<{ placed_at: string | null }>();
  return row?.placed_at ?? null;
}

beforeAll(async () => {
  api = apiClient(await login());
  const created = await api<{ client: { id: string } }>(
    '/api/clients',
    { method: 'POST', json: { name: 'Placed Co' } },
    HTTP_STATUS.CREATED,
  );
  client = created.client.id;
});

describe('placing a property', () => {
  it('geocodes the address as the property is saved and records when', async () => {
    const property = await newProperty('Saved');
    expect(property.latitude).toBe(FAKE_POINT.latitude);
    expect(property.longitude).toBe(FAKE_POINT.longitude);
    expect(property.placedAt).not.toBeNull();
    const again = await readProperty(property.id);
    expect(again.latitude).toBe(FAKE_POINT.latitude);
    expect(again.placedAt).toBe(property.placedAt);
  });

  it('places a row that was never looked up on its first read, and keeps it', async () => {
    const property = await newProperty('Old');
    await forgetPlace(property.id, null);
    const read = await readProperty(property.id);
    expect(read.latitude).toBe(FAKE_POINT.latitude);
    expect(read.longitude).toBe(FAKE_POINT.longitude);
    expect(read.placedAt).not.toBeNull();
    expect(await placedAtOf(property.id)).toBe(read.placedAt);
    const again = await readProperty(property.id);
    expect(again.placedAt).toBe(read.placedAt);
  });

  it('waits before retrying an address that could not be placed', async () => {
    const property = await newProperty('Lost', `1 ${NOWHERE_STREET} St`);
    expect(property.latitude).toBeNull();
    expect(property.placedAt).not.toBeNull();
    // Read straight away: the attempt is fresh, so nothing is looked up again.
    const soon = await readProperty(property.id);
    expect(soon.latitude).toBeNull();
    expect(soon.placedAt).toBe(property.placedAt);
    // Once the pause has passed (and the address was fixed), a read tries again.
    await api(`/api/properties/${property.id}`, {
      method: 'PATCH',
      json: { addressLine1: `1 ${NOWHERE_STREET} St`, addressLine2: 'Suite 2' },
    });
    await forgetPlace(property.id, STALE_LOOKUP);
    const later = await readProperty(property.id);
    expect(later.placedAt).not.toBe(STALE_LOOKUP);
    expect(later.latitude).toBeNull();
    // A corrected address is looked up on save, whatever the pause.
    const { property: fixed } = await api<{ property: Property }>(
      `/api/properties/${property.id}`,
      { method: 'PATCH', json: { addressLine1: '1 Main St' } },
    );
    expect(fixed.latitude).toBe(FAKE_POINT.latitude);
  });

  it('places no pin from a guess Mapbox rates low, rather than one in another town', async () => {
    // "418 Harbor Street, Suite 200, Portland, OR 97209" is not on Mapbox's
    // map; its nearest guess was Warrenton, 90 miles off, rated low.
    const property = await newProperty('Harbor', `418 ${FARAWAY_STREET} Street`);
    expect(property.latitude).toBeNull();
    expect(property.longitude).toBeNull();
    // The attempt is recorded, so the page says it could not be placed.
    expect(property.placedAt).not.toBeNull();
    const cookie = await login();
    const map = await call(`/api/properties/${property.id}/map`, { cookie });
    expect(map.status).toBe(HTTP_STATUS.NOT_FOUND);
    // A street Mapbox does know places the pin as before.
    const { property: fixed } = await api<{ property: Property }>(
      `/api/properties/${property.id}`,
      { method: 'PATCH', json: { addressLine1: '418 Main Street' } },
    );
    expect(fixed.latitude).toBe(FAKE_POINT.latitude);
    expect(fixed.longitude).toBe(FAKE_POINT.longitude);
  });

  it('saves the property when the provider fails, and tries again later', async () => {
    const property = await newProperty('Unlucky', `1 ${BROKEN_STREET} St`);
    expect(property.latitude).toBeNull();
    expect(property.placedAt).not.toBeNull();
    await forgetPlace(property.id, STALE_LOOKUP);
    const later = await readProperty(property.id);
    expect(later.latitude).toBeNull();
    expect(later.placedAt).not.toBe(STALE_LOOKUP);
  });

  it('serves the map picture for a placed property, and 404 without a point', async () => {
    const property = await newProperty('Mapped');
    const cookie = await login();
    const response = await call(`/api/properties/${property.id}/map`, { cookie });
    expect(response.status).toBe(HTTP_STATUS.OK);
    expect(response.headers.get('Content-Type')).toBe('image/png');
    expect(response.headers.get('Cache-Control')).toContain('private');
    expect(await response.text()).toContain(FAKE_MAP_BYTES);

    const lost = await newProperty('Unmapped', `2 ${NOWHERE_STREET} St`);
    const missing = await call(`/api/properties/${lost.id}/map`, { cookie });
    expect(missing.status).toBe(HTTP_STATUS.NOT_FOUND);
  });

  it('draws the placed photos beside the property when they are asked for', async () => {
    const property = await newProperty('Photographed');
    const cookie = await login();
    const { room } = await api<{ room: { id: string } }>(
      `/api/properties/${property.id}/rooms`,
      { method: 'POST', json: { name: 'Riser', floor: '' } },
      HTTP_STATUS.CREATED,
    );
    const placed = { latitude: 44.0525, longitude: -123.0871, accuracyMeters: 9 };
    const image = jpegHeader(PHOTO_EDGE, PHOTO_EDGE);
    await api(
      `/api/rooms/${room.id}/photos`,
      {
        method: 'POST',
        body: photoForm(image, image, 'Placed', 'image/jpeg', {
          point: JSON.stringify(placed),
        }),
      },
      HTTP_STATUS.CREATED,
    );
    // A photo with no reading is filed the same way and draws no pin.
    await api(
      `/api/rooms/${room.id}/photos`,
      { method: 'POST', body: photoForm(image, image, 'Unplaced') },
      HTTP_STATUS.CREATED,
    );

    const withPhotos = await call(`/api/properties/${property.id}/map?photos=1`, { cookie });
    expect(withPhotos.status).toBe(HTTP_STATUS.OK);
    const drawn = mapPathOf(await withPhotos.text());
    expect(drawn).toContain(
      `pin-s-1+2563eb(${String(placed.longitude)},${String(placed.latitude)})`,
    );
    // One placed photo, so one numbered pin and no second.
    expect(drawn).not.toContain('pin-s-2+');
    // Several pins are fitted together rather than shown at street level.
    expect(drawn).toContain('/auto/');

    // Without the flag the picture is exactly the one it always was.
    const without = await call(`/api/properties/${property.id}/map`, { cookie });
    expect(mapPathOf(await without.text())).not.toContain('pin-s-1+');
  });

  // Two matched points place a floor on the earth, and the property's map
  // picture can then draw the devices pinned on it.
  it('draws an aligned floor’s pinned devices, and nothing at all without an alignment', async () => {
    const property = await newProperty('Aligned');
    const cookie = await login();
    const scoped = apiClient(cookie);
    const { room } = await scoped<{ room: { id: string } }>(
      `/api/properties/${property.id}/rooms`,
      { method: 'POST', json: { name: 'Plant room', floor: '' } },
      HTTP_STATUS.CREATED,
    );
    const { floor } = await scoped<{ floor: { id: string } }>(
      `/api/properties/${property.id}/floors`,
      { method: 'POST', json: {} },
      HTTP_STATUS.CREATED,
    );
    // A device marker that raises its own device on drop, so the pin stands for
    // something real.
    await scoped(
      `/api/floors/${floor.id}/shapes`,
      {
        method: 'POST',
        json: {
          kind: 'room',
          points: [
            { x: 0, y: 0 },
            { x: 1200, y: 0 },
            { x: 1200, y: 1100 },
            { x: 0, y: 1100 },
          ],
          nodeType: 'room',
          nodeId: room.id,
        },
      },
      HTTP_STATUS.CREATED,
    );
    await scoped(
      `/api/floors/${floor.id}/shapes`,
      {
        method: 'POST',
        json: {
          kind: 'marker',
          points: [{ x: 500, y: 1000 }],
          markerKind: 'camera',
          createType: 'camera',
        },
      },
      HTTP_STATUS.CREATED,
    );

    // Unaligned, the picture is exactly the one it always was.
    const before = await call(`/api/properties/${property.id}/map?devices=1`, { cookie });
    expect(mapPathOf(await before.text())).not.toContain('pin-s-1+15803d');

    await scoped(
      `/api/floors/${floor.id}`,
      {
        method: 'PATCH',
        json: {
          alignment: {
            a: { point: { x: 0, y: 1000 }, latitude: 44.05, longitude: -123.09 },
            b: { point: { x: 1000, y: 1000 }, latitude: 44.05, longitude: -123.089 },
          },
        },
      },
      HTTP_STATUS.OK,
    );
    const after = await call(`/api/properties/${property.id}/map?devices=1`, { cookie });
    expect(after.status).toBe(HTTP_STATUS.OK);
    const drawn = mapPathOf(await after.text());
    // Halfway along the aligned span, on the line the two anchors fix.
    expect(drawn).toContain('pin-s-1+15803d(-123.0895,44.05');
    // Several pins are fitted together rather than shown at street level.
    expect(drawn).toContain('/auto/');
    // And without the flag the devices are not drawn at all.
    const plain = await call(`/api/properties/${property.id}/map`, { cookie });
    expect(mapPathOf(await plain.text())).not.toContain('15803d');
  });
});
