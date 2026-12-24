// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { buildPanelSchedule } from './panel-schedule.ts';
import { BLANK_LINK_DETAILS } from './schemas/connection.ts';
import {
  FIXTURE_AT as AT,
  itemFixture,
  propertyFixture,
  rackFixture,
  roomFixture,
} from './test-fixtures.ts';
import type { CableDrop } from './schemas/cable-drop.ts';
import type { Connection } from './schemas/connection.ts';
import type { Item } from './schemas/item.ts';
import type { ClientTree } from './schemas/responses.ts';

// A patch panel in a rack with a switch: one position patched through (a run
// landed at the rear, a cord to the switch at the front), one position with a
// run landed but nothing patched, and one position untouched.

const IDS = {
  property: 'p',
  room: 'r',
  rack: 'k',
  panel: 'i-panel',
  core: 'i-core',
} as const;

function landing(id: string, port: number, tested: boolean): CableDrop {
  return {
    identifier: '',
    id,
    roomId: IDS.room,
    cableId: id,
    label: id,
    lengthValue: 40,
    lengthUnit: 'ft',
    cableType: 'cat6',
    terminationType: 'rj45_keystone',
    fromLocationText: 'Desk 4',
    fromNode: { type: 'item', id: IDS.panel, port },
    toNode: null,
    color: null,
    status: 'active',
    testedOn: tested ? '2026-09-01' : null,
    testResult: tested ? 'pass' : '',
    measuredLength: null,
    sortOrder: 0,
    createdAt: AT,
    updatedAt: AT,
  };
}

const TREE: ClientTree = {
  client: { identifier: '', id: 'c', name: 'Acme', createdAt: AT, updatedAt: AT },
  properties: [
    propertyFixture(IDS.property, 'Site', [
      roomFixture(IDS.room, {
        racks: [
          rackFixture(IDS.rack, IDS.room, 'Rack 1', [
            itemFixture(IDS.panel, 'patch_panel', { name: 'Panel A', details: { portCount: 4 } }),
            itemFixture(IDS.core, 'switch', { name: 'Core', details: { portCount: 8 } }),
          ]),
        ],
        drops: [landing('D-01', 1, true), landing('D-02', 2, false)],
      }),
    ]),
  ],
};

/** The front patch: Panel A port 1 → Core port 1 (no drop, so the panel's front side). */
const frontPatch: Connection = {
  id: 'l-front',
  clientId: 'c',
  a: { itemId: IDS.panel, port: 1 },
  b: { itemId: IDS.core, port: 1 },
  medium: 'cable',
  fiberMode: null,
  termination: 'keystone',
  dropId: null,
  ...BLANK_LINK_DETAILS,
  notes: '',
  createdAt: AT,
  updatedAt: AT,
};

/** A site with one panel (given its details) and a core switch beside it. */
function panelTree(details: Item['details'], drops: readonly CableDrop[] = []): ClientTree {
  return {
    client: { identifier: '', id: 'c', name: 'Acme', createdAt: AT, updatedAt: AT },
    properties: [
      propertyFixture(IDS.property, 'Site', [
        roomFixture(IDS.room, {
          racks: [
            rackFixture(IDS.rack, IDS.room, 'Rack 1', [
              itemFixture(IDS.panel, 'patch_panel', { name: 'Panel A', details }),
              itemFixture(IDS.core, 'switch', { name: 'Core', details: { portCount: 8 } }),
            ]),
          ],
          drops: [...drops],
        }),
      ]),
    ],
  };
}

describe('buildPanelSchedule', () => {
  it('lists every panel with a position landed, and skips one with nothing', () => {
    const schedule = buildPanelSchedule(TREE, [frontPatch]);
    expect(schedule).toHaveLength(1);
    const panel = schedule[0];
    expect(panel?.panel.name).toBe('Panel A');
    expect(panel?.capacity).toBe(4);
    // Two positions have something (1 patched, 2 landed); 3 and 4 are omitted.
    expect(panel?.rows.map((row) => row.position)).toEqual([1, 2]);
  });

  it('reads a position patched through, its cable, and its verdict', () => {
    const [panel] = buildPanelSchedule(TREE, [frontPatch]);
    const patched = panel?.rows.find((row) => row.position === 1);
    expect(patched?.state).toBe('linked');
    expect(patched?.front?.name).toBe('Core');
    expect(patched?.front?.port).toBe(1);
    expect(patched?.rear?.dropLabel).toBe('D-01');
    expect(patched?.cableTypeLabel).toBe('Cat6');
    expect(patched?.test).toBe('Tested 2026-09-01 · Pass');
    expect(patched?.tested).toBe(true);
  });

  it('marks a run landed but not patched, and counts tested vs untested', () => {
    const [panel] = buildPanelSchedule(TREE, [frontPatch]);
    const landed = panel?.rows.find((row) => row.position === 2);
    expect(landed?.state).toBe('landed');
    expect(landed?.front).toBeNull();
    expect(landed?.rear?.dropLabel).toBe('D-02');
    expect(landed?.tested).toBe(false);
    // Position 1's run is tested, position 2's is not.
    expect({ tested: panel?.testedCount, untested: panel?.untestedCount }).toEqual({
      tested: 1,
      untested: 1,
    });
  });

  it('narrows to one property when asked', () => {
    expect(buildPanelSchedule(TREE, [frontPatch], 'other-property')).toEqual([]);
    expect(buildPanelSchedule(TREE, [frontPatch], IDS.property)).toHaveLength(1);
  });

  it('numbers a position by the panel’s own layout, and names its cassette (I3/I4)', () => {
    const tree = panelTree(
      { numberStart: 101, cassettes: [{ id: 'a', name: 'Voice', portCount: 4 }] },
      [landing('D-01', 1, false)],
    );
    const [panel] = buildPanelSchedule(tree, []);
    const row = panel?.rows.find((entry) => entry.position === 1);
    // Capacity comes from the cassette (4), the label from the numbering (101),
    // and the cassette names the row.
    expect(panel?.capacity).toBe(4);
    expect(row?.label).toBe('101');
    expect(row?.cassette).toBe('Voice');
    expect(row?.leg).toBeNull();
  });

  it('lists a row per leg of a breakout port', () => {
    const tree = panelTree({
      portCount: 2,
      ports: [{ number: 1, label: '', vlan: '', connectedTo: '', poe: false, positions: 4 }],
    });
    const legPatch: Connection = {
      id: 'l-leg',
      clientId: 'c',
      a: { itemId: IDS.panel, port: 1, position: 2 },
      b: { itemId: IDS.core, port: 1 },
      medium: 'cable',
      fiberMode: null,
      termination: 'keystone',
      dropId: null,
      ...BLANK_LINK_DETAILS,
      notes: '',
      createdAt: AT,
      updatedAt: AT,
    };
    const [panel] = buildPanelSchedule(tree, [legPatch]);
    const legRow = panel?.rows.find((entry) => entry.leg === 2);
    expect(legRow?.label).toBe('1 leg 2');
    expect(legRow?.front?.name).toBe('Core');
    // Only the patched leg shows; the other three legs are empty and omitted.
    expect(panel?.rows).toHaveLength(1);
  });
});
