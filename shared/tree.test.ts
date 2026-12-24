// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  FIXTURE_AT as AT,
  dropFixture,
  itemFixture,
  propertyFixture,
  rackFixture,
  roomFixture,
} from './test-fixtures.ts';
import { itemPaths, nodePaths } from './tree.ts';
import type { ClientTree } from './schemas/responses.ts';

// The paths a reply needs when it names many items at once (power feeds),
// read from one tree instead of a query per item.

const IDS = {
  property: 'p-clinic',
  closet: 'r-closet',
  desk: 'r-desk',
  rack: 'k-rack',
  ups: 'i-ups',
  core: 'i-core',
  camera: 'i-camera',
  loose: 'i-loose',
} as const;

const TREE: ClientTree = {
  client: { identifier: '', id: 'c', name: 'Acme', createdAt: AT, updatedAt: AT },
  properties: [
    propertyFixture(IDS.property, 'Clinic', [
      roomFixture(IDS.closet, {
        items: [itemFixture(IDS.loose, 'printer', { name: 'Printer', roomId: IDS.closet })],
        racks: [
          rackFixture(IDS.rack, IDS.closet, 'Rack A', [
            itemFixture(IDS.ups, 'ups', { name: 'UPS 1', rackId: IDS.rack }),
            itemFixture(IDS.core, 'switch', { name: 'Core', rackId: IDS.rack }),
          ]),
        ],
        rooms: [
          roomFixture(IDS.desk, {
            items: [itemFixture(IDS.camera, 'camera', { name: 'Cam 1', roomId: IDS.desk })],
          }),
        ],
      }),
    ]),
  ],
};

describe('itemPaths', () => {
  it('walks from the client down to every item, through racks and sub-rooms', () => {
    const paths = itemPaths(TREE);
    expect(paths.get(IDS.ups)?.map((entry) => `${entry.type}:${entry.name}`)).toEqual([
      'client:Acme',
      'property:Clinic',
      `room:${IDS.closet}`,
      'rack:Rack A',
      'item:UPS 1',
    ]);
    expect(paths.get(IDS.camera)?.map((entry) => entry.type)).toEqual([
      'client',
      'property',
      'room',
      'room',
      'item',
    ]);
    expect(paths.get(IDS.loose)?.at(-1)).toEqual({
      type: 'item',
      id: IDS.loose,
      name: 'Printer',
      identifier: '',
    });
    expect(paths.size).toBe(4);
    expect(paths.get('i-missing')).toBeUndefined();
  });

  it('includes holder and port ancestry even when a child appears first', () => {
    const parent = itemFixture('sw', 'switch', { identifier: 'SW01' });
    const shelf = itemFixture('shelf', 'shelf', { identifier: 'SHF01' });
    const held = itemFixture('held', 'computer', { identifier: 'PC01', parentItemId: shelf.id });
    const child = itemFixture('phone', 'phone', {
      identifier: 'PH01',
      portParentItemId: parent.id,
      portParentPort: 13,
    });
    const tree: ClientTree = {
      ...TREE,
      properties: [
        propertyFixture('p', 'Site', [
          roomFixture('r', {
            racks: [rackFixture('k', 'r', 'Cabinet', [child, held, parent, shelf])],
          }),
        ]),
      ],
    };
    const paths = itemPaths(tree);
    expect(paths.get(child.id)?.slice(-2)).toEqual([
      { type: 'item', id: parent.id, name: parent.name, identifier: 'SW01', port: 13 },
      { type: 'item', id: child.id, name: child.name, identifier: 'PH01' },
    ]);
    expect(
      paths
        .get(held.id)
        ?.slice(-2)
        .map((entry) => entry.identifier),
    ).toEqual(['SHF01', 'PC01']);
    expect(paths.get(parent.id)?.at(-1)?.port).toBeUndefined();
  });

  it('refuses missing device ancestors and cycles instead of inventing a shorter path', () => {
    const broken = itemFixture('child', 'phone', { portParentItemId: 'absent', portParentPort: 1 });
    const tree: ClientTree = {
      ...TREE,
      properties: [propertyFixture('p', 'Site', [roomFixture('r', { items: [broken] })])],
    };
    expect(() => itemPaths(tree)).toThrow('The device ancestor is missing from the tree');
    broken.portParentItemId = broken.id;
    expect(() => itemPaths(tree)).toThrow('The device ancestry contains a cycle');
  });

  it('has nothing to walk in a client with no properties', () => {
    expect(itemPaths({ ...TREE, properties: [] }).size).toBe(0);
  });
});

describe('nodePaths', () => {
  it('gives every property, room, rack, device, and run its path, from one walk', () => {
    const tree: ClientTree = {
      ...TREE,
      properties: [
        propertyFixture(IDS.property, 'Clinic', [
          roomFixture(IDS.closet, {
            racks: [
              rackFixture(IDS.rack, IDS.closet, 'Rack A', [
                itemFixture(IDS.ups, 'ups', { name: 'UPS 1', rackId: IDS.rack }),
              ]),
            ],
            rooms: [
              roomFixture(IDS.desk, {
                drops: [dropFixture('d-desk', IDS.desk, 'CBL-0001', { label: 'Desk 1' })],
              }),
            ],
          }),
        ]),
      ],
    };
    const paths = nodePaths(tree);
    const named = (id: string) => paths.get(id)?.map((entry) => `${entry.type}:${entry.name}`);
    expect(named(IDS.property)).toEqual(['client:Acme', 'property:Clinic']);
    expect(named(IDS.rack)).toEqual([
      'client:Acme',
      'property:Clinic',
      `room:${IDS.closet}`,
      'rack:Rack A',
    ]);
    expect(named('d-desk')).toEqual([
      'client:Acme',
      'property:Clinic',
      `room:${IDS.closet}`,
      `room:${IDS.desk}`,
      'drop:Desk 1',
    ]);
    expect(named(IDS.ups)?.at(-1)).toBe('item:UPS 1');
    expect(paths.size).toBe(6);
    expect(paths.get('d-missing')).toBeUndefined();
  });
});
