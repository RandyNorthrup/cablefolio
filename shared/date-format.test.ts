// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it, vi } from 'vitest';
import { formatClock, formatDay, formatWhen, isCalendarDay } from './date-format.ts';
import type * as DateFormat from './date-format.ts';

/** How the reader's locale writes a day held at midnight UTC, the way a calendar day is. */
const LOCALE_DAY = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
/** How the reader's locale writes a day and time held at face value in UTC, the way a clock reading is. */
const LOCALE_CLOCK = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'UTC',
});

/** How the reader's locale writes a time of day held at face value in UTC: "2:05 PM". */
const LOCALE_TIME = new Intl.DateTimeFormat(undefined, { timeStyle: 'short', timeZone: 'UTC' });

/**
 * The text with every space a plain one: a day and time's words, whichever
 * space keeps its time of day on one line (formatWhen, formatClock).
 */
function words(text: string): string {
  return text.replaceAll(/\s/gu, ' ');
}

/** Ten hours west of Greenwich, with no summer time: midnight UTC is 14:00 the day before. */
const WEST = 'Pacific/Honolulu';
/** Fourteen hours east: midnight UTC is 14:00 the same day, and 12:00 UTC is the day after. */
const EAST = 'Pacific/Kiritimati';

/**
 * Runs `check` against a copy of the module made while the process keeps
 * `zone`, as a reader there would, then puts the run's own zone back. The
 * formatters are made when the module loads, so each zone needs its own copy.
 */
async function inZone(zone: string, check: (module: typeof DateFormat) => void): Promise<void> {
  const home = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  vi.stubEnv('TZ', zone);
  vi.resetModules();
  try {
    expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone);
    check(await import('./date-format.ts'));
  } finally {
    // Setting TZ moves the process's zone and removing it does not, so the
    // run's own zone is set back before the variable is.
    vi.stubEnv('TZ', home);
    vi.unstubAllEnvs();
    vi.resetModules();
  }
}

describe('formatDay', () => {
  it('writes a calendar day as the locale does, never as stored', () => {
    const written = formatDay('2026-10-01');
    expect(written).toBe(LOCALE_DAY.format(Date.UTC(2026, 9, 1)));
    expect(written).not.toBe('2026-10-01');
    expect(written).toContain('2026');
  });

  it('keeps a calendar day the same day wherever the reader is', () => {
    // Read as a timestamp, '2026-10-01' is midnight UTC: the evening of 30
    // September west of Greenwich. Neighboring days must read differently.
    expect(formatDay('2026-10-01')).not.toBe(LOCALE_DAY.format(Date.UTC(2026, 8, 30)));
    expect(formatDay('2026-01-01')).not.toBe(LOCALE_DAY.format(Date.UTC(2025, 11, 31)));
    expect(formatDay('2026-01-01')).toContain('2026');
  });

  it('writes a calendar day as that day west and east of Greenwich, where an instant moves', async () => {
    const stored = '2026-10-01';
    const midnight = Date.UTC(2026, 9, 1);
    const day = LOCALE_DAY.format(midnight);
    await inZone(WEST, (west) => {
      expect(west.formatDay(stored)).toBe(day);
      // The same moment as an instant is the evening before, here.
      expect(west.formatDay(midnight)).toBe(LOCALE_DAY.format(Date.UTC(2026, 8, 30)));
      expect(west.formatDay(`${stored}T00:00:00.000Z`)).not.toBe(day);
    });
    await inZone(EAST, (east) => {
      expect(east.formatDay(stored)).toBe(day);
      expect(east.formatDay(Date.UTC(2026, 9, 1, 12))).toBe(
        LOCALE_DAY.format(Date.UTC(2026, 9, 2)),
      );
    });
  });

  it('writes an instant as the day it fell on where the reader is', () => {
    const at = '2026-09-15T09:00:00.000Z';
    expect(formatDay(at)).toBe(
      new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(at)),
    );
  });

  it('writes epoch milliseconds and a Date as the instant they name, never as a stored day', () => {
    const at = Date.UTC(2026, 8, 15, 9);
    const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(at);
    expect(formatDay(at)).toBe(day);
    expect(formatDay(new Date(at))).toBe(day);
    expect(formatDay(new Date(at))).toBe(formatDay('2026-09-15T09:00:00.000Z'));
    expect(() => formatDay(Number.NaN)).toThrow('Not a date: NaN');
    expect(() => formatDay(new Date('soon'))).toThrow('Not a date: Invalid Date');
  });

  it('reads a year below 100 as written, not as 19xx', () => {
    expect(formatDay('0050-03-01')).toBe(LOCALE_DAY.format(new Date(0).setUTCFullYear(50, 2, 1)));
  });

  it('refuses text that names no date', () => {
    expect(() => formatDay('soon')).toThrow('Not a date: soon');
    // A day that does not exist is not rolled over into the next month.
    expect(() => formatDay('2026-02-30')).toThrow('Not a date: 2026-02-30');
    expect(() => formatDay('')).toThrow(RangeError);
  });
});

