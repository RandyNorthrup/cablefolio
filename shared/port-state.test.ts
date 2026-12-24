// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { indexClient } from './connections.ts';
import {
  chainLinkIds,
  PORT_STATE_LABELS,
  PORT_STATE_ORDER,
  portConnectionState,
  portDimmed,
} from './port-state.ts';
import {
  FIXTURE_AT as AT,
  itemFixture,
  propertyFixture,
  rackFixture,
  roomFixture,
} from './test-fixtures.ts';
import type { CableDrop } from './schemas/cable-drop.ts';
import type { Connection } from './schemas/connection.ts';
import type { ClientTree } from './schemas/responses.ts';

// One rack: a core switch, a patch panel, a second switch, and an access
// point. Port 1 of the core reaches the AP (complete); port 2 patches the
// panel front whose rear run dangles (incomplete); port 3 patches the panel
// front whose rear run reaches the second switch (complete); panel port 10
// has a run landed with no patch (landed); everything else is free.

const IDS = {
  room: 'r',
  rack: 'k',
  core: 'i-core',
  panel: 'i-panel',
  edge: 'i-edge',
  ap: 'i-ap',
  dangle: 'd-dangle',
  through: 'd-through',
  landed: 'd-landed',
} as const;

function drop(id: string, itemId: string, port: number, to: CableDrop['toNode'] = null): CableDrop {
  return {
    identifier: '',
    id,
    roomId: IDS.room,
    cableId: id,
    label: id,
    lengthValue: 30,
    lengthUnit: 'ft',
    cableType: 'cat6',
    terminationType: 'rj45_keystone',
    fromLocationText: '',
    fromNode: { type: 'item', id: itemId, port },
    toNode: to,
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

const core = itemFixture(IDS.core, 'switch', { details: { portCount: 24 } });
const panel = itemFixture(IDS.panel, 'patch_panel', { details: { portCount: 24 } });
const edge = itemFixture(IDS.edge, 'switch', { details: { portCount: 8 } });
const ap = itemFixture(IDS.ap, 'access_point');

const TREE: ClientTree = {
  client: { identifier: '', id: 'c', name: 'Acme', createdAt: AT, updatedAt: AT },
  properties: [
    propertyFixture('p', 'Clinic', [
      roomFixture(IDS.room, {
        racks: [rackFixture(IDS.rack, IDS.room, 'Rack 1', [core, panel, edge])],
        items: [ap],
        drops: [
          drop(IDS.dangle, IDS.panel, 12),
          drop(IDS.through, IDS.panel, 6, { type: 'item', id: IDS.edge, port: 1 }),
          drop(IDS.landed, IDS.panel, 10),
        ],
      }),
    ]),
  ],
};

const index = indexClient(TREE);

function conn(
  id: string,
  a: [string, number | null],
  b: [string, number | null],
  dropId = '',
): Connection {
  return {
    id,
    clientId: 'c',
    a: { itemId: a[0], port: a[1] },
    b: { itemId: b[0], port: b[1] },
    medium: 'cable',
    fiberMode: null,
    termination: 'rj45',
    dropId: dropId === '' ? null : dropId,
    label: '',
    cableType: null,
    color: null,
    lengthValue: null,
    lengthUnit: 'ft',
    linkStatus: 'connected',
    testedOn: null,
    testResult: '',
    notes: '',
    createdAt: AT,
    updatedAt: AT,
  };
}

const CONNECTIONS: Connection[] = [
  conn('l-ap', [IDS.core, 1], [IDS.ap, null]),
  conn('l-front-dangle', [IDS.core, 2], [IDS.panel, 12]),
  conn('l-front-through', [IDS.core, 3], [IDS.panel, 6]),
  conn('l-rear-through', [IDS.panel, 6], [IDS.edge, 1], IDS.through),
];

describe('portConnectionState', () => {
  it('calls a port complete when both ends reach an active device', () => {
    // Core port 1 reaches the access point directly.
    expect(portConnectionState(index, CONNECTIONS, core, 1)).toBe('complete');
    // Core port 3 patches the panel front whose rear run reaches the edge switch.
    expect(portConnectionState(index, CONNECTIONS, core, 3)).toBe('complete');
    // The panel port in the middle is complete from both of its own sides.
    expect(portConnectionState(index, CONNECTIONS, panel, 6)).toBe('complete');
  });

  it('calls a port incomplete when its connection ends at a passive hop', () => {
    // Core port 2 patches the panel front; the panel rear run dangles unpatched.
    expect(portConnectionState(index, CONNECTIONS, core, 2)).toBe('incomplete');
    // The panel port 12: a front patch, a rear drop that leads to no device.
    expect(portConnectionState(index, CONNECTIONS, panel, 12)).toBe('incomplete');
  });

  it('calls a port landed when a run is punched down with no link', () => {
    expect(portConnectionState(index, CONNECTIONS, panel, 10)).toBe('landed');
  });

  it('calls an untouched port free', () => {
    expect(portConnectionState(index, CONNECTIONS, core, 24)).toBe('none');
    expect(portConnectionState(index, CONNECTIONS, edge, 8)).toBe('none');
  });
});

describe('chainLinkIds', () => {
  it('gathers every segment of the chain a port belongs to', () => {
    expect([...chainLinkIds(index, CONNECTIONS, IDS.core, 3)].toSorted()).toEqual([
      'l-front-through',
      'l-rear-through',
    ]);
    // From the panel in the middle the same two segments are found, both ways.
    expect([...chainLinkIds(index, CONNECTIONS, IDS.panel, 6)].toSorted()).toEqual([
      'l-front-through',
      'l-rear-through',
    ]);
  });

  it('gathers the single segment of a direct link', () => {
    expect([...chainLinkIds(index, CONNECTIONS, IDS.core, 1)]).toEqual(['l-ap']);
  });

  it('finds nothing for a free port, so it never highlights', () => {
    expect(chainLinkIds(index, CONNECTIONS, IDS.core, 24).size).toBe(0);
  });

  it('finds nothing for a device the index does not hold', () => {
    expect(chainLinkIds(index, CONNECTIONS, 'not-a-device', 1).size).toBe(0);
  });
});

describe('port key', () => {
  it('lists the four states with a label for each', () => {
    expect(PORT_STATE_ORDER).toEqual(['complete', 'incomplete', 'landed', 'none']);
    for (const state of PORT_STATE_ORDER) {
      expect(PORT_STATE_LABELS[state]).toBeTruthy();
    }
  });

  it('reads a port as dimmed only when it is recorded and switched off', () => {
    const off = itemFixture('x', 'switch', {
      details: {
        ports: [{ number: 1, label: '', vlan: '', connectedTo: '', poe: false, enabled: false }],
      },
    });
    expect(portDimmed(off, 1)).toBe(true);
    expect(portDimmed(off, 2)).toBe(false);
    expect(portDimmed(core, 1)).toBe(false);
  });
});
