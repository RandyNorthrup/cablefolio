// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { commonRecord } from './i18n/index.ts';
import type { LengthUnit } from './cable.ts';
import type { ReadingResult, WiremapResult } from './schemas/cable-reading.ts';

// Reading a cable tester's exported results. Fluke LinkWare PC writes a CSV of
// the fields its "Options > CSV" dialog picks (one test per row, a "Cable ID"
// first), LinkWare Live and NetAlly Link-Live write theirs from a results list;
// none publishes a fixed column set, and each writes dates, verdicts, and
// numbers the way the PC or the tester is set up. So every cell is read here
// leniently but never guessed at: a date in either order when the numbers
// settle it (and in the order the person chose when they do not), a verdict
// from the words testers use, a number with its unit or none. What cannot be
// read comes back as a reason in words, and the row is left out with it.
// Everything here is pure.

/** Which comes first in a date written with numbers only: month (US) or day. */
export const TESTER_DATE_ORDERS = ['mdy', 'dmy'] as const;
export type TesterDateOrder = (typeof TESTER_DATE_ORDERS)[number];
export const testerDateOrderSchema = z.enum(TESTER_DATE_ORDERS);

export const TESTER_DATE_ORDER_LABELS: Readonly<Record<TesterDateOrder, string>> = commonRecord({
  mdy: 'label.tester_date_order.mdy',
  dmy: 'label.tester_date_order.dmy',
});

/** A value read from a cell, or why it could not be. */
export type CellRead<T> = { readonly value: T } | { readonly reason: string };

/** The day of a test and, when the file gives one, the tester's clock time on it. */
export interface TesterWhen {
  /** 'YYYY-MM-DD', or null when the row names no date. */
  readonly day: string | null;
  /** 'YYYY-MM-DDTHH:MM' or with ':SS', or null when the row names no time. */
  readonly at: string | null;
}

const MONTH_NAMES = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
] as const;
const MONTHS_IN_YEAR = 12;
const HOURS_ON_A_CLOCK_FACE = 12;
const LAST_HOUR = 23;
const LAST_MINUTE = 59;
/** A two-digit year in a tester's date is this century's. */
const CENTURY = 2000;
const TWO_DIGITS = 2;

/** The time at the end of a cell: 14:03, 14:03:15, 14:03:15.250, 2:03:15 PM. */
const TIME_AT_END =
  /(?<hour>\d{1,2}):(?<minute>\d{2})(?::(?<second>\d{2})(?:[.,]\d+)?)?\s*(?<half>[ap])?\.?(?:m\.?)?$/u;
/** A zone after a time ("Z", "+02:00"), which a tester's clock does not keep; never a date's own end. */
const ZONE_AT_END = /(?<=\d:\d{2}(?::\d{2}(?:[.,]\d+)?)?)\s*(?:z|[+-]\d{2}:?\d{2})$/u;
const YEAR_FIRST = /^(?<year>\d{4})[-/.](?<month>\d{1,2})[-/.](?<day>\d{1,2})$/u;
const YEAR_LAST = /^(?<first>\d{1,2})[-/.](?<second>\d{1,2})[-/.](?<year>\d{4}|\d{2})$/u;
const DAY_THEN_NAME = /^(?<day>\d{1,2})[-\s/.]*(?<name>[a-z]{3,9})\.?[-\s/.,]*(?<year>\d{4})$/u;
const NAME_THEN_DAY =
  /^(?<name>[a-z]{3,9})\.?[-\s/.]*(?<day>\d{1,2})(?:st|nd|rd|th)?,?\s*(?<year>\d{4})$/u;

function pad(value: number): string {
  return String(value).padStart(TWO_DIGITS, '0');
}

