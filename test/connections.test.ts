// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { BLANK_LINK_DETAILS } from '../shared/schemas/connection.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import {
  addItem,
  addRoom,
  createPanelSite,
  createSite,
  DEVICE,
  itemHistory,
  listLinks,
  nodeHistory,
  type PanelSite,
  type Site,
} from './site.ts';
import type { CableDrop } from '../shared/schemas/cable-drop.ts';
import type { Connection, ConnectionInput } from '../shared/schemas/connection.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { Room } from '../shared/schemas/room.ts';

// Links between devices against the real Worker: the shared rules decide
// what may be joined, and the routes consume ports and cable runs so a
// second link cannot take what the first one holds.

/** Keeps the expected rule-gap warning out of the test output; the spy still records it. */
function silence(): void {
  // Nothing to write.
}

let cookie = '';
let api: ApiClient;
let site: Site;
let panel: Item;
let router: Item;
let apInCloset: Item;
let reception: Room;
let apInReception: Item;
let runToReception: CableDrop;

function link(overrides: Partial<ConnectionInput>): ConnectionInput {
  return {
    a: { itemId: site.item, port: 1 },
    b: { itemId: panel.id, port: 1 },
    medium: 'cable',
    fiberMode: null,
    termination: 'rj45',
    dropId: null,
    ...BLANK_LINK_DETAILS,
    notes: '',
    ...overrides,
  };
}

async function create(input: ConnectionInput, expected: number = HTTP_STATUS.CREATED) {
  return await api<{ connection: Connection; message?: string }>(
    `/api/clients/${site.client}/connections`,
    { method: 'POST', json: input },
    expected,
  );
}

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  site = await createSite(api, { client: 'Links Co', room: 'Closet', item: 'Core' });
  await api(`/api/items/${site.item}`, {
    method: 'PATCH',
    json: { ...DEVICE, type: 'switch', name: 'Core', details: { portCount: 8 } },
  });
  panel = await addItem(api, `/api/racks/${site.rack}`, 'patch_panel', 'Panel', { portCount: 4 });
  router = await addItem(api, `/api/racks/${site.rack}`, 'router', 'Gateway', { wifi: true });
  apInCloset = await addItem(api, `/api/rooms/${site.room}`, 'access_point', 'AP closet');
  ({ room: reception } = await api<{ room: Room }>(
    `/api/properties/${site.property}/rooms`,
    { method: 'POST', json: { name: 'Reception', floor: '' } },
    HTTP_STATUS.CREATED,
  ));
  apInReception = await addItem(api, `/api/rooms/${reception.id}`, 'access_point', 'AP reception');
  ({ drop: runToReception } = await api<{ drop: CableDrop }>(
    `/api/rooms/${reception.id}/drops`,
    {
      method: 'POST',
      json: {
        label: 'D-01',
        lengthValue: 60,
        lengthUnit: 'ft',
        cableType: 'cat6',
        terminationType: 'rj45_keystone',
        fromLocationText: '',
        fromNode: { type: 'item', id: panel.id, port: 2 },
      },
    },
    HTTP_STATUS.CREATED,
  ));
});

