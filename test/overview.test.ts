// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import {
  ATTENTION_WARRANTY_DAYS,
  HTTP_STATUS,
  MILLISECONDS_PER_SECOND,
  SECONDS_PER_DAY,
} from '../shared/constants.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { addItem, createPanelSite, DEVICE } from './site.ts';
import type { Attention } from '../shared/schemas/attention.ts';
import type { Overview } from '../shared/schemas/overview.ts';

// GET /api/overview adds the whole map up for the dashboard: the counts,
// how the devices and cable split, how full the switches and racks are,
// the last weeks' changes by half hour, and what still misses a detail.
// GET /api/attention lists the nodes behind those last counts, each with
// the path down to where it sits.

let api: ApiClient;

const ISO_DATE_LENGTH = 'YYYY-MM-DD'.length;

/** 'YYYY-MM-DD' this many days from now, UTC. */
function daysFromNow(days: number): string {
  return new Date(Date.now() + days * SECONDS_PER_DAY * MILLISECONDS_PER_SECOND)
    .toISOString()
    .slice(0, ISO_DATE_LENGTH);
}

const WARRANTY_SOON = daysFromNow(ATTENTION_WARRANTY_DAYS - 1);
const WARRANTY_LATER = daysFromNow(ATTENTION_WARRANTY_DAYS + 1);
const LONG_AGO = '2020-01-01';
/** The address the camera and the AP were both given, and the home gateway too. */
const SHARED_IP = '10.0.0.5';
/** A WAN link with nothing recorded but the tag the test sets on it. */
const WAN = {
  label: '',
  isp: '',
  mode: '',
  ipAddress: '',
  gateway: '',
  vlan: '',
  interfaceName: '',
};

/** "Name (detail) @ the › path", for every row of a list. */
function named(list: {
  rows: { name: string; detail: string; path: { name: string }[] }[];
}): string[] {
  return list.rows.map(
    (row) => `${row.name} (${row.detail}) @ ${row.path.map((entry) => entry.name).join(' › ')}`,
  );
}

/** A 45 ft Cat6 run with no ends, unless said otherwise. */
function drop(overrides: Record<string, unknown>) {
  return {
    label: 'D-01',
    lengthValue: 45,
    lengthUnit: 'ft',
    cableType: 'cat6',
    terminationType: 'rj45_keystone',
    fromLocationText: '',
    fromNode: null,
    toNode: null,
    ...overrides,
  };
}

