// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  cableTotal,
  formatCable,
  summarizeProperties,
  summarizeRooms,
  typeCounts,
} from './summary.ts';
import { FIXTURE_AT as AT, itemFixture as item, roomFixture as room } from './test-fixtures.ts';
import { findRoomTree } from './tree.ts';
import type { CableDrop } from './schemas/cable-drop.ts';
import type { PropertyTree, RoomTree } from './schemas/responses.ts';

function drop(id: string, lengthValue: number | null, lengthUnit: 'ft' | 'm'): CableDrop {
  return {
    identifier: '',
    id,
    roomId: 'r',
    cableId: id,
    label: id,
    lengthValue,
    lengthUnit,
    cableType: 'cat6',
    terminationType: 'rj45_keystone',
    fromLocationText: '',
    fromNode: null,
    toNode: null,
    color: null,
    status: 'active',
    testedOn: null,
    testResult: '',
    measuredLength: null,
    sortOrder: 0,
    createdAt: AT,
    updatedAt: AT,
  };
}

const RACK = {
  rack: {
    identifier: '',
    id: 'rack',
    roomId: 'closet',
    name: 'Rack 1',
    depth: '',
    mountType: '',
    kind: '' as const,
    role: '',
    units: null,
    numbering: 'bottom' as const,
    sortOrder: 0,
    createdAt: AT,
    updatedAt: AT,
  },
  items: [item('sw1', 'switch'), item('sw2', 'switch'), item('panel', 'patch_panel')],
};

const SITE: RoomTree[] = [
  room('closet', {
    racks: [RACK],
    items: [item('ap1', 'access_point')],
    drops: [drop('d1', 50, 'ft'), drop('d2', 10, 'm'), drop('d3', null, 'ft')],
    rooms: [
      room('under-desk', { items: [item('ap2', 'access_point')], drops: [drop('d4', 25, 'ft')] }),
    ],
  }),
  room('reception'),
];

describe('summarizeRooms', () => {
  it('counts rooms, racks, items by type, drops, and cable per unit through every level', () => {
    const summary = summarizeRooms(SITE);
    expect(summary).toMatchObject({
      rooms: 3,
      racks: 1,
      items: 5,
      drops: 4,
      cableFeet: 75,
      cableMeters: 10,
      dropsWithoutLength: 1,
    });
    expect([...summary.byType]).toEqual([
      ['access_point', 2],
      ['switch', 2],
      ['patch_panel', 1],
    ]);
  });

  it('orders type counts most common first, then by label', () => {
    expect(
      typeCounts(summarizeRooms(SITE)).map((entry) => `${entry.label} ${String(entry.count)}`),
    ).toEqual(['Access point 2', 'Switch 2', 'Patch panel 1']);
  });

  it('includes explicit unplaced inventory without inventing rooms or changing tree-only counts', () => {
    const inventory = [item('spare', 'switch')];
    const summary = summarizeRooms(SITE, inventory);
    expect(summary).toMatchObject({ items: 6, rooms: 3, racks: 1, drops: 4 });
    expect(summary.byType.get('switch')).toBe(3);
    expect(summarizeRooms(SITE).items).toBe(5);
    expect(summarizeProperties([], inventory).items).toBe(1);
    expect(summarizeProperties([]).items).toBe(0);
  });

  it('summarizes properties by their rooms and finds a nested room', () => {
    const property: PropertyTree = {
      property: {
        identifier: '',
        id: 'p',
        clientId: 'c',
        kind: 'business',
        latitude: null,
        longitude: null,
        placedAt: null,
        name: 'Clinic',
        addressLine1: '',
        addressLine2: '',
        city: '',
        region: '',
        postalCode: '',
        parking: '',
        entry: '',
        hours: '',
        sortOrder: 0,
        createdAt: AT,
        updatedAt: AT,
      },
      rooms: SITE,
    };
    expect(summarizeProperties([property]).items).toBe(5);
    expect(summarizeProperties([]).items).toBe(0);
    expect(findRoomTree(SITE, 'under-desk')?.room.name).toBe('under-desk');
    expect(findRoomTree(SITE, 'nope')).toBeUndefined();
  });
});

describe('cable totals', () => {
  it('converts both units into one figure led by the unit most cable was entered in', () => {
    const summary = summarizeRooms(SITE);
    const total = cableTotal(summary);
    expect(total.primary).toBe('ft');
    expect(Math.round(total.feet)).toBe(108);
    expect(Math.round(total.meters * 10) / 10).toBe(32.9);
    expect(formatCable(summary)).toBe('108 ft (32.9 m, 1 run without a length)');
  });

  it('leads with meters when most cable was entered in meters', () => {
    const summary = summarizeRooms([
      room('x', { drops: [drop('a', 40, 'm'), drop('b', 10, 'ft')] }),
    ]);
    expect(formatCable(summary)).toBe('43 m (141 ft)');
  });

  it('says so when nothing is recorded', () => {
    expect(formatCable(summarizeRooms([room('x')]))).toBe('None recorded');
    expect(formatCable(summarizeRooms([room('x', { drops: [drop('a', null, 'ft')] })]))).toBe(
      'No lengths recorded',
    );
  });
});

describe('rack space', () => {
  it('adds up the units of racks with a known height and what is mounted in them', () => {
    const summary = summarizeRooms([
      room('r-1', {
        racks: [
          {
            rack: {
              identifier: '',
              id: 'k-1',
              roomId: 'r-1',
              name: 'Rack 1',
              depth: '',
              mountType: '',
              kind: '',
              role: '',
              units: 12,
              numbering: 'bottom' as const,
              sortOrder: 0,
              createdAt: AT,
              updatedAt: AT,
            },
            items: [
              item('i-1', 'switch', { units: 2 }),
              item('i-2', 'patch_panel', { units: null }),
            ],
          },
          {
            rack: {
              identifier: '',
              id: 'k-2',
              roomId: 'r-1',
              name: 'Rack 2',
              depth: '',
              mountType: '',
              kind: '',
              role: '',
              units: null,
              numbering: 'bottom' as const,
              sortOrder: 0,
              createdAt: AT,
              updatedAt: AT,
            },
            items: [item('i-3', 'ups', { units: 4 })],
          },
        ],
      }),
    ]);
    expect(summary.rackUnits).toBe(12);
    expect(summary.rackUnitsUsed).toBe(3);
  });
});
