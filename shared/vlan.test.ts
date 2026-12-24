// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { itemFixture, propertyFixture, roomFixture } from './test-fixtures.ts';
import {
  isClientVlan,
  portsCarryingVlan,
  portsOnVlan,
  unknownVlanUse,
  vlanDhcpRangeText,
  vlanGatewayText,
  vlanLabel,
  vlanNamesByTag,
  vlanScopeLabel,
  vlanSubnetText,
  vlanUses,
  vlanTallies,
} from './vlan.ts';
import type { Vlan } from './schemas/vlan.ts';

const AT = '2026-09-06T00:00:00.000Z';

function vlan(tag: number, name: string): Vlan {
  return {
    id: `v${String(tag)}`,
    clientId: 'c',
    propertyId: 'p',
    tag,
    name,
    subnet: '',
    gateway: '',
    purpose: '',
    notes: '',
    subnet6: '',
    gateway6: '',
    dhcpStart: '',
    dhcpEnd: '',
    sortOrder: 0,
    createdAt: AT,
    updatedAt: AT,
  };
}

/** A port row as the schema stores it. */
function port(number: number, tag: string) {
  return { number, label: '', vlan: tag, connectedTo: '', poe: false };
}

/** A WAN link as the schema stores it. */
function wan(label: string, tag: string) {
  return {
    label,
    isp: '',
    mode: '',
    ipAddress: '',
    gateway: '',
    vlan: tag,
    interfaceName: '',
  };
}

const TABLE = [vlan(10, 'Staff'), vlan(20, 'Cameras')];

describe('naming a VLAN', () => {
  it('shows the tag with its name, and maps tags as devices type them', () => {
    expect(vlanLabel(vlan(20, 'Cameras'))).toBe('20 · Cameras');
    const names = vlanNamesByTag(TABLE);
    expect(names.get('20')).toBe('Cameras');
    expect(names.get('10')).toBe('Staff');
    // A tag the table does not hold has no name, and 20 is not the number 20.
    expect(names.get('30')).toBeUndefined();
    expect(names.get('020')).toBeUndefined();
  });
});

describe('where a device carries a tag', () => {
  it('lists each port and WAN link that has one, in editor order', () => {
    expect(vlanUses('switch', { ports: [port(1, ''), port(4, '30'), port(5, '10')] })).toEqual([
      { tag: '30', where: 'port 4' },
      { tag: '10', where: 'port 5' },
    ]);
    expect(
      vlanUses('router', {
        wans: [wan('', '201'), wan('LTE', '')],
        ports: [port(1, '10')],
      }),
      // A gateway's form lists its WAN links above its ports, and so does this.
    ).toEqual([
      { tag: '201', where: 'WAN 1' },
      { tag: '10', where: 'port 1' },
    ]);
    // A type with neither ports nor WAN links, and details that hold neither.
    expect(vlanUses('camera', { resolution: '4K' })).toEqual([]);
    expect(vlanUses('switch', {})).toEqual([]);
    expect(vlanUses('switch', { ports: 'not a list' })).toEqual([]);
  });
});

describe('ports carrying a VLAN', () => {
  it('finds the ports on a tag as native or a tagged one, and none for a blank tag', () => {
    const item = itemFixture('s', 'switch', {
      details: {
        ports: [
          port(1, '10'),
          port(2, '20'),
          { number: 3, label: '', vlan: '', connectedTo: '', poe: false, taggedVlans: '10, 30' },
        ],
      },
    });
    expect(portsCarryingVlan(item, '10')).toEqual([1, 3]);
    expect(portsCarryingVlan(item, '20')).toEqual([2]);
    expect(portsCarryingVlan(item, '')).toEqual([]);
    expect(portsCarryingVlan(itemFixture('x', 'camera'), '10')).toEqual([]);
  });

  it('counts the ports on each tag, native or tagged, in number order', () => {
    const trunk = {
      number: 3,
      label: '',
      vlan: '10',
      connectedTo: '',
      poe: false,
      taggedVlans: '10, 100, 20',
    };
    const items = [
      itemFixture('s', 'switch', { details: { ports: [port(1, '10'), port(2, ''), trunk] } }),
      itemFixture('t', 'switch', { details: { ports: [port(1, '20')] } }),
      itemFixture('x', 'camera'),
    ];
    expect(vlanTallies(items)).toEqual([
      { tag: '10', ports: 2 },
      { tag: '20', ports: 2 },
      { tag: '100', ports: 1 },
    ]);
  });
});