describe('formatWhen', () => {
  it('writes an instant as its day and time', () => {
    const at = '2026-09-15T09:00:00.000Z';
    expect(words(formatWhen(at))).toBe(
      words(
        new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
          new Date(at),
        ),
      ),
    );
    expect(formatWhen(at)).not.toBe(formatDay(at));
    expect(() => formatWhen('later')).toThrow('Not a date: later');
  });

  it('writes epoch milliseconds and a Date as the same moment as their ISO text', () => {
    const at = '2026-09-15T09:00:00.000Z';
    expect(formatWhen(Date.parse(at))).toBe(formatWhen(at));
    expect(formatWhen(new Date(at))).toBe(formatWhen(at));
    expect(() => formatWhen(Number.POSITIVE_INFINITY)).toThrow('Not a date: Infinity');
  });

  it('holds its time of day on one line, and lets the day break from it', async () => {
    // "6:52" at the end of one line and "PM" alone on the next was a work
    // order's maker in a narrow column.
    const at = Date.UTC(2026, 10, 16, 18, 52);
    await inZone('UTC', (utc) => {
      const written = utc.formatWhen(at);
      const time = LOCALE_TIME.format(at);
      expect(written).toContain(time.replaceAll(/\s/gu, '\u00A0'));
      expect(written).not.toContain(time.replaceAll(/\s/gu, ' '));
      // Between the day and the time a line may still break.
      expect(written.replaceAll(time.replaceAll(/\s/gu, '\u00A0'), '')).toMatch(/ /u);
    });
  });

  it('refuses a calendar day, which has no time of day to write', () => {
    expect(() => formatWhen('2026-10-01')).toThrow('A calendar day has no time of day: 2026-10-01');
    // Written as a day, even one that does not exist, it is never read as a moment.
    expect(() => formatWhen('2026-02-30')).toThrow('A calendar day has no time of day');
  });
});

describe('formatClock', () => {
  it('writes a device clock’s reading as it showed, as the locale writes a day and time', () => {
    const shown = LOCALE_CLOCK.format(Date.UTC(2026, 9, 1, 14, 5));
    // A tester's file keeps no zone; the photos keep a camera's as UTC.
    expect(words(formatClock('2026-10-01T14:05:40'))).toBe(words(shown));
    expect(formatClock('2026-10-01T14:05:40.000Z')).toBe(formatClock('2026-10-01T14:05:40'));
    expect(formatClock('2026-10-01T14:05+02:00')).toBe(formatClock('2026-10-01T14:05:40'));
    expect(formatClock('2026-10-01T14:05:40')).not.toContain('2026-10-01');
    // Its time of day is held on one line, as formatWhen's is.
    const time = LOCALE_TIME.format(Date.UTC(2026, 9, 1, 14, 5));
    expect(formatClock('2026-10-01T14:05:40')).toContain(time.replaceAll(/\s/gu, '\u00A0'));
  });

  it('keeps the reading where the clock showed it, west and east of Greenwich', async () => {
    const shown = words(LOCALE_CLOCK.format(Date.UTC(2026, 9, 1, 23, 30)));
    await inZone(WEST, (west) => {
      expect(words(west.formatClock('2026-10-01T23:30:00.000Z'))).toBe(shown);
      expect(words(west.formatWhen('2026-10-01T23:30:00.000Z'))).not.toBe(shown);
    });
    await inZone(EAST, (east) => {
      expect(words(east.formatClock('2026-10-01T23:30'))).toBe(shown);
    });
  });

  it('refuses a day alone and a time that no clock shows', () => {
    expect(() => formatClock('2026-10-01')).toThrow('Not a clock reading: 2026-10-01');
    expect(() => formatClock('2026-10-01T24:00')).toThrow(RangeError);
    expect(() => formatClock('2026-10-01T12:60')).toThrow(RangeError);
    expect(() => formatClock('2026-02-30T12:00')).toThrow(RangeError);
    expect(() => formatClock('soon')).toThrow(RangeError);
  });
});

describe('isCalendarDay', () => {
  it('knows a stored day from text that only looks like one', () => {
    expect(isCalendarDay('2026-10-01')).toBe(true);
    expect(isCalendarDay('2024-02-29')).toBe(true);
    // No such day: February 2026 has 28.
    expect(isCalendarDay('2026-02-29')).toBe(false);
    expect(isCalendarDay('2026-13-01')).toBe(false);
    expect(isCalendarDay('2026-10-01T09:00:00Z')).toBe(false);
    expect(isCalendarDay('20261001')).toBe(false);
  });
});
