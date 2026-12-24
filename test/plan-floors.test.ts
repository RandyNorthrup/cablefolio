// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS, PLAN_UNITS_HIGH, PLAN_UNITS_WIDE } from '../shared/constants.ts';
import { itemFixture } from '../shared/test-fixtures.ts';
import { TEST_PASSWORD } from './fixtures.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { pngHeader } from './images.ts';
import { attachmentForm, createSite, type Site } from './site.ts';
import type { Attachment } from '../shared/schemas/attachment.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { Floor, PlanShape } from '../shared/schemas/plan-floor.ts';
import type { Room } from '../shared/schemas/room.ts';

// Floors under a property and the shapes drawn on them, against the real
// Worker with the local D1: adding, renaming, scaling, and reordering floors;
// setting an underlay (and the refusals); drawing rooms, walls, and markers;
// the link rules; a marker detaching when the node it named is deleted; and
// the cascades when a floor or a property goes.

const PLAN = pngHeader(1200, 800);
const PDF = new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');
/** A free short ID for the property the ownership fixture moves between clients. */
const SIBLING_IDENTIFIER = 'SIBLING';

let cookie = '';
let api: ApiClient;
let site: Site;

async function floorsOf(propertyId: string): Promise<Floor[]> {
  const { floors } = await api<{ floors: Floor[] }>(`/api/properties/${propertyId}/floors`);
  return floors;
}

async function addFloor(propertyId: string, body: unknown = {}): Promise<Floor> {
  const { floor } = await api<{ floor: Floor }>(
    `/api/properties/${propertyId}/floors`,
    { method: 'POST', json: body },
    HTTP_STATUS.CREATED,
  );
  return floor;
}

async function shapesOn(floorId: string): Promise<PlanShape[]> {
  const { shapes } = await api<{ shapes: PlanShape[] }>(`/api/floors/${floorId}/shapes`);
  return shapes;
}

async function addShape(
  floorId: string,
  body: unknown,
  expected: number = HTTP_STATUS.CREATED,
): Promise<PlanShape> {
  const { shape } = await api<{ shape: PlanShape }>(
    `/api/floors/${floorId}/shapes`,
    { method: 'POST', json: body },
    expected,
  );
  return shape;
}

/** A rectangular room outline linked to a room: the standard 600×400 box. */
async function addRoomOutline(floorId: string, roomId: string): Promise<PlanShape> {
  return await addShape(floorId, {
    kind: 'room',
    points: [
      { x: 0, y: 0 },
      { x: 600, y: 0 },
      { x: 600, y: 400 },
      { x: 0, y: 400 },
    ],
    nodeType: 'room',
    nodeId: roomId,
  });
}

/** A 400-tall rectangle from x `from` to `to`, for outlines that overlap by design. */
function rectFrom(from: number, to: number) {
  return [
    { x: from, y: 0 },
    { x: to, y: 0 },
    { x: to, y: 400 },
    { x: from, y: 400 },
  ];
}

/** The room a device sits in right now. */
async function deviceIn(itemId: string): Promise<string | null> {
  const { item } = await api<{ item: { roomId: string | null } }>(`/api/items/${itemId}`);
  return item.roomId;
}

async function uploadPlan(segment: string, id: string, filename: string): Promise<Attachment> {
  const reply = await api<{ attachment: Attachment }>(
    `/api/${segment}/${id}/attachments`,
    { method: 'POST', body: attachmentForm(PLAN, filename, 'plan') },
    HTTP_STATUS.CREATED,
  );
  return reply.attachment;
}

async function floorRows() {
  const tables = await Promise.all([
    env.DB.prepare('SELECT * FROM floors ORDER BY id').all(),
    env.DB.prepare('SELECT * FROM plan_shapes ORDER BY id').all(),
    env.DB.prepare('SELECT * FROM items ORDER BY id').all(),
  ]);
  return tables.map((table) => table.results);
}

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  site = await createSite(api, { client: 'Floors Co', room: 'Ground floor', item: 'Core switch' });
});

