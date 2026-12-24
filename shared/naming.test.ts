// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  applyNamingPreset,
  DEFAULT_NAMING_SCHEME,
  formatIdentifier,
  identifierPath,
  identifierSchema,
  NAMING_PRESET_IDS,
  NAMING_PRESETS,
  namingSchemeInputSchema,
  prefixFor,
} from './naming.ts';
import type { PathEntry } from './schemas/common.ts';

describe('short IDs and naming schemes', () => {
  it('accepts sparse prefix overrides without requiring every device type', () => {
    const scheme = namingSchemeInputSchema.parse({
      prefixes: { switch: 'CORE' },
      separator: '-',
      pad: 3,
    });
    expect(formatIdentifier(scheme, 'switch', 2)).toBe('CORE-002');
    expect(prefixFor(scheme, 'camera')).toBe('CAM');
    expect(formatIdentifier(DEFAULT_NAMING_SCHEME, 'switch', 1)).toBe('SW01');
    expect(namingSchemeInputSchema.safeParse({ prefixes: { unknown: 'X' } }).success).toBe(false);
  });

  it.each(['sw', 'SW X', '', 'SW/', '123'])('refuses invalid prefix %j', (prefix) => {
    expect(namingSchemeInputSchema.safeParse({ prefixes: { switch: prefix } }).success).toBe(false);
  });

  it('keeps a path segment bounded and refuses spaces, slashes and markup', () => {
    expect(identifierSchema.parse('  MAIN-SW_01  ')).toBe('MAIN-SW_01');
    expect(identifierSchema.parse('')).toBe('');
    for (const bad of ['SW 01', 'SW/01', '<b>', 'A'.repeat(41)]) {
      expect(identifierSchema.safeParse(bad).success).toBe(false);
    }
    expect(namingSchemeInputSchema.safeParse({ separator: '/' }).success).toBe(false);
    expect(namingSchemeInputSchema.safeParse({ pad: 0 }).success).toBe(false);
    expect(namingSchemeInputSchema.safeParse({ pad: 7 }).success).toBe(false);
  });

  it('shows IDs and port segments, preserving an explicit legacy-cache state', () => {
    const path: PathEntry[] = [
      { type: 'client', id: 'client', name: 'Acme', identifier: 'CL01' },
      { type: 'item', id: 'switch', name: 'Core switch', identifier: 'SW02', port: 13 },
      { type: 'item', id: 'phone', name: 'Desk phone', identifier: 'PH01' },
      { type: 'item', id: 'phone', name: 'Ports' },
    ];
    expect(identifierPath(path, 2)).toBe('CL01/SW02/13/PH01/2');
    expect(identifierPath([{ type: 'room', id: 'room', name: 'Legacy room' }])).toBe(
      '[ID pending sync]',
    );
    expect(
      identifierPath([{ type: 'room', id: 'room', name: 'Queued room', identifier: '' }]),
    ).toBe('[ID pending sync]');
    expect(identifierPath([])).toBe('');
  });

  it('validates every ANSI/TIA-606 naming preset and clones prefixes safely', () => {
    for (const id of NAMING_PRESET_IDS) {
      const preset = NAMING_PRESETS[id];
      expect(namingSchemeInputSchema.safeParse(preset.scheme).success).toBe(true);
    }
    const class2 = applyNamingPreset('tia-606-class-2');
    expect(formatIdentifier(class2, 'property', 1)).toBe('BLDG-001');
    expect(formatIdentifier(class2, 'room', 2)).toBe('TS-002');
    expect(formatIdentifier(class2, 'drop', 14)).toBe('HL-014');

    const class4 = applyNamingPreset('tia-606-class-4');
    expect(formatIdentifier(class4, 'room', 3)).toBe('MDF-0003');

    // Mutating the clone does not alter the shared preset constant.
    class2.prefixes.room = 'CHANGED';
    expect(NAMING_PRESETS['tia-606-class-2'].scheme.prefixes.room).toBe('TS');
  });
});
