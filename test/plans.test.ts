// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../shared/constants.ts';
import { listPinsOfPlans } from '../worker/db/plan-pins.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { pngHeader } from './images.ts';
import { addItem, attachmentForm, createSite, nodeHistory, type Site } from './site.ts';
import type { Attachment } from '../shared/schemas/attachment.ts';
import type { CableDrop } from '../shared/schemas/cable-drop.ts';
import type { PlanPin } from '../shared/schemas/plan.ts';
import type { ExportBody } from '../worker/db/export.ts';

// Pins on a floor plan against the real Worker with the local D1: placing,
// moving, and removing one; the refusals (a position off the image, a node
// that is not under the plan's node, a file that is not a plan image, no
// session); the change history on the pinned node; the cascades, both when
// the node goes and when the plan does; and the export rows.

const PLAN = pngHeader(1200, 800);
const PDF = new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');

let cookie = '';
let api: ApiClient;
let site: Site;
let plan: Attachment;

async function upload(path: string, body: FormData): Promise<Attachment> {
  const reply = await api<{ attachment: Attachment }>(
    path,
    { method: 'POST', body },
    HTTP_STATUS.CREATED,
  );
  return reply.attachment;
}

/** Upload a PNG as a plan on a node and return the attachment. */
async function uploadPlan(segment: string, id: string, filename: string): Promise<Attachment> {
  return await upload(`/api/${segment}/${id}/attachments`, attachmentForm(PLAN, filename, 'plan'));
}

function pinPath(planId: string, nodeType: string, nodeId: string): string {
  return `/api/attachments/${planId}/pins/${nodeType}/${nodeId}`;
}

async function place(
  planId: string,
  nodeType: string,
  nodeId: string,
  body: unknown,
  expected: number = HTTP_STATUS.OK,
): Promise<PlanPin> {
  const reply = await api<{ pin: PlanPin }>(
    pinPath(planId, nodeType, nodeId),
    { method: 'PUT', json: body },
    expected,
  );
  return reply.pin;
}

async function pinsOn(planId: string): Promise<PlanPin[]> {
  const { pins } = await api<{ pins: PlanPin[] }>(`/api/attachments/${planId}/pins`);
  return pins;
}

/** A plan's pins reduced to one value each, in the order the plan lists them. */
async function pinsBy<T>(planId: string, pick: (pin: PlanPin) => T): Promise<T[]> {
  const pins = await pinsOn(planId);
  return pins.map((pin) => pick(pin));
}

/** A cable run in the given room, so a run can be pinned like a device. */
async function addDrop(roomId: string, label: string): Promise<CableDrop> {
  const { drop } = await api<{ drop: CableDrop }>(
    `/api/rooms/${roomId}/drops`,
    {
      method: 'POST',
      json: {
        label,
        lengthValue: null,
        lengthUnit: 'ft',
        cableType: 'cat6',
        terminationType: 'rj45_keystone',
        fromLocationText: '',
        fromNode: null,
      },
    },
    HTTP_STATUS.CREATED,
  );
  return drop;
}

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  site = await createSite(api, { client: 'Plan Co', room: 'Ground floor', item: 'Core switch' });
  plan = await uploadPlan('rooms', site.room, 'ground-floor.png');
});