describe('floor ownership', () => {
  let own: Site;
  let foreign: Site;
  let sibling: Site;
  let scoped: ApiClient;
  let scopedCookie: string;

  beforeAll(async () => {
    own = await createSite(api, { client: 'Scoped floor owner' });
    foreign = await createSite(api, {
      client: 'Private other floor owner',
      item: 'Private foreign floor device',
    });
    sibling = await createSite(api, {
      client: 'Sibling floor fixture',
      item: 'Private sibling floor device',
    });
    // A second property under the allowed client exercises the property boundary
    // separately. It needs its own short ID: both sites generated the first
    // property identifier under their own client, and moving one across would
    // collide with the other now that they are siblings (migration 0051).
    await env.DB.prepare('UPDATE properties SET client_id = ?1, identifier = ?3 WHERE id = ?2')
      .bind(own.client, sibling.property, SIBLING_IDENTIFIER)
      .run();
    const user = await addAccount(api, 'floor-scoped', TEST_PASSWORD);
    await env.DB.prepare('UPDATE memberships SET client_scope = ?1 WHERE user_id = ?2')
      .bind(own.client, user.id)
      .run();
    scopedCookie = await signInAs(user.username, TEST_PASSWORD);
    scoped = apiClient(scopedCookie);
  });

  it('refuses foreign floor and shape reads and writes without changing their rows', async () => {
    const floor = await addFloor(foreign.property);
    const shape = await addShape(floor.id, { kind: 'note', points: [{ x: 1, y: 1 }] });
    const before = await floorRows();
    for (const [method, path, json] of [
      ['GET', `/api/floors/${floor.id}/shapes`, undefined],
      ['PATCH', `/api/floors/${floor.id}`, { name: 'Taken' }],
      ['POST', `/api/floors/${floor.id}/shapes`, { kind: 'note', points: [{ x: 2, y: 2 }] }],
      ['PATCH', `/api/shapes/${shape.id}`, { label: 'Taken' }],
      ['DELETE', `/api/shapes/${shape.id}`, undefined],
      ['DELETE', `/api/floors/${floor.id}`, undefined],
    ] as const) {
      await scoped(
        path,
        { method, ...(json === undefined ? {} : { json }) },
        HTTP_STATUS.NOT_FOUND,
      );
      expect(
        await floorRows(),
        'Foreign floor requests must leave all floor, shape, and device rows unchanged',
      ).toEqual(before);
    }
  });

  it('refuses foreign and other-property links and underlays before creating or moving rows', async () => {
    const floor = await addFloor(own.property);
    await addRoomOutline(floor.id, own.room);
    const marker = await addShape(floor.id, { kind: 'marker', points: [{ x: 100, y: 100 }] });
    for (const [target, status] of [
      [foreign, HTTP_STATUS.NOT_FOUND],
      [sibling, HTTP_STATUS.BAD_REQUEST],
    ] as const) {
      const image = await uploadPlan('properties', target.property, 'private-plan.png');
      const { item } = await api<{ item: Item }>(
        `/api/rooms/${target.room}/items`,
        {
          method: 'POST',
          json: itemFixture(crypto.randomUUID(), 'access_point'),
        },
        HTTP_STATUS.CREATED,
      );
      const before = await floorRows();
      for (const node of [
        { nodeType: 'room', nodeId: target.room },
        { nodeType: 'rack', nodeId: target.rack },
        { nodeType: 'item', nodeId: item.id },
      ]) {
        await scoped(
          `/api/floors/${floor.id}/shapes`,
          {
            method: 'POST',
            json: { kind: 'marker', points: [{ x: 100, y: 100 }], ...node },
          },
          status,
        );
        await scoped(`/api/shapes/${marker.id}`, { method: 'PATCH', json: node }, status);
      }
      await scoped(
        `/api/floors/${floor.id}`,
        {
          method: 'PATCH',
          json: { underlayAttachmentId: image.id },
        },
        status,
      );
      expect(
        await floorRows(),
        'Rejected links must not create shapes or move foreign devices',
      ).toEqual(before);
    }
  });

  it('checks legacy room outlines before creating devices and legacy marker links before moving devices', async () => {
    for (const [target, status] of [
      [foreign, HTTP_STATUS.NOT_FOUND],
      [sibling, HTTP_STATUS.BAD_REQUEST],
    ] as const) {
      const floor = await addFloor(own.property);
      const outline = await addRoomOutline(floor.id, own.room);
      // Simulate an outline saved by the old route, before same-property checks existed.
      await env.DB.prepare('UPDATE plan_shapes SET node_id = ?1 WHERE id = ?2')
        .bind(target.room, outline.id)
        .run();
      const beforeCreate = await floorRows();
      await scoped(
        `/api/floors/${floor.id}/shapes`,
        {
          method: 'POST',
          json: { kind: 'marker', points: [{ x: 100, y: 100 }], createType: 'camera' },
        },
        status,
      );
      expect(await floorRows(), 'Invalid enclosing rooms must not create orphan devices').toEqual(
        beforeCreate,
      );
      const detached = await scoped<{ shapes: PlanShape[] }>(`/api/floors/${floor.id}/shapes`);
      expect(detached.shapes).toEqual([expect.objectContaining({ id: outline.id, nodeName: '' })]);
      await env.DB.prepare('UPDATE plan_shapes SET node_id = ?1 WHERE id = ?2')
        .bind(own.room, outline.id)
        .run();
      const { item } = await api<{ item: Item }>(
        `/api/rooms/${target.room}/items`,
        {
          method: 'POST',
          json: itemFixture(crypto.randomUUID(), 'access_point'),
        },
        HTTP_STATUS.CREATED,
      );
      const marker = await addShape(floor.id, { kind: 'marker', points: [{ x: 900, y: 900 }] });
      await env.DB.prepare("UPDATE plan_shapes SET node_type = 'item', node_id = ?1 WHERE id = ?2")
        .bind(item.id, marker.id)
        .run();
      const beforeMove = await floorRows();
      await scoped(
        `/api/shapes/${marker.id}`,
        {
          method: 'PATCH',
          json: { points: [{ x: 100, y: 100 }] },
        },
        status,
      );
      expect(await floorRows(), 'Geometry-only edits must not move a legacy foreign item').toEqual(
        beforeMove,
      );
    }
  });

  it('lets a scoped account create and move devices and set an underlay within its own property', async () => {
    const floor = await addFloor(own.property);
    const { room } = await api<{ room: { id: string } }>(
      `/api/properties/${own.property}/rooms`,
      {
        method: 'POST',
        json: { name: 'Scoped destination', floor: '' },
      },
      HTTP_STATUS.CREATED,
    );
    await addRoomOutline(floor.id, room.id);
    const { shape } = await scoped<{ shape: PlanShape }>(
      `/api/floors/${floor.id}/shapes`,
      {
        method: 'POST',
        json: { kind: 'marker', points: [{ x: 100, y: 100 }], createType: 'camera' },
      },
      HTTP_STATUS.CREATED,
    );
    const created = await scoped<{ item: Item }>(`/api/items/${String(shape.nodeId)}`);
    expect(created.item).toMatchObject({ type: 'camera', roomId: room.id });
    const { item } = await api<{ item: Item }>(
      `/api/rooms/${own.room}/items`,
      {
        method: 'POST',
        json: itemFixture(crypto.randomUUID(), 'access_point'),
      },
      HTTP_STATUS.CREATED,
    );
    await scoped(
      `/api/floors/${floor.id}/shapes`,
      {
        method: 'POST',
        json: { kind: 'marker', points: [{ x: 100, y: 100 }], nodeType: 'item', nodeId: item.id },
      },
      HTTP_STATUS.CREATED,
    );
    const moved = await scoped<{ item: Item }>(`/api/items/${item.id}`);
    expect(moved.item.roomId).toBe(room.id);
    const image = await uploadPlan('properties', own.property, 'owned-plan.png');
    const updated = await scoped<{ floor: Floor }>(`/api/floors/${floor.id}`, {
      method: 'PATCH',
      json: { underlayAttachmentId: image.id },
    });
    expect(updated.floor.underlayAttachmentId).toBe(image.id);
    await scoped(`/api/shapes/${shape.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await scoped(`/api/floors/${floor.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('detaches legacy out-of-property names in both the shape response and report drawing', async () => {
    const floor = await addFloor(own.property, { name: 'Detached private markers' });
    for (const target of [foreign, sibling]) {
      const marker = await addShape(floor.id, {
        kind: 'marker',
        points: [{ x: 100, y: 100 }],
        nodeType: 'item',
        nodeId: own.item,
      });
      await env.DB.prepare('UPDATE plan_shapes SET node_id = ?1 WHERE id = ?2')
        .bind(target.item, marker.id)
        .run();
    }
    const { shapes } = await scoped<{ shapes: PlanShape[] }>(`/api/floors/${floor.id}/shapes`);
    expect(shapes).toHaveLength(2);
    expect(
      shapes.map((shape) => shape.nodeName),
      'Foreign names must detach from floor responses',
    ).toEqual(['', '']);
    const response = await call(`/api/properties/${own.property}/report`, { cookie: scopedCookie });
    expect(response.status).toBe(HTTP_STATUS.OK);
    const html = await response.text();
    expect(html).toContain('Detached private markers');
    expect(html).not.toContain('Private foreign floor device');
    expect(html).not.toContain('Private sibling floor device');
  });
});

describe('floors', () => {
  it('adds a floor with a default name, drawing space, and no scale, then a second', async () => {
    const own = await createSite(api, { client: 'Floor Add Co' });
    const first = await addFloor(own.property);
    expect(first).toMatchObject({
      propertyId: own.property,
      name: 'Floor 1',
      level: 0,
      sortOrder: 0,
      underlayAttachmentId: null,
      width: PLAN_UNITS_WIDE,
      height: PLAN_UNITS_HIGH,
      scale: null,
    });
    const second = await addFloor(own.property, { name: 'Roof' });
    expect([second.name, second.sortOrder]).toEqual(['Roof', 1]);
    const listed = await floorsOf(own.property);
    expect(listed.map((floor) => floor.name)).toEqual(['Floor 1', 'Roof']);
  });

  it('renames a floor and fixes and clears its scale', async () => {
    const floor = await addFloor(site.property);
    const patched = await api<{ floor: Floor }>(`/api/floors/${floor.id}`, {
      method: 'PATCH',
      json: { name: 'Ground', level: 1, scale: { unit: 'ft', factor: 0.025 } },
    });
    expect(patched.floor).toMatchObject({
      name: 'Ground',
      level: 1,
      scale: { unit: 'ft', factor: 0.025 },
    });
    const cleared = await api<{ floor: Floor }>(`/api/floors/${floor.id}`, {
      method: 'PATCH',
      json: { scale: null },
    });
    expect(cleared.floor.scale).toBeNull();
  });

  it('takes the shape of its underlay while nothing is drawn on it, and keeps its own after', async () => {
    const own = await createSite(api, { client: 'Portrait Co' });
    const floor = await addFloor(own.property);
    expect([floor.width, floor.height]).toEqual([1600, 1200]);
    const trace = async (underlayAttachmentId: string | null) => {
      const reply = await api<{ floor: Floor }>(`/api/floors/${floor.id}`, {
        method: 'PATCH',
        json: { underlayAttachmentId },
      });
      return [reply.floor.width, reply.floor.height];
    };
    // Three wide by two high, drawn as wide as a blank floor.
    const image = await uploadPlan('properties', own.property, 'wide.png');
    expect(await trace(image.id)).toEqual([1600, 1067]);
    expect(await trace(null)).toEqual([1600, 1200]);
    await addShape(floor.id, {
      kind: 'wall',
      points: [
        { x: 0, y: 0 },
        { x: 400, y: 0 },
      ],
    });
    expect(await trace(image.id)).toEqual([1600, 1200]);
  });

  it('sets a plan image as the underlay and refuses a non-plan or an unknown file', async () => {
    const own = await createSite(api, { client: 'Underlay Co' });
    const floor = await addFloor(own.property);
    const image = await uploadPlan('properties', own.property, 'whole-site.png');
    const set = await api<{ floor: Floor }>(`/api/floors/${floor.id}`, {
      method: 'PATCH',
      json: { underlayAttachmentId: image.id },
    });
    expect(set.floor.underlayAttachmentId).toBe(image.id);

    const pdf = await api<{ attachment: Attachment }>(
      `/api/properties/${own.property}/attachments`,
      { method: 'POST', body: attachmentForm(PDF, 'plan.pdf', 'plan') },
      HTTP_STATUS.CREATED,
    );
    await api(
      `/api/floors/${floor.id}`,
      { method: 'PATCH', json: { underlayAttachmentId: pdf.attachment.id } },
      HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE,
    );
    await api(
      `/api/floors/${floor.id}`,
      { method: 'PATCH', json: { underlayAttachmentId: crypto.randomUUID() } },
      HTTP_STATUS.NOT_FOUND,
    );
  });

  it('reorders a property’s floors to the given order', async () => {
    const own = await createSite(api, { client: 'Reorder Co' });
    const a = await addFloor(own.property, { name: 'A' });
    const b = await addFloor(own.property, { name: 'B' });
    const { floors } = await api<{ floors: Floor[] }>(
      `/api/properties/${own.property}/floors/order`,
      { method: 'PUT', json: { ids: [b.id, a.id] } },
    );
    expect(floors.map((floor) => floor.name)).toEqual(['B', 'A']);
    const reordered = await floorsOf(own.property);
    expect(reordered.map((floor) => floor.name)).toEqual(['B', 'A']);
  });

  it('takes its floors with the property, and 404s an unknown property', async () => {
    const own = await createSite(api, { client: 'Floor Cascade Co' });
    const floor = await addFloor(own.property);
    await addShape(floor.id, {
      kind: 'wall',
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ],
    });
    await api(`/api/properties/${own.property}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(`/api/properties/${own.property}/floors`, {}, HTTP_STATUS.NOT_FOUND);
    await api(`/api/floors/${floor.id}/shapes`, {}, HTTP_STATUS.NOT_FOUND);
    await api(`/api/properties/${crypto.randomUUID()}/floors`, {}, HTTP_STATUS.NOT_FOUND);
    // The floors and their shapes went with the property.
    expect(
      await env.DB.prepare('SELECT count(*) AS n FROM floors WHERE property_id = ?1')
        .bind(own.property)
        .first<{ n: number }>(),
    ).toEqual({ n: 0 });
  });
});

describe('shapes', () => {
  it('draws a room, a wall, and a marker, in draw order, naming what they stand for', async () => {
    const own = await createSite(api, { client: 'Draw Co', item: 'Edge switch' });
    const floor = await addFloor(own.property);
    const room = await addShape(floor.id, {
      kind: 'room',
      points: [
        { x: 0, y: 0 },
        { x: 400, y: 0 },
        { x: 400, y: 300 },
        { x: 0, y: 300 },
      ],
      nodeType: 'room',
      nodeId: own.room,
    });
    expect(room).toMatchObject({
      kind: 'room',
      nodeType: 'room',
      nodeId: own.room,
      nodeName: 'Closet',
      z: 0,
    });
    const marker = await addShape(floor.id, {
      kind: 'marker',
      points: [{ x: 40, y: 40 }],
      nodeType: 'item',
      nodeId: own.item,
      markerKind: 'outlet',
    });
    expect(marker).toMatchObject({
      kind: 'marker',
      markerKind: 'outlet',
      nodeName: 'Edge switch',
      z: 1,
    });
    await addShape(floor.id, {
      kind: 'wall',
      points: [
        { x: 0, y: 0 },
        { x: 400, y: 0 },
      ],
    });
    const drawn = await shapesOn(floor.id);
    expect(drawn.map((shape) => shape.kind)).toEqual(['room', 'marker', 'wall']);
  });

  it('refuses a half-link, a marker kind on a non-marker, and a link to a node that is not there', async () => {
    const own = await createSite(api, { client: 'Shape Rules Co' });
    const floor = await addFloor(own.property);
    await addShape(
      floor.id,
      { kind: 'marker', points: [{ x: 1, y: 1 }], nodeType: 'item' },
      HTTP_STATUS.BAD_REQUEST,
    );
    await addShape(
      floor.id,
      {
        kind: 'wall',
        points: [
          { x: 0, y: 0 },
          { x: 9, y: 0 },
        ],
        markerKind: 'outlet',
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    await addShape(
      floor.id,
      {
        kind: 'marker',
        points: [{ x: 1, y: 1 }],
        nodeType: 'item',
        nodeId: crypto.randomUUID(),
        markerKind: 'device',
      },
      HTTP_STATUS.NOT_FOUND,
    );
    // Every refusal drew nothing.
    expect(await shapesOn(floor.id)).toEqual([]);
  });

  it('moves and relabels a shape, then erases it', async () => {
    const own = await createSite(api, { client: 'Shape Edit Co' });
    const floor = await addFloor(own.property);
    const note = await addShape(floor.id, {
      kind: 'note',
      points: [{ x: 10, y: 10 }],
      label: 'Riser',
    });
    const moved = await api<{ shape: PlanShape }>(`/api/shapes/${note.id}`, {
      method: 'PATCH',
      json: { points: [{ x: 50, y: 60 }], label: 'Main riser' },
    });
    expect(moved.shape).toMatchObject({ label: 'Main riser', points: [{ x: 50, y: 60 }] });
    await api(`/api/shapes/${note.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await shapesOn(floor.id)).toEqual([]);
    await api(`/api/shapes/${note.id}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
  });

  it('detaches a marker when the node it named is deleted, keeping the drawing', async () => {
    const own = await createSite(api, { client: 'Detach Co', item: 'Doomed switch' });
    const floor = await addFloor(own.property);
    const marker = await addShape(floor.id, {
      kind: 'marker',
      points: [{ x: 20, y: 20 }],
      nodeType: 'item',
      nodeId: own.item,
      markerKind: 'device',
    });
    expect(marker.nodeName).toBe('Doomed switch');
    await api(`/api/items/${own.item}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const [after] = await shapesOn(floor.id);
    // The shape stays where it was drawn; only its name is gone.
    expect(after).toMatchObject({ id: marker.id, nodeId: own.item, nodeName: '' });
  });

  it('takes a floor’s shapes with the floor', async () => {
    const own = await createSite(api, { client: 'Shape Cascade Co' });
    const floor = await addFloor(own.property);
    await addShape(floor.id, {
      kind: 'wall',
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    });
    await api(`/api/floors/${floor.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(`/api/floors/${floor.id}/shapes`, {}, HTTP_STATUS.NOT_FOUND);
    await api(
      `/api/floors/${floor.id}`,
      { method: 'PATCH', json: { name: 'Ghost' } },
      HTTP_STATUS.NOT_FOUND,
    );
    // The shapes went with the floor.
    expect(
      await env.DB.prepare('SELECT count(*) AS n FROM plan_shapes WHERE floor_id = ?1')
        .bind(floor.id)
        .first<{ n: number }>(),
    ).toEqual({ n: 0 });
  });

  it('raises a real outlet device when an outlet marker is dropped inside a room', async () => {
    const own = await createSite(api, { client: 'Outlet Co', room: 'Closet' });
    const floor = await addFloor(own.property);
    await addRoomOutline(floor.id, own.room);
    // An outlet marker inside the room, with no node of its own, creates one.
    const inside = await addShape(floor.id, {
      kind: 'marker',
      points: [{ x: 100, y: 100 }],
      markerKind: 'outlet',
    });
    expect(inside).toMatchObject({ nodeType: 'item', markerKind: 'outlet', nodeName: 'Outlet 1' });
    const created = await api<{ item: { id: string; type: string; roomId: string | null } }>(
      `/api/items/${String(inside.nodeId)}`,
    );
    expect(created.item).toMatchObject({ type: 'outlet', roomId: own.room });
    // An outlet dropped outside every room outline stays a free marker.
    const outside = await addShape(floor.id, {
      kind: 'marker',
      points: [{ x: 1400, y: 1000 }],
      markerKind: 'outlet',
    });
    expect(outside).toMatchObject({ nodeType: null, nodeId: null, markerKind: 'outlet' });
  });

  it('creates a device of the dropped type inside a room, refusing a rack-only type or a non-marker', async () => {
    const own = await createSite(api, { client: 'Palette Co', room: 'Studio' });
    const floor = await addFloor(own.property);
    await addRoomOutline(floor.id, own.room);
    // A device type dropped inside the room raises a real device of that type.
    const dropped = await addShape(floor.id, {
      kind: 'marker',
      points: [{ x: 100, y: 100 }],
      markerKind: 'device',
      createType: 'camera',
    });
    expect(dropped).toMatchObject({ nodeType: 'item', markerKind: 'device', nodeName: 'Camera 1' });
    const created = await api<{ item: { type: string; roomId: string | null } }>(
      `/api/items/${String(dropped.nodeId)}`,
    );
    expect(created.item).toMatchObject({ type: 'camera', roomId: own.room });
    // A rack-only fitting is never dropped onto a room's floor.
    await addShape(
      floor.id,
      {
        kind: 'marker',
        points: [{ x: 120, y: 120 }],
        markerKind: 'device',
        createType: 'patch_panel',
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    // Only a marker creates a device.
    await addShape(
      floor.id,
      {
        kind: 'wall',
        points: [
          { x: 0, y: 0 },
          { x: 9, y: 0 },
        ],
        createType: 'switch',
      },
      HTTP_STATUS.BAD_REQUEST,
    );
  });

  it('moves a room device into the room its marker is dragged into, and leaves a racked one', async () => {
    const own = await createSite(api, { client: 'Inherit Co', room: 'Closet' });
    const { room: office } = await api<{ room: { id: string } }>(
      `/api/properties/${own.property}/rooms`,
      { method: 'POST', json: { name: 'Office', floor: '' } },
      HTTP_STATUS.CREATED,
    );
    const { item: device } = await api<{ item: { id: string } }>(
      `/api/rooms/${own.room}/items`,
      {
        method: 'POST',
        json: {
          type: 'access_point',
          name: 'AP 1',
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
    const floor = await addFloor(own.property);
    const closetRect = [
      { x: 0, y: 0 },
      { x: 600, y: 0 },
      { x: 600, y: 400 },
      { x: 0, y: 400 },
    ];
    const officeRect = [
      { x: 700, y: 0 },
      { x: 1300, y: 0 },
      { x: 1300, y: 400 },
      { x: 700, y: 400 },
    ];
    await addShape(floor.id, {
      kind: 'room',
      points: closetRect,
      nodeType: 'room',
      nodeId: own.room,
    });
    await addShape(floor.id, {
      kind: 'room',
      points: officeRect,
      nodeType: 'room',
      nodeId: office.id,
    });
    const marker = await addShape(floor.id, {
      kind: 'marker',
      points: [{ x: 100, y: 100 }],
      nodeType: 'item',
      nodeId: device.id,
      markerKind: 'device',
    });
    // Dragging the marker into the Office outline moves the device into Office.
    await api<{ shape: PlanShape }>(`/api/shapes/${marker.id}`, {
      method: 'PATCH',
      json: { points: [{ x: 1000, y: 200 }] },
    });
    const moved = await api<{ item: { roomId: string | null; rackId: string | null } }>(
      `/api/items/${device.id}`,
    );
    expect(moved.item).toMatchObject({ roomId: office.id, rackId: null });
    // A rack-mounted device is named on the plan but keeps its rack.
    await addShape(floor.id, {
      kind: 'marker',
      points: [{ x: 1000, y: 300 }],
      nodeType: 'item',
      nodeId: own.item,
      markerKind: 'device',
    });
    const racked = await api<{ item: { roomId: string | null; rackId: string | null } }>(
      `/api/items/${own.item}`,
    );
    expect(racked.item).toMatchObject({ roomId: null, rackId: own.rack });
  });

  it('files a device in the chosen room where outlines overlap, refuses a room the marker is not in, and re-checks markers when an outline is redrawn', async () => {
    const own = await createSite(api, { client: 'Overlap Co', room: 'Closet' });
    const { room: nook } = await api<{ room: { id: string } }>(
      `/api/properties/${own.property}/rooms`,
      { method: 'POST', json: { name: 'Nook', floor: '' } },
      HTTP_STATUS.CREATED,
    );
    const { room: office } = await api<{ room: { id: string } }>(
      `/api/properties/${own.property}/rooms`,
      { method: 'POST', json: { name: 'Office', floor: '' } },
      HTTP_STATUS.CREATED,
    );
    const floor = await addFloor(own.property);
    await addShape(floor.id, {
      kind: 'room',
      points: rectFrom(0, 600),
      nodeType: 'room',
      nodeId: own.room,
    });
    const nookOutline = await addShape(floor.id, {
      kind: 'room',
      points: rectFrom(400, 800),
      nodeType: 'room',
      nodeId: nook.id,
    });
    // Dropped where Closet and Nook overlap with no answer, the topmost (Nook) wins.
    const unasked = await addShape(floor.id, {
      kind: 'marker',
      points: [{ x: 500, y: 200 }],
      markerKind: 'device',
      createType: 'access_point',
    });
    expect(await deviceIn(unasked.nodeId ?? '')).toBe(nook.id);
    // With an answer, the device files in the room chosen.
    const asked = await addShape(floor.id, {
      kind: 'marker',
      points: [{ x: 500, y: 200 }],
      markerKind: 'device',
      createType: 'access_point',
      roomId: own.room,
    });
    expect(await deviceIn(asked.nodeId ?? '')).toBe(own.room);
    // A room the marker does not sit in is refused, on a create and on a move.
    await addShape(
      floor.id,
      {
        kind: 'marker',
        points: [{ x: 500, y: 200 }],
        markerKind: 'device',
        createType: 'access_point',
        roomId: office.id,
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    const { message } = await api<{ message: string }>(
      `/api/shapes/${asked.id}`,
      { method: 'PATCH', json: { points: [{ x: 500, y: 300 }], roomId: office.id } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(message).toBe('The marker does not sit inside that room’s outline');
    // Redrawing the Nook outline away from the markers re-checks them: both
    // now sit in Closet alone, so the one filed in Nook should move — but its
    // short ID (AP01) is already used in Closet, so it stays and is counted.
    const redraw = async (from: number, to: number) =>
      await api<{ shape: PlanShape; rehomed: number; held: number }>(
        `/api/shapes/${nookOutline.id}`,
        { method: 'PATCH', json: { points: rectFrom(from, to) } },
      );
    const clashed = await redraw(900, 1300);
    expect([clashed.rehomed, clashed.held]).toEqual([0, 1]);
    expect(await deviceIn(unasked.nodeId ?? '')).toBe(nook.id);
    // With a free short ID the same redraw moves it, and the reply counts it.
    await api(`/api/items/${unasked.nodeId ?? ''}`, {
      method: 'PATCH',
      json: { identifier: 'AP09' },
    });
    const redrawn = await redraw(900, 1300);
    expect([redrawn.rehomed, redrawn.held]).toEqual([1, 0]);
    expect(await deviceIn(unasked.nodeId ?? '')).toBe(own.room);
    expect(await deviceIn(asked.nodeId ?? '')).toBe(own.room);
    // Drawing it back over them: the topmost wins for both, so both move to Nook.
    const back = await redraw(400, 800);
    expect([back.rehomed, back.held]).toEqual([2, 0]);
    expect(await deviceIn(asked.nodeId ?? '')).toBe(nook.id);
    // Relabeling the outline moves nothing.
    const relabelled = await api<{ rehomed: number; held: number }>(
      `/api/shapes/${nookOutline.id}`,
      { method: 'PATCH', json: { label: 'The nook' } },
    );
    expect([relabelled.rehomed, relabelled.held]).toEqual([0, 0]);
  });

  it('needs the session for reading and writing floors and shapes', async () => {
    const floor = await addFloor(site.property);
    for (const [method, path, json] of [
      ['GET', `/api/properties/${site.property}/floors`, undefined],
      ['POST', `/api/properties/${site.property}/floors`, {}],
      ['GET', `/api/floors/${floor.id}/shapes`, undefined],
      [
        'POST',
        `/api/floors/${floor.id}/shapes`,
        {
          kind: 'wall',
          points: [
            { x: 0, y: 0 },
            { x: 1, y: 0 },
          ],
        },
      ],
    ] as const) {
      const anonymous = await call(path, { method, ...(json === undefined ? {} : { json }) });
      expect([method, path, anonymous.status]).toEqual([method, path, HTTP_STATUS.UNAUTHORIZED]);
    }
  });
});

// Markups say something about the plan (a freehand line, an arrow, a revision
// cloud); a punch pin records a task or a fault where it is, and may name the
// checklist step it belongs to.
describe('markups and punch pins', () => {
  let marked: Site;
  let floor: Floor;

  beforeAll(async () => {
    marked = await createSite(api, { client: 'Punch Co', room: 'Riser closet' });
    floor = await addFloor(marked.property);
  });

  it('draws each markup kind, which names no node and needs none', async () => {
    for (const [kind, points] of [
      [
        'line',
        [
          { x: 10, y: 10 },
          { x: 90, y: 40 },
        ],
      ],
      [
        'arrow',
        [
          { x: 10, y: 200 },
          { x: 200, y: 200 },
        ],
      ],
      [
        'cloud',
        [
          { x: 300, y: 300 },
          { x: 500, y: 300 },
          { x: 500, y: 450 },
        ],
      ],
    ] as const) {
      const shape = await addShape(floor.id, { kind, points, label: `${kind} markup` });
      expect([shape.kind, shape.nodeType, shape.label]).toEqual([kind, null, `${kind} markup`]);
    }
  });

  it('ties a punch pin to a step of its own property, and refuses another property’s', async () => {
    const { checklist } = await api<{ checklist: { id: string } }>(
      `/api/properties/${marked.property}/checklists`,
      { method: 'POST', json: { name: 'Commissioning', template: 'custom' } },
      HTTP_STATUS.CREATED,
    );
    const { item: step } = await api<{ item: { id: string; text: string } }>(
      `/api/checklists/${checklist.id}/items`,
      { method: 'POST', json: { text: 'Label every outlet' } },
      HTTP_STATUS.CREATED,
    );
    const pin = await addShape(floor.id, {
      kind: 'marker',
      points: [{ x: 120, y: 120 }],
      markerKind: 'punch',
      label: 'Faceplate cracked',
      checklistItemId: step.id,
    });
    expect(pin.checklistItemId).toBe(step.id);
    // The step's own words are read back, so a renamed step renames the pin's.
    expect(pin.checklistItemText).toBe('Label every outlet');
    // A punch pin names no node: it says where it is by sitting there.
    expect(pin.nodeType).toBeNull();

    const elsewhere = await createSite(api, { client: 'Other punch Co' });
    const { checklist: theirs } = await api<{ checklist: { id: string } }>(
      `/api/properties/${elsewhere.property}/checklists`,
      { method: 'POST', json: { name: 'Theirs', template: 'custom' } },
      HTTP_STATUS.CREATED,
    );
    const { item: theirStep } = await api<{ item: { id: string } }>(
      `/api/checklists/${theirs.id}/items`,
      { method: 'POST', json: { text: 'Not ours' } },
      HTTP_STATUS.CREATED,
    );
    const refused = await call(`/api/floors/${floor.id}/shapes`, {
      method: 'POST',
      cookie,
      json: {
        kind: 'marker',
        points: [{ x: 130, y: 130 }],
        markerKind: 'punch',
        checklistItemId: theirStep.id,
      },
    });
    expect(refused.status).toBe(HTTP_STATUS.BAD_REQUEST);

    // Only a punch pin stands for a step; an outlet marker has no task.
    const wrongKind = await call(`/api/floors/${floor.id}/shapes`, {
      method: 'POST',
      cookie,
      json: {
        kind: 'marker',
        points: [{ x: 140, y: 140 }],
        markerKind: 'outlet',
        checklistItemId: step.id,
      },
    });
    expect(wrongKind.status).toBe(HTTP_STATUS.BAD_REQUEST);

    // Deleting the checklist unties the pin and leaves it where it is: the
    // deficiency is still on the wall.
    await call(`/api/checklists/${checklist.id}`, { method: 'DELETE', cookie });
    const drawn = await shapesOn(floor.id);
    const after = drawn.find((shape) => shape.id === pin.id);
    expect(after?.checklistItemId).toBeNull();
    expect(after?.label).toBe('Faceplate cracked');
  });

  it('never moves a device for a markup or a punch pin, however it lands in a room', async () => {
    const own = await createSite(api, { client: 'Punch rooms Co', room: 'Plant room' });
    const ownFloor = await addFloor(own.property);
    await addRoomOutline(ownFloor.id, own.room);
    const other = await api<{ room: { id: string } }>(
      `/api/properties/${own.property}/rooms`,
      { method: 'POST', json: { name: 'Second room', floor: '' } },
      HTTP_STATUS.CREATED,
    );
    const { item } = await api<{ item: Item }>(
      `/api/rooms/${other.room.id}/items`,
      { method: 'POST', json: itemFixture(crypto.randomUUID(), 'access_point') },
      HTTP_STATUS.CREATED,
    );
    // A punch pin inside the outline carries no node, so nothing is re-homed.
    await addShape(ownFloor.id, {
      kind: 'marker',
      points: [{ x: 100, y: 100 }],
      markerKind: 'punch',
      label: 'Cable left loose',
    });
    expect(await deviceIn(item.id)).toBe(other.room.id);
  });
});

// Two matched points place a floor on the earth. Optional: a floor with no
// alignment reads and draws exactly as it did.
describe('placing a floor on the map', () => {
  it('stores the two points, reads them back, and can be unaligned again', async () => {
    const placed = await createSite(api, { client: 'Aligned Co' });
    const floor = await addFloor(placed.property);
    expect(floor.alignment).toBeNull();
    const alignment = {
      a: { point: { x: 0, y: 1000 }, latitude: 44.05, longitude: -123.09 },
      b: { point: { x: 1000, y: 1000 }, latitude: 44.05, longitude: -123.089 },
    };
    const aligned = await api<{ floor: Floor }>(`/api/floors/${floor.id}`, {
      method: 'PATCH',
      json: { alignment },
    });
    expect(aligned.floor.alignment).toEqual(alignment);
    // It survives an unrelated edit rather than being cleared by one.
    const renamed = await api<{ floor: Floor }>(`/api/floors/${floor.id}`, {
      method: 'PATCH',
      json: { name: 'Ground' },
    });
    expect(renamed.floor.alignment).toEqual(alignment);
    const cleared = await api<{ floor: Floor }>(`/api/floors/${floor.id}`, {
      method: 'PATCH',
      json: { alignment: null },
    });
    expect(cleared.floor.alignment).toBeNull();
  });

  it('refuses a coordinate that is not on the earth, and a point off the plan', async () => {
    const placed = await createSite(api, { client: 'Bad alignment Co' });
    const floor = await addFloor(placed.property);
    for (const alignment of [
      {
        a: { point: { x: 0, y: 0 }, latitude: 120, longitude: -123 },
        b: { point: { x: 10, y: 0 }, latitude: 44, longitude: -123 },
      },
      {
        a: { point: { x: 0, y: 0 }, latitude: 44, longitude: -123 },
        b: { point: { x: 10, y: 0 }, latitude: 44, longitude: -999 },
      },
      {
        a: { point: { x: -5, y: 0 }, latitude: 44, longitude: -123 },
        b: { point: { x: 10, y: 0 }, latitude: 44, longitude: -123 },
      },
    ]) {
      const refused = await call(`/api/floors/${floor.id}`, {
        method: 'PATCH',
        cookie,
        json: { alignment },
      });
      expect(refused.status).toBe(HTTP_STATUS.BAD_REQUEST);
    }
    const after = await api<{ floors: Floor[] }>(`/api/properties/${placed.property}/floors`);
    expect(after.floors[0]?.alignment).toBeNull();
  });
});

// A site is a floor whose plan is the picture from above. It is a floor in
// every other way, which is the whole point: the outdoor equipment is drawn,
// linked, and printed by the machinery the stories already use.
describe('the site as a floor', () => {
  it('names itself, takes an outdoor device in an external location, and prints as a site', async () => {
    const outdoors = await createSite(api, { client: 'Campus Co', room: 'Gate pedestal' });
    const floor = await addFloor(outdoors.property);
    expect([floor.kind, floor.name]).toEqual(['floor', 'Floor 1']);
    const siteFloor = await addFloor(outdoors.property, { kind: 'site' });
    expect([siteFloor.kind, siteFloor.name]).toEqual(['site', 'Site']);

    // An external location outlined on the site takes a dropped camera, exactly
    // as a room on a story does: the device is raised in that location and
    // files there in the tree.
    await api(
      `/api/rooms/${outdoors.room}`,
      { method: 'PATCH', json: { spaceType: 'external' } },
      HTTP_STATUS.OK,
    );
    await addRoomOutline(siteFloor.id, outdoors.room);
    const marker = await addShape(siteFloor.id, {
      kind: 'marker',
      points: [{ x: 100, y: 100 }],
      markerKind: 'camera',
      createType: 'camera',
    });
    expect(marker.nodeType).toBe('item');
    expect(marker.nodeId).not.toBeNull();
    expect(await deviceIn(marker.nodeId ?? '')).toBe(outdoors.room);

    // A site keeps its kind through a rename, and the report draws it as a site.
    const renamed = await api<{ floor: Floor }>(`/api/floors/${siteFloor.id}`, {
      method: 'PATCH',
      json: { name: 'Campus' },
    });
    expect([renamed.floor.kind, renamed.floor.name]).toEqual(['site', 'Campus']);
    const report = await call(`/api/properties/${outdoors.property}/report`, { cookie });
    expect(await report.text()).toContain('Site plan: Campus');
  });
});

// A floor is the level between a property and its rooms. A room points at one
// floor of its own property; the label it carried before stays beside it until
// someone chooses a floor for it.
describe('a room sits on a floor', () => {
  let storeys: Site;

  beforeAll(async () => {
    storeys = await createSite(api, { client: 'Stories Co', room: 'Ground reception' });
  });

  async function addRoom(body: unknown): Promise<Room> {
    const { room } = await api<{ room: Room }>(
      `/api/properties/${storeys.property}/rooms`,
      { method: 'POST', json: body },
      HTTP_STATUS.CREATED,
    );
    return room;
  }

  it('files a new room on a floor of its property and carries the floors on the tree', async () => {
    const floor = await addFloor(storeys.property, { name: 'Second' });
    const room = await addRoom({ name: 'Upstairs office', floor: '', floorId: floor.id });
    expect(room.floorId).toBe(floor.id);
    const read = await api<{ room: Room }>(`/api/rooms/${room.id}`);
    expect(read.room.floorId).toBe(floor.id);
    const tree = await api<{
      properties: { property: { id: string }; floors: Floor[] }[];
    }>(`/api/clients/${storeys.client}/tree`);
    const branch = tree.properties.find((entry) => entry.property.id === storeys.property);
    expect(branch?.floors.map((entry) => entry.name)).toContain('Second');
  });

  it('refuses a floor of another property, on the create and on the edit alike', async () => {
    const elsewhere = await createSite(api, { client: 'Other stories Co' });
    const foreignFloor = await addFloor(elsewhere.property, { name: 'Their ground' });
    const refused = await call(`/api/properties/${storeys.property}/rooms`, {
      method: 'POST',
      cookie,
      json: { name: 'Borrowed', floor: '', floorId: foreignFloor.id },
    });
    expect(refused.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const floor = await addFloor(storeys.property, { name: 'Third' });
    const room = await addRoom({ name: 'Moved about', floor: '', floorId: floor.id });
    const patched = await call(`/api/rooms/${room.id}`, {
      method: 'PATCH',
      cookie,
      json: { floorId: foreignFloor.id },
    });
    expect(patched.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const after = await api<{ room: Room }>(`/api/rooms/${room.id}`);
    expect(after.room.floorId).toBe(floor.id);
  });

  it('unfiles the room when its floor is deleted, and never deletes the room', async () => {
    const floor = await addFloor(storeys.property, { name: 'Doomed' });
    const room = await addRoom({ name: 'On the doomed floor', floor: '', floorId: floor.id });
    await call(`/api/floors/${floor.id}`, { method: 'DELETE', cookie });
    const after = await api<{ room: Room }>(`/api/rooms/${room.id}`);
    expect(after.room.floorId).toBeNull();
    expect(after.room.name).toBe('On the doomed floor');
  });

  it('clears the floor when the edit says so, and keeps the old free-text label', async () => {
    const floor = await addFloor(storeys.property, { name: 'Fourth' });
    const room = await addRoom({ name: 'Undecided', floor: 'the fourth', floorId: floor.id });
    const cleared = await api<{ room: Room }>(`/api/rooms/${room.id}`, {
      method: 'PATCH',
      json: { floorId: null },
    });
    expect(cleared.room.floorId).toBeNull();
    expect(cleared.room.floor).toBe('the fourth');
  });

  it('stores, updates, clears, and restricts camera field-of-view cones', async () => {
    const floor = await addFloor(storeys.property, { name: 'Camera floor' });
    // Non-camera markers refuse fov on create.
    const badCreate = await call(`/api/floors/${floor.id}/shapes`, {
      method: 'POST',
      cookie,
      json: {
        kind: 'marker',
        markerKind: 'ap',
        points: [{ x: 100, y: 100 }],
        fov: { heading: 90, angle: 90, range: 200 },
      },
    });
    expect(badCreate.status).toBe(HTTP_STATUS.BAD_REQUEST);

    // Out-of-bounds angle / heading rejected by schema.
    const badAngle = await call(`/api/floors/${floor.id}/shapes`, {
      method: 'POST',
      cookie,
      json: {
        kind: 'marker',
        markerKind: 'camera',
        points: [{ x: 100, y: 100 }],
        fov: { heading: 360, angle: 90, range: 200 },
      },
    });
    expect(badAngle.status).toBe(HTTP_STATUS.BAD_REQUEST);

    const created = await api<{ shape: PlanShape }>(
      `/api/floors/${floor.id}/shapes`,
      {
        method: 'POST',
        json: {
          kind: 'marker',
          markerKind: 'camera',
          points: [{ x: 250, y: 180 }],
          fov: { heading: 45, angle: 110, range: 260 },
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(created.shape.fov).toEqual({ heading: 45, angle: 110, range: 260 });

    const patched = await api<{ shape: PlanShape }>(`/api/shapes/${created.shape.id}`, {
      method: 'PATCH',
      json: { fov: { heading: 180, angle: 360, range: 300 } },
    });
    expect(patched.shape.fov).toEqual({ heading: 180, angle: 360, range: 300 });

    // Switching markerKind away from camera clears any stored FOV cone automatically.
    const converted = await api<{ shape: PlanShape }>(`/api/shapes/${created.shape.id}`, {
      method: 'PATCH',
      json: { markerKind: 'device' },
    });
    expect(converted.shape.fov).toBeNull();
  });
});
