// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { OUTLET_MAX } from '../constants.ts';
import { cableDropInputSchema, cableDropPatchSchema } from './cable-drop.ts';
import { clientInputSchema, clientPatchSchema } from './client.ts';
import { idSchema, nameSchema } from './common.ts';
import {
  describeExtraMacs,
  extraMacsSchema,
  itemFormSchema,
  itemInputSchema,
  itemMoveSchema,
  itemPatchSchema,
  itemStatusTag,
  macClash,
} from './item.ts';
import { powerFeedInputSchema } from './power.ts';
import { rackOrderSchema } from './rack.ts';

describe('common fields', () => {
  it('trims names and rejects blanks and overlong values', () => {
    expect(z.parse(nameSchema, '  Acme  ')).toBe('Acme');
    expect(z.safeParse(nameSchema, ' '.repeat(3)).success).toBe(false);
    expect(z.safeParse(nameSchema, 'x'.repeat(201)).success).toBe(false);
  });

  it('only accepts UUID ids', () => {
    expect(z.safeParse(idSchema, crypto.randomUUID()).success).toBe(true);
    expect(z.safeParse(idSchema, 'c1').success).toBe(false);
  });
});

describe('entity inputs', () => {
  it('requires every field on create and none on patch', () => {
    expect(z.safeParse(clientInputSchema, {}).success).toBe(false);
    expect(z.safeParse(clientInputSchema, { name: 'Acme' }).success).toBe(true);
    expect(z.safeParse(clientPatchSchema, {}).success).toBe(true);
    expect(z.safeParse(clientPatchSchema, { name: '' }).success).toBe(false);
  });

  it('accepts a full item input and rejects an unknown type', () => {
    const base = {
      name: 'Core switch',
      make: '',
      model: '',
      serial: '',
      ipAddress: '',
      macAddress: '',
      firmware: '',
      locationNote: '',
      details: {},
      extras: [],
    };
    expect(z.safeParse(itemInputSchema, { ...base, type: 'switch' }).success).toBe(true);
    expect(z.safeParse(itemInputSchema, { ...base, type: 'toaster' }).success).toBe(false);
  });

  it('stores other MACs as colon pairs and refuses a non-MAC, a repeat, or the main MAC again', () => {
    expect(
      z.parse(extraMacsSchema, [
        { mac: ' AA-BB-CC-00-00-02 ', label: ' NIC 2 ' },
        { mac: 'aabb.cc00.0003', label: '' },
      ]),
    ).toEqual([
      { mac: 'aa:bb:cc:00:00:02', label: 'NIC 2' },
      { mac: 'aa:bb:cc:00:00:03', label: '' },
    ]);
    expect(z.safeParse(extraMacsSchema, [{ mac: 'aa:bb:cc:00:00', label: '' }]).success).toBe(
      false,
    );
    expect(
      z.safeParse(extraMacsSchema, [
        { mac: 'aa:bb:cc:00:00:02', label: '' },
        { mac: 'AABBCC000002', label: 'again' },
      ]).success,
    ).toBe(false);
    expect(macClash('AA-BB-CC-00-00-01', [{ mac: 'aa:bb:cc:00:00:01' }])).toBe(
      'aa:bb:cc:00:00:01 is already the main MAC address',
    );
    expect(macClash('aa:bb:cc:00:00:01', [{ mac: 'aa:bb:cc:00:00:02' }])).toBeNull();
    // A device with no main MAC can still list others; nothing clashes with a blank.
    expect(macClash('', [{ mac: 'aa:bb:cc:00:00:02' }])).toBeNull();
    const form = {
      type: 'server_nas',
      name: 'NAS',
      make: '',
      model: '',
      serial: '',
      ipAddress: '',
      macAddress: 'aa:bb:cc:00:00:01',
      firmware: '',
      locationNote: '',
      details: {},
      extras: [],
    };
    const clash = z.safeParse(itemFormSchema, {
      ...form,
      extraMacs: [{ mac: 'AABBCC000001', label: '' }],
    });
    expect(clash.error?.issues.map((issue) => issue.path.join('.'))).toEqual(['extraMacs']);
    expect(
      z.safeParse(itemFormSchema, { ...form, extraMacs: [{ mac: 'aabbcc000002', label: '' }] })
        .success,
    ).toBe(true);
    expect(describeExtraMacs([{ mac: 'aa:bb:cc:00:00:02', label: 'NIC 2' }])).toBe(
      'aa:bb:cc:00:00:02 (NIC 2)',
    );
  });

  it('takes a height in half-unit steps, or none, and refuses a finer or out-of-range one', () => {
    const base = {
      type: 'switch',
      name: 'Core switch',
      make: '',
      model: '',
      serial: '',
      ipAddress: '',
      macAddress: '',
      firmware: '',
      locationNote: '',
      details: {},
      extras: [],
    };
    const height = (units: number | null) =>
      z.safeParse(itemInputSchema, { ...base, units }).success;
    // Half-U heights: a half unit, whole units, and the halves between.
    for (const units of [0.5, 1, 1.5, 2, 2.5, 42]) {
      expect({ units, ok: height(units) }).toEqual({ units, ok: true });
    }
    // Not set is allowed; a quarter unit, nothing, and past the ceiling are not.
    expect(height(null)).toBe(true);
    for (const units of [0.25, 1.1, 0, 50.5, 51]) {
      expect({ units, ok: height(units) }).toEqual({ units, ok: false });
    }
  });

  it('gives a new item an installed status and an unknown lifecycle unless told otherwise', () => {
    const base = {
      type: 'switch',
      name: 'Core switch',
      make: '',
      model: '',
      serial: '',
      ipAddress: '',
      macAddress: '',
      firmware: '',
      locationNote: '',
      details: {},
      extras: [],
    };
    expect(z.parse(itemInputSchema, base)).toMatchObject({
      status: 'installed',
      purchasedOn: null,
      installedOn: null,
      warrantyEnds: null,
      supportEnds: null,
      supplier: '',
      orderRef: '',
    });
    const dated = z.parse(itemInputSchema, {
      ...base,
      status: 'planned',
      purchasedOn: '2026-08-15',
      warrantyEnds: '2029-08-15',
      supplier: ' Ingram ',
      orderRef: 'PO-4471',
    });
    expect(dated).toMatchObject({
      status: 'planned',
      purchasedOn: '2026-08-15',
      warrantyEnds: '2029-08-15',
      supplier: 'Ingram',
      orderRef: 'PO-4471',
    });
    // A date is a real calendar day written YYYY-MM-DD; a status is one of the four.
    expect(z.safeParse(itemInputSchema, { ...base, warrantyEnds: '2029-02-30' }).success).toBe(
      false,
    );
    expect(z.safeParse(itemInputSchema, { ...base, warrantyEnds: '15/08/2029' }).success).toBe(
      false,
    );
    expect(z.safeParse(itemInputSchema, { ...base, warrantyEnds: '' }).success).toBe(false);
    expect(z.safeParse(itemInputSchema, { ...base, status: 'lost' }).success).toBe(false);
    // A patch that leaves the lifecycle out does not reset it.
    expect(z.parse(itemPatchSchema, { name: 'Edge' })).toEqual({ name: 'Edge' });
    expect(z.parse(itemPatchSchema, { supportEnds: null })).toEqual({ supportEnds: null });
  });

  it('tags an item with its status only when it is not installed', () => {
    expect(itemStatusTag({ status: 'installed' })).toBe('');
    expect(itemStatusTag({ status: 'planned' })).toBe('Planned');
    expect(itemStatusTag({ status: 'retired' })).toBe('Retired');
  });

  it('moves to exactly one destination', () => {
    const id = crypto.randomUUID();
    expect(z.safeParse(itemMoveSchema, { roomId: id }).success).toBe(true);
    expect(z.safeParse(itemMoveSchema, { rackId: id }).success).toBe(true);
    expect(z.safeParse(itemMoveSchema, {}).success).toBe(false);
  });

  it('validates cable run vocabularies and origins', () => {
    const drop = {
      label: 'L1',
      lengthValue: 75,
      lengthUnit: 'ft',
      cableType: 'cat6',
      terminationType: 'rj45_keystone',
      fromLocationText: 'Rack 1 patch panel port 12',
      fromNode: null,
    };
    expect(z.safeParse(cableDropInputSchema, drop).success).toBe(true);
    expect(z.safeParse(cableDropInputSchema, { ...drop, lengthValue: -5 }).success).toBe(false);
    expect(z.safeParse(cableDropInputSchema, { ...drop, cableType: 'string' }).success).toBe(false);
    expect(
      z.safeParse(cableDropInputSchema, {
        ...drop,
        fromNode: { type: 'client', id: crypto.randomUUID() },
      }).success,
    ).toBe(false);
    expect(
      z.safeParse(cableDropInputSchema, {
        ...drop,
        fromNode: { type: 'rack', id: crypto.randomUUID() },
      }).success,
    ).toBe(true);
  });

  it('records a run’s test as a day, a result, and a measured length, defaulting to none', () => {
    const drop = {
      label: 'L1',
      lengthValue: null,
      lengthUnit: 'ft',
      cableType: 'cat6',
      terminationType: 'rj45_keystone',
      fromLocationText: '',
      fromNode: null,
    };
    // An older client that sends no test fields leaves the run untested.
    expect(z.parse(cableDropInputSchema, drop)).toMatchObject({
      testedOn: null,
      testResult: '',
      measuredLength: null,
    });
    const tested = { ...drop, testedOn: '2026-09-01', testResult: 'pass', measuredLength: 42.5 };
    expect(z.parse(cableDropInputSchema, tested)).toMatchObject({
      testedOn: '2026-09-01',
      testResult: 'pass',
      measuredLength: 42.5,
    });
    expect(z.safeParse(cableDropInputSchema, { ...tested, testedOn: 'yesterday' }).success).toBe(
      false,
    );
    expect(z.safeParse(cableDropInputSchema, { ...tested, testedOn: '2026-9-1' }).success).toBe(
      false,
    );
    expect(z.safeParse(cableDropInputSchema, { ...tested, testResult: 'ok' }).success).toBe(false);
    expect(z.safeParse(cableDropInputSchema, { ...tested, measuredLength: -1 }).success).toBe(
      false,
    );
    // A patch that leaves the test alone does not reset it.
    expect(z.parse(cableDropPatchSchema, { label: 'L2' })).toEqual({ label: 'L2' });
    expect(z.parse(cableDropPatchSchema, { testResult: 'fail', testedOn: null })).toEqual({
      testResult: 'fail',
      testedOn: null,
    });
  });

  it('accepts a list of ids for rack ordering', () => {
    expect(z.safeParse(rackOrderSchema, { itemIds: [crypto.randomUUID()] }).success).toBe(true);
    expect(z.safeParse(rackOrderSchema, { itemIds: ['nope'] }).success).toBe(false);
  });

  it('bounds a power feed to two devices and one whole outlet number', () => {
    const feed = {
      sourceItemId: crypto.randomUUID(),
      outlet: 3,
      fedItemId: crypto.randomUUID(),
    };
    expect(z.safeParse(powerFeedInputSchema, feed).success).toBe(true);
    expect(z.safeParse(powerFeedInputSchema, { ...feed, outlet: 0 }).success).toBe(false);
    expect(z.safeParse(powerFeedInputSchema, { ...feed, outlet: 1.5 }).success).toBe(false);
    expect(z.safeParse(powerFeedInputSchema, { ...feed, outlet: OUTLET_MAX }).success).toBe(true);
    expect(z.safeParse(powerFeedInputSchema, { ...feed, outlet: OUTLET_MAX + 1 }).success).toBe(
      false,
    );
    expect(z.safeParse(powerFeedInputSchema, { ...feed, fedItemId: 'i-1' }).success).toBe(false);
    // The input carries nothing else: a client id or a created stamp is the server's.
    expect(
      z.safeParse(powerFeedInputSchema, { ...feed, clientId: crypto.randomUUID() }).success,
    ).toBe(false);
  });
});
