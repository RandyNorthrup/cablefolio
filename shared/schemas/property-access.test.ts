// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { ACCESS_CODE_MAX_LENGTH, ACCESS_NOTES_MAX_LENGTH } from '../constants.ts';
import {
  changedAccessLabels,
  EMPTY_ACCESS,
  hasAnyAccess,
  propertyAccessSchema,
} from './property-access.ts';

const full = { ...EMPTY_ACCESS, alarmCode: '1234', gateCode: '#4411', notes: 'Keypad by the gate' };

describe('propertyAccessSchema', () => {
  it('trims the codes, allows every field blank, and bounds each one', () => {
    expect(z.parse(propertyAccessSchema, { ...full, gateCode: ' #4411 ' })).toEqual(full);
    expect(z.safeParse(propertyAccessSchema, EMPTY_ACCESS).success).toBe(true);
    expect(
      z.safeParse(propertyAccessSchema, {
        ...full,
        alarmCode: 'x'.repeat(ACCESS_CODE_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
    expect(
      z.safeParse(propertyAccessSchema, { ...full, notes: 'x'.repeat(ACCESS_NOTES_MAX_LENGTH + 1) })
        .success,
    ).toBe(false);
    expect(z.safeParse(propertyAccessSchema, { ...full, lockboxCode: 12 }).success).toBe(false);
  });
});

describe('changedAccessLabels and hasAnyAccess', () => {
  it('names changed fields in form order, never values, and knows an empty record', () => {
    expect(changedAccessLabels(full, { ...full, gateCode: '9', notes: '' })).toEqual([
      'Gate code',
      'Access notes',
    ]);
    expect(changedAccessLabels(full, full)).toEqual([]);
    expect(hasAnyAccess(EMPTY_ACCESS)).toBe(false);
    expect(hasAnyAccess({ ...EMPTY_ACCESS, lockboxCode: '0000' })).toBe(true);
  });
});
