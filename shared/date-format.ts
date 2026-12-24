// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { intlLocaleOf } from './i18n/core.ts';
import { getActiveIntlLocale } from './i18n/runtime.ts';

// A date for people to read, as the reader's locale writes it: "Oct 1, 2026" in
// the US, "1 Oct 2026" in Britain. Pages wrote their own formatters, and a few
// printed the stored 'YYYY-MM-DD' instead (a work order's day on a property's
// list, a warranty's end under Needs attention), so a day read one way on one
// page and another way on the next. Every day and every moment a page shows
// goes through here; the translation work routes the locale through these
// functions.
//
// Three kinds of date, three rules:
//   - A calendar day ('YYYY-MM-DD', a date field) is that day wherever the
//     reader is, so it is written in UTC, where it is held (formatDay).
//   - An instant (an ISO timestamp, epoch milliseconds, or a Date) is written
//     as it fell where the reader is: its day (formatDay) or its day and time
//     (formatWhen).
//   - A reading off a device's own clock (a camera's, a cable tester's) keeps
//     no zone, so it is written as the clock showed it (formatClock).
// The Worker has no reader and so no locale; what it writes for people keeps
// the ISO forms instead (worker/report/html.ts, formatGeneratedAt).

const DAY_STYLE = { dateStyle: 'medium' } as const;
const LONG_DAY_STYLE = { dateStyle: 'long' } as const;
const SHORT_DAY_STYLE = { day: 'numeric', month: 'short' } as const;
const WHEN_STYLE = { ...DAY_STYLE, timeStyle: 'short' } as const;
const FORMATTER_CACHE_MAX = 64;

const FORMATTERS = new Map<string, Intl.DateTimeFormat>();

function dateFormatter(
  kind: 'calendar' | 'instant' | 'when' | 'clock' | 'long' | 'short',
  locale?: string,
): Intl.DateTimeFormat {
  const effective = locale === undefined ? getActiveIntlLocale() : intlLocaleOf(locale);
  const key = `${kind}:${effective ?? ''}`;
  const cached = FORMATTERS.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const options: Intl.DateTimeFormatOptions =
    kind === 'calendar'
      ? { ...DAY_STYLE, timeZone: 'UTC' }
      : kind === 'instant'
        ? DAY_STYLE
        : kind === 'when'
          ? WHEN_STYLE
          : kind === 'clock'
            ? { ...WHEN_STYLE, timeZone: 'UTC' }
            : kind === 'long'
              ? { ...LONG_DAY_STYLE, timeZone: 'UTC' }
              : SHORT_DAY_STYLE;
  const created = new Intl.DateTimeFormat(effective, options);
  if (FORMATTERS.size >= FORMATTER_CACHE_MAX) {
    FORMATTERS.clear();
  }
  FORMATTERS.set(key, created);
  return created;
}

/** 'YYYY-MM-DD': a calendar day, as a date field stores it. */
const CALENDAR_DAY_TEXT = /^(\d{4})-(\d{2})-(\d{2})$/u;
/** 'YYYY-MM-DDTHH:MM' at the head of a clock reading; its seconds and any zone after are not read. */
const CLOCK_TEXT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/u;

/** A moment: an ISO timestamp, milliseconds since the epoch, or a Date. */
type Instant = string | number | Date;

/** The pieces a time of day is written in: "6", ":", "52", " ", "PM". */
const TIME_PARTS: ReadonlySet<Intl.DateTimeFormatPartTypes> = new Set([
  'hour',
  'minute',
  'second',
  'dayPeriod',
]);

/** Any space a locale writes, the narrow no-break one included. */
const SPACE = /\s/gu;

/**
 * A day and time with its time held on one line: the space inside "6:52 PM"
 * becomes a no-break space. A narrow column broke after the minutes and left
 * "PM" alone on a line of its own under a work order's maker, a note's author,
 * a credential's last change. A break may still fall between the day and the
 * time, where a reader expects one.
 */
