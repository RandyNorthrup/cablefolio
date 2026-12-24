// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { IMPORT_MAX_ROWS, NAME_MAX_LENGTH, SHORT_TEXT_MAX_LENGTH } from '../constants.ts';
import {
  IMPORT_SOURCE_LABELS,
  IMPORT_SOURCES,
  importRequestSchema,
  importResultSchema,
  importRowSchema,
} from './import.ts';
import { itemInputSchema } from './item.ts';

const row = {
  type: 'switch',
  name: ' Core ',
  make: 'Ubiquiti',
  model: 'USW-24',
  serial: 'S1',
  ipAddress: '10.0.0.2',
  macAddress: 'aa:bb:cc:dd:ee:ff',
  firmware: '7.1',
};

describe('importRowSchema', () => {
  it('trims the plain fields and defaults the details and extras', () => {
    expect(z.parse(importRowSchema, row)).toEqual({
      ...row,
      name: 'Core',
      // The SSID a wireless scan reports rides beside the details.
      ssid: '',
      details: {},
      extras: [],
    });
    expect(
      z.parse(importRowSchema, {
        ...row,
        details: { portCount: 24 },
        extras: [{ key: 'Site', value: 'Clinic' }],
      }),
    ).toMatchObject({ details: { portCount: 24 }, extras: [{ key: 'Site', value: 'Clinic' }] });
  });

  it('takes a blank name (the Worker generates one) but not a missing field', () => {
    expect(z.safeParse(importRowSchema, { ...row, name: '' }).success).toBe(true);
    const { firmware: _firmware, ...missing } = row;
    expect(z.safeParse(importRowSchema, missing).success).toBe(false);
  });

  it('holds the same limits as the item input, field by field', () => {
    const long = 'x'.repeat(SHORT_TEXT_MAX_LENGTH + 1);
    const fields = ['make', 'model', 'serial', 'ipAddress', 'macAddress', 'firmware'];
    const refusedByRow = fields.filter(
      (field) => !z.safeParse(importRowSchema, { ...row, [field]: long }).success,
    );
    const refusedByItem = fields.filter(
      (field) =>
        !z.safeParse(itemInputSchema, {
          ...row,
          [field]: long,
          locationNote: '',
          details: {},
          extras: [],
        }).success,
    );
    expect(refusedByRow).toEqual(fields);
    expect(refusedByItem).toEqual(fields);
    expect(
      z.safeParse(importRowSchema, { ...row, name: 'n'.repeat(NAME_MAX_LENGTH) }).success,
    ).toBe(true);
    expect(
      z.safeParse(importRowSchema, { ...row, name: 'n'.repeat(NAME_MAX_LENGTH + 1) }).success,
    ).toBe(false);
    expect(z.safeParse(importRowSchema, { ...row, type: 'spaceship' }).success).toBe(false);
  });
});

describe('importRequestSchema', () => {
  it('needs a known source and between one and the maximum rows, unshaped', () => {
    expect(z.safeParse(importRequestSchema, { source: 'fing', rows: ['anything'] }).success).toBe(
      true,
    );
    expect(z.safeParse(importRequestSchema, { source: 'nmap', rows: [row] }).success).toBe(false);
    expect(z.safeParse(importRequestSchema, { source: 'fing', rows: [] }).success).toBe(false);
    expect(
      z.safeParse(importRequestSchema, {
        source: 'fing',
        rows: Array.from({ length: IMPORT_MAX_ROWS }, () => row),
      }).success,
    ).toBe(true);
    expect(
      z.safeParse(importRequestSchema, {
        source: 'fing',
        rows: Array.from({ length: IMPORT_MAX_ROWS + 1 }, () => row),
      }).success,
    ).toBe(false);
  });

  it('has a history phrase for every source', () => {
    for (const source of IMPORT_SOURCES) {
      expect(IMPORT_SOURCE_LABELS[source]).toMatch(/^an? /u);
    }
  });
});

describe('importResultSchema', () => {
  it('reads the reply: counts, skipped rows with reasons, and the items added', () => {
    const reply = {
      created: 1,
      skipped: [{ index: 2, reason: 'MAC address x is already on Core' }],
      items: [{ id: crypto.randomUUID(), name: 'AP 1' }],
    };
    // A reply from before the review queue reads as landing in no batch.
    expect(z.parse(importResultSchema, reply)).toEqual({ ...reply, batchId: null, proposed: 0 });
    const queued = { ...reply, batchId: crypto.randomUUID(), proposed: 2 };
    expect(z.parse(importResultSchema, queued)).toEqual(queued);
    expect(
      z.safeParse(importResultSchema, { ...reply, items: [{ id: 'nope', name: '' }] }).success,
    ).toBe(false);
  });
});
