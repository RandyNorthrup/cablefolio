// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  detectDateOrder,
  lengthUnitFromHeader,
  readDecibels,
  readLength,
  readTesterWhen,
  readVerdict,
  readWiremap,
} from './tester-results.ts';

// Reading a tester's exported cells: dates in the ways LinkWare and Link-Live
// write them on differently set-up PCs, verdicts in testers' words, figures
// with or without their units — and a reason, never a guess, for what is not
// one of those.

describe('readTesterWhen', () => {
  it('reads ISO, US, and named-month dates with the time in the same cell or its own', () => {
    expect(readTesterWhen('2026-10-01 14:03:15', '', null)).toEqual({
      value: { day: '2026-10-01', at: '2026-10-01T14:03:15' },
    });
    expect(readTesterWhen('2026-10-01T14:03', '', null)).toEqual({
      value: { day: '2026-10-01', at: '2026-10-01T14:03' },
    });
    expect(readTesterWhen('10/1/2026 2:03:15 PM', '', 'mdy')).toEqual({
      value: { day: '2026-10-01', at: '2026-10-01T14:03:15' },
    });
    expect(readTesterWhen('10/01/2026 12:05 AM', '', 'mdy')).toEqual({
      value: { day: '2026-10-01', at: '2026-10-01T00:05' },
    });
    expect(readTesterWhen('01-Oct-2026', '09:30', null)).toEqual({
      value: { day: '2026-10-01', at: '2026-10-01T09:30' },
    });
    expect(readTesterWhen('Oct 1, 2026', '', null)).toEqual({
      value: { day: '2026-10-01', at: null },
    });
    expect(readTesterWhen('1.10.26', '', 'dmy')).toEqual({
      value: { day: '2026-10-01', at: null },
    });
  });

  it('keeps the tester’s clock and drops a zone written after it', () => {
    expect(readTesterWhen('2026-10-01T14:03:15Z', '', null)).toEqual({
      value: { day: '2026-10-01', at: '2026-10-01T14:03:15' },
    });
    expect(readTesterWhen('2026-10-01 14:03:15+02:00', '', null)).toEqual({
      value: { day: '2026-10-01', at: '2026-10-01T14:03:15' },
    });
    // A date's own end is never taken for a zone.
    expect(readTesterWhen('01-10-2026', '', 'dmy')).toEqual({
      value: { day: '2026-10-01', at: null },
    });
  });

  it('lets a number above 12 settle the order, and the chosen order settle the rest', () => {
    expect(readTesterWhen('31/10/2026', '', 'mdy')).toEqual({
      value: { day: '2026-10-31', at: null },
    });
    expect(readTesterWhen('10/31/2026', '', 'dmy')).toEqual({
      value: { day: '2026-10-31', at: null },
    });
    expect(readTesterWhen('01/02/2026', '', 'mdy')).toEqual({
      value: { day: '2026-01-02', at: null },
    });
    expect(readTesterWhen('01/02/2026', '', 'dmy')).toEqual({
      value: { day: '2026-02-01', at: null },
    });
  });

  it('says why rather than guess: an unsettled order, a day off the calendar, a bad time', () => {
    expect(readTesterWhen('01/02/2026', '', null)).toEqual({
      reason:
        'Date "01/02/2026" could be day or month first; choose the order the file writes dates in',
    });
    expect(readTesterWhen('2026-02-30', '', null)).toEqual({
      reason: 'Date "2026-02-30" is not a day of the calendar',
    });
    expect(readTesterWhen('2028-02-29', '', null)).toEqual({
      value: { day: '2028-02-29', at: null },
    });
    expect(readTesterWhen('13/13/2026', '', 'mdy')).toEqual({
      reason: 'Date "13/13/2026" is not a day of the calendar',
    });
    expect(readTesterWhen('yesterday', '', 'mdy')).toEqual({
      reason: 'Date "yesterday" is not one this importer reads',
    });
    expect(readTesterWhen('2026-10-01', '25:00', null)).toEqual({
      reason: 'Time "25:00" is not a time of day',
    });
    expect(readTesterWhen('2026-10-01', '13:00 PM', null)).toEqual({
      reason: 'Time "13:00 PM" is not a time of day',
    });
    expect(readTesterWhen('2026-10-01', 'noon', null)).toEqual({
      reason: 'Time "noon" is not one this importer reads',
    });
    expect(readTesterWhen('', '14:03', null)).toEqual({
      reason: 'A time with no date; map the date column too',
    });
    expect(readTesterWhen('', '', null)).toEqual({ value: { day: null, at: null } });
  });
});