describe('placing a pin', () => {
  it('puts a device on the plan with its name and path, and moves it in place', async () => {
    const placed = await place(plan.id, 'item', site.item, { x: 0.25, y: 0.75 });
    expect(placed).toMatchObject({
      attachmentId: plan.id,
      nodeType: 'item',
      nodeId: site.item,
      x: 0.25,
      y: 0.75,
      name: 'Core switch',
    });
    expect(placed.path.map((entry) => entry.type)).toEqual([
      'client',
      'property',
      'room',
      'rack',
      'item',
    ]);
    expect(await pinsOn(plan.id)).toHaveLength(1);
    expect(await nodeHistory(api, 'items', site.item)).toContain(
      'pin_placed: Pinned on ground-floor.png',
    );

    const moved = await place(plan.id, 'item', site.item, { x: 0.5, y: 0.5 });
    expect([moved.id, moved.x, moved.y]).toEqual([placed.id, 0.5, 0.5]);
    // One node keeps one pin per plan however often it is placed.
    expect(await pinsOn(plan.id)).toHaveLength(1);
    expect(await nodeHistory(api, 'items', site.item)).toContain(
      'pin_moved: Pin moved on ground-floor.png',
    );
    expect(Date.parse(moved.updatedAt)).toBeGreaterThanOrEqual(Date.parse(moved.createdAt));
  });

  it('pins a rack and a run as well as a device, oldest pin first', async () => {
    const own = await createSite(api, { client: 'Plan Order Co', rack: 'Rack B' });
    const ownPlan = await uploadPlan('rooms', own.room, 'order.png');
    const drop = await addDrop(own.room, 'D-11');
    await place(ownPlan.id, 'rack', own.rack, { x: 0.1, y: 0.1 });
    await place(ownPlan.id, 'drop', drop.id, { x: 0.2, y: 0.2 });
    await place(ownPlan.id, 'item', own.item, { x: 0.3, y: 0.3 });
    expect(await pinsBy(ownPlan.id, (pin) => [pin.nodeType, pin.name])).toEqual([
      ['rack', 'Rack B'],
      ['drop', 'D-11'],
      ['item', 'Core switch'],
    ]);
    // A report asks for the pins of every plan at once, however many there are.
    const others = Array.from({ length: 150 }, () => crypto.randomUUID());
    const reported = await listPinsOfPlans(env.DB, [...others, ownPlan.id]);
    expect(reported.map((pin) => pin.name)).toEqual(['Rack B', 'D-11', 'Core switch']);
  });

  it('refuses a position off the image and a body that is not just x and y', async () => {
    for (const body of [
      { x: -0.01, y: 0.5 },
      { x: 0.5, y: 1.01 },
      { x: 0.5 },
      { x: 0.5, y: 0.5, z: 0.5 },
      { x: '0.5', y: 0.5 },
    ]) {
      await place(plan.id, 'item', site.item, body, HTTP_STATUS.BAD_REQUEST);
    }
    // The schema names the range; the table's CHECK would only answer a
    // generic 400, so the issue proves the shared rule ran.
    const offImage = await api<{ issues?: readonly { message: string }[] }>(
      pinPath(plan.id, 'item', site.item),
      { method: 'PUT', json: { x: 0.5, y: 1.01 } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(offImage.issues?.[0]?.message).toBe('A pin sits between 0 and 1');
    // The edges of the picture are still on it.
    expect(await place(plan.id, 'item', site.item, { x: 0, y: 1 })).toMatchObject({ x: 0, y: 1 });
  });

  it('refuses a node that is not under the plan’s node, and one that is not there at all', async () => {
    const elsewhere = await createSite(api, { client: 'Other Co', item: 'Their switch' });
    const refused = await call(pinPath(plan.id, 'item', elsewhere.item), {
      method: 'PUT',
      json: { x: 0.5, y: 0.5 },
      cookie,
    });
    expect(refused.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await refused.json()).toMatchObject({ error: API_ERROR.VALIDATION });
    await place(plan.id, 'item', crypto.randomUUID(), { x: 0.5, y: 0.5 }, HTTP_STATUS.NOT_FOUND);
    // A room is what a plan is of; the path itself refuses it.
    await place(plan.id, 'room', site.room, { x: 0.5, y: 0.5 }, HTTP_STATUS.BAD_REQUEST);
    expect(await pinsBy(plan.id, (pin) => pin.nodeId)).not.toContain(elsewhere.item);
  });

  it('reaches the whole property from a plan on the property, and only its own room from a room plan', async () => {
    const own = await createSite(api, { client: 'Plan Scope Co', room: 'Front office' });
    const { room: back } = await api<{ room: { id: string } }>(
      `/api/properties/${own.property}/rooms`,
      { method: 'POST', json: { name: 'Back office', floor: '' } },
      HTTP_STATUS.CREATED,
    );
    const backSwitch = await addItem(api, `/api/rooms/${back.id}`, 'switch', 'Back switch');
    const roomPlan = await uploadPlan('rooms', own.room, 'front.png');
    const propertyPlan = await uploadPlan('properties', own.property, 'whole-site.png');

    // The front-office plan does not reach the back office…
    await place(roomPlan.id, 'item', backSwitch.id, { x: 0.5, y: 0.5 }, HTTP_STATUS.BAD_REQUEST);
    // …but the property plan reaches both rooms.
    await place(propertyPlan.id, 'item', backSwitch.id, { x: 0.5, y: 0.5 });
    await place(propertyPlan.id, 'item', own.item, { x: 0.2, y: 0.2 });
    expect(await pinsBy(propertyPlan.id, (pin) => pin.name)).toEqual([
      'Back switch',
      'Core switch',
    ]);

    // A sub-room of the plan's room is under it, so its devices pin.
    const { room: cupboard } = await api<{ room: { id: string } }>(
      `/api/rooms/${own.room}/rooms`,
      { method: 'POST', json: { name: 'Cupboard', floor: '' } },
      HTTP_STATUS.CREATED,
    );
    const ap = await addItem(api, `/api/rooms/${cupboard.id}`, 'access_point', 'Lobby AP');
    await place(roomPlan.id, 'item', ap.id, { x: 0.4, y: 0.4 });
    expect(await pinsBy(roomPlan.id, (pin) => pin.name)).toEqual(['Lobby AP']);
  });

  it('refuses a file that is not a plan image, and an unknown file', async () => {
    const own = await createSite(api, { client: 'Plan Kind Co' });
    const pdf = await upload(
      `/api/rooms/${own.room}/attachments`,
      attachmentForm(PDF, 'plan.pdf', 'plan'),
    );
    const image = await upload(
      `/api/rooms/${own.room}/attachments`,
      attachmentForm(PLAN, 'photo.png', 'other'),
    );
    for (const attachment of [pdf, image]) {
      const refused = await call(pinPath(attachment.id, 'item', own.item), {
        method: 'PUT',
        json: { x: 0.5, y: 0.5 },
        cookie,
      });
      expect([attachment.filename, refused.status]).toEqual([
        attachment.filename,
        HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE,
      ]);
      expect(await refused.json()).toMatchObject({ error: API_ERROR.UNSUPPORTED_MEDIA_TYPE });
      await api(`/api/attachments/${attachment.id}/pins`, {}, HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE);
    }
    await api(`/api/attachments/${crypto.randomUUID()}/pins`, {}, HTTP_STATUS.NOT_FOUND);
  });

  it('needs the session for reading and for writing', async () => {
    for (const [method, json] of [
      ['GET', undefined],
      ['PUT', { x: 0.5, y: 0.5 }],
      ['DELETE', undefined],
    ] as const) {
      const path =
        method === 'GET' ? `/api/attachments/${plan.id}/pins` : pinPath(plan.id, 'item', site.item);
      const anonymous = await call(path, { method, ...(json === undefined ? {} : { json }) });
      expect([method, anonymous.status]).toEqual([method, HTTP_STATUS.UNAUTHORIZED]);
    }
  });
});

describe('removing a pin', () => {
  it('takes it off the plan and records it, and 404s when there was none', async () => {
    const own = await createSite(api, { client: 'Plan Remove Co', item: 'Edge switch' });
    const ownPlan = await uploadPlan('rooms', own.room, 'remove.png');
    await place(ownPlan.id, 'item', own.item, { x: 0.5, y: 0.5 });
    await api(pinPath(ownPlan.id, 'item', own.item), { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await pinsOn(ownPlan.id)).toEqual([]);
    expect(await nodeHistory(api, 'items', own.item)).toContain(
      'pin_removed: Pin removed from remove.png',
    );
    await api(pinPath(ownPlan.id, 'item', own.item), { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
  });
});

describe('pins elsewhere', () => {
  it('goes with the node when the node is deleted, and with the plan when the plan is', async () => {
    const own = await createSite(api, { client: 'Plan Cascade Co', item: 'Doomed switch' });
    const ownPlan = await uploadPlan('properties', own.property, 'cascade.png');
    const drop = await addDrop(own.room, 'D-99');
    await place(ownPlan.id, 'item', own.item, { x: 0.1, y: 0.1 });
    await place(ownPlan.id, 'rack', own.rack, { x: 0.2, y: 0.2 });
    await place(ownPlan.id, 'drop', drop.id, { x: 0.3, y: 0.3 });
    expect(await pinsOn(ownPlan.id)).toHaveLength(3);

    // A drop has nothing beneath it, so its own delete clears its pin.
    await api(`/api/drops/${drop.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await pinsBy(ownPlan.id, (pin) => pin.nodeType)).toEqual(['item', 'rack']);

    // Deleting the item takes its pin; deleting the room takes the rack's.
    await api(`/api/items/${own.item}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await pinsBy(ownPlan.id, (pin) => pin.nodeType)).toEqual(['rack']);
    await api(`/api/rooms/${own.room}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await pinsOn(ownPlan.id)).toEqual([]);

    // Deleting the plan for good takes whatever pins it still had.
    const kept = await createSite(api, { client: 'Plan Delete Co', item: 'Kept switch' });
    const keptPlan = await uploadPlan('rooms', kept.room, 'delete.png');
    await place(keptPlan.id, 'item', kept.item, { x: 0.4, y: 0.4 });
    await api(
      `/api/attachments/${keptPlan.id}/archive`,
      { method: 'POST', json: { reason: 'Replaced' } },
      HTTP_STATUS.OK,
    );
    await api(`/api/attachments/${keptPlan.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(
      await env.DB.prepare('SELECT count(*) AS n FROM plan_pins WHERE attachment_id = ?1')
        .bind(keptPlan.id)
        .first<{ n: number }>(),
    ).toEqual({ n: 0 });
    // The device the pin named is untouched.
    await api(`/api/items/${kept.item}`);
  });

  it('appears in the export as rows of its own', async () => {
    const own = await createSite(api, { client: 'Plan Export Co', item: 'Exported switch' });
    const ownPlan = await uploadPlan('rooms', own.room, 'export.png');
    const pin = await place(ownPlan.id, 'item', own.item, { x: 0.125, y: 0.875 });
    const body = await api<ExportBody>('/api/export');
    const row = body.tables.plan_pins.find((entry) => entry['id'] === pin.id);
    expect(row).toEqual({
      id: pin.id,
      attachmentId: ownPlan.id,
      nodeType: 'item',
      nodeId: own.item,
      x: 0.125,
      y: 0.875,
      createdAt: pin.createdAt,
      updatedAt: pin.updatedAt,
    });
    // The export carries positions, never the plan's bytes.
    expect(JSON.stringify(body)).not.toContain('PNG');
  });

  it('draws the plan into the report with numbered markers and a legend', async () => {
    const own = await createSite(api, { client: 'Plan Report Co', item: 'Report switch' });
    const ownPlan = await uploadPlan('rooms', own.room, 'report-plan.png');
    const drop = await addDrop(own.room, 'D-42');
    await place(ownPlan.id, 'item', own.item, { x: 0.25, y: 0.5 });
    await place(ownPlan.id, 'drop', drop.id, { x: 0.75, y: 0.5 });
    const reply = await call(`/api/properties/${own.property}/report`, { cookie });
    const report = await reply.text();
    expect(report).toContain('data:image/png;base64,');
    expect(report).toContain('cx="25%" cy="50%"');
    expect(report).toContain('report-plan.png — 1 Report switch · 2 D-42');
    // The bytes are embedded, never a link the reader has no session for.
    expect(report).not.toContain(`/api/attachments/${ownPlan.id}/file`);
  });
});
