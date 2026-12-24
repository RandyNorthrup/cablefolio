// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import {
  type CableReading,
  cableReadingInputSchema,
  describeReading,
  describeReadingFigures,
  latestReading,
  readingNeedsAttention,
  readingRollup,
  readingWhen,
} from './cable-reading.ts';

// The reading model: the latest reading rolls up into the run's own verdict,
// and a failed or marginal reading is flagged.

const AT = '2026-09-01T00:00:00.000Z';

function reading(overrides: Partial<CableReading>): CableReading {
  return {
    id: 'r',
    dropId: 'd',
    testedOn: null,
    testedAt: null,
    result: 'pass',
    wiremap: '',
    lengthValue: null,
    lengthUnit: 'ft',
    nextDb: null,
    attenuationDb: null,
    tester: '',
    calibratedOn: null,
    notes: '',
    createdAt: AT,
    ...overrides,
  };
}

describe('readingNeedsAttention', () => {
  it('flags a failed or marginal reading, not a pass', () => {
    expect(readingNeedsAttention('fail')).toBe(true);
    expect(readingNeedsAttention('marginal')).toBe(true);
    expect(readingNeedsAttention('pass')).toBe(false);
  });
});

describe('latestReading and readingRollup', () => {
  it('is null when there are no readings', () => {
    expect(latestReading([])).toBeNull();
    expect(readingRollup([])).toBeNull();
  });

  it('picks the newest tested day, breaking ties by when it was entered', () => {
    const older = reading({ id: 'a', testedOn: '2026-09-01', result: 'fail' });
    const newer = reading({ id: 'b', testedOn: '2026-09-03', result: 'pass', lengthValue: 42 });
    expect(latestReading([older, newer])?.id).toBe('b');
    expect(readingRollup([older, newer])).toEqual({
      testResult: 'pass',
      testedOn: '2026-09-03',
      measuredLength: 42,
    });
  });

  it('breaks a tie on the day by creation time', () => {
    const first = reading({
      id: 'a',
      testedOn: '2026-09-03',
      createdAt: '2026-09-03T08:00:00.000Z',
    });
    const second = reading({
      id: 'b',
      testedOn: '2026-09-03',
      result: 'marginal',
      createdAt: '2026-09-03T09:00:00.000Z',
    });
    expect(latestReading([first, second])?.id).toBe('b');
  });
});

describe('describeReadingFigures', () => {
  it('joins the wiremap and the certification figures that were recorded', () => {
    expect(
      describeReadingFigures(reading({ wiremap: 'pass', nextDb: 4.2, attenuationDb: 1.1 })),
    ).toBe('wiremap pass · NEXT 4.2 dB · loss 1.1 dB');
  });

  it('is empty when nothing but the verdict was recorded', () => {
    expect(describeReadingFigures(reading({}))).toBe('');
  });
});

describe('readingWhen and describeReading (a run’s history row)', () => {
  it('says when a reading was taken: the tester’s clock, else the day, else that there is none', () => {
    expect(readingWhen(reading({ testedOn: '2026-10-01', testedAt: '2026-10-01T14:03:15' }))).toBe(
      '2026-10-01 14:03:15',
    );
    expect(readingWhen(reading({ testedOn: '2026-10-01' }))).toBe('2026-10-01');
    expect(readingWhen(reading({}))).toBe('no date');
  });

  it('names the verdict, the date, the tester, and the figures', () => {
    expect(
      describeReading(
        reading({
          result: 'marginal',
          testedOn: '2026-10-01',
          tester: 'DSX-8000 S/N 1234567',
          nextDb: 0.4,
        }),
      ),
    ).toBe('Marginal · 2026-10-01 · DSX-8000 S/N 1234567 · NEXT 0.4 dB');
  });

  it('says so when the reading has no date or no tester, rather than leaving them out', () => {
    expect(describeReading(reading({ result: 'fail' }))).toBe('Fail · no date · no tester named');
    expect(describeReading(reading({ tester: 'Fluke DSX' }))).not.toContain('no tester named');
  });
});

describe('the tester time', () => {
  it('ranks two tests of one day by the tester’s clock, whatever order they were entered in', () => {
    const fail = reading({
      id: 'a',
      testedOn: '2026-10-01',
      testedAt: '2026-10-01T16:00',
      result: 'fail',
      createdAt: '2026-10-02T00:00:00.000Z',
    });
    const pass = reading({
      id: 'b',
      testedOn: '2026-10-01',
      testedAt: '2026-10-01T17:30',
      result: 'pass',
      createdAt: '2026-10-01T00:00:00.000Z',
    });
    expect(latestReading([fail, pass])?.id).toBe('b');
    expect(latestReading([pass, fail])?.id).toBe('b');
  });

  it('takes a time only on the reading’s own day, and none at all by default', () => {
    const base = { result: 'pass', testedOn: '2026-10-01' };
    expect(z.parse(cableReadingInputSchema, base).testedAt).toBeNull();
    expect(
      z.parse(cableReadingInputSchema, { ...base, testedAt: '2026-10-01T14:03:15' }).testedAt,
    ).toBe('2026-10-01T14:03:15');
    expect(
      z.safeParse(cableReadingInputSchema, { ...base, testedAt: '2026-10-02T14:03' }).success,
    ).toBe(false);
    expect(
      z.safeParse(cableReadingInputSchema, { ...base, testedAt: '2026-10-01 14:03' }).success,
    ).toBe(false);
  });
});
