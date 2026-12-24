// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { indexClient } from './connections.ts';
import {
  AUDIT_RACKS_PER_PAGE,
  buildRackDoorSheet,
  chunkAuditPages,
  collectPropertyRacks,
  collectRoomRacks,
} from './door-sheet.ts';
import { BLANK_LINK_DETAILS, type Connection } from './schemas/connection.ts';
import {
  FIXTURE_AT,
  itemFixture,
  propertyFixture,
  rackFixture,
  roomFixture,
} from './test-fixtures.ts';
import type { ClientTree } from './schemas/responses.ts';

describe('rack/closet door sheets and four-rack audit print', () => {
  it('builds top-down device schedules with nested shelf items, rear detection, and deduplicated links', () => {
    const sw = itemFixture('sw1', 'switch', {
      rackId: 'rk1',
      name: 'Core switch',
      make: 'Ubiquiti',
      model: 'USW-Pro-24',
      units: 1,
      face: 'front',
      ipAddress: '10.0.0.2',
      serial: 'SN-SW-1',
    });
    const shelf = itemFixture('sh1', 'shelf', {
      rackId: 'rk1',
      name: 'Modem shelf',
      units: 2,
      face: 'front',
    });
    const modem = itemFixture('md1', 'modem_ont', {
      rackId: 'rk1',
      parentItemId: 'sh1',
      name: 'Fiber ONT',
      serial: 'SN-ONT',
      status: 'spare',
    });
    const pdu = itemFixture('pd1', 'pdu', {
      rackId: 'rk1',
      name: 'Rear PDU',
      units: 1,
      face: 'back',
    });
    const remoteAp = itemFixture('ap1', 'access_point', {
      roomId: 'rm2',
      name: 'Lobby AP',
    });

    const baseRack = rackFixture('rk1', 'rm1', 'MDF-A', [sw, shelf, modem, pdu]);
    const rack = { ...baseRack.rack, units: 12, role: 'Core', numbering: 'top' as const };
    const rm1 = roomFixture('rm1', { racks: [{ rack, items: [sw, shelf, modem, pdu] }] });
    const rm2 = roomFixture('rm2', { items: [remoteAp] });
    const prop = propertyFixture('p1', 'Clinic', [rm1, rm2]);
    const tree: ClientTree = {
      client: {
        id: 'c1',
        identifier: 'CL01',
        name: 'Acme',
        createdAt: FIXTURE_AT,
        updatedAt: FIXTURE_AT,
      },
      properties: [prop],
    };
    const index = indexClient(tree);
    const links: Connection[] = [
      {
        id: 'lnk1',
        clientId: 'c1',
        a: { itemId: 'sw1', port: 24 },
        b: { itemId: 'ap1', port: null },
        medium: 'cable',
        fiberMode: null,
        termination: 'rj45',
        dropId: null,
        ...BLANK_LINK_DETAILS,
        label: 'Uplink',
        notes: '',
        createdAt: FIXTURE_AT,
        updatedAt: FIXTURE_AT,
      },
      {
        id: 'lnk2',
        clientId: 'c1',
        a: { itemId: 'sw1', port: 1 },
        b: { itemId: 'md1', port: null },
        medium: 'fiber',
        fiberMode: 'single_mode',
        termination: 'lc',
        dropId: null,
        ...BLANK_LINK_DETAILS,
        label: 'WAN',
        notes: '',
        createdAt: FIXTURE_AT,
        updatedAt: FIXTURE_AT,
      },
    ];

    const sheet = buildRackDoorSheet(
      { rack, roomName: 'Server room', items: [sw, shelf, modem, pdu] },
      index,
      links,
    );
    expect(sheet.usedUnits).toBe(3);
    expect(sheet.freeUnits).toBe(9);
    expect(sheet.hasRear).toBe(true);
    expect(sheet.facts).toContain('12U');
    expect(sheet.facts).toContain('Top-down U');
    expect(sheet.devices.map((row) => row.name)).toContain('Fiber ONT');
    expect(sheet.devices.map((row) => [row.position, row.name, row.nested, row.status])).toEqual([
      ['U1', 'Core switch', false, ''],
      ['U2–3', 'Modem shelf', false, ''],
      ['U2–3 (inside)', 'Fiber ONT', true, 'Spare'],
      ['U1', 'Rear PDU', false, ''],
    ]);
    // Both intra-rack and cross-room links appear once each.
    expect(sheet.links).toHaveLength(2);
    expect(sheet.links[0]).toMatchObject({
      local: 'Core switch / 24',
      remote: 'Lobby AP',
      label: 'Uplink',
    });
  });

  it('collects room and property racks depth-first and chunks audit sheets four per page', () => {
    const r1 = rackFixture('rk1', 'rm1', 'R1', []);
    const r2 = rackFixture('rk2', 'rm1', 'R2', []);
    const r3 = rackFixture('rk3', 'rm-sub', 'R3', []);
    const r4 = rackFixture('rk4', 'rm2', 'R4', []);
    const r5 = rackFixture('rk5', 'rm2', 'R5', []);
    const sub = roomFixture('rm-sub', { racks: [r3] });
    const rm1 = roomFixture('rm1', { racks: [r1, r2], rooms: [sub] });
    const rm2 = roomFixture('rm2', { racks: [r4, r5] });
    const prop = propertyFixture('p1', 'Campus', [rm1, rm2]);

    expect(collectRoomRacks(rm1).map((entry) => [entry.rack.name, entry.roomName])).toEqual([
      ['R1', 'rm1'],
      ['R2', 'rm1'],
      ['R3', 'rm1 › rm-sub'],
    ]);
    const all = collectPropertyRacks(prop);
    expect(all.map((entry) => entry.rack.name)).toEqual(['R1', 'R2', 'R3', 'R4', 'R5']);

    const pages = chunkAuditPages(all);
    expect(AUDIT_RACKS_PER_PAGE).toBe(4);
    expect(pages.map((page) => page.length)).toEqual([4, 1]);
    expect(chunkAuditPages([])).toEqual([]);
  });

  it('handles unset rack height, full-depth rear visibility, reversed links, duplicates, and unknown endpoints', () => {
    const server = itemFixture('srv1', 'server_nas', {
      rackId: 'rk1',
      name: 'NVR',
      units: 2,
      face: 'front',
      fullDepth: true,
      status: 'retired',
    });
    const shelf = itemFixture('sh1', 'shelf', { rackId: 'rk1', name: 'Tray', units: 1 });
    const bridge = itemFixture('br1', 'other', {
      rackId: 'rk1',
      parentItemId: 'sh1',
      name: 'Hub',
      status: 'installed',
    });
    const base = rackFixture('rk1', 'rm1', 'Open frame', [server, shelf, bridge]);
    const rack = { ...base.rack, units: null, numbering: 'bottom' as const };
    const rm1 = roomFixture('rm1', { racks: [{ rack, items: [server, shelf, bridge] }] });
    const tree: ClientTree = {
      client: {
        id: 'c1',
        identifier: 'CL01',
        name: 'Acme',
        createdAt: FIXTURE_AT,
        updatedAt: FIXTURE_AT,
      },
      properties: [propertyFixture('p1', 'Branch', [rm1])],
    };
    const reversed: Connection = {
      id: 'lnk-rev',
      clientId: 'c1',
      a: { itemId: 'missing-id', port: 2 },
      b: { itemId: 'srv1', port: 1 },
      medium: 'cable',
      fiberMode: null,
      termination: 'rj45',
      dropId: null,
      ...BLANK_LINK_DETAILS,
      label: 'Inbound',
      notes: '',
      createdAt: FIXTURE_AT,
      updatedAt: FIXTURE_AT,
    };
    const unrelated: Connection = {
      ...reversed,
      id: 'lnk-other',
      b: { itemId: 'other-id', port: null },
    };

    const sheet = buildRackDoorSheet(
      { rack, roomName: 'Closet', items: [server, shelf, bridge] },
      indexClient(tree),
      [unrelated, reversed, reversed],
    );
    expect(sheet.freeUnits).toBeNull();
    expect(sheet.overflowUnits).toBe(0);
    expect(sheet.hasRear).toBe(true);
    expect(sheet.facts).toBe('');
    expect(sheet.devices[0]).toMatchObject({ face: 'Full depth', status: 'Retired' });
    expect(sheet.devices[2]).toMatchObject({ name: 'Hub', status: '' });
    expect(sheet.links).toEqual([
      expect.objectContaining({
        id: 'lnk-rev',
        localItemId: 'srv1',
        local: 'NVR / 1',
        remote: 'Unknown device / 2',
      }),
    ]);
  });
});
