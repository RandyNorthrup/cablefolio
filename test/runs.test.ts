// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { addItem, createPanelSite, itemHistory, listLinks, type Site } from './site.ts';
import type { CableDrop } from '../shared/schemas/cable-drop.ts';
import type { Connection } from '../shared/schemas/connection.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { ClientTree } from '../shared/schemas/responses.ts';
import type { Room } from '../shared/schemas/room.ts';

// A cable run with a device at both ends is a link between them, kept by the
// Worker: made when both ends are set, replaced when an end changes, refused
// when the link would break a rule, and gone with the run.

let cookie = '';
let api: ApiClient;
let site: Site;
let panel: Item;
let office: Room;
let edge: Item;
let camera: Item;
let ap: Item;

function run(overrides: Partial<CableDrop> = {}) {
  return {
    label: 'D-01',
    lengthValue: 45,
    lengthUnit: 'ft',
    cableType: 'cat6',
    terminationType: 'rj45_keystone',
    fromLocationText: '',
    fromNode: { type: 'item', id: panel.id, port: 1 },
    toNode: { type: 'item', id: edge.id, port: 2 },
    ...overrides,
  };
}

async function links(): Promise<Connection[]> {
  return await listLinks(api, site.client);
}

async function historyOf(itemId: string): Promise<string[]> {
  return await itemHistory(api, itemId);
}

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  const built = await createPanelSite(api, {
    client: 'Runs Co',
    property: 'Annex',
    room: 'Closet',
  });
  ({ site, panel, office, ap } = built);
  edge = await addItem(api, `/api/rooms/${office.id}`, 'switch', 'Edge', { portCount: 8 });
  camera = await addItem(api, `/api/rooms/${office.id}`, 'camera', 'Door cam', {});
});

