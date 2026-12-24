// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { itemNamesIn, nextItemName } from './item-names.ts';
import { FIXTURE_AT as AT, itemFixture, roomFixture as room } from './test-fixtures.ts';

describe('nextItemName', () => {
  it('starts at 1 and continues after the highest number already used', () => {
    expect(nextItemName('access_point', [])).toBe('AP 1');
    expect(nextItemName('access_point', ['AP 1'])).toBe('AP 2');
    expect(nextItemName('access_point', ['AP 3', 'AP 1', 'Switch 4'])).toBe('AP 4');
  });

  it('matches the pattern case-insensitively and ignores other names', () => {
    expect(nextItemName('switch', ['switch 2', 'Core switch', 'Switch 10x'])).toBe('Switch 3');
    expect(nextItemName('patch_panel', ['Patch panel 1', 'Patch panels'])).toBe('Patch panel 2');
    expect(nextItemName('other', ['Device 7'])).toBe('Device 8');
  });

  it('names the endpoint types after themselves', () => {
    expect(nextItemName('laptop', [])).toBe('Laptop 1');
    expect(nextItemName('screen', ['Screen 2'])).toBe('Screen 3');
    expect(nextItemName('printer_3d', ['Printer 4'])).toBe('3D printer 1');
  });
});

describe('itemNamesIn', () => {
  it('collects names from rooms, racks, and sub-rooms', () => {
    const rooms = [
      room('a', {
        items: [itemFixture('AP 1', 'switch')],
        racks: [
          {
            rack: {
              identifier: '',
              id: 'r',
              roomId: 'a',
              name: 'Rack',
              depth: '',
              mountType: '',
              kind: '',
              role: '',
              units: null,
              numbering: 'bottom' as const,
              sortOrder: 0,
              createdAt: AT,
              updatedAt: AT,
            },
            items: [itemFixture('Switch 1', 'switch')],
          },
        ],
        rooms: [room('b', { items: [itemFixture('AP 2', 'switch')] })],
      }),
    ];
    expect(itemNamesIn(rooms)).toEqual(['AP 1', 'Switch 1', 'AP 2']);
  });
});