function timeKeptWhole(format: Intl.DateTimeFormat, at: Date): string {
  const parts = format.formatToParts(at);
  return parts
    .map((part, index) => {
      const before = parts[index - 1];
      const after = parts[index + 1];
      const inTime =
        part.type === 'literal' &&
        before !== undefined &&
        after !== undefined &&
        TIME_PARTS.has(before.type) &&
        TIME_PARTS.has(after.type);
      return inTime ? part.value.replaceAll(SPACE, '\u00A0') : part.value;
    })
    .join('');
}

/**
 * That day and time at face value in UTC, or null when they do not exist
 * ('2026-02-30' rolls over to March, and 24:00 to the next day, so neither is one).
 */
function faceValue([
  year = 0,
  month = 0,
  day = 0,
  hour = 0,
  minute = 0,
]: readonly number[]): Date | null {
  // setUTCFullYear, not Date.UTC: Date.UTC reads a year below 100 as 19xx.
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute);
  return date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute
    ? date
    : null;
}

/** A calendar day as midnight UTC of that day, or null when the text is not a day that exists. */
function calendarDay(text: string): Date | null {
  const match = CALENDAR_DAY_TEXT.exec(text);
  return match === null ? null : faceValue(match.slice(1).map(Number));
}

/** Whether the text is a calendar day ('YYYY-MM-DD') that exists. */
export function isCalendarDay(text: string): boolean {
  return calendarDay(text) !== null;
}

/** Whether the value is written as a calendar day ('YYYY-MM-DD'), whether or not that day exists. */
function writtenAsDay(value: Instant): value is string {
  return typeof value === 'string' && CALENDAR_DAY_TEXT.test(value);
}

/** A stored day as midnight UTC of that day; throws on one that does not exist. */
function storedDay(text: string): Date {
  const day = calendarDay(text);
  if (day === null) {
    throw new RangeError(`Not a date: ${text}`);
  }
  return day;
}

/** An instant as a Date; throws on a value that names no moment. */
function instant(value: Instant): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Not a date: ${String(value)}`);
  }
  return date;
}

/**
 * A day as the reader's locale writes it. A calendar day ('YYYY-MM-DD') is
 * that day wherever the reader is: read as a timestamp it would be midnight
 * UTC, which west of Greenwich is the evening before. An instant (an ISO
 * timestamp, epoch milliseconds, or a Date) is the day it fell on where the
 * reader is. Text written as a day that does not exist ('2026-02-30') is
 * refused, never rolled over into March.
 */
export function formatDay(value: Instant, locale?: string): string {
  return writtenAsDay(value)
    ? dateFormatter('calendar', locale).format(storedDay(value))
    : dateFormatter('instant', locale).format(instant(value));
}

/** A calendar day or instant written in the locale's long date form in UTC (for release dates). */
export function formatLongDay(value: Instant, locale?: string): string {
  const date = writtenAsDay(value) ? storedDay(value) : instant(value);
  return dateFormatter('long', locale).format(date);
}

/** An instant written as a short month and day (for dashboard charts and cards). */
export function formatShortDay(value: Instant, locale?: string): string {
  return dateFormatter('short', locale).format(instant(value));
}

/**
 * An instant (an ISO timestamp, epoch milliseconds, or a Date) as the
 * reader's locale writes its day and time. A calendar day has no time of day
 * to write, so it is refused rather than shown as the midnight UTC it would
 * parse as: its page wants formatDay.
 */
export function formatWhen(value: Instant, locale?: string): string {
  if (writtenAsDay(value)) {
    throw new RangeError(`A calendar day has no time of day: ${value}`);
  }
  return timeKeptWhole(dateFormatter('when', locale), instant(value));
}

/**
 * A reading off a device's own clock ('2026-10-01T14:05:40', a cable tester's
 * file; a camera's EXIF, which the photos keep as UTC) as the reader's locale
 * writes a day and time. The clock kept no zone, so the reading is written as
 * it showed, never moved into the reader's zone; any zone the text names is
 * not read.
 */
export function formatClock(value: string, locale?: string): string {
  const match = CLOCK_TEXT.exec(value);
  const reading = match === null ? null : faceValue(match.slice(1).map(Number));
  if (reading === null) {
    throw new RangeError(`Not a clock reading: ${value}`);
  }
  return timeKeptWhole(dateFormatter('clock', locale), reading);
}
