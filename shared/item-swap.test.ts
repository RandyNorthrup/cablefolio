// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  applyBoxLabelToItem,
  buildSwapSeed,
  hardwareFingerprint,
  localTodayIso,
  parseBoxLabel,
  preservedSwapFacts,
} from './item-swap.ts';
import { itemFixture } from './test-fixtures.ts';

describe('device replacement helpers', () => {
  it('parses multi-line box stickers with explicit make, model, serial, primary MAC, and extra MACs', () => {
    const raw = [
      'Make: Ubiquiti',
      'Model: USW-Pro-24-PoE',
      'S/N: FDO2134X0AB',
      'MAC: 78-45-58-11-22-33',
      'MAC2: 78:45:58:11:22:34',
    ].join('\n');

    expect(parseBoxLabel(raw)).toEqual({
      make: 'Ubiquiti',
      model: 'USW-Pro-24-PoE',
      serial: 'FDO2134X0AB',
      macAddress: '78:45:58:11:22:33',
      extraMacs: ['78:45:58:11:22:34'],
      suggestedMake: null,
      hasAny: true,
    });
  });

  it('parses inline key-value barcodes, JSON payloads, bare serials, and bare MACs', () => {
    // Inline semicolon/equals barcode without explicit Make suggests vendor from OUI (00:00:0c = Cisco).
    const inline = parseBoxLabel('M/N=C9200L-24P; SN=CSC99887766; MAC=00000CAABBCC');
    expect(inline).toEqual({
      make: '',
      model: 'C9200L-24P',
      serial: 'CSC99887766',
      macAddress: '00:00:0c:aa:bb:cc',
      extraMacs: [],
      suggestedMake: 'Cisco',
      hasAny: true,
    });

    // Multi-key single line without semicolons stops model before S/N.
    const spaced = parseBoxLabel('MODEL C9200L-24P S/N JAE25101ABC MAC 00:11:22:33:44:55');
    expect(spaced).toMatchObject({
      model: 'C9200L-24P',
      serial: 'JAE25101ABC',
      macAddress: '00:11:22:33:44:55',
    });

    // JSON QR payload (and invalid JSON falls through safely).
    const json = parseBoxLabel(
      '{"vendor":"Netgear","model":"GS308E","serial":"NG123456","mac":"AA-BB-CC-DD-EE-01"}',
    );
    expect(json).toEqual({
      make: 'Netgear',
      model: 'GS308E',
      serial: 'NG123456',
      macAddress: 'aa:bb:cc:dd:ee:01',
      extraMacs: [],
      suggestedMake: null,
      hasAny: true,
    });
    expect(parseBoxLabel('{not valid json}').hasAny).toBe(false);
    expect(parseBoxLabel('[1,2,3]').hasAny).toBe(false);

    // Bare single-token serial vs bare MAC vs plain words.
    expect(parseBoxLabel('FDO2134X0AB')).toMatchObject({
      serial: 'FDO2134X0AB',
      macAddress: '',
      hasAny: true,
    });
    expect(parseBoxLabel('aa:bb:cc:dd:ee:ff')).toMatchObject({
      serial: '',
      macAddress: 'aa:bb:cc:dd:ee:ff',
      hasAny: true,
    });
    expect(parseBoxLabel(' ')).toMatchObject({ hasAny: false });
    expect(parseBoxLabel('Office box top')).toMatchObject({ hasAny: false });
  });

  it('picks an unkeyed serial candidate on a multi-line sticker without mistaking model or MAC', () => {
    const raw = ['Model: ER605', 'SN9876543210', 'AA:BB:CC:11:22:33'].join('\n');
    expect(parseBoxLabel(raw)).toMatchObject({
      model: 'ER605',
      serial: 'SN9876543210',
      macAddress: 'aa:bb:cc:11:22:33',
      hasAny: true,
    });
  });

  it('builds a swap seed preserving identity, IP, and port labels while clearing outgoing hardware', () => {
    const oldSwitch = itemFixture('sw1', 'switch', {
      rackId: 'rk1',
      name: 'Core switch',
      identifier: 'SW01',
      make: 'Cisco',
      model: 'CBS350-24P',
      serial: 'OLD-SN-1',
      macAddress: '00:11:22:33:44:55',
      extraMacs: [{ mac: '00:11:22:33:44:56', label: 'Mgmt' }],
      firmware: '3.2.0',
      ipAddress: '10.0.0.2',
      status: 'retired',
      decommissionedOn: '2026-11-01',
      details: {
        portCount: 24,
        ports: [
          { number: 1, label: 'AP Lobby', vlan: '10' },
          { number: 2, label: ' ' },
        ],
      },
    });

    const seed = buildSwapSeed(oldSwitch, '2026-12-05');
    expect(seed.name).toBe('Core switch');
    expect(seed.identifier).toBe('SW01');
    expect(seed.ipAddress).toBe('10.0.0.2');
    expect(seed.details).toEqual(oldSwitch.details);
    expect(seed.status).toBe('installed');
    expect(seed.installedOn).toBe('2026-12-05');
    expect(seed.decommissionedOn).toBeNull();
    expect(seed.make).toBe('');
    expect(seed.model).toBe('');
    expect(seed.serial).toBe('');
    expect(seed.macAddress).toBe('');
    expect(seed.extraMacs).toEqual([]);
    expect(seed.firmware).toBe('');

    const parsed = parseBoxLabel('Model: C9200L-24P\nS/N: NEW-SN-2\nMAC: 00:00:0c:00:00:01');
    const withoutSuggestion = applyBoxLabelToItem(seed, parsed, false);
    expect(withoutSuggestion.make).toBe('');
    expect(withoutSuggestion.model).toBe('C9200L-24P');
    expect(withoutSuggestion.serial).toBe('NEW-SN-2');
    expect(withoutSuggestion.macAddress).toBe('00:00:0c:00:00:01');
    expect(withoutSuggestion.ipAddress).toBe('10.0.0.2');

    const withSuggestion = applyBoxLabelToItem(seed, parsed, true);
    expect(withSuggestion.make).toBe('Cisco');

    expect(hardwareFingerprint(oldSwitch)).toBe(
      'Cisco CBS350-24P · S/N OLD-SN-1 · MAC 00:11:22:33:44:55',
    );
    expect(hardwareFingerprint(seed)).toBe('No hardware details recorded');

    expect(preservedSwapFacts(oldSwitch, 'Rack 1 · U1', 3, 1)).toEqual([
      { label: 'Name', value: 'Core switch' },
      { label: 'Place', value: 'Rack 1 · U1' },
      { label: 'IP address', value: '10.0.0.2' },
      { label: 'Ports', value: '24 ports (1 labeled)' },
      { label: 'Links', value: '3 links kept if ports fit' },
      { label: 'Power feeds', value: '1 feed kept if outlets fit' },
    ]);

    const plainAp = itemFixture('ap1', 'access_point', { name: 'Lobby AP', ipAddress: '' });
    expect(preservedSwapFacts(plainAp, '', 0, 0)).toEqual([
      { label: 'Name', value: 'Lobby AP' },
      { label: 'Place', value: 'Current location' },
      { label: 'IP address', value: 'None recorded' },
      { label: 'Links', value: 'None' },
    ]);

    expect(localTodayIso(new Date(2026, 0, 9))).toBe('2026-01-09');
  });
});
