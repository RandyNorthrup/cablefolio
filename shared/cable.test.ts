// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import {
  CABLE_MAX_LENGTH,
  cordReachMeters,
  describeCableTest,
  isOverLength,
  isShortCord,
  lengthInMeters,
  maxLengthText,
  TEST_RESULT_LABELS,
  TEST_RESULTS,
  testedOnSchema,
} from './cable.ts';
import { formatDay } from './date-format.ts';

describe('describeCableTest', () => {
  it('states the day, the result, and the measured length in the run’s unit, leaving out what is unknown', () => {
    expect(
      describeCableTest({
        testedOn: '2026-09-01',
        testResult: 'pass',
        measuredLength: 42,
        lengthUnit: 'ft',
      }),
    ).toBe('Tested 2026-09-01 · Pass · measured 42 ft');
    expect(
      describeCableTest({
        testedOn: null,
        testResult: 'marginal',
        measuredLength: 12.5,
        lengthUnit: 'm',
      }),
    ).toBe('Marginal · measured 12.5 m');
    expect(
      describeCableTest({
        testedOn: '2026-09-01',
        testResult: '',
        measuredLength: null,
        lengthUnit: 'ft',
      }),
    ).toBe('Tested 2026-09-01');
    expect(
      describeCableTest({ testedOn: null, testResult: '', measuredLength: null, lengthUnit: 'ft' }),
    ).toBe('');
  });

  it('writes the day as a page’s reader’s locale does when the page asks', () => {
    const test = {
      testedOn: '2026-09-01',
      testResult: 'pass',
      measuredLength: null,
      lengthUnit: 'ft',
    } as const;
    expect(describeCableTest(test, formatDay)).toBe(`Tested ${formatDay('2026-09-01')} · Pass`);
    expect(describeCableTest(test, formatDay)).not.toContain('2026-09-01');
    expect(describeCableTest({ ...test, testedOn: null }, formatDay)).toBe('Pass');
  });

  it('labels every result, the blank one as not recorded', () => {
    expect(TEST_RESULTS.map((result) => TEST_RESULT_LABELS[result])).toEqual([
      'Not recorded',
      'Pass',
      'Fail',
      'Marginal',
    ]);
  });

  it('takes a calendar day or nothing for the test date', () => {
    expect(z.safeParse(testedOnSchema, '2026-02-29').success).toBe(false);
    expect(z.safeParse(testedOnSchema, '2028-02-29').success).toBe(true);
    expect(z.safeParse(testedOnSchema, null).success).toBe(true);
    expect(z.safeParse(testedOnSchema, '2026-09-01T10:00:00Z').success).toBe(false);
    expect(z.safeParse(testedOnSchema, '').success).toBe(false);
  });
});

describe('cable length limits', () => {
  it('measures a length in meters whatever unit it was entered in', () => {
    expect(lengthInMeters(100, 'm')).toBe(100);
    expect(lengthInMeters(0, 'ft')).toBe(0);
    // 328.084 ft is 100 m; the conversion is not the identity.
    expect(lengthInMeters(328.084, 'ft')).toBeCloseTo(100, 3);
    expect(lengthInMeters(100, 'ft')).not.toBe(100);
  });

  it('flags a run past its cable type’s recommended maximum, either unit', () => {
    // Cat6 is 100 m: 90 m is fine, 130 m is over, and 350 ft (≈106.7 m) is over.
    expect(isOverLength('cat6', 90, 'm')).toBe(false);
    expect(isOverLength('cat6', 130, 'm')).toBe(true);
    expect(isOverLength('cat6', 100, 'm')).toBe(false);
    expect(isOverLength('cat6', 350, 'ft')).toBe(true);
    expect(isOverLength('cat6', 300, 'ft')).toBe(false);
  });

  it('never flags a type with no ceiling, or a run with no length', () => {
    expect(CABLE_MAX_LENGTH.coax_rg6).toBeNull();
    expect(isOverLength('coax_rg6', 500, 'm')).toBe(false);
    expect(isOverLength('speaker_14_2', 999, 'm')).toBe(false);
    expect(isOverLength('cat6', null, 'm')).toBe(false);
  });

  it('grades multi-mode fiber apart from single-mode', () => {
    // OM3 tops out at 300 m, OM4 at 400 m, OS2 far beyond either.
    expect(isOverLength('fiber_om3', 350, 'm')).toBe(true);
    expect(isOverLength('fiber_om4', 350, 'm')).toBe(false);
    expect(isOverLength('fiber_os2', 5000, 'm')).toBe(false);
  });

  it('states a type’s ceiling, or nothing when it has none', () => {
    expect(maxLengthText('cat6a')).toBe('100 m');
    expect(maxLengthText('hdmi')).toBe('15 m');
    expect(maxLengthText('other')).toBe('');
  });
});

describe('patch-cord reach in a rack', () => {
  it('needs the vertical drop at 44.45 mm a unit plus the slack for the bends', () => {
    expect(cordReachMeters(0)).toBeCloseTo(0.15);
    expect(cordReachMeters(1)).toBeCloseTo(0.19445);
    expect(cordReachMeters(10)).toBeCloseTo(0.5945);
  });

  it('calls a cord short only when a recorded length cannot reach', () => {
    expect(isShortCord(0.5, 'm', 10)).toBe(true);
    expect(isShortCord(0.6, 'm', 10)).toBe(false);
    expect(isShortCord(1, 'ft', 10)).toBe(true);
    expect(isShortCord(2, 'ft', 10)).toBe(false);
    expect(isShortCord(null, 'm', 40)).toBe(false);
  });
});
