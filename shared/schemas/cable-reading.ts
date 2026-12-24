// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { lengthUnitSchema, type TestResult } from '../cable.ts';
import { READING_NOTES_MAX_LENGTH, READING_TESTER_MAX_LENGTH } from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import { midSentence } from '../mid-sentence.ts';
import { dateSchema, idSchema, timestampSchema } from './common.ts';

// A run's tester readings: one row per test of a run, kept in full — the
// wiremap verdict, the measured length, and the certification figures a tester
// reports (the worst-pair NEXT margin and the insertion loss, in dB) — with the
// tester and the day. A run keeps many over its life (a first pull, a
// re-terminate, a re-test), and the latest reading rolls up into the run's own
// `testResult`/`testedOn`/`measuredLength` the dashboard reads. A reading
// imported from a tester's own file also keeps the tester's clock time, which
// is how a file imported twice is recognized.

/** A reading's verdict; unlike a run's, a recorded reading always has one. */
export const READING_RESULTS = ['pass', 'fail', 'marginal'] as const;
export type ReadingResult = (typeof READING_RESULTS)[number];
export const readingResultSchema = z.enum(READING_RESULTS);

export const READING_RESULT_LABELS: Readonly<Record<ReadingResult, string>> = commonRecord({
  pass: 'label.reading_result.pass',
  fail: 'label.reading_result.fail',
  marginal: 'label.reading_result.marginal',
});

/** The wiremap (pin-to-pin) verdict; '' when the test was not a copper wiremap. */
export const WIREMAP_RESULTS = ['', 'pass', 'fail'] as const;
export type WiremapResult = (typeof WIREMAP_RESULTS)[number];
export const wiremapResultSchema = z.enum(WIREMAP_RESULTS);

export const WIREMAP_RESULT_LABELS: Readonly<Record<WiremapResult, string>> = commonRecord({
  '': 'label.wiremap_result.item',
  pass: 'label.wiremap_result.pass',
  fail: 'label.wiremap_result.fail',
});

/**
 * The tester's own clock time of a test, as its file states it: a local date
 * and time with no zone ('YYYY-MM-DDTHH:MM', or with ':SS'), since a tester
 * records none. Migration 0101 holds the same shape.
 */
export const testerTimeSchema = z
  .string()
  .check(
    z.regex(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/u,
      'A tester time is YYYY-MM-DDTHH:MM or YYYY-MM-DDTHH:MM:SS',
    ),
  );

const readingFields = {
  testedOn: z.nullable(dateSchema),
  /** When the tester took it, for a reading from a tester's file; null for one typed by hand. */
  testedAt: z._default(z.nullable(testerTimeSchema), null),
  result: readingResultSchema,
  wiremap: wiremapResultSchema,
  lengthValue: z.nullable(z.number().check(z.nonnegative())),
  lengthUnit: lengthUnitSchema,
  /** The worst-pair NEXT margin in dB; a positive margin is headroom. */
  nextDb: z.nullable(z.number()),
  /** The insertion loss (attenuation) in dB. */
  attenuationDb: z.nullable(z.number()),
  tester: z.string().check(z.trim(), z.maxLength(READING_TESTER_MAX_LENGTH)),
  /** Calendar day ('YYYY-MM-DD') the tester was last calibrated; null when unknown. */
  calibratedOn: z._default(z.nullable(dateSchema), null),
  notes: z.string().check(z.trim(), z.maxLength(READING_NOTES_MAX_LENGTH)),
};

export const cableReadingSchema = z.object({
  id: idSchema,
  dropId: idSchema,
  ...readingFields,
  createdAt: timestampSchema,
});
export type CableReading = z.infer<typeof cableReadingSchema>;

/** A time is always of the reading's own day, as migration 0101's check holds. */
function timeOnItsDay(input: {
  readonly testedOn: string | null;
  readonly testedAt: string | null;
}): boolean {
  return input.testedAt === null || input.testedAt.slice(0, 'YYYY-MM-DD'.length) === input.testedOn;
}