beforeAll(async () => {
  api = apiClient(await login());
  // A business property with no address, a rack of a known height, a
  // 12-port panel and an unsized switch in it, and an office with an AP.
  const { site, panel, office, ap } = await createPanelSite(api, {
    client: 'Overview Co',
    property: 'HQ',
    room: 'Closet',
    item: 'Core switch',
  });
  await api(`/api/racks/${site.rack}`, { method: 'PATCH', json: { units: 12 } });
  // The panel is a unit and a half tall, so the units in use are not a whole
  // number and the figure has to travel as one.
  await api(`/api/items/${panel.id}`, { method: 'PATCH', json: { units: 1.5 } });
  // A home with an address the (absent) map service cannot place.
  const { property: home } = await api<{ property: { id: string } }>(
    `/api/clients/${site.client}/properties`,
    {
      method: 'POST',
      json: {
        name: 'Owner home',
        kind: 'residential',
        addressLine1: '1 Main St',
        addressLine2: '',
        city: 'Springfield',
        region: 'OR',
        postalCode: '97477',
      },
    },
    HTTP_STATUS.CREATED,
  );
  // HQ keeps a VLAN table; the home keeps none, so nothing on it can be
  // missing from one.
  await api(
    `/api/properties/${site.property}/vlans`,
    {
      method: 'POST',
      json: {
        tag: 10,
        name: 'Staff',
        subnet: '10.0.10.0/24',
        gateway: '',
        purpose: '',
        notes: '',
        subnet6: '',
        gateway6: '',
        dhcpStart: '',
        dhcpEnd: '',
      },
    },
    HTTP_STATUS.CREATED,
  );
  // A gateway in the home's inventory: it holds HQ's shared address (another
  // property, so no clash) and a WAN on a tag no table of its own lists.
  await api(
    `/api/properties/${home.id}/items`,
    {
      method: 'POST',
      json: {
        ...DEVICE,
        type: 'router',
        name: 'Home gateway',
        ipAddress: SHARED_IP,
        details: { wans: [{ ...WAN, vlan: '99' }] },
      },
    },
    HTTP_STATUS.CREATED,
  );
  const edge = await addItem(api, `/api/rooms/${office.id}`, 'switch', 'Edge', { portCount: 8 });
  const cam = await addItem(api, `/api/rooms/${office.id}`, 'camera', 'Door cam', {});
  // Lifecycles: the edge switch's warranty ends inside the horizon and it
  // declares a PoE budget with one port drawing; the camera's warranty and
  // support both ended long ago; the AP is covered for longer than the
  // horizon; the core switch is retired, so its lapsed cover is nobody's
  // concern.
  // Port 2 carries VLAN 10, which HQ's table lists; port 4 carries VLAN 30,
  // which it does not.
  await api(`/api/items/${edge.id}`, {
    method: 'PATCH',
    json: {
      warrantyEnds: WARRANTY_SOON,
      details: {
        portCount: 8,
        poeBudgetWatts: 370,
        ports: [
          { number: 2, label: '', vlan: '10', connectedTo: '', poe: true, poeWatts: 15.4 },
          { number: 4, label: '', vlan: '30', connectedTo: '', poe: false },
        ],
      },
    },
  });
  // The camera and the AP were recorded on one address by mistake.
  await api(`/api/items/${cam.id}`, {
    method: 'PATCH',
    json: { warrantyEnds: LONG_AGO, supportEnds: LONG_AGO, ipAddress: SHARED_IP },
  });
  await api(`/api/items/${ap.id}`, {
    method: 'PATCH',
    json: { warrantyEnds: WARRANTY_LATER, ipAddress: SHARED_IP },
  });
  await api(`/api/items/${site.item}`, {
    method: 'PATCH',
    json: { status: 'retired', warrantyEnds: LONG_AGO, supportEnds: LONG_AGO },
  });
  // A run from the panel to the edge switch (a link, and a switch port taken),
  // an active run with no far end and no length, and a spare fiber run in meters.
  await api(
    `/api/rooms/${office.id}/drops`,
    {
      method: 'POST',
      json: drop({
        fromNode: { type: 'item', id: panel.id, port: 1 },
        toNode: { type: 'item', id: edge.id, port: 2 },
        testedOn: '2026-09-01',
        testResult: 'pass',
        measuredLength: 44,
      }),
    },
    HTTP_STATUS.CREATED,
  );
  // A run that failed its test, and a spare that was never tested (spares are not owed one).
  await api(
    `/api/rooms/${office.id}/drops`,
    {
      method: 'POST',
      json: drop({ label: 'D-03', testedOn: '2026-09-02', testResult: 'fail' }),
    },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/rooms/${office.id}/drops`,
    { method: 'POST', json: drop({ label: 'D-02', lengthValue: null }) },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/rooms/${office.id}/drops`,
    {
      method: 'POST',
      json: drop({
        label: 'F-01',
        lengthValue: 10,
        lengthUnit: 'm',
        cableType: 'fiber_os2',
        terminationType: 'lc',
        status: 'spare',
      }),
    },
    HTTP_STATUS.CREATED,
  );
});