describe('a run with a device at both ends', () => {
  let drop: CableDrop;

  it('links the two devices over the run, terminated as the run is', async () => {
    ({ drop } = await api<{ drop: CableDrop }>(
      `/api/rooms/${office.id}/drops`,
      { method: 'POST', json: run() },
      HTTP_STATUS.CREATED,
    ));
    expect(drop.toNode).toEqual({ type: 'item', id: edge.id, port: 2 });
    const made = await links();
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({
      a: { itemId: panel.id, port: 1 },
      b: { itemId: edge.id, port: 2 },
      medium: 'cable',
      termination: 'keystone',
      dropId: drop.id,
    });
    expect(await historyOf(edge.id)).toContain(
      'linked: Port 1 ↔ Edge port 2 over ethernet cable via D-01 (the run joins them)',
    );
    // The drop's detail names both ends
    const detail = await api<{ fromNodeName: string; toNodeName: string }>(`/api/drops/${drop.id}`);
    expect([detail.fromNodeName, detail.toNodeName]).toEqual(['Panel A', 'Edge']);
  });

  it('replaces the link when an end moves, and removes it when an end is cleared', async () => {
    await api(`/api/drops/${drop.id}`, {
      method: 'PATCH',
      json: { toNode: { type: 'item', id: edge.id, port: 5 } },
    });
    const moved = await links();
    expect(moved.map((link) => link.b.port)).toEqual([5]);
    expect(await historyOf(edge.id)).toContain(
      'unlinked: Port 1 ↔ Edge port 2 over ethernet cable via D-01 (the run changed)',
    );

    await api(`/api/drops/${drop.id}`, { method: 'PATCH', json: { toNode: null } });
    expect(await links()).toEqual([]);
    // A run to a device without ports links without one
    await api(`/api/drops/${drop.id}`, {
      method: 'PATCH',
      json: { toNode: { type: 'item', id: camera.id, port: null } },
    });
    const toCamera = await links();
    expect(toCamera.map((link) => [link.b.itemId, link.b.port])).toEqual([[camera.id, null]]);
  });

  it('refuses a run whose link a rule would refuse, leaving the run unchanged', async () => {
    const taken = await api<{ message: string }>(
      `/api/drops/${drop.id}`,
      { method: 'PATCH', json: { toNode: { type: 'item', id: edge.id, port: 99 } } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(taken.message).toContain('has only 8 ports');
    const same = await api<{ message: string }>(
      `/api/drops/${drop.id}`,
      { method: 'PATCH', json: { toNode: { type: 'item', id: panel.id, port: 3 } } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(same.message).toContain('same device');
    const elsewhere = await api<{ message: string }>(
      `/api/drops/${drop.id}`,
      { method: 'PATCH', json: { cableType: 'fiber_os2', terminationType: 'lc' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    // A camera takes no fiber, so a fiber run cannot end at it
    expect(elsewhere.message).toContain('would link its two ends');
    const still = await api<{ drop: CableDrop }>(`/api/drops/${drop.id}`);
    expect(still.drop.toNode).toEqual({ type: 'item', id: camera.id, port: null });
    expect(still.drop.cableType).toBe('cat6');
  });

  it('takes the link with it when the run is removed', async () => {
    await api(`/api/drops/${drop.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await links()).toEqual([]);
    expect(await historyOf(camera.id)).toContain(
      'unlinked: Port 1 ↔ Door cam over ethernet cable via D-01 (the run was removed)',
    );
  });

  it('links two devices in the same room or rack over a run between them', async () => {
    // A wall jack to a desk, or a panel to the switch beside it: the run is the cable.
    const { drop: inRack } = await api<{ drop: CableDrop }>(
      `/api/rooms/${site.room}/drops`,
      {
        method: 'POST',
        json: run({
          label: 'D-R1',
          fromNode: { type: 'item', id: panel.id, port: 2 },
          toNode: { type: 'item', id: site.item, port: null },
        }),
      },
      HTTP_STATUS.CREATED,
    );
    const withRun = await links();
    const made = withRun.find((link) => link.dropId === inRack.id);
    expect(made).toMatchObject({
      a: { itemId: panel.id, port: 2 },
      b: { itemId: site.item, port: null },
      medium: 'cable',
    });
    await api(`/api/drops/${inRack.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const without = await links();
    expect(without.some((link) => link.dropId === inRack.id)).toBe(false);
  });

  it('refuses a new run whose link is refused, without saving the run', async () => {
    const before = await api<{ drops: CableDrop[] }>(`/api/rooms/${office.id}`);
    const refused = await api<{ message: string }>(
      `/api/rooms/${office.id}/drops`,
      {
        method: 'POST',
        // Fiber to a camera, which takes none
        json: run({
          label: 'D-02',
          cableType: 'fiber_os2',
          terminationType: 'lc',
          fromNode: { type: 'item', id: panel.id, port: 3 },
          toNode: { type: 'item', id: camera.id, port: null },
        }),
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(refused.message).toContain('would link its two ends');
    const after = await api<{ drops: CableDrop[] }>(`/api/rooms/${office.id}`);
    expect(after.drops).toHaveLength(before.drops.length);
  });
});

describe('run color and status', () => {
  let spare: CableDrop;

  it('keeps a color, defaults to active, and refuses a color off the palette', async () => {
    const { drop } = await api<{ drop: CableDrop }>(
      `/api/rooms/${office.id}/drops`,
      {
        method: 'POST',
        json: {
          label: 'D-C1',
          lengthValue: 30,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: '',
          fromNode: { type: 'room', id: site.room, port: null },
          toNode: null,
          color: 'green',
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(drop.color).toBe('green');
    expect(drop.status).toBe('active');
    const { drop: plain } = await api<{ drop: CableDrop }>(
      `/api/rooms/${office.id}/drops`,
      {
        method: 'POST',
        json: {
          label: 'D-C2',
          lengthValue: null,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: 'Under the floor',
          fromNode: null,
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(plain.color).toBeNull();
    await api(
      `/api/drops/${plain.id}`,
      { method: 'PATCH', json: { color: 'teal' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    const tree = await api<ClientTree>(`/api/clients/${site.client}/tree`);
    const drops = tree.properties.flatMap((property) =>
      property.rooms.flatMap((room) => room.drops),
    );
    expect(drops.map((entry) => [entry.label, entry.color, entry.status])).toEqual([
      ['D-C1', 'green', 'active'],
      ['D-C2', null, 'active'],
    ]);
  });

  it('a spare run with a device at both ends links nothing until it is made active', async () => {
    ({ drop: spare } = await api<{ drop: CableDrop }>(
      `/api/rooms/${office.id}/drops`,
      {
        method: 'POST',
        json: {
          label: 'D-03',
          lengthValue: null,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: '',
          fromNode: { type: 'item', id: panel.id, port: 3 },
          toNode: { type: 'item', id: ap.id, port: null },
          status: 'spare',
        },
      },
      HTTP_STATUS.CREATED,
    ));
    expect(spare.status).toBe('spare');
    expect(await links()).toEqual([]);

    const { drop: active } = await api<{ drop: CableDrop }>(`/api/drops/${spare.id}`, {
      method: 'PATCH',
      json: { status: 'active' },
    });
    expect(active.status).toBe('active');
    const made = await links();
    expect(made.map((entry) => entry.dropId)).toEqual([spare.id]);

    await api(`/api/drops/${spare.id}`, { method: 'PATCH', json: { status: 'spare' } });
    expect(await links()).toEqual([]);
  });

  it('a spare run still holds the panel port it is punched down on', async () => {
    const taken = await api<{ message: string }>(
      `/api/rooms/${office.id}/drops`,
      {
        method: 'POST',
        json: {
          label: 'D-04',
          lengthValue: null,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: '',
          fromNode: { type: 'item', id: panel.id, port: 3 },
          toNode: null,
        },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(taken.message).toContain('already in use');
  });
});

describe('a run’s test result', () => {
  it('starts untested, takes the day, result, and measured length, and records each change', async () => {
    const { drop } = await api<{ drop: CableDrop }>(
      `/api/rooms/${office.id}/drops`,
      { method: 'POST', json: run({ label: 'T-01', fromNode: null, toNode: null }) },
      HTTP_STATUS.CREATED,
    );
    expect([drop.testedOn, drop.testResult, drop.measuredLength]).toEqual([null, '', null]);

    const { drop: tested } = await api<{ drop: CableDrop }>(`/api/drops/${drop.id}`, {
      method: 'PATCH',
      json: { testedOn: '2026-09-01', testResult: 'pass', measuredLength: 44.5 },
    });
    expect([tested.testedOn, tested.testResult, tested.measuredLength]).toEqual([
      '2026-09-01',
      'pass',
      44.5,
    ]);
    const { drop: read } = await api<{ drop: CableDrop }>(`/api/drops/${drop.id}`);
    expect(read.testResult).toBe('pass');
    const { changes } = await api<{ changes: { summary: string; fields: unknown[] }[] }>(
      `/api/drops/${drop.id}/history`,
    );
    expect(changes[0]).toMatchObject({
      summary: 'Tested on, Test result, Measured length',
      fields: [
        { label: 'Tested on', before: '', after: '2026-09-01' },
        { label: 'Test result', before: 'Not recorded', after: 'Pass' },
        { label: 'Measured length', before: '', after: '44.5' },
      ],
    });
    // A patch that leaves the test alone keeps it; a bad day or result is refused.
    const { drop: relabelled } = await api<{ drop: CableDrop }>(`/api/drops/${drop.id}`, {
      method: 'PATCH',
      json: { label: 'T-01b' },
    });
    expect(relabelled.testedOn).toBe('2026-09-01');
    await api(
      `/api/drops/${drop.id}`,
      { method: 'PATCH', json: { testedOn: '1 Sept 2026' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await api(
      `/api/drops/${drop.id}`,
      { method: 'PATCH', json: { testResult: 'ok' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    // The result can be cleared again.
    const { drop: cleared } = await api<{ drop: CableDrop }>(`/api/drops/${drop.id}`, {
      method: 'PATCH',
      json: { testedOn: null, testResult: '', measuredLength: null },
    });
    expect([cleared.testedOn, cleared.testResult, cleared.measuredLength]).toEqual([
      null,
      '',
      null,
    ]);
    // The room's report states the test in the drops table.
    await api(`/api/drops/${drop.id}`, {
      method: 'PATCH',
      json: { testedOn: '2026-09-03', testResult: 'marginal', measuredLength: 50 },
    });
    const reply = await call(`/api/properties/${site.property}/report`, { cookie });
    const report = await reply.text();
    expect(report).toContain(
      '<td data-label="Test">Tested <span class="nobr">2026-09-03</span> · Marginal · measured 50 ft</td>',
    );
  });
});

// A length accepted from the plan is recorded as coming from the plan, so the
// record never reads like one somebody measured with a tape.
describe('a length taken from the floor plan', () => {
  it('writes its own history row, and refuses the flag without a length', async () => {
    const { drop } = await api<{ drop: CableDrop }>(
      `/api/rooms/${office.id}/drops`,
      { method: 'POST', json: run({ label: 'D-PLAN', lengthValue: null }) },
      HTTP_STATUS.CREATED,
    );
    const accepted = await api<{ drop: CableDrop }>(`/api/drops/${drop.id}`, {
      method: 'PATCH',
      json: { lengthValue: 12.5, lengthUnit: 'ft', lengthFromPlan: true },
    });
    expect(accepted.drop.lengthValue).toBe(12.5);
    const history = await api<{
      changes: { action: string; summary: string; nodeId: string }[];
    }>(`/api/history?nodeType=drop&nodeId=${drop.id}`);
    const mine = history.changes.filter((change) => change.nodeId === drop.id);
    const estimated = mine.find((change) => change.action === 'length_estimated');
    expect(estimated?.summary).toBe('Length 12.5 ft taken from the floor plan');
    // And the generic edit row was not written beside it: one action, one row.
    expect(mine.filter((change) => change.action === 'updated')).toHaveLength(0);

    // The flag only says where a length came from; without one it says nothing.
    const refused = await call(`/api/drops/${drop.id}`, {
      method: 'PATCH',
      cookie,
      json: { lengthFromPlan: true },
    });
    expect(refused.status).toBe(HTTP_STATUS.BAD_REQUEST);
  });
});
