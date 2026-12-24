// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  cableNumber,
  fieldValue,
  type LabelCandidate,
  macFromReading,
  matchLabel,
  readingProbes,
  readLabel,
  skeleton,
  withinOneEdit,
} from './label-match.ts';

// Reading a label: the rules tolerate the mistakes OCR makes and nothing
// looser, and a match must be the only one in its tier.

const SURE = 95;
const UNSURE = 40;

function candidate(overrides: Partial<LabelCandidate> & { readonly id: string }): LabelCandidate {
  return {
    type: 'item',
    name: overrides.id,
    path: 'Clinic › Closet',
    propertyId: 'p1',
    clientId: 'c1',
    identifier: '',
    serial: '',
    macs: [],
    cableId: '',
    detail: '',
    ...overrides,
  };
}

const CORE = candidate({
  id: 'core',
  name: 'Core switch',
  identifier: 'SW01',
  serial: 'FDO2134X0AB',
  macs: ['aa:bb:cc:00:00:01', 'aa:bb:cc:00:00:02'],
});
const RUN = candidate({
  id: 'run',
  type: 'drop',
  name: 'D-07',
  cableId: 'CBL-0007',
  detail: '→ AP Lobby port 3',
});
const HERE = { propertyId: 'p1', clientId: 'c1' };

describe('readLabel', () => {
  it('routes the word after a key to its field and keeps the rest as bare words', () => {
    const reading = readLabel('Cisco Systems\nS/N: FDO2134X0AB  P/N: WS-C2960X\nMODEL C9200');
    expect(reading.tokens).toEqual([
      { field: null, text: 'CISCO', ignored: false },
      { field: null, text: 'SYSTEMS', ignored: false },
      { field: 'serial', text: 'FDO2134X0AB', ignored: false },
      { field: null, text: 'WS-C2960X', ignored: true },
      { field: null, text: 'C9200', ignored: true },
    ]);
    // A key only counts as a whole word: "SNMP" is not "SN".
    expect(readLabel('SNMP v3').tokens.map((token) => token.field)).toEqual([null]);
  });

  it('finds a MAC in any grouping, mapping the letters OCR takes for digits', () => {
    expect(readLabel('MAC: AA-BB-CC-OO-OO-O1').macs).toEqual(['aa:bb:cc:00:00:01']);
    expect(readLabel('HW Addr aabb.cc00.0002').macs).toEqual(['aa:bb:cc:00:00:02']);
    expect(readLabel('AABBCCOOOOO1').macs).toEqual(['aa:bb:cc:00:00:01']);
    // B and D are hex and stay; a G or a Z is a digit misread.
    expect(macFromReading('DB:G2:ZZ:00:00:01')).toBe('db:62:22:00:00:01');
    // Not twelve hex digits once mapped: no MAC.
    expect(macFromReading('AA:BB:CC:00:00')).toBeNull();
    expect(readLabel('FDO2134X0ABC').macs).toEqual([]);
  });

  it('reads a generated cable ID however it is spaced or misread', () => {
    expect(readLabel('CBL-0007').cableNumbers).toEqual([7]);
    expect(readLabel('C8L 7 → AP').cableNumbers).toEqual([7]);
    expect(cableNumber('CBL-OO12')).toBe(12);
    expect(cableNumber('JACK-9')).toBeNull();
  });
});

