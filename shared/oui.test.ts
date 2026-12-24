// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { MAC_HEX_DIGITS, OUI_HEX_DIGITS } from './constants.ts';
import { makeFromMac, OUI_VENDORS, vendorForMac } from './oui.ts';

describe('OUI_VENDORS', () => {
  it('holds only well-formed prefixes and names, and no prefix twice', () => {
    const prefixes = Object.keys(OUI_VENDORS);
    expect(prefixes.length).toBeGreaterThan(0);
    for (const prefix of prefixes) {
      expect(prefix).toMatch(/^[0-9A-F]{6}$/u);
      expect(OUI_VENDORS[prefix]).not.toBe('');
    }
    expect(new Set(prefixes).size).toBe(prefixes.length);
    // A prefix is exactly the first three octets of an address.
    expect(OUI_HEX_DIGITS * 2).toBe(MAC_HEX_DIGITS);
  });

  it('carries the makers a site is built from, in the product’s own names', () => {
    const names = new Set(Object.values(OUI_VENDORS));
    for (const name of ['Cisco', 'Ubiquiti', 'Axis Communications', 'Crestron', 'Hikvision']) {
      expect(names).toContain(name);
    }
  });
});

describe('vendorForMac', () => {
  it('names the maker from the first three octets, however the address is written', () => {
    expect(vendorForMac('00:15:6d:aa:bb:cc')).toBe('Ubiquiti');
    expect(vendorForMac('00-15-6D-AA-BB-CC')).toBe('Ubiquiti');
    expect(vendorForMac('0015.6daa.bbcc')).toBe('Ubiquiti');
    expect(vendorForMac('00:00:0C:11:22:33')).toBe('Cisco');
    expect(vendorForMac('B8:27:EB:01:02:03')).toBe('Raspberry Pi');
  });

  it('answers as soon as three octets are typed, so the form can hint mid-entry', () => {
    expect(vendorForMac('00:40:8C')).toBe('Axis Communications');
    expect(vendorForMac('00408c')).toBe('Axis Communications');
    // Two octets is not yet enough to tell.
    expect(vendorForMac('00:40')).toBeNull();
    expect(vendorForMac('')).toBeNull();
  });

  it('names nobody for an address no maker owns', () => {
    // Locally administered (the second bit of the first octet): a randomized
    // phone address or one set by hand, which belongs to no manufacturer.
    expect(vendorForMac('02:15:6D:AA:BB:CC')).toBeNull();
    expect(vendorForMac('06:00:0C:11:22:33')).toBeNull();
    // A real prefix the curated table does not carry.
    expect(vendorForMac('00:11:22:33:44:55')).toBeNull();
    // Longer than an address is not an address.
    expect(vendorForMac('00:15:6D:AA:BB:CC:DD')).toBeNull();
  });
});

describe('makeFromMac', () => {
  it('fills a blank make only from a whole address the table names', () => {
    expect(makeFromMac('00:15:6d:aa:bb:cc')).toBe('Ubiquiti');
    // A part-typed address is a hint, not something to write into a record.
    expect(makeFromMac('00:15:6D')).toBe('');
    expect(makeFromMac('not a mac')).toBe('');
    expect(makeFromMac('')).toBe('');
  });
});
