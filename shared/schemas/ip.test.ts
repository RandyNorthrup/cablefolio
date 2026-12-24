// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import {
  type AddressedVlan,
  type AddressHolder,
  ipReservationInputSchema,
  subnetUsage,
} from './ip.ts';

// A subnet's address space: what is in use, what is free, what falls in the
// DHCP range, and what belongs to none of the subnets.

const VLAN: AddressedVlan = {
  subnet: '10.0.20.0/24',
  subnet6: '2001:db8:20::/64',
  gateway: '10.0.20.1',
  gateway6: '2001:db8:20::1',
  dhcpStart: '10.0.20.100',
  dhcpEnd: '10.0.20.200',
};

const holder = (address: string, name: string): AddressHolder => ({
  address,
  kind: 'device',
  name,
  itemId: `i-${name}`,
});

/** A reservation filed under the VLAN, at an address. */
const reserved = (address: string, name: string): AddressHolder => ({
  address,
  kind: 'reservation',
  name,
  itemId: null,
});

describe('ipReservationInputSchema', () => {
  it('takes one address of either family and a MAC when there is one', () => {
    const input = {
      address: ' 10.0.20.50 ',
      purpose: ' Held for the NVR ',
      itemId: null,
      mac: 'AA:BB:CC:DD:EE:FF',
      notes: '',
    };
    expect(z.parse(ipReservationInputSchema, input)).toMatchObject({
      address: '10.0.20.50',
      purpose: 'Held for the NVR',
      mac: 'AA:BB:CC:DD:EE:FF',
    });
    const paths = (raw: unknown): string[] => {
      const result = z.safeParse(ipReservationInputSchema, raw);
      return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
    };
    // A subnet is not an address, and neither is a phrase.
    expect(paths({ ...input, address: '10.0.20.0/24' })).toEqual(['address']);
    expect(paths({ ...input, address: 'the printer' })).toEqual(['address']);
    // A blank address fails both the 'present' and the 'is an address' checks.
    expect(paths({ ...input, address: '' })).toEqual(['address', 'address']);
    expect(paths({ ...input, mac: 'aa:bb:cc' })).toEqual(['mac']);
    // No MAC at all is a plain set-aside rather than a DHCP reservation.
    expect(z.parse(ipReservationInputSchema, { ...input, mac: '' }).mac).toBe('');
  });
});

describe('subnetUsage', () => {
  it('counts each family, names what holds every address, and marks the DHCP range', () => {
    const usage = subnetUsage(VLAN, [
      holder('10.0.20.50', 'NVR'),
      holder('10.0.20.150', 'Laptop'),
      holder('2001:db8:20::5', 'Server'),
    ]);
    expect(usage.spaces.map((space) => [space.subnet, space.usable, space.used])).toEqual([
      ['10.0.20.0/24', '254', 3],
      ['2001:db8:20::/64', (1n << 64n).toString(), 2],
    ]);
    // 100 through 200 inclusive is 101 addresses, and the laptop is in it.
    const [ipv4] = usage.spaces;
    expect(ipv4?.dhcpRange).toBe('101');
    expect(
      ipv4?.addresses.map((address) => [address.address, address.name, address.inDhcpRange]),
    ).toEqual([
      ['10.0.20.1', 'Gateway', false],
      ['10.0.20.50', 'NVR', false],
      ['10.0.20.150', 'Laptop', true],
    ]);
    // The IPv6 block counts its own range as none: the range is IPv4.
    expect(usage.spaces[1]?.dhcpRange).toBe('0');
    expect(usage.outOfSubnet).toEqual([]);
  });

  it('names two holders of one address, and everything outside the subnets', () => {
    const usage = subnetUsage(VLAN, [
      holder('10.0.20.50', 'NVR'),
      holder('10.0.20.50', 'Camera'),
      holder('10.9.9.9', 'Stray'),
    ]);
    const [ipv4] = usage.spaces;
    expect(ipv4?.addresses.map((address) => [address.name, address.clashesWith])).toEqual([
      ['Gateway', ''],
      ['NVR', 'Camera'],
      ['Camera', 'NVR'],
    ]);
    // The same address twice is one address of the block, not two.
    expect(ipv4?.used).toBe(2);
    expect(usage.outOfSubnet.map((address) => address.name)).toEqual(['Stray']);
  });

  it('leaves a device in another VLAN’s subnet to that VLAN, and still names this VLAN’s own strays', () => {
    const cameras = ['10.0.30.0/24', ''];
    const usage = subnetUsage(
      VLAN,
      [
        // On the cameras VLAN: its address is in that VLAN's subnet.
        holder('10.0.30.21', 'Camera 1'),
        // A gateway's uplink: the provider's address, which no VLAN here records.
        { ...holder('203.0.113.10', 'FW-EDGE · WAN 1'), kind: 'wan' },
        // In no subnet recorded anywhere: outside every subnet, as the dashboard says.
        holder('192.168.1.9', 'Old printer'),
        // Filed under this VLAN but typed into the cameras block: this VLAN's mistake.
        reserved('10.0.30.40', 'Held for the kiosk'),
      ],
      cameras,
    );
    expect(usage.outOfSubnet.map((address) => address.name)).toEqual([
      'Held for the kiosk',
      'Old printer',
    ]);
    // Without the other VLAN's subnet every one of them is outside.
    expect(
      subnetUsage(VLAN, [holder('10.0.30.21', 'Camera 1')]).outOfSubnet.map((a) => a.name),
    ).toEqual(['Camera 1']);
  });

  it('says nothing is outside when no subnet is recorded, and counts a point-to-point block', () => {
    const bare = { ...VLAN, subnet: '', subnet6: '', gateway: '', gateway6: '' };
    expect(subnetUsage(bare, [holder('10.9.9.9', 'Stray')])).toEqual({
      spaces: [],
      outOfSubnet: [],
    });
    const link = { ...bare, subnet: '203.0.113.0/31' };
    expect(subnetUsage(link, []).spaces[0]?.usable).toBe('2');
  });
});