describe('GET /api/overview', () => {
  it('adds the map up: counts, splits, capacity, activity, and gaps', async () => {
    const overview = await api<Overview>('/api/overview');
    expect(overview).toMatchObject({
      clients: 1,
      business: 1,
      residential: 1,
      rooms: 2,
      racks: 1,
      items: 6,
      drops: 4,
      spareDrops: 1,
      links: 1,
      photos: 0,
      // Most common first, then by type name.
      itemsByType: [
        { type: 'switch', count: 2 },
        { type: 'access_point', count: 1 },
        { type: 'camera', count: 1 },
        { type: 'patch_panel', count: 1 },
        { type: 'router', count: 1 },
      ],
      dropsByCable: [
        { cableType: 'cat6', count: 3 },
        { cableType: 'fiber_os2', count: 1 },
      ],
      cableFeet: 90,
      cableMeters: 10,
      dropsWithoutLength: 1,
      // Only the edge switch declares ports; its port 2 carries the run's link.
      switchPorts: { capacity: 8, used: 1 },
      // The 1.5U panel and the core switch, 1U by default, in the 12U rack.
      rackUnits: { capacity: 12, used: 2.5 },
      // Only the edge switch declares a PoE budget; its port 2 draws 15.4 W.
      poeWatts: { capacity: 370, used: 15.4 },
      gaps: {
        // The two switches; the AP, the camera, and the home gateway now
        // have an address, and the panel is not a device.
        devicesWithoutIp: 2,
        // The edge switch (ending soon) and the camera (ended); not the AP
        // (covered past the horizon) and not the retired core switch.
        warrantyEndingSoon: 2,
        // The camera; the retired core switch is left out.
        pastSupportEnd: 1,
        dropsWithoutFarEnd: 2,
        propertiesWithoutAddress: 1,
        propertiesUnplaced: 1,
        // D-02 alone: the linked run passed, D-03 failed, and the spare is not owed a test.
        dropsNeverTested: 1,
        dropsFailedTest: 1,
        // The camera and the AP; the home gateway holds the same address on
        // another property, which is not a clash.
        duplicateIps: 2,
        // The edge switch's port 4; its port 2 is on a tag HQ's table lists,
        // and the home gateway's WAN 99 is on a property with no table.
        portsOnUnknownVlans: 1,
      },
    });
    // Everything above was written just now: today's half hours, UTC, and nothing else.
    const today = new Date().toISOString().slice(0, ISO_DATE_LENGTH);
    expect(overview.activity.length).toBeGreaterThanOrEqual(1);
    for (const entry of overview.activity) {
      expect(entry.slot.startsWith(`${today}T`)).toBe(true);
      expect(entry.slot).toMatch(/T\d{2}:[03]0$/u);
    }
    expect(overview.activity.reduce((sum, entry) => sum + entry.changes, 0)).toBeGreaterThanOrEqual(
      10,
    );
  });

  it('lists the nodes behind each gap, with the path down to each', async () => {
    const attention = await api<Attention>('/api/attention');
    expect(attention.devicesWithoutIp.total).toBe(2);
    expect(named(attention.devicesWithoutIp)).toEqual([
      'Core switch (Switch) @ Overview Co › HQ › Closet › Rack A',
      'Edge (Switch) @ Overview Co › HQ › Office',
    ]);
    // The soonest to end first, each row naming its date and whether it has passed.
    expect(named(attention.warrantyEndingSoon)).toEqual([
      `Door cam (Camera · warranty ended ${LONG_AGO}) @ Overview Co › HQ › Office`,
      `Edge (Switch · warranty ends ${WARRANTY_SOON}) @ Overview Co › HQ › Office`,
    ]);
    expect(attention.warrantyEndingSoon.total).toBe(2);
    expect(named(attention.pastSupportEnd)).toEqual([
      `Door cam (Camera · support ended ${LONG_AGO}) @ Overview Co › HQ › Office`,
    ]);
    expect(named(attention.dropsWithoutFarEnd)).toEqual([
      'D-02 (Cat6) @ Overview Co › HQ › Office',
      'D-03 (Cat6, 45 ft) @ Overview Co › HQ › Office',
    ]);
    expect(named(attention.dropsWithoutLength)).toEqual([
      'D-02 (Cat6) @ Overview Co › HQ › Office',
    ]);
    expect(named(attention.propertiesWithoutAddress)).toEqual(['HQ () @ Overview Co']);
    expect(named(attention.propertiesUnplaced)).toEqual([
      'Owner home (1 Main St, Springfield, OR, 97477) @ Overview Co',
    ]);
    expect(attention.propertiesUnplaced.total).toBe(1);
    expect(named(attention.dropsNeverTested)).toEqual(['D-02 (Cat6) @ Overview Co › HQ › Office']);
    expect(named(attention.dropsFailedTest)).toEqual([
      'D-03 (Cat6, 45 ft) @ Overview Co › HQ › Office',
    ]);
    expect(attention.dropsFailedTest.total).toBe(1);
    // Both devices of the clash are named, each pointing at the other; the
    // home gateway on the same address is another property, so it is not one.
    expect(named(attention.duplicateIps)).toEqual([
      `AP (Access point · ${SHARED_IP} also on Door cam) @ Overview Co › HQ › Office`,
      `Door cam (Camera · ${SHARED_IP} also on AP) @ Overview Co › HQ › Office`,
    ]);
    expect(attention.duplicateIps.total).toBe(2);
    // The tag HQ's table does not list, and where it sits; the port on VLAN
    // 10 and the home gateway's WAN 99 are not listed.
    expect(named(attention.portsOnUnknownVlans)).toEqual([
      'Edge (Switch · VLAN 30 on port 4, not in the table) @ Overview Co › HQ › Office',
    ]);
    expect(attention.portsOnUnknownVlans.total).toBe(1);
    // It opens on the device's connections, where that port is.
    const [unknown] = attention.portsOnUnknownVlans.rows;
    expect(unknown?.href).toBe(`/items/${unknown?.id ?? ''}/connections`);
  });

  it('names each device row’s own type, and no type on a run or a property', async () => {
    const attention = await api<Attention>('/api/attention');
    // The list draws a switch as a switch and a camera as a camera.
    expect(attention.devicesWithoutIp.rows.map((row) => row.itemType)).toEqual([
      'switch',
      'switch',
    ]);
    expect(attention.warrantyEndingSoon.rows.map((row) => [row.name, row.itemType])).toEqual([
      ['Door cam', 'camera'],
      ['Edge', 'switch'],
    ]);
    expect(attention.dropsWithoutFarEnd.rows.map((row) => row.itemType)).toEqual([
      undefined,
      undefined,
    ]);
    expect(attention.propertiesWithoutAddress.rows.map((row) => row.itemType)).toEqual([undefined]);
  });

  it('needs a session', async () => {
    const response = await call('/api/overview');
    expect(response.status).toBe(HTTP_STATUS.UNAUTHORIZED);
  });
});