describe('matchLabel', () => {
  it('matches a serial exactly, by its skeleton, and within one edit only when sure and long', () => {
    const exact = matchLabel(readLabel('S/N FDO2134X0AB'), [CORE], HERE, SURE);
    expect(exact).toMatchObject({ kind: 'one', match: { field: 'serial', strength: 'exact' } });
    // O read as 0 and 0 read as O: the same skeleton.
    const misread = matchLabel(readLabel('S/N FD02134XOAB'), [CORE], HERE, UNSURE);
    expect(misread).toMatchObject({ kind: 'one', match: { strength: 'skeleton' } });
    expect(skeleton('FD02134XOAB')).toBe(skeleton('FDO2134X0AB'));
    // One character lost: a near match only when the OCR was sure of the rest.
    expect(matchLabel(readLabel('S/N FDO2134X0A'), [CORE], HERE, SURE)).toMatchObject({
      kind: 'one',
      match: { strength: 'near' },
    });
    expect(matchLabel(readLabel('S/N FDO2134X0A'), [CORE], HERE, UNSURE)).toEqual({
      kind: 'none',
    });
    expect(withinOneEdit('ABCD', 'ABXD')).toBe(true);
    expect(withinOneEdit('ABCD', 'AXXD')).toBe(false);
  });

  it('finds a device by any of its MACs, a run by its cable ID, and a short ID by itself', () => {
    expect(matchLabel(readLabel('aa-bb-cc-00-00-02'), [CORE, RUN], HERE, SURE)).toMatchObject({
      kind: 'one',
      match: { candidate: { id: 'core' }, field: 'mac', value: 'aa:bb:cc:00:00:02' },
    });
    expect(matchLabel(readLabel('C8L-0007'), [CORE, RUN], HERE, SURE)).toMatchObject({
      kind: 'one',
      match: { candidate: { id: 'run', detail: '→ AP Lobby port 3' }, field: 'cableId' },
    });
    expect(matchLabel(readLabel('SW0l'), [CORE, RUN], HERE, UNSURE)).toMatchObject({
      kind: 'one',
      match: { field: 'shortId', strength: 'skeleton' },
    });
    expect(matchLabel(readLabel('nothing here'), [CORE, RUN], HERE, SURE)).toEqual({
      kind: 'none',
    });
  });

  it('asks the property first, then the client, then the estate, and lists a tie rather than guess', () => {
    const elsewhere = candidate({ ...CORE, id: 'far', propertyId: 'p9', clientId: 'c9' });
    const sameClient = candidate({ ...CORE, id: 'near', propertyId: 'p2' });
    // Standing in p1: its own device wins over the same serial anywhere else.
    expect(matchLabel(readLabel('S/N FDO2134X0AB'), [elsewhere, CORE], HERE, SURE)).toMatchObject({
      kind: 'one',
      match: { candidate: { id: 'core' }, tier: 'property' },
    });
    // Standing in p2 of the same client: that property's device.
    expect(
      matchLabel(
        readLabel('S/N FDO2134X0AB'),
        [elsewhere, CORE, sameClient],
        { propertyId: 'p2', clientId: 'c1' },
        SURE,
      ),
    ).toMatchObject({ kind: 'one', match: { candidate: { id: 'near' } } });
    // Standing nowhere in particular: two clients' devices tie in the estate tier.
    const tie = matchLabel(
      readLabel('S/N FDO2134X0AB'),
      [elsewhere, { ...CORE, clientId: 'c2', propertyId: 'p3' }],
      { propertyId: null, clientId: null },
      SURE,
    );
    expect(tie.kind).toBe('several');
    expect(tie.kind === 'several' ? tie.matches.map((match) => match.tier) : []).toEqual([
      'all',
      'all',
    ]);
    // An exact match outranks a skeleton one in the same tier rather than tying.
    const lookalike = candidate({ id: 'twin', serial: 'FD02134X0AB' });
    expect(matchLabel(readLabel('S/N FDO2134X0AB'), [lookalike, CORE], HERE, SURE)).toMatchObject({
      kind: 'one',
      match: { candidate: { id: 'core' }, strength: 'exact' },
    });
  });
});

describe('fieldValue and readingProbes', () => {
  it('gives a form field the value the label has for it', () => {
    const reading = readLabel('Ubiquiti\nS/N 7A1B2C3D4E\nMAC 00:1B:44:11:3A:B7');
    expect(fieldValue(reading, 'mac')).toBe('00:1b:44:11:3a:b7');
    expect(fieldValue(reading, 'serial')).toBe('7A1B2C3D4E');
    expect(fieldValue(readLabel('CBL 12 → Rack A'), 'cableId')).toBe('CBL-0012');
    // No key: the longest word with a digit in it.
    expect(fieldValue(readLabel('Made in Taiwan\nQ2XX-ABCD-1234'), 'serial')).toBe(
      'Q2XX-ABCD-1234',
    );
    expect(fieldValue(readLabel('no digits at all'), 'serial')).toBeNull();
    expect(fieldValue(readLabel('no digits at all'), 'mac')).toBeNull();
  });

  it('names what to ask the database: skeletons, MAC digits, and cable IDs', () => {
    expect(readingProbes(readLabel('S/N FDO2134X0AB\nMAC aabbcc000001\nCBL-7'))).toEqual({
      skeletons: [skeleton('FDO2134X0AB'), skeleton('AABBCC000001'), skeleton('CBL-7')],
      macDigits: ['aabbcc000001'],
      cableIds: ['CBL-0007'],
    });
  });
});
