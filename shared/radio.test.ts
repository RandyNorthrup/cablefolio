// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  describeMounting,
  describeRadio,
  isRadioList,
  MOUNTING_FIELD_KEYS,
  radioName,
} from './radio.ts';

describe('describeRadio', () => {
  it('reads a radio in one line, leaving out what is blank', () => {
    expect(describeRadio({ band: '5 GHz', channel: '36', width: '80', txPower: '20 dBm' })).toBe(
      '5 GHz · channel 36 · 80 MHz · 20 dBm',
    );
    expect(describeRadio({ band: '', channel: '6', width: '', txPower: '' })).toBe('channel 6');
    expect(describeRadio({ band: '', channel: '', width: '', txPower: '' })).toBe('');
  });

  it('numbers radios by position and knows a radio list from another list', () => {
    expect(radioName(0)).toBe('Radio 1');
    expect(radioName(2)).toBe('Radio 3');
    expect(isRadioList([{ band: '5 GHz', channel: '', width: '', txPower: '' }])).toBe(true);
    expect(isRadioList([{ isp: 'Quantum' }])).toBe(false);
    expect(isRadioList('36')).toBe(false);
  });
});

describe('describeMounting', () => {
  it('reads where an access point hangs and what it radiates through as one line', () => {
    expect(
      describeMounting({
        mountLocation: 'Above reception',
        mountHeight: 3,
        mountHeightUnit: 'm',
        antennaType: 'Omni',
        antennaOrientation: 'Down (ceiling)',
      }),
    ).toBe('Above reception · 3 m · Omni · Down (ceiling)');
    // Each part is optional on its own.
    expect(describeMounting({ mountHeight: 9, mountHeightUnit: 'ft' })).toBe('9 ft');
    expect(describeMounting({ antennaType: 'Directional' })).toBe('Directional');
  });

  it('says a height has no unit rather than assuming one, and is blank when nothing is set', () => {
    expect(describeMounting({ mountHeight: 3 })).toBe('3 (unit not recorded)');
    expect(describeMounting({})).toBe('');
    // A height that is not a number is not a height.
    expect(describeMounting({ mountHeight: 'high', mountHeightUnit: 'm' })).toBe('');
  });

  it('names every key the line is made of, so a caller can skip them', () => {
    expect([...MOUNTING_FIELD_KEYS].toSorted()).toEqual([
      'antennaOrientation',
      'antennaType',
      'mountHeight',
      'mountHeightUnit',
      'mountLocation',
    ]);
  });
});