describe('links between devices', () => {
  it('starts with none', async () => {
    const { connections } = await api<{ connections: Connection[] }>(
      `/api/clients/${site.client}/connections`,
    );
    expect(connections).toEqual([]);
  });

  it('joins a switch port to a panel port in the same rack, then holds both ports', async () => {
    const { connection } = await create(link({}));
    expect(connection.a).toEqual({ itemId: site.item, port: 1 });
    expect(connection.b).toEqual({ itemId: panel.id, port: 1 });
    expect(connection.termination).toBe('rj45');

    const again = await create(link({ b: { itemId: panel.id, port: 3 } }), HTTP_STATUS.BAD_REQUEST);
    expect(again.message).toBe('Port 1 on Core is already in use');
    const mirrored = await create(
      link({ a: { itemId: site.item, port: 2 }, b: { itemId: panel.id, port: 1 } }),
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(mirrored.message).toBe('Port 1 on Panel is already in use');
  });

  it('records and returns a direct link’s label, cable, color, length, status, and verdict (I1/I4)', async () => {
    const { connection } = await create(
      link({
        a: { itemId: site.item, port: 5 },
        b: { itemId: apInCloset.id, port: null },
        label: 'PP1-1',
        cableType: 'cat6a',
        color: 'green',
        lengthValue: 12.5,
        lengthUnit: 'm',
        linkStatus: 'planned',
        testedOn: '2026-09-02',
        testResult: 'pass',
      }),
    );
    expect({
      label: connection.label,
      cableType: connection.cableType,
      color: connection.color,
      lengthValue: connection.lengthValue,
      lengthUnit: connection.lengthUnit,
      linkStatus: connection.linkStatus,
      testedOn: connection.testedOn,
      testResult: connection.testResult,
    }).toEqual({
      label: 'PP1-1',
      cableType: 'cat6a',
      color: 'green',
      lengthValue: 12.5,
      lengthUnit: 'm',
      linkStatus: 'planned',
      testedOn: '2026-09-02',
      testResult: 'pass',
    });
    // The stored row round-trips through the list read with its new fields.
    const { connections } = await api<{ connections: Connection[] }>(
      `/api/clients/${site.client}/connections`,
    );
    expect(connections.find((entry) => entry.id === connection.id)?.cableType).toBe('cat6a');
    // Leave the client as it was for the later count assertions.
    await api(`/api/connections/${connection.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('lands a run behind a patched port, refuses a second landing, and stays within the panel', async () => {
    const taken = await api<{ drop: CableDrop }>(
      `/api/rooms/${reception.id}/drops`,
      {
        method: 'POST',
        json: {
          label: 'D-02',
          lengthValue: null,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: '',
          fromNode: { type: 'item', id: panel.id, port: 1 },
        },
      },
      HTTP_STATUS.CREATED,
    );
    // A run may land at the rear of a port whose front is already patched to the switch.
    expect(taken.drop.fromNode).toEqual({ type: 'item', id: panel.id, port: 1 });
    const doubled = await api<{ message: string }>(
      `/api/rooms/${reception.id}/drops`,
      {
        method: 'POST',
        json: {
          label: 'D-03',
          lengthValue: null,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: '',
          fromNode: { type: 'item', id: panel.id, port: 2 },
        },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(doubled.message).toBe('Port 2 on Panel is already in use');
    const beyond = await api<{ message: string }>(
      `/api/drops/${runToReception.id}`,
      { method: 'PATCH', json: { fromNode: { type: 'item', id: panel.id, port: 9 } } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(beyond.message).toBe('Panel has only 4 ports');
    // Re-saving the drop on its own port is fine: it does not compete with itself.
    await api(`/api/drops/${runToReception.id}`, {
      method: 'PATCH',
      json: { fromNode: { type: 'item', id: panel.id, port: 2 } },
    });
  });

  it('carries a link between rooms over the drop, on the port the drop lands on, once', async () => {
    const wrongPort = await create(
      link({
        a: { itemId: apInReception.id, port: null },
        b: { itemId: panel.id, port: 3 },
        termination: 'keystone',
        dropId: runToReception.id,
      }),
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(wrongPort.message).toBe('D-01 lands on port 2; use that port');
    const { connection } = await create(
      link({
        a: { itemId: apInReception.id, port: null },
        b: { itemId: panel.id, port: 2 },
        termination: 'keystone',
        dropId: runToReception.id,
      }),
    );
    expect(connection.dropId).toBe(runToReception.id);
    // The run takes the link's far device as its destination, and the
    // link stands as made rather than being unlinked and made again for the run.
    const detail = await api<{ drop: CableDrop; toNodeName: string | null }>(
      `/api/drops/${runToReception.id}`,
    );
    expect(detail.drop.toNode).toEqual({ type: 'item', id: apInReception.id, port: null });
    expect(detail.toNodeName).toBe('AP reception');
    const all = await listLinks(api, site.client);
    const over = all.filter((entry) => entry.dropId === runToReception.id);
    expect(over.map((entry) => entry.id)).toEqual([connection.id]);
    expect(await nodeHistory(api, 'drops', runToReception.id)).toContain('updated: Goes to');
    const apHistory = await itemHistory(api, apInReception.id);
    expect(apHistory.filter((line) => line.startsWith('unlinked:'))).toEqual([]);
    const reused = await create(
      link({
        a: { itemId: apInCloset.id, port: null },
        b: { itemId: panel.id, port: 4 },
        termination: 'keystone',
        dropId: runToReception.id,
      }),
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(reused.message).toBe(
      'That cable run does not run between these two devices with ethernet cable',
    );
  });

  it('needs a fiber mode and LC or SC on a fiber link', async () => {
    const noMode = await create(
      link({
        a: { itemId: site.item, port: 2 },
        b: { itemId: router.id, port: null },
        medium: 'fiber',
        termination: 'lc',
      }),
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(noMode.message).toBe('Choose single-mode or multi-mode for the fiber');
    const rj45 = await create(
      link({
        a: { itemId: site.item, port: 2 },
        b: { itemId: router.id, port: null },
        medium: 'fiber',
        fiberMode: 'single_mode',
        termination: 'rj45',
      }),
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(rj45.message).toBe('Choose how the fiber is terminated (LC or SC)');
    const { connection } = await create(
      link({
        a: { itemId: site.item, port: 2 },
        b: { itemId: router.id, port: null },
        medium: 'fiber',
        fiberMode: 'single_mode',
        termination: 'sc',
      }),
    );
    expect(connection.fiberMode).toBe('single_mode');
  });

  it('meshes an access point with a Wi-Fi router, and VPNs only gateways', async () => {
    const { connection } = await create(
      link({
        a: { itemId: apInCloset.id, port: null },
        b: { itemId: router.id, port: null },
        medium: 'mesh',
        termination: null,
      }),
    );
    expect(connection.medium).toBe('mesh');
    const vpn = await create(
      link({
        a: { itemId: apInCloset.id, port: null },
        b: { itemId: router.id, port: null },
        medium: 'vpn',
        termination: null,
      }),
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(vpn.message).toBe(
      'A VPN link joins two gateways (router, firewall, modem, or controller)',
    );
  });

  it('lists every link of the client and removes one', async () => {
    const { connections } = await api<{ connections: Connection[] }>(
      `/api/clients/${site.client}/connections`,
    );
    expect(connections).toHaveLength(4);
    const mesh = connections.find((entry) => entry.medium === 'mesh');
    expect(mesh).toBeDefined();
    await api(`/api/connections/${mesh?.id ?? ''}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(`/api/connections/${mesh?.id ?? ''}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
    const { connections: after } = await api<{ connections: Connection[] }>(
      `/api/clients/${site.client}/connections`,
    );
    expect(after).toHaveLength(3);
  });

  it('moving a switch keeps its port labels unless asked to reset them', async () => {
    const labelled = [{ number: 3, label: 'Old', vlan: '', connectedTo: '', poe: false }];
    await api(`/api/items/${site.item}`, {
      method: 'PATCH',
      json: { details: { portCount: 8, ports: labelled } },
    });
    const kept = await api<{ item: Item }>(`/api/items/${site.item}/move`, {
      method: 'POST',
      json: { roomId: site.room },
    });
    expect(kept.item.details['ports']).toEqual(labelled);
    const reset = await api<{ item: Item }>(`/api/items/${site.item}/move`, {
      method: 'POST',
      json: { rackId: site.rack, resetPorts: true },
    });
    expect(reset.item.details['ports']).toBeUndefined();
    expect(reset.item.details['portCount']).toBe(8);
  });

  it('shows each link in the report, from both ends', async () => {
    const response = await call(`/api/clients/${site.client}/report`, { cookie });
    const html = await response.text();
    expect(html).toContain('<li>Port 1 → Panel port 1 · RJ45 · Closet · Rack A</li>');
    expect(html).toContain('<li>Port 1 → Core port 1 · RJ45 · Closet · Rack A</li>');
    expect(html).toContain(
      '<li>Panel port 2 · Keystone · via <span class="nobr">D-01</span> · Closet · Rack A <span class="meta">(Cat6, 60 ft)</span></li>',
    );
    // The report carries the wiring diagram and the patch schedule.
    expect(html).toContain('<h2>Wiring diagram</h2>');
    expect(html).toContain('<h2>Patch schedule</h2>');
    expect(html).toContain('Cable key');
    // The rack is drawn as an elevation.
    expect(html).toContain('aria-label="Rack elevation: Rack A"');
  });
});

describe('AV and control links', () => {
  let screen: Item;
  let amplifier: Item;
  let speaker: Item;
  beforeAll(async () => {
    screen = await addItem(api, `/api/rooms/${site.room}`, 'screen', 'Board screen');
    amplifier = await addItem(api, `/api/rooms/${site.room}`, 'amplifier', 'Amp 1', {
      channels: 8,
    });
    speaker = await addItem(api, `/api/rooms/${reception.id}`, 'speaker', 'Lobby speaker');
  });

  it('stores each AV medium, across rooms, with its own cable and no port', async () => {
    const hdmi = await create(
      link({
        a: { itemId: amplifier.id, port: null },
        b: { itemId: screen.id, port: null },
        medium: 'hdmi',
        termination: null,
        label: 'HDMI-1',
        cableType: 'hdmi',
        lengthValue: 25,
      }),
    );
    expect(hdmi.connection.medium).toBe('hdmi');
    expect(hdmi.connection.a.port).toBeNull();
    expect(hdmi.connection.cableType).toBe('hdmi');
    // A speaker run reaches the next room without a data drop.
    const wire = await create(
      link({
        a: { itemId: amplifier.id, port: null },
        b: { itemId: speaker.id, port: null },
        medium: 'speaker',
        termination: null,
        cableType: 'speaker_16_2',
      }),
    );
    expect(wire.connection.medium).toBe('speaker');
    // A second HDMI run between the same pair is an ordinary install.
    await create(
      link({
        a: { itemId: amplifier.id, port: null },
        b: { itemId: screen.id, port: null },
        medium: 'hdmi',
        termination: null,
      }),
    );
  });

  it('refuses a termination, a port, and a device an HDMI cable does not plug into', async () => {
    const terminated = await create(
      link({
        a: { itemId: amplifier.id, port: null },
        b: { itemId: screen.id, port: null },
        medium: 'rs232',
      }),
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(terminated.message).toMatch(/no cable run, termination, or fiber mode/u);
    const ported = await create(
      link({
        a: { itemId: site.item, port: 3 },
        b: { itemId: screen.id, port: null },
        medium: 'hdmi',
        termination: null,
      }),
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(ported.message).toMatch(/takes no port/u);
    const wrongKind = await create(
      link({
        a: { itemId: site.item, port: null },
        b: { itemId: screen.id, port: null },
        medium: 'hdmi',
        termination: null,
      }),
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(wrongKind.message).toMatch(/AV or control devices/u);
  });
});

describe('breakout positions on a link', () => {
  let mpo: Item;
  let leaf: Item;
  beforeAll(async () => {
    mpo = await addItem(api, `/api/racks/${site.rack}`, 'patch_panel', 'MPO panel', {
      portCount: 4,
      ports: [{ number: 1, label: '', vlan: '', connectedTo: '', poe: false, positions: 4 }],
    });
    leaf = await addItem(api, `/api/racks/${site.rack}`, 'switch', 'Leaf', { portCount: 8 });
  });

  it('needs a leg, carries one link per leg, and round-trips the position', async () => {
    const noLeg = await create(
      link({ a: { itemId: leaf.id, port: 1 }, b: { itemId: mpo.id, port: 1 } }),
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(noLeg.message).toMatch(/Choose a position on MPO panel port 1 \(1–4\)/u);
    // Leg 1 is taken; a second link on leg 1 is refused, another leg is fine.
    const first = await create(
      link({ a: { itemId: leaf.id, port: 1 }, b: { itemId: mpo.id, port: 1, position: 1 } }),
    );
    expect(first.connection.b.position).toBe(1);
    const dupe = await create(
      link({ a: { itemId: leaf.id, port: 2 }, b: { itemId: mpo.id, port: 1, position: 1 } }),
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(dupe.message).toMatch(/Position 1 on MPO panel port 1 is already in use/u);
    const second = await create(
      link({ a: { itemId: leaf.id, port: 2 }, b: { itemId: mpo.id, port: 1, position: 2 } }),
    );
    expect(second.connection.b.position).toBe(2);
    // The two legs come back on the client's links, each with its position.
    const { connections } = await api<{ connections: Connection[] }>(
      `/api/clients/${site.client}/connections`,
    );
    const legs = connections
      .filter((entry) => entry.b.itemId === mpo.id && entry.b.port === 1)
      .map((entry) => entry.b.position)
      .toSorted();
    expect(legs).toEqual([1, 2]);
  });
});

describe('editing a link', () => {
  let apEdit: Item;
  let panelB: Item;
  let annex: Room;
  let apAnnex: Item;
  let carriedRun: CableDrop;
  let carried: Connection;

  beforeAll(async () => {
    apEdit = await addItem(api, `/api/rooms/${site.room}`, 'access_point', 'AP edit');
    panelB = await addItem(api, `/api/racks/${site.rack}`, 'patch_panel', 'Panel B', {
      portCount: 4,
    });
    ({ room: annex } = await api<{ room: Room }>(
      `/api/properties/${site.property}/rooms`,
      { method: 'POST', json: { name: 'Annex', floor: '' } },
      HTTP_STATUS.CREATED,
    ));
    apAnnex = await addItem(api, `/api/rooms/${annex.id}`, 'access_point', 'AP annex');
    ({ drop: carriedRun } = await api<{ drop: CableDrop }>(
      `/api/rooms/${annex.id}/drops`,
      {
        method: 'POST',
        json: {
          label: 'D-09',
          lengthValue: 40,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: '',
          fromNode: { type: 'item', id: panelB.id, port: 1 },
        },
      },
      HTTP_STATUS.CREATED,
    ));
    ({ connection: carried } = await create(
      link({
        a: { itemId: apAnnex.id, port: null },
        b: { itemId: panelB.id, port: 1 },
        termination: 'keystone',
        dropId: carriedRun.id,
        label: 'PP-B1',
      }),
    ));
  });

  it('gives the run the link’s far device as its destination, keeping the link as made', async () => {
    const detail = await api<{ drop: CableDrop; toNodeName: string | null }>(
      `/api/drops/${carriedRun.id}`,
    );
    expect(detail.drop.toNode).toEqual({ type: 'item', id: apAnnex.id, port: null });
    expect(detail.toNodeName).toBe('AP annex');
    const all = await listLinks(api, site.client);
    const over = all.filter((entry) => entry.dropId === carriedRun.id);
    expect(over.map((entry) => [entry.id, entry.label])).toEqual([[carried.id, 'PP-B1']]);
  });

  it('changes a direct link’s status, label, cable, and verdict, and logs the change', async () => {
    const { connection } = await create(
      link({
        a: { itemId: site.item, port: 7 },
        b: { itemId: apEdit.id, port: null },
        linkStatus: 'planned',
      }),
    );
    const { connection: changed } = await api<{ connection: Connection }>(
      `/api/connections/${connection.id}`,
      {
        method: 'PATCH',
        json: {
          linkStatus: 'connected',
          label: 'PC-7',
          cableType: 'cat6a',
          testedOn: '2026-09-10',
          testResult: 'pass',
        },
      },
    );
    expect(changed).toMatchObject({
      linkStatus: 'connected',
      label: 'PC-7',
      cableType: 'cat6a',
      testedOn: '2026-09-10',
      testResult: 'pass',
    });
    expect(await itemHistory(api, site.item)).toContain(
      'link_changed: Port 7 ↔ AP edit: Label, Status, Cable type, Tested on, Result',
    );
    // Saving what is already there records nothing.
    await api(`/api/connections/${connection.id}`, { method: 'PATCH', json: { label: 'PC-7' } });
    const coreHistory = await itemHistory(api, site.item);
    expect(coreHistory.filter((line) => line.startsWith('link_changed:'))).toHaveLength(1);
  });

  it('refuses the cable and verdict on a link carried by a run, and takes its label and status', async () => {
    const refused = await api<{ message: string }>(
      `/api/connections/${carried.id}`,
      { method: 'PATCH', json: { cableType: 'cat6a' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(refused.message).toBe(
      "This link is carried by the run D-09: its cable, color, length, and test are the run's, so edit the run",
    );
    const { connection } = await api<{ connection: Connection }>(`/api/connections/${carried.id}`, {
      method: 'PATCH',
      json: { linkStatus: 'planned' },
    });
    expect(connection.linkStatus).toBe('planned');
    await api(
      `/api/connections/${crypto.randomUUID()}`,
      { method: 'PATCH', json: { label: 'x' } },
      HTTP_STATUS.NOT_FOUND,
    );
  });

  it('refuses a link over a spare run', async () => {
    const { drop: spare } = await api<{ drop: CableDrop }>(
      `/api/rooms/${annex.id}/drops`,
      {
        method: 'POST',
        json: {
          label: 'D-SP',
          lengthValue: null,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: '',
          fromNode: { type: 'rack', id: site.rack, port: null },
          status: 'spare',
        },
      },
      HTTP_STATUS.CREATED,
    );
    const refused = await create(
      link({
        a: { itemId: apAnnex.id, port: null },
        b: { itemId: router.id, port: null },
        termination: 'keystone',
        dropId: spare.id,
      }),
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(refused.message).toBe('D-SP is a spare and carries no link; make it active first');
  });
});

describe('the two sides of a panel port', () => {
  // A panel port holds a run at the rear and a patch cord at the front. The
  // link a run stands for names the panel as its `a` end, and the link form
  // puts the device it is opened from on `a`, so patching a landed port from
  // the panel's own page put a second (panel, port) on `a`: the rules allowed
  // it and the per-port unique index refused it with a 500, until migration
  // 0105 folded the side into the index.
  let depot: PanelSite;
  let core: Item;
  let desk: Item;
  let hall: Item;

  async function linkAt(input: ConnectionInput, expected: number = HTTP_STATUS.CREATED) {
    return await api<{ connection: Connection; message?: string; error?: string }>(
      `/api/clients/${depot.site.client}/connections`,
      { method: 'POST', json: input },
      expected,
    );
  }

  /** A run from the panel's port to a device in `room`: the Worker makes its link, panel on `a`. */
  async function landRun(label: string, port: number, to: Item, room: Room = depot.office) {
    const { drop } = await api<{ drop: CableDrop }>(
      `/api/rooms/${room.id}/drops`,
      {
        method: 'POST',
        json: {
          label,
          lengthValue: 30,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: '',
          fromNode: { type: 'item', id: depot.panel.id, port },
          toNode: { type: 'item', id: to.id, port: null },
        },
      },
      HTTP_STATUS.CREATED,
    );
    return drop;
  }

  /** The links on one panel port, as "side far-device" lines, rear first. */
  async function onPanelPort(port: number): Promise<string[]> {
    const links = await listLinks(api, depot.site.client);
    return links
      .filter((entry) =>
        [entry.a, entry.b].some((end) => end.itemId === depot.panel.id && end.port === port),
      )
      .map((entry) => {
        const far = entry.a.itemId === depot.panel.id ? entry.b : entry.a;
        return `${entry.dropId === null ? 'front' : 'rear'} ${far.itemId}`;
      })
      .toSorted((left, right) => right.localeCompare(left));
  }

  beforeAll(async () => {
    depot = await createPanelSite(api, { client: 'Sides Co', property: 'Depot', room: 'Closet' });
    core = await addItem(api, `/api/racks/${depot.site.rack}`, 'switch', 'Core', { portCount: 8 });
    desk = await addItem(api, `/api/rooms/${depot.office.id}`, 'access_point', 'Desk AP');
    hall = await addItem(api, `/api/rooms/${depot.office.id}`, 'access_point', 'Hall AP');
  });

  it('patches the front of a landed port from either end, and lands a run behind a patched one', async () => {
    // Run first: the run's link holds Panel A port 1 as its `a` end (the rear);
    // the patch from the panel's own page puts the panel on `a` too (the front).
    const run = await landRun('D-01', 1, depot.ap);
    const fromPanel = await linkAt(
      link({ a: { itemId: depot.panel.id, port: 1 }, b: { itemId: core.id, port: 1 } }),
    );
    expect(fromPanel.connection.dropId).toBeNull();
    expect(await onPanelPort(1)).toEqual([`rear ${depot.ap.id}`, `front ${core.id}`]);
    const links = await listLinks(api, depot.site.client);
    const carried = links.filter((entry) => entry.dropId === run.id);
    expect(carried.map((entry) => [entry.a.itemId, entry.a.port])).toEqual([[depot.panel.id, 1]]);

    // Patch first, then the run lands behind it: the run's link takes the rear.
    await linkAt(link({ a: { itemId: depot.panel.id, port: 2 }, b: { itemId: core.id, port: 2 } }));
    await landRun('D-02', 2, desk);
    expect(await onPanelPort(2)).toEqual([`rear ${desk.id}`, `front ${core.id}`]);

    // The patch opened from the switch's page names the panel as `b`: just as allowed.
    await landRun('D-03', 3, hall);
    await linkAt(link({ a: { itemId: core.id, port: 3 }, b: { itemId: depot.panel.id, port: 3 } }));
    expect(await onPanelPort(3)).toEqual([`rear ${hall.id}`, `front ${core.id}`]);
  });

  it('still refuses a second patch cord on the front of a port', async () => {
    const again = await linkAt(
      link({ a: { itemId: depot.panel.id, port: 1 }, b: { itemId: core.id, port: 4 } }),
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(again.message).toBe('Port 1 on Panel A is already in use');
    expect(await onPanelPort(1)).toEqual([`rear ${depot.ap.id}`, `front ${core.id}`]);
  });

  it('answers a duplicate the rules could not see with a 409 that says what to do, never a 500', async () => {
    // A link written between the rules' read and this save (two people
    // patching the same port at once) is stood in for by a row filed under
    // another client, which this client's rules do not list.
    const twin = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO connections (id, client_id, a_item_id, a_port, b_item_id, b_port, medium, termination, created_at, updated_at)
       VALUES (?1, ?2, ?3, 5, ?4, 5, 'cable', 'rj45', ?5, ?5)`,
    )
      .bind(twin, site.client, depot.panel.id, core.id, new Date().toISOString())
      .run();
    const warned = vi.spyOn(console, 'warn').mockImplementation(silence);
    try {
      const raced = await linkAt(
        link({ a: { itemId: depot.panel.id, port: 5 }, b: { itemId: core.id, port: 6 } }),
        HTTP_STATUS.CONFLICT,
      );
      expect(raced).toMatchObject({
        error: 'conflict',
        message:
          'That port is already taken on that side by another link. Reload to see it, then choose another port.',
      });
      expect(await onPanelPort(5)).toEqual([]);
      // The rule gap is logged with the constraint's own words, never a submitted value.
      const logged = warned.mock.calls.map(([line]) => JSON.parse(String(line)) as unknown);
      expect(logged).toEqual([
        expect.objectContaining({
          event: 'database',
          detail: expect.stringContaining("index 'idx_connections_a_port'") as unknown,
        }),
      ]);
      // The rear of the same port is still free for a run: the clash was one side's.
      await landRun('D-05', 5, depot.ap);
      expect(await onPanelPort(5)).toEqual([`rear ${depot.ap.id}`]);
    } finally {
      warned.mockRestore();
      await env.DB.prepare('DELETE FROM connections WHERE id = ?1').bind(twin).run();
    }
  });

  it('takes a run’s link with its room and brings it back, leaving the front patch alone', async () => {
    // The room a run lands in goes, and the run with it: its link goes too
    // (migration 0105, ON DELETE CASCADE) rather than standing on as a second
    // "front" link on a port whose front is patched, which the side-aware
    // index would refuse.
    const store = await addRoom(api, depot.site.property, 'Store');
    const storeAp = await addItem(api, `/api/rooms/${store.id}`, 'access_point', 'Store AP');
    const drop = await landRun('D-06', 6, storeAp, store);
    await linkAt(link({ a: { itemId: depot.panel.id, port: 6 }, b: { itemId: core.id, port: 7 } }));
    expect(await onPanelPort(6)).toEqual([`rear ${storeAp.id}`, `front ${core.id}`]);
    await api(`/api/rooms/${store.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await onPanelPort(6)).toEqual([`front ${core.id}`]);
    const { entries } = await api<{ entries: { id: string; nodeId: string }[] }>(
      '/api/recycle-bin',
    );
    const entry = entries.find((candidate) => candidate.nodeId === store.id);
    if (entry === undefined) {
      throw new Error('the room is not in the recycle bin');
    }
    await api(`/api/recycle-bin/${entry.id}/restore`, { method: 'POST' });
    expect(await onPanelPort(6)).toEqual([`rear ${storeAp.id}`, `front ${core.id}`]);
    const links = await listLinks(api, depot.site.client);
    expect(links.filter((candidate) => candidate.dropId === drop.id)).toHaveLength(1);
  });
});