export const cableReadingInputSchema = z
  .object({
    ...readingFields,
    testedOn: z._default(readingFields.testedOn, null),
    wiremap: z._default(readingFields.wiremap, ''),
    lengthValue: z._default(readingFields.lengthValue, null),
    lengthUnit: z._default(readingFields.lengthUnit, 'ft'),
    nextDb: z._default(readingFields.nextDb, null),
    attenuationDb: z._default(readingFields.attenuationDb, null),
    tester: z._default(readingFields.tester, ''),
    notes: z._default(readingFields.notes, ''),
  })
  .check(
    z.refine(timeOnItsDay, { error: 'The time is not on the tested day', path: ['testedAt'] }),
  );
export type CableReadingInput = z.infer<typeof cableReadingInputSchema>;

/** Whether a reading's verdict should be flagged on the run (failed, or among limits). */
export function readingNeedsAttention(result: ReadingResult): boolean {
  return result === 'fail' || result === 'marginal';
}

/** A reading's place in time: its day, the tester's clock on that day when known, then entry. */
function readingRank(reading: CableReading): string {
  return `${reading.testedOn ?? ''} ${reading.testedAt ?? ''} ${reading.createdAt}`;
}

/**
 * The most recent reading of a run: the latest tested day, then the latest
 * tester time on that day (a time beats none), then the newest created among
 * readings that still tie (or have no day). Null when the run has no readings.
 */
export function latestReading(readings: readonly CableReading[]): CableReading | null {
  let latest: CableReading | null = null;
  for (const reading of readings) {
    const rank = readingRank(reading);
    const best = latest === null ? '' : readingRank(latest);
    if (latest === null || rank >= best) {
      latest = reading;
    }
  }
  return latest;
}

/** The run summary a set of readings rolls up to: the latest reading's facts. */
export interface ReadingRollup {
  readonly testResult: TestResult;
  readonly testedOn: string | null;
  readonly measuredLength: number | null;
}

/**
 * What the latest reading says the run's rolled-up test is, or null when there
 * is no reading to roll up (the run keeps whatever was set by hand). A
 * reading's `result` maps straight onto the run's `testResult`.
 */
export function readingRollup(readings: readonly CableReading[]): ReadingRollup | null {
  const latest = latestReading(readings);
  if (latest === null) {
    return null;
  }
  return {
    testResult: latest.result,
    testedOn: latest.testedOn,
    measuredLength: latest.lengthValue,
  };
}

/** "2026-10-01 14:03", the day alone, or "no date": when a reading was taken, for a person. */
export function readingWhen(reading: Pick<CableReading, 'testedOn' | 'testedAt'>): string {
  return reading.testedAt?.replace('T', ' ') ?? reading.testedOn ?? 'no date';
}

/**
 * "Pass · 2026-09-01 · Fluke DSX · NEXT 4.2 dB": a reading's verdict, when it
 * was taken, the tester, and its figures, for the run's history row when a
 * reading is typed in or removed. A reading with no tester says so, so the
 * row never reads as if the tester were left out of it.
 */
export function describeReading(
  reading: Pick<
    CableReading,
    'result' | 'testedOn' | 'testedAt' | 'tester' | 'wiremap' | 'nextDb' | 'attenuationDb'
  > & { readonly calibratedOn?: string | null | undefined },
): string {
  const calibrated =
    reading.calibratedOn === null || reading.calibratedOn === undefined
      ? ''
      : `calibrated ${reading.calibratedOn}`;
  return [
    READING_RESULT_LABELS[reading.result],
    readingWhen(reading),
    reading.tester === '' ? 'no tester named' : reading.tester,
    calibrated,
    describeReadingFigures(reading),
  ]
    .filter((part) => part !== '')
    .join(' · ');
}

/** "NEXT 4.2 dB", "loss 1.1 dB": the certification figures a reading recorded, joined; '' when none. */
export function describeReadingFigures(
  reading: Pick<CableReading, 'wiremap' | 'nextDb' | 'attenuationDb'>,
): string {
  return [
    reading.wiremap === '' ? '' : `wiremap ${midSentence(WIREMAP_RESULT_LABELS[reading.wiremap])}`,
    reading.nextDb === null ? '' : `NEXT ${String(reading.nextDb)} dB`,
    reading.attenuationDb === null ? '' : `loss ${String(reading.attenuationDb)} dB`,
  ]
    .filter((part) => part !== '')
    .join(' · ');
}
