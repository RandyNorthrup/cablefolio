// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  type CompletenessFacts,
  completenessChecks,
  completenessPercent,
  gapsOf,
  scoreProperty,
} from './completeness.ts';
import { COMPLETENESS_MISSING_SHOWN } from './constants.ts';
import { FIXTURE_AT, itemFixture, rackFixture, roomFixture } from './test-fixtures.ts';
import type { CableDrop } from './schemas/cable-drop.ts';

// The documentation score: each check a share of what it is about, checks with
// nothing to be about left out, the mean of the rest rounded down, and an empty
// property never complete.

function run(id: string, overrides: Partial<CableDrop> = {}): CableDrop {
  return {
    identifier: '',
    id,
    roomId: 'closet',
    cableId: id.toUpperCase(),
    label: `Drop ${id}`,
    lengthValue: 30,
    lengthUnit: 'ft',
    cableType: 'cat6',
    terminationType: 'rj45_keystone',
    fromLocationText: '',
    fromNode: null,
    toNode: { type: 'item', id: 'sw', port: 1 },
    color: null,
    status: 'active',
    testedOn: '2026-09-01',
    testResult: 'pass',
    measuredLength: null,
    sortOrder: 0,
    createdAt: FIXTURE_AT,
    updatedAt: FIXTURE_AT,
    ...overrides,
  };
}

const ADDRESSED = {
  addressLine1: '1 Main St',
  addressLine2: '',
  city: 'Springfield',
  region: '',
  postalCode: '',
  parking: 'Lot behind',
  entry: '',
  hours: '',
};

const NOTHING = {
  addressLine1: '',
  addressLine2: '',
  city: '',
  region: '',
  postalCode: '',
  parking: '',
  entry: '',
  hours: '',
};

/** A well-documented site: one room on the plan, a switch in a rack, one tested run. */
function complete(overrides: Partial<CompletenessFacts> = {}): CompletenessFacts {
  const sw = itemFixture('sw', 'switch', {
    serial: 'SN1',
    macAddress: 'aa:bb:cc:dd:ee:ff',
    roomId: 'closet',
    rackId: 'rack',
  });
  return {
    property: ADDRESSED,
    accessCodes: false,
    contacts: 1,
    rooms: [
      roomFixture('closet', {
        racks: [rackFixture('rack', 'closet', 'Rack A', [sw])],
        drops: [run('d1')],
      }),
    ],
    unplaced: [],
    photographed: new Set(['sw']),
    onPlan: new Set(['closet']),
    ...overrides,
  };
}

