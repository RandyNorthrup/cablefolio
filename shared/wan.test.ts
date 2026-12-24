// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { describeWan, isWanList, wanName, wanText } from './wan.ts';
import type { Wan } from './item-types.ts';

const fiber: Wan = {
  label: 'Fiber',
  isp: 'Quantum',
  mode: 'Static',
  ipAddress: '203.0.113.10/30',
  gateway: '203.0.113.9',
  vlan: '201',
  interfaceName: 'WAN1',
};

describe('describeWan', () => {
  it('reads the link in one line, the account number last when there is one', () => {
    expect(
      describeWan({ ...fiber, accountNumber: '8841-2207', supportPhone: '800-555-0199' }),
    ).toBe(
      'Quantum · Static · 203.0.113.10/30 · VLAN 201 · via 203.0.113.9 · on WAN1 · account 8841-2207',
    );
    // The support number is not part of the line: it is shown, and dialed, on its own.
    expect(describeWan({ ...fiber, accountNumber: '', supportPhone: '800-555-0199' })).toBe(
      'Quantum · Static · 203.0.113.10/30 · VLAN 201 · via 203.0.113.9 · on WAN1',
    );
    // A link recorded before the account fields existed reads as it always did.
    expect(describeWan(fiber)).toBe(
      'Quantum · Static · 203.0.113.10/30 · VLAN 201 · via 203.0.113.9 · on WAN1',
    );
  });

  it('names a link by its label or its position, and reads a missing cell as blank', () => {
    expect(wanName(fiber, 0)).toBe('Fiber');
    expect(wanName({ label: '' }, 1)).toBe('WAN 2');
    // A link stored before the field existed has no such cell at all.
    const older: { accountNumber?: string } = {};
    expect(wanText(older.accountNumber)).toBe('');
    expect(wanText('8841-2207')).toBe('8841-2207');
    expect(isWanList([fiber])).toBe(true);
    expect(isWanList([{ band: '5 GHz' }])).toBe(false);
    expect(isWanList('Spectrum')).toBe(false);
  });
});
