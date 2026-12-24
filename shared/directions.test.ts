// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { addressText, directionsLinks, hasLocation } from './directions.ts';

const clinic = {
  addressLine1: '1 Main St',
  addressLine2: 'Suite 4',
  city: 'Springfield',
  region: 'OR',
  postalCode: '97477',
  latitude: null,
  longitude: null,
};

describe('directions', () => {
  it('writes the address on one line, skipping blanks', () => {
    expect(addressText(clinic)).toBe('1 Main St, Suite 4, Springfield, OR, 97477');
    expect(addressText({ ...clinic, addressLine2: '', region: '' })).toBe(
      '1 Main St, Springfield, 97477',
    );
    expect(
      addressText({ addressLine1: '', addressLine2: '', city: '', region: '', postalCode: '' }),
    ).toBe('');
  });

  it('points the maps apps at the point when known, else at the words', () => {
    expect(hasLocation(clinic)).toBe(false);
    expect(directionsLinks(clinic).map((link) => link.href)).toEqual([
      'https://www.google.com/maps/dir/?api=1&destination=1%20Main%20St%2C%20Suite%204%2C%20Springfield%2C%20OR%2C%2097477',
      'https://maps.apple.com/?daddr=1%20Main%20St%2C%20Suite%204%2C%20Springfield%2C%20OR%2C%2097477',
    ]);
    const located = { ...clinic, latitude: 44.05, longitude: -123.02 };
    expect(hasLocation(located)).toBe(true);
    expect(directionsLinks(located).map((link) => link.href)).toEqual([
      'https://www.google.com/maps/dir/?api=1&destination=44.05%2C-123.02',
      'https://maps.apple.com/?daddr=44.05%2C-123.02',
    ]);
  });

  it('offers nothing for a property with no address and no point', () => {
    expect(
      directionsLinks({
        addressLine1: '',
        addressLine2: '',
        city: '',
        region: '',
        postalCode: '',
        latitude: null,
        longitude: null,
      }),
    ).toEqual([]);
  });
});