describe('completeness', () => {
  it('scores a fully documented property 100 with nothing missing', () => {
    const score = scoreProperty(complete());
    expect(score.percent).toBe(100);
    expect(gapsOf(score)).toEqual([]);
    expect(score.checks.map((entry) => entry.key)).toEqual([
      'address',
      'contacts',
      'access',
      'rooms',
      'devices',
      'deviceSerial',
      'deviceMac',
      'devicePhoto',
      'devicePlace',
      'runCableId',
      'runLength',
      'runFarEnd',
      'runTested',
      'roomOnPlan',
    ]);
  });

  it('never calls an empty property complete: it has nothing recorded, not nothing missing', () => {
    // Address, contact, and access set, and nothing else: the two "anything at
    // all" checks fail, and the device and run checks have nothing to be about.
    const bare = scoreProperty(complete({ rooms: [], photographed: new Set(), onPlan: new Set() }));
    expect(bare.checks.map((entry) => [entry.key, entry.done, entry.total])).toEqual([
      ['address', 1, 1],
      ['contacts', 1, 1],
      ['access', 1, 1],
      ['rooms', 0, 1],
      ['devices', 0, 1],
    ]);
    expect(bare.percent).toBe(60);
    // A property with nothing at all scores nothing.
    const empty = scoreProperty({
      property: NOTHING,
      accessCodes: false,
      contacts: 0,
      rooms: [],
      unplaced: [],
      photographed: new Set(),
      onPlan: new Set(),
    });
    expect(empty.percent).toBe(0);
    expect(gapsOf(empty).map((entry) => entry.key)).toEqual([
      'address',
      'contacts',
      'access',
      'rooms',
      'devices',
    ]);
  });

  it('counts sealed access codes as access, with no notes written', () => {
    const facts = complete({ property: { ...ADDRESSED, parking: '' } });
    expect(gapsOf(scoreProperty(facts)).map((entry) => entry.key)).toEqual(['access']);
    expect(gapsOf(scoreProperty({ ...facts, accessCodes: true }))).toEqual([]);
  });

  it('names what each device and run is missing, and links each one', () => {
    const bare = itemFixture('ap', 'access_point', { name: 'AP lobby', roomId: 'closet' });
    const facts = complete({
      rooms: [
        roomFixture('closet', {
          items: [bare],
          drops: [
            run('d1', {
              cableId: '',
              label: 'Desk 4',
              toNode: null,
              testResult: '',
              testedOn: null,
            }),
          ],
        }),
      ],
    });
    const gaps = gapsOf(scoreProperty(facts));
    expect(gaps.map((entry) => [entry.key, entry.done, entry.total])).toEqual([
      ['deviceSerial', 0, 1],
      ['deviceMac', 0, 1],
      ['devicePhoto', 0, 1],
      ['runCableId', 0, 1],
      ['runFarEnd', 0, 1],
      ['runTested', 0, 1],
    ]);
    expect(gaps[0]?.missing).toEqual([{ type: 'item', id: 'ap', name: 'AP lobby' }]);
    // A run with no cable ID is named by its label.
    expect(gaps[3]?.missing).toEqual([{ type: 'drop', id: 'd1', name: 'Desk 4' }]);
  });

  it('leaves out what a check is not about: rack-only parts, retired devices, spare places, unaddressed MACs, spare runs', () => {
    const facts = complete({
      rooms: [
        roomFixture('closet', {
          racks: [
            rackFixture('rack', 'closet', 'Rack A', [
              itemFixture('sw', 'switch', {
                serial: 'SN1',
                macAddress: 'aa:bb:cc:dd:ee:ff',
                roomId: 'closet',
                rackId: 'rack',
              }),
              // A patch panel and a shelf are rack furniture, not devices to document.
              itemFixture('pp', 'patch_panel', { roomId: 'closet', rackId: 'rack' }),
              itemFixture('retired', 'switch', { status: 'retired', roomId: 'closet' }),
            ]),
          ],
          // A spare run is not expected to land anywhere or be tested.
          drops: [
            run('d1'),
            run('spare', { status: 'spare', toNode: null, testResult: '', testedOn: null }),
          ],
        }),
      ],
      // A spare in the van has no room on purpose; a laptop takes no MAC check.
      unplaced: [
        itemFixture('spare', 'switch', {
          status: 'spare',
          serial: 'SN2',
          macAddress: 'aa:aa:aa:aa:aa:aa',
        }),
        itemFixture('laptop', 'laptop', { serial: 'SN3', roomId: 'closet' }),
      ],
      photographed: new Set(['sw', 'spare', 'laptop']),
    });
    const checks = completenessChecks(facts);
    const totals = Object.fromEntries(checks.map((entry) => [entry.key, entry.total]));
    expect(totals).toMatchObject({
      deviceSerial: 3,
      deviceMac: 2,
      devicePhoto: 3,
      devicePlace: 2,
      runCableId: 1,
      runTested: 1,
    });
    expect(scoreProperty(facts).percent).toBe(100);
  });

  it('marks down a device out of any room, unless it is a spare', () => {
    const facts = complete({
      unplaced: [itemFixture('loose', 'switch', { serial: 'S', macAddress: 'aa:bb:cc:dd:ee:00' })],
      photographed: new Set(['sw', 'loose']),
    });
    const place = completenessChecks(facts).find((entry) => entry.key === 'devicePlace');
    expect(place).toMatchObject({ done: 1, total: 2, missing: [{ id: 'loose' }] });
  });

  it('weighs each check the same and rounds down, so a nearly documented site is not 100', () => {
    const many = Array.from({ length: 200 }, (_, index) => run(`r${String(index)}`));
    const facts = complete({
      rooms: [
        roomFixture('closet', {
          racks: complete().rooms[0]?.racks ?? [],
          drops: [...many.slice(0, -1), run('last', { testResult: '', testedOn: null })],
        }),
      ],
    });
    const score = scoreProperty(facts);
    // One untested run in 200: 199/200 of one check in 14 is 99.96 %, never 100.
    expect(score.percent).toBe(99);
    expect(gapsOf(score).map((entry) => entry.key)).toEqual(['runTested']);
  });

  it('lists only the first few missing nodes of a check, while still counting them all', () => {
    const rooms = Array.from({ length: COMPLETENESS_MISSING_SHOWN + 3 }, (_, index) =>
      roomFixture(`room${String(index)}`),
    );
    const onPlan = completenessChecks(complete({ rooms, onPlan: new Set() })).find(
      (entry) => entry.key === 'roomOnPlan',
    );
    expect(onPlan?.total).toBe(COMPLETENESS_MISSING_SHOWN + 3);
    expect(onPlan?.done).toBe(0);
    expect(onPlan?.missing).toHaveLength(COMPLETENESS_MISSING_SHOWN);
  });

  it('averages to nothing when no check applies', () => {
    expect(completenessPercent([])).toBe(0);
    expect(
      completenessPercent([
        { key: 'address', done: 1, total: 1, missing: [] },
        { key: 'contacts', done: 0, total: 1, missing: [] },
        { key: 'deviceSerial', done: 2, total: 3, missing: [] },
      ]),
    ).toBe(55);
  });
});
