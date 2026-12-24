// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  dropFixture,
  itemFixture,
  propertyFixture,
  rackFixture,
  roomFixture,
} from './test-fixtures.ts';
import {
  buildTesterExportCsv,
  collectTesterRuns,
  reconcileTesterRuns,
  testerExportFileName,
} from './tester-export.ts';

describe('tester cable-ID exports and run reconciliation', () => {
  const sw = itemFixture('sw1', 'switch', { rackId: 'rk1', name: 'Core switch' });
  const ap = itemFixture('ap1', 'access_point', { roomId: 'rm1', name: 'AP Lobby' });
  const run10 = dropFixture('d10', 'rm1', 'CBL-0010', {
    label: 'Office 10',
    cableType: 'cat6a',
    terminationType: 'rj45_keystone',
    lengthValue: 85,
    lengthUnit: 'ft',
    fromNode: { type: 'item', id: 'sw1', port: 10 },
    toNode: { type: 'item', id: 'ap1', port: null },
    testResult: '',
  });
  const run2 = dropFixture('d2', 'rm1', 'CBL-0002', {
    label: 'Retest jack',
    cableType: 'fiber_os2',
    terminationType: 'lc',
    fromLocationText: 'MDF tray',
    testResult: 'fail',
  });
  const runPassed = dropFixture('d1', 'rm1', 'CBL-0001', {
    label: '=CMD() lobby',
    cableType: 'coax_rg6',
    testResult: 'pass',
  });
  const runNoId = dropFixture('d0', 'rm1', '', { label: 'Unlabeled coax' });
  const prop = propertyFixture('p1', 'Fifth Ave Clinic', [
    roomFixture('Reception', {
      racks: [rackFixture('rk1', 'Reception', 'MDF', [sw])],
      items: [ap],
      drops: [run10, run2, runPassed, runNoId],
    }),
  ]);

  it('filters to untested and failed runs by default and sorts cable IDs naturally', () => {
    const untested = collectTesterRuns(prop, 'untested');
    expect(untested.totalWithId).toBe(3);
    expect(untested.runs.map((row) => row.cableId)).toEqual(['CBL-0002', 'CBL-0010']);
    expect(untested.runs[0]).toMatchObject({
      testLimit: 'TIA OS2 Single-mode Fiber',
      fromText: 'MDF tray',
      toText: '',
    });
    expect(untested.runs[1]).toMatchObject({
      testLimit: 'TIA Cat 6A Perm. Link',
      fromText: 'Core switch port 10',
      toText: 'AP Lobby',
      plannedLength: '85 ft',
    });

    const all = collectTesterRuns(prop, 'all');
    expect(all.runs.map((row) => row.cableId)).toEqual(['CBL-0001', 'CBL-0002', 'CBL-0010']);
    // Coax carries no twisted-pair/fiber certification test limit.
    expect(all.runs[0]?.testLimit).toBe('');
  });

  it('writes UTF-8 BOM formula-safe CSVs for LinkWare, Link-Live, and Generic profiles', () => {
    const lw = buildTesterExportCsv(prop, 'linkware', 'all');
    expect(lw.count).toBe(3);
    expect(lw.csv.startsWith('\uFEFFCable ID,Cable Type,Test Limit,Label,Room')).toBe(true);
    expect(lw.csv).toContain("'=CMD() lobby");
    expect(lw.csv).toContain('TIA Cat 6A Perm. Link');

    const ll = buildTesterExportCsv(prop, 'linklive', 'untested');
    expect(ll.count).toBe(2);
    expect(ll.csv).toContain('Cable ID,Name,Location,Media,Termination,Near End,Far End');
    expect(ll.csv).not.toContain('CBL-0001');

    const gen = buildTesterExportCsv(prop, 'generic', 'all');
    expect(gen.csv).toContain('Last Test,Status');
    expect(gen.csv).toContain('Untested');

    expect(testerExportFileName('Fifth Ave Clinic!', 'linkware')).toBe(
      'fifth-ave-clinic-linkware-cable-ids.csv',
    );
    expect(testerExportFileName('!!!', 'generic')).toBe('property-generic-cable-ids.csv');
  });

  it('reconciles incoming tester files against existing readings, hand verdicts, and missing cable IDs', () => {
    // d1 has hand-recorded pass, d2 has an existing reading, d10 is untested unless matched.
    const before = reconcileTesterRuns(prop, new Set(['d2']), new Set());
    expect(before).toEqual({
      totalRuns: 3,
      matchedInFile: 0,
      withoutCableId: 1,
      stillUntested: [
        { id: 'd10', cableId: 'CBL-0010', label: 'Office 10', roomName: 'Reception' },
      ],
    });

    const after = reconcileTesterRuns(prop, new Set(['d2']), new Set(['d10', 'd2']));
    expect(after).toEqual({
      totalRuns: 3,
      matchedInFile: 2,
      withoutCableId: 1,
      stillUntested: [],
    });
  });
});