describe('a VLAN’s scope and its cells', () => {
  it('says whether the client shares it, and reads both families and the DHCP range', () => {
    const shared = { ...vlan(40, 'Voice'), propertyId: null };
    expect(isClientVlan(shared)).toBe(true);
    expect(vlanScopeLabel(shared, 'North Site')).toBe('Client-wide');
    const own = vlan(50, 'Cameras');
    expect(isClientVlan(own)).toBe(false);
    expect(vlanScopeLabel(own, 'North Site')).toBe('North Site');
    const dual = {
      ...own,
      subnet: '10.0.50.0/24',
      subnet6: '2001:db8:50::/64',
      gateway: '10.0.50.1',
      gateway6: '2001:db8:50::1',
      dhcpStart: '10.0.50.100',
      dhcpEnd: '10.0.50.200',
    };
    expect(vlanSubnetText(dual)).toBe('10.0.50.0/24 · 2001:db8:50::/64');
    expect(vlanGatewayText(dual)).toBe('10.0.50.1 · 2001:db8:50::1');
    expect(vlanDhcpRangeText(dual)).toBe('10.0.50.100 – 10.0.50.200');
    // Nothing recorded reads as nothing, not as a stray separator.
    expect(vlanSubnetText(own)).toBe('');
    expect(vlanGatewayText(own)).toBe('');
    expect(vlanDhcpRangeText(own)).toBe('');
  });
});

describe('every port on one VLAN, across the client', () => {
  const trunk = {
    number: 24,
    label: 'Uplink',
    vlan: '1',
    connectedTo: '',
    poe: false,
    taggedVlans: '10, 20',
  };
  const properties = [
    propertyFixture('p1', 'North Site', [
      roomFixture('r1', {
        items: [
          itemFixture('sw', 'switch', {
            name: 'Core',
            details: { ports: [port(1, '20'), port(2, '10'), trunk] },
          }),
          itemFixture('rt', 'router', {
            name: 'Edge',
            details: { wans: [wan('Fiber', '20')] },
          }),
        ],
      }),
    ]),
    propertyFixture('p2', 'South Site', [
      roomFixture('r2', {
        items: [
          itemFixture('sw2', 'switch', {
            name: 'Edge switch',
            details: { ports: [port(3, '20')] },
          }),
        ],
      }),
    ]),
  ];

  it('lists native ports, tagged trunks, and WAN links, by property then device', () => {
    expect(
      portsOnVlan(properties, '20').map((use) => [
        use.propertyName,
        use.itemName,
        use.where,
        use.how,
      ]),
    ).toEqual([
      ['North Site', 'Core', 'port 1', 'native'],
      ['North Site', 'Core', 'port 24', 'tagged'],
      ['North Site', 'Edge', 'Fiber', 'wan'],
      ['South Site', 'Edge switch', 'port 3', 'native'],
    ]);
    // The room each port sits in travels with it, for the list's own column.
    expect(portsOnVlan(properties, '10')[0]).toMatchObject({ roomName: 'r1', where: 'port 2' });
  });

  it('finds nothing for a tag nobody carries, and never for the blank tag', () => {
    expect(portsOnVlan(properties, '99')).toEqual([]);
    expect(portsOnVlan(properties, '')).toEqual([]);
    expect(portsOnVlan([], '20')).toEqual([]);
  });
});

describe('a tag the property’s table does not list', () => {
  const known = new Set(['10', '20']);

  it('names the first offender and where it sits', () => {
    expect(unknownVlanUse('switch', { ports: [port(4, '30')] }, known)).toBe(
      'VLAN 30 on port 4, not in the table',
    );
    expect(unknownVlanUse('router', { wans: [wan('Fiber', '201')] }, known)).toBe(
      'VLAN 201 on Fiber, not in the table',
    );
    // The first in editor order, not merely the first unknown found anywhere.
    expect(unknownVlanUse('switch', { ports: [port(2, '30'), port(3, '40')] }, known)).toBe(
      'VLAN 30 on port 2, not in the table',
    );
  });

  it('says nothing when every tag it carries is known, or it carries none', () => {
    expect(unknownVlanUse('switch', { ports: [port(1, '10'), port(2, '20')] }, known)).toBeNull();
    expect(unknownVlanUse('switch', { ports: [port(1, '')] }, known)).toBeNull();
    expect(unknownVlanUse('camera', {}, known)).toBeNull();
  });
});