describe('detectDateOrder', () => {
  it('reads the order off a day or a month above 12, and gives up on silence or a contradiction', () => {
    expect(detectDateOrder(['01/02/2026', '31/01/2026 10:00'])).toBe('dmy');
    expect(detectDateOrder(['01/02/2026', '1/31/2026 10:00 AM'])).toBe('mdy');
    expect(detectDateOrder(['01/02/2026', '2026-10-31'])).toBeNull();
    expect(detectDateOrder(['31/01/2026', '1/31/2026'])).toBeNull();
    expect(detectDateOrder([])).toBeNull();
  });
});

describe('readVerdict and readWiremap', () => {
  it('reads testers’ words, a Fluke asterisk as marginal on a pass and still a fail on a fail', () => {
    expect(readVerdict('PASS')).toEqual({ value: 'pass' });
    expect(readVerdict(' Passed ')).toEqual({ value: 'pass' });
    expect(readVerdict('PASS*')).toEqual({ value: 'marginal' });
    expect(readVerdict('PASS *')).toEqual({ value: 'marginal' });
    expect(readVerdict('Warning')).toEqual({ value: 'marginal' });
    expect(readVerdict('FAIL*')).toEqual({ value: 'fail' });
    expect(readVerdict('fail')).toEqual({ value: 'fail' });
    expect(readVerdict('Maybe')).toEqual({ reason: 'Unknown result "Maybe"' });
    expect(readVerdict('  ')).toEqual({ reason: 'No result; every reading needs PASS or FAIL' });
    expect(readWiremap('PASS')).toEqual({ value: 'pass' });
    expect(readWiremap('')).toEqual({ value: '' });
    expect(readWiremap('Reversed pair')).toEqual({
      reason: 'Unknown wire map result "Reversed pair"',
    });
  });
});

describe('readDecibels and readLength', () => {
  it('reads a figure with or without its unit, a decimal comma, and a bracketed note after it', () => {
    expect(readDecibels('4.2', 'NEXT margin')).toEqual({ value: 4.2 });
    expect(readDecibels('-1.3 dB', 'NEXT margin')).toEqual({ value: -1.3 });
    expect(readDecibels('5.4 dB (NEXT 34-36)', 'NEXT margin')).toEqual({ value: 5.4 });
    expect(readDecibels('4,2', 'NEXT margin')).toEqual({ value: 4.2 });
    expect(readDecibels('', 'NEXT margin')).toEqual({ value: null });
    expect(readDecibels('4.2 ft', 'NEXT margin')).toEqual({
      reason: 'NEXT margin "4.2 ft" is not a figure in dB',
    });
    expect(readDecibels('n/a', 'Insertion loss')).toEqual({
      reason: 'Insertion loss "n/a" is not a figure in dB',
    });
  });

  it('takes a length’s unit from the cell first, then the one it is given', () => {
    expect(readLength('52.3', 'ft')).toEqual({ value: { value: 52.3, unit: 'ft' } });
    expect(readLength('16.1 m', 'ft')).toEqual({ value: { value: 16.1, unit: 'm' } });
    expect(readLength("52'", 'm')).toEqual({ value: { value: 52, unit: 'ft' } });
    expect(readLength('1,234 ft', 'm')).toEqual({ value: { value: 1234, unit: 'ft' } });
    expect(readLength('12,5', 'm')).toEqual({ value: { value: 12.5, unit: 'm' } });
    expect(readLength('', 'ft')).toEqual({ value: null });
    expect(readLength('52 yards', 'ft')).toEqual({
      reason: 'Length "52 yards" is not a length in ft or m',
    });
    expect(readLength('-3 m', 'ft')).toEqual({
      reason: 'Length "-3 m" is not a length in ft or m',
    });
  });

  it('reads a unit from a length column’s header, and none from a header without one', () => {
    expect(lengthUnitFromHeader('Length (m)')).toBe('m');
    expect(lengthUnitFromHeader('Length ft')).toBe('ft');
    expect(lengthUnitFromHeader('Measured length [Meters]')).toBe('m');
    expect(lengthUnitFromHeader('Length')).toBeNull();
    expect(lengthUnitFromHeader('Measured length')).toBeNull();
  });
});
