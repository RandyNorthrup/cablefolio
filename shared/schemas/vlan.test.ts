// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { SHORT_TEXT_MAX_LENGTH, VLAN_NAME_MAX_LENGTH, VLAN_TAG_MAX } from '../constants.ts';
import { vlanInputSchema, vlanPatchSchema } from './vlan.ts';

const input = {
  tag: 20,
  name: 'Cameras',
  subnet: '10.0.20.0/24',
  gateway: '10.0.20.1',
  purpose: '',
  notes: '',
  subnet6: '',
  gateway6: '',
  dhcpStart: '',
  dhcpEnd: '',
};

/** One character past a limit. */
function over(length: number): string {
  return 'x'.repeat(length + 1);
}

/** The paths the schema complains about, so a test names the field, not the message. */
function refusedPaths(raw: unknown): string[] {
  const result = z.safeParse(vlanInputSchema, raw);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
}

describe('vlanInputSchema', () => {
  it('trims the text, needs a name, and allows a row with only a tag and a name', () => {
    expect(z.parse(vlanInputSchema, { ...input, name: '  Cameras  ', purpose: ' NVR ' })).toEqual({
      ...input,
      purpose: 'NVR',
    });
    expect(
      z.parse(vlanInputSchema, { ...input, tag: 30, name: 'Guest', subnet: '', gateway: '' }),
    ).toMatchObject({ tag: 30, subnet: '', gateway: '' });
    expect(refusedPaths({ ...input, name: ' '.repeat(3) })).toEqual(['name']);
    expect(refusedPaths({ ...input, name: over(VLAN_NAME_MAX_LENGTH) })).toEqual(['name']);
    expect(refusedPaths({ ...input, purpose: over(SHORT_TEXT_MAX_LENGTH) })).toEqual(['purpose']);
  });

  it('keeps the tag a whole number in 802.1Q range', () => {
    expect(z.parse(vlanInputSchema, { ...input, tag: 1 }).tag).toBe(1);
    expect(z.parse(vlanInputSchema, { ...input, tag: VLAN_TAG_MAX }).tag).toBe(VLAN_TAG_MAX);
    expect(refusedPaths({ ...input, tag: 0 })).toEqual(['tag']);
    expect(refusedPaths({ ...input, tag: VLAN_TAG_MAX + 1 })).toEqual(['tag']);
    expect(refusedPaths({ ...input, tag: 20.5 })).toEqual(['tag']);
    expect(refusedPaths({ ...input, tag: '20' })).toEqual(['tag']);
  });

  it('takes a subnet as CIDR and a gateway as a bare address, or blank', () => {
    expect(z.parse(vlanInputSchema, { ...input, subnet: '2001:db8::/64' }).subnet).toBe(
      '2001:db8::/64',
    );
    expect(refusedPaths({ ...input, subnet: '10.0.20.0' })).toEqual(['subnet']);
    expect(refusedPaths({ ...input, subnet: '10.0.20.0/33' })).toEqual(['subnet']);
    // A gateway is one address: a prefix belongs on the subnet.
    expect(refusedPaths({ ...input, gateway: '10.0.20.1/24' })).toEqual(['gateway']);
    expect(refusedPaths({ ...input, gateway: 'the router' })).toEqual(['gateway']);
  });

  it('keeps the IPv6 pair to its own family and the DHCP range to addresses', () => {
    expect(
      z.parse(vlanInputSchema, {
        ...input,
        subnet6: '2001:db8:20::/64',
        gateway6: '2001:db8:20::1',
      }).subnet6,
    ).toBe('2001:db8:20::/64');
    // The IPv6 cells take IPv6 alone: an IPv4 subnet belongs in `subnet`.
    expect(refusedPaths({ ...input, subnet6: '10.0.20.0/24' })).toEqual(['subnet6']);
    expect(refusedPaths({ ...input, gateway6: '10.0.20.1' })).toEqual(['gateway6']);
    expect(refusedPaths({ ...input, subnet6: '2001:db8::1' })).toEqual(['subnet6']);
    // A DHCP range is two addresses of either family, or blank.
    expect(
      z.parse(vlanInputSchema, { ...input, dhcpStart: '10.0.20.100', dhcpEnd: '10.0.20.200' })
        .dhcpEnd,
    ).toBe('10.0.20.200');
    expect(refusedPaths({ ...input, dhcpStart: '10.0.20.100/24' })).toEqual(['dhcpStart']);
    expect(refusedPaths({ ...input, dhcpEnd: 'the top of the range' })).toEqual(['dhcpEnd']);
  });
});

describe('vlanPatchSchema', () => {
  it('takes any subset and checks only what it names', () => {
    expect(z.parse(vlanPatchSchema, {})).toEqual({});
    expect(z.parse(vlanPatchSchema, { purpose: 'Voice' })).toEqual({ purpose: 'Voice' });
    expect(z.safeParse(vlanPatchSchema, { name: '' }).success).toBe(false);
    expect(z.safeParse(vlanPatchSchema, { tag: 4095 }).success).toBe(false);
    expect(z.safeParse(vlanPatchSchema, { subnet: '10.0.0.0/8' }).success).toBe(true);
  });
});
