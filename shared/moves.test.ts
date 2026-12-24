// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  circuitIdsUsed,
  describeMoveEffects,
  linksAfterMove,
  tagsInText,
  vlanTagsUsed,
  withCircuitIds,
  withoutVlanTag,
  withWlanIds,
  wlanIdsUsed,
} from './moves.ts';
import { BLANK_LINK_DETAILS, type Connection } from './schemas/connection.ts';
import type { MoveSummary } from './schemas/move.ts';

// The pure parts of a subtree move: the VLAN tags a device names and their
// clearing, which links survive, and the summary's lines.

const PORT = { number: 1, label: '', connectedTo: '', poe: false };
const AT = '2026-09-15T00:00:00.000Z';

function link(id: string, a: string, b: string, medium: Connection['medium']): Connection {
  const connection: Connection = {
    id,
    clientId: 'c',
    a: { itemId: a, port: null },
    b: { itemId: b, port: null },
    medium,
    fiberMode: null,
    termination: null,
    dropId: null,
    ...BLANK_LINK_DETAILS,
    notes: '',
    createdAt: AT,
    updatedAt: AT,
  };
  return connection;
}

const NOTHING_CLEARED = {
  runEnds: 0,
  portParents: 0,
  planMarkers: 0,
  outlines: 0,
  pathwayRuns: 0,
  feeds: 0,
  relationships: 0,
  responsibilities: 0,
  reservations: 0,
  supplierContacts: 0,
};

const QUIET: MoveSummary = {
  destination: 'Clinic (Brand Co)',
  crossClient: false,
  identifier: { current: 'RM01', taken: false, suggested: 'RM01' },
  cableIds: [],
  cutLinks: [],
  vlans: [],
  wlans: [],
  circuits: [],
  cleared: NOTHING_CLEARED,
};

const WAN = {
  label: '',
  isp: '',
  mode: '',
  ipAddress: '',
  gateway: '',
  vlan: '',
  interfaceName: '',
};

describe('tagsInText / vlanTagsUsed / withoutVlanTag', () => {
  it('reads tags from ports, trunks, WAN links, and the VLANs text, each once, and skips what is not a tag', () => {
    expect(tagsInText('20, 30 40;20 abc 0 5000')).toEqual([20, 30, 40]);
    const details = {
      ports: [
        { ...PORT, vlan: '20' },
        { ...PORT, number: 2, vlan: '', mode: 'trunk', taggedVlans: '30, 40' },
      ],
      wans: [
        {
          label: 'Fiber',
          isp: '',
          mode: '',
          ipAddress: '',
          gateway: '',
          vlan: '100',
          interfaceName: '',
        },
      ],
      vlans: '20, 50',
      other: 'kept',
    };
    expect(vlanTagsUsed(details)).toEqual([20, 30, 40, 50, 100]);
    expect(vlanTagsUsed({ ports: 'not a list', vlans: 7 })).toEqual([]);
  });

  it('clears one tag wherever it is named and leaves everything else as it was', () => {
    const details = {
      ports: [
        { ...PORT, vlan: '20' },
        { ...PORT, number: 2, vlan: '30', mode: 'trunk', taggedVlans: '20, 40' },
      ],
      wans: [
        { label: '', isp: '', mode: '', ipAddress: '', gateway: '', vlan: '20', interfaceName: '' },
      ],
      vlans: '20, 50',
      other: 'kept',
    };
    const cleared = withoutVlanTag(details, 20);
    expect(cleared).toEqual({
      ports: [
        { ...PORT, vlan: '' },
        { ...PORT, number: 2, vlan: '30', mode: 'trunk', taggedVlans: '40' },
      ],
      wans: [
        { label: '', isp: '', mode: '', ipAddress: '', gateway: '', vlan: '', interfaceName: '' },
      ],
      vlans: '50',
      other: 'kept',
    });
    expect(vlanTagsUsed(cleared)).toEqual([30, 40, 50]);
    // Details without ports or WAN links gain none.
    expect(withoutVlanTag({ vlans: '20' }, 20)).toEqual({ vlans: '' });
  });
});