/** How many days a month of a year has: day 0 of the next month is this month's last. */
function daysIn(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The ISO day, or null when the numbers are not a day of the calendar. */
function isoDay(year: number, month: number, day: number): string | null {
  if (month < 1 || month > MONTHS_IN_YEAR || day < 1 || day > daysIn(year, month)) {
    return null;
  }
  return `${String(year)}-${pad(month)}-${pad(day)}`;
}

function fullYear(text: string): number {
  const year = Number(text);
  return text.length === TWO_DIGITS ? CENTURY + year : year;
}

function monthOfName(name: string): number | null {
  const index = MONTH_NAMES.findIndex((month) => name.startsWith(month));
  return index === -1 ? null : index + 1;
}

/** The two leading numbers of a date written with numbers only and the year last, if it is one. */
function yearLastParts(text: string): { first: number; second: number; year: number } | null {
  const groups = YEAR_LAST.exec(text)?.groups;
  if (groups?.['first'] === undefined || groups['second'] === undefined) {
    return null;
  }
  return {
    first: Number(groups['first']),
    second: Number(groups['second']),
    year: fullYear(groups['year'] ?? ''),
  };
}

/** A cell's date and time halves: the time at its end (if any), the zone dropped, the rest. */
function splitDateTime(cell: string): { date: string; time: string } {
  const text = cell.trim().toLowerCase().replace(ZONE_AT_END, '');
  const time = TIME_AT_END.exec(text);
  if (time === null) {
    return { date: text, time: '' };
  }
  return {
    date: text
      .slice(0, time.index)
      .replace(/[t\s,]+$/u, '')
      .trim(),
    time: time[0],
  };
}

function readDay(text: string, order: TesterDateOrder | null): CellRead<string> {
  const named = DAY_THEN_NAME.exec(text)?.groups ?? NAME_THEN_DAY.exec(text)?.groups;
  if (named !== undefined) {
    const month = monthOfName(named['name'] ?? '');
    const day = month === null ? null : isoDay(Number(named['year']), month, Number(named['day']));
    return day === null
      ? { reason: `Date "${text}" is not a day of the calendar` }
      : { value: day };
  }
  const iso = YEAR_FIRST.exec(text)?.groups;
  if (iso !== undefined) {
    const day = isoDay(Number(iso['year']), Number(iso['month']), Number(iso['day']));
    return day === null
      ? { reason: `Date "${text}" is not a day of the calendar` }
      : { value: day };
  }
  const parts = yearLastParts(text);
  if (parts === null) {
    return { reason: `Date "${text}" is not one this importer reads` };
  }
  // The numbers settle the order when one of them cannot be a month.
  const settled =
    parts.first > MONTHS_IN_YEAR ? 'dmy' : parts.second > MONTHS_IN_YEAR ? 'mdy' : order;
  if (settled === null) {
    return {
      reason: `Date "${text}" could be day or month first; choose the order the file writes dates in`,
    };
  }
  const [month, day] =
    settled === 'mdy' ? [parts.first, parts.second] : [parts.second, parts.first];
  const iso8601 = isoDay(parts.year, month, day);
  return iso8601 === null
    ? { reason: `Date "${text}" is not a day of the calendar` }
    : { value: iso8601 };
}

function readClock(text: string): CellRead<string> {
  const groups = TIME_AT_END.exec(text.trim().toLowerCase())?.groups;
  if (groups === undefined) {
    return { reason: `Time "${text.trim()}" is not one this importer reads` };
  }
  let hour = Number(groups['hour']);
  const minute = Number(groups['minute']);
  const half = groups['half'];
  if (half !== undefined) {
    if (hour < 1 || hour > HOURS_ON_A_CLOCK_FACE) {
      return { reason: `Time "${text.trim()}" is not a time of day` };
    }
    hour = (hour % HOURS_ON_A_CLOCK_FACE) + (half === 'p' ? HOURS_ON_A_CLOCK_FACE : 0);
  }
  const second = groups['second'] === undefined ? null : Number(groups['second']);
  if (hour > LAST_HOUR || minute > LAST_MINUTE || (second !== null && second > LAST_MINUTE)) {
    return { reason: `Time "${text.trim()}" is not a time of day` };
  }
  return { value: `${pad(hour)}:${pad(minute)}${second === null ? '' : `:${pad(second)}`}` };
}

/**
 * When a test was taken, from a date cell that may carry the time too
 * ("10/01/2026 2:03:15 PM", "2026-10-01T14:03") and a separate time cell for
 * the files that keep them apart. The time in the date cell wins over the
 * time cell. A date written with numbers only is read in `order` unless one of
 * its numbers cannot be a month; with no order and nothing to settle it, the
 * row says so rather than guess. A zone after the time is dropped: the clock
 * is kept as the tester showed it.
 */
export function readTesterWhen(
  dateCell: string,
  timeCell: string,
  order: TesterDateOrder | null,
): CellRead<TesterWhen> {
  const { date, time } = splitDateTime(dateCell);
  const clockText = time === '' ? timeCell.trim() : time;
  if (date === '') {
    return clockText === ''
      ? { value: { day: null, at: null } }
      : { reason: 'A time with no date; map the date column too' };
  }
  const day = readDay(date, order);
  if ('reason' in day) {
    return day;
  }
  if (clockText === '') {
    return { value: { day: day.value, at: null } };
  }
  const clock = readClock(clockText);
  return 'reason' in clock
    ? clock
    : { value: { day: day.value, at: `${day.value}T${clock.value}` } };
}

/**
 * The order the file's numeric dates must be in, when any of them settles it
 * (a first number above 12 is a day, a second above 12 is too); null when none
 * does, or when the file contradicts itself.
 */
export function detectDateOrder(cells: readonly string[]): TesterDateOrder | null {
  let dayFirst = false;
  let monthFirst = false;
  for (const cell of cells) {
    const parts = yearLastParts(splitDateTime(cell).date);
    if (parts !== null) {
      dayFirst ||= parts.first > MONTHS_IN_YEAR;
      monthFirst ||= parts.second > MONTHS_IN_YEAR;
    }
  }
  if (dayFirst === monthFirst) {
    return null;
  }
  return dayFirst ? 'dmy' : 'mdy';
}

/**
 * A verdict as testers write it. Fluke marks a result within the tester's
 * accuracy band with an asterisk: "PASS*" is a marginal pass and is kept as
 * marginal; "FAIL*" is still a failure. NetAlly and others write "Warning".
 */
const VERDICT_WORDS: Readonly<Record<string, ReadingResult>> = {
  pass: 'pass',
  passed: 'pass',
  ok: 'pass',
  'pass*': 'marginal',
  marginal: 'marginal',
  warning: 'marginal',
  'fail*': 'fail',
  fail: 'fail',
  failed: 'fail',
};

/** The verdict of a result cell, or why the words are not one. */
export function readVerdict(cell: string): CellRead<ReadingResult> {
  const text = cell.trim();
  if (text === '') {
    return { reason: 'No result; every reading needs PASS or FAIL' };
  }
  const result = VERDICT_WORDS[text.toLowerCase().replaceAll(/\s+/gu, '')];
  return result === undefined ? { reason: `Unknown result "${text}"` } : { value: result };
}

const WIREMAP_WORDS: Readonly<Record<string, WiremapResult>> = {
  pass: 'pass',
  passed: 'pass',
  ok: 'pass',
  fail: 'fail',
  failed: 'fail',
};

/** A wire map cell: pass, fail, or '' when blank. */
export function readWiremap(cell: string): CellRead<WiremapResult> {
  const text = cell.trim();
  if (text === '') {
    return { value: '' };
  }
  const result = WIREMAP_WORDS[text.toLowerCase()];
  return result === undefined ? { reason: `Unknown wire map result "${text}"` } : { value: result };
}

/** A number, an optional unit, and an optional note in brackets after it ("5.4 dB (NEXT 34-36)"). */
const MEASURE =
  /^(?<number>[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:[.,]\d+)?)\s*(?<unit>[a-z']*)\.?\s*(?:\(.*\))?$/u;

/**
 * A decimal comma, as a PC set to most European locales writes "4,2": one
 * comma not followed by exactly three digits, or after a lone zero. "1,234"
 * is a thousands comma.
 */
const DECIMAL_COMMA = /^[-+]?(?:\d+,(?:\d{1,2}|\d{4,})|0,\d+)$/u;

/** The number of a measure, a decimal comma read as a point and a thousands comma dropped. */
function measureNumber(text: string): number {
  const decimalComma = DECIMAL_COMMA.test(text);
  return Number(decimalComma ? text.replace(',', '.') : text.replaceAll(',', ''));
}

function measure(cell: string): { number: number; unit: string } | null {
  const groups = MEASURE.exec(cell.trim().toLowerCase())?.groups;
  if (groups?.['number'] === undefined) {
    return null;
  }
  const number = measureNumber(groups['number']);
  return Number.isFinite(number) ? { number, unit: groups['unit'] ?? '' } : null;
}

/** A figure in dB ("4.2", "-1.3 dB", "5.4 dB (NEXT 34-36)"), null when blank. */
export function readDecibels(cell: string, what: string): CellRead<number | null> {
  if (cell.trim() === '') {
    return { value: null };
  }
  const read = measure(cell);
  if (read === null || (read.unit !== '' && read.unit !== 'db')) {
    return { reason: `${what} "${cell.trim()}" is not a figure in dB` };
  }
  return { value: read.number };
}

const LENGTH_UNIT_WORDS: Readonly<Record<string, LengthUnit>> = {
  ft: 'ft',
  feet: 'ft',
  foot: 'ft',
  "'": 'ft',
  m: 'm',
  meter: 'm',
  meters: 'm',
  metre: 'm',
  metres: 'm',
};

/** A length unit as written ("ft", "Meters"), or null when it is not one. */
export function lengthUnitOf(word: string): LengthUnit | null {
  return LENGTH_UNIT_WORDS[word.trim().toLowerCase()] ?? null;
}

/** The unit a length column's header names ("Length (m)", "Length ft"), or null when it names none. */
export function lengthUnitFromHeader(header: string): LengthUnit | null {
  const words = header.toLowerCase().match(/[a-z]+/gu) ?? [];
  for (const word of words) {
    const unit = LENGTH_UNIT_WORDS[word];
    if (unit !== undefined) {
      return unit;
    }
  }
  return null;
}

/** A measured length; its unit from the cell when written there, else `unit`. Null when blank. */
export function readLength(
  cell: string,
  unit: LengthUnit,
): CellRead<{ value: number; unit: LengthUnit } | null> {
  if (cell.trim() === '') {
    return { value: null };
  }
  const read = measure(cell);
  const written = read === null || read.unit === '' ? unit : lengthUnitOf(read.unit);
  if (read === null || written === null || read.number < 0) {
    return { reason: `Length "${cell.trim()}" is not a length in ft or m` };
  }
  return { value: { value: read.number, unit: written } };
}
