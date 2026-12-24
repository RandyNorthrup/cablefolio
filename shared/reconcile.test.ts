// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  hasDeviceIdentity,
  isMissingRowDetail,
  missingFromExport,
  missingRowDetail,
  sameItemFact,
  summarizeReconcile,
} from './reconcile.ts';
import { itemFixture } from './test-fixtures.ts';

function row(
  overrides: Partial<{
    name: string;
    make: string;
    model: string;
    serial: string;
    ipAddress: string;
    macAddress: string;
    firmware: string;
    extraMacs: { mac: string; label: string }[];
  }> = {},
) {
  return {
    name: '',
    make: '',
    model: '',
    serial: '',
    ipAddress: '',
    macAddress: '',
    firmware: '',
    ...overrides,
  };
}

describe('reconcile helpers', () => {
  it('formats and recognizes missing-row queue detail text', () => {
    const detail = missingRowDetail('UniFi', '2026-12-05');
    expect(detail).toBe('Missing from UniFi export (as of 2026-12-05)');
    expect(isMissingRowDetail(detail)).toBe(true);
    expect(isMissingRowDetail('MAC address aa:bb:cc:dd:ee:ff is already on Core switch')).toBe(
      false,
    );
  });

  it('compares MACs by digits, serials case-insensitively, and IPv6 canonically', () => {
    expect(sameItemFact('macAddress', 'aa:bb:cc:dd:ee:ff', 'AABB-CCDD-EEFF')).toBe(true);
    expect(sameItemFact('serial', 'SN-001', ' sn-001 ')).toBe(true);
    expect(
      sameItemFact('ipAddress', '2001:0db8:0000:0000:0000:0000:0000:0001', '2001:db8::1'),
    ).toBe(true);
    expect(sameItemFact('ipAddress', '10.0.0.1', '10.0.0.2')).toBe(false);
    expect(sameItemFact('firmware', '7.1.0', '7.2.0')).toBe(false);
  });

  it('flags only installed devices carrying a MAC or serial as missing', () => {
    const present = itemFixture('i1', 'switch', {
      name: 'Core switch',
      macAddress: 'aa:bb:cc:00:00:01',
      status: 'installed',
    });
    const missingByMac = itemFixture('i2', 'access_point', {
      name: 'AP 10',
      extraMacs: [{ mac: 'aa:bb:cc:00:00:02', label: 'WLAN' }],
      status: 'installed',
    });
    const missingBySerial = itemFixture('i3', 'camera', {
      name: 'AP 2',
      serial: 'CAM-99',
      status: 'installed',
    });
    const passiveNoId = itemFixture('i4', 'patch_panel', {
      name: 'Panel A',
      status: 'installed',
    });
    const alreadyRetired = itemFixture('i5', 'camera', {
      name: 'Old cam',
      macAddress: 'aa:bb:cc:00:00:05',
      status: 'retired',
    });

    expect(hasDeviceIdentity(passiveNoId)).toBe(false);
    expect(hasDeviceIdentity(missingByMac)).toBe(true);
    expect(hasDeviceIdentity(missingBySerial)).toBe(true);

    const missing = missingFromExport(
      [present, missingByMac, missingBySerial, passiveNoId, alreadyRetired],
      new Set(['i1']),
    );
    // Natural name sort puts AP 2 before AP 10; passive and retired devices are excluded.
    expect(missing.map((item) => item.name)).toEqual(['AP 2', 'AP 10']);
  });

  it('summarizes added, changed, unchanged, missing, intra-file duplicates, and unidentified devices', () => {
    const core = itemFixture('c1', 'switch', {
      name: 'Core switch',
      macAddress: 'aa:bb:cc:00:00:01',
      ipAddress: '10.0.0.1',
      firmware: '7.0',
    });
    const ap = itemFixture('a1', 'access_point', {
      name: 'Lobby AP',
      serial: 'AP-1',
      ipAddress: '10.0.0.2',
    });
    const absent = itemFixture('x1', 'camera', {
      name: 'Gate cam',
      macAddress: 'aa:bb:cc:00:00:99',
    });
    const panel = itemFixture('p1', 'patch_panel', { name: 'PP-1' });

    const summary = summarizeReconcile(
      [
        row({ name: 'Core switch', macAddress: 'AABB.CC00.0001', firmware: '7.1' }),
        row({ serial: 'ap-1', ipAddress: '10.0.0.2' }),
        row({ name: 'New printer', macAddress: '11:22:33:44:55:66' }),
        row({ name: 'New printer dup', macAddress: '11-22-33-44-55-66' }),
      ],
      [core, ap, absent, panel],
    );

    expect(summary).toEqual({
      added: 1,
      changed: 1,
      unchanged: 2,
      missing: 1,
      withoutIdentity: 1,
      missingNames: ['Gate cam'],
    });
  });
});