describe('wlanIdsUsed / withWlanIds / circuitIdsUsed / withCircuitIds', () => {
  it('reads the networks a device broadcasts or joined and the circuits its WAN links name, and re-points them', () => {
    // A WAN link names its circuit by a real id; anything else is not a WAN link at all.
    const c1 = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';
    const c2 = 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2';
    const y2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const details = {
      ssids: ['w1', 'w2', 'w1'],
      wirelessWlan: 'w3',
      wans: [
        { ...WAN, circuitId: c1 },
        { ...WAN, circuitId: '' },
        { ...WAN, circuitId: c2 },
      ],
      other: 'kept',
    };
    expect(wlanIdsUsed(details)).toEqual(['w1', 'w2', 'w3']);
    expect(circuitIdsUsed(details)).toEqual([c1, c2]);
    const moved = withCircuitIds(
      withWlanIds(details, new Map([['w1', 'x1']])),
      new Map([[c2, y2]]),
    );
    expect(moved).toEqual({
      ...details,
      ssids: ['x1', 'w2', 'x1'],
      wans: [
        { ...WAN, circuitId: c1 },
        { ...WAN, circuitId: '' },
        { ...WAN, circuitId: y2 },
      ],
    });
    // A device that names none is left as it was.
    expect(wlanIdsUsed({ wirelessWlan: '' })).toEqual([]);
    expect(withWlanIds({ name: 'x' }, new Map([['w1', 'x1']]))).toEqual({ name: 'x' });
    expect(withCircuitIds({ name: 'x' }, new Map([[c1, y2]]))).toEqual({ name: 'x' });
  });
});

describe('linksAfterMove', () => {
  it('carries links with both ends inside, cuts wired and mesh links with one end left behind, and keeps a VPN within the client', () => {
    const inside = new Set(['sw', 'ap']);
    const links = [
      link('both', 'sw', 'ap', 'cable'),
      link('mesh-out', 'ap', 'ap2', 'mesh'),
      link('vpn-out', 'sw', 'gw', 'vpn'),
      link('elsewhere', 'gw', 'ap2', 'cable'),
    ];
    const within = linksAfterMove(links, inside, false);
    expect(within.carried.map((entry) => entry.id)).toEqual(['both']);
    expect(within.cut.map((entry) => entry.id)).toEqual(['mesh-out']);
    // To another client, nothing with a foot outside comes along.
    const across = linksAfterMove(links, inside, true);
    expect(across.carried.map((entry) => entry.id)).toEqual(['both']);
    expect(across.cut.map((entry) => entry.id)).toEqual(['mesh-out', 'vpn-out']);
  });
});

describe('describeMoveEffects', () => {
  it('says nothing for a move that changes nothing else, and one line per effect otherwise', () => {
    expect(describeMoveEffects(QUIET)).toEqual([]);
    expect(
      describeMoveEffects({
        ...QUIET,
        identifier: { current: 'RM01', taken: true, suggested: 'RM03' },
        cutLinks: [{ id: 'a', description: 'x' }],
        cableIds: [{ dropId: 'd', label: 'Run', from: 'CBL-0001', to: 'CBL-0004' }],
        vlans: [{ tag: 20, name: 'Cameras' }],
        wlans: [
          { ssid: 'Office', copied: true },
          { ssid: 'Guest', copied: false },
        ],
        circuits: ['Comcast 12-34'],
        cleared: { ...NOTHING_CLEARED, runEnds: 2, feeds: 1, reservations: 1 },
      }),
    ).toEqual([
      'short ID RM01 is used there',
      '1 link removed',
      '1 cable ID renumbered (CBL-0001 → CBL-0004)',
      '1 wireless network copied (Office)',
      '1 wireless network matched by name (Guest)',
      '1 circuit copied (Comcast 12-34)',
      '2 run ends forgotten',
      '1 power feed removed',
      '1 address reservation unlinked from its device',
    ]);
  });
});
