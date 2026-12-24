// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { formatClock, formatDay } from '../../shared/date-format.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import { type CableReading, describeReadingFigures } from '../../shared/schemas/cable-reading.ts';
import { READING_RESULT_LEGEND, readingResultMark } from '../../shared/status-marks.ts';
import { useDeleteReading } from '../api/hooks.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import surfaces from '../styles/surfaces.module.css';
import { Icon } from './Icon.tsx';
import { RemoveSheet } from './RemoveSheet.tsx';
import { RowAction } from './RowAction.tsx';
import { StatusLegend, StatusMark } from './StatusMark.tsx';

// A run's tester readings, newest first: a row per test with its verdict, its
// figures, and the tester, each removable. The verdict wears the app-wide
// status mark, so a failed or marginal reading is told apart by its shape as
// well as its color and a run that only just passed is not mistaken for clean.

interface ReadingsListProps {
  readonly dropId: string;
  readonly readings: readonly CableReading[];
}

/**
 * When the reading was taken, as the reader's locale writes it: a tester's file
 * gives its own clock's time, written as the tester showed it; a reading typed
 * in gives the day alone.
 */
function readingDate(reading: CableReading): string {
  if (reading.testedAt !== null) {
    return formatClock(reading.testedAt);
  }
  return reading.testedOn === null ? 'No date' : formatDay(reading.testedOn);
}

/** "measured 42 ft · tester Fluke DSX · calibrated Jun 1, 2026": length, tester, and calibration. */
function readingMeta(reading: CableReading): string {
  return [
    reading.lengthValue === null
      ? ''
      : t('readings_list.measured', { length: reading.lengthValue, unit: reading.lengthUnit }),
    reading.tester === '' ? '' : t('readings_list.tester', { tester: reading.tester }),
    reading.calibratedOn === null
      ? ''
      : t('readings_list.calibrated', { date: formatDay(reading.calibratedOn) }),
  ]
    .filter((part) => part !== '')
    .join(' · ');
}

function ReadingRow({
  dropId,
  reading,
}: {
  readonly dropId: string;
  readonly reading: CableReading;
}) {
  const [removing, setRemoving] = useState(false);
  const remove = useDeleteReading(dropId);
  // A field seat records readings and removes none.
  const mayWrite = useMayWrite();
  const removes = mayWrite({
    method: 'DELETE',
    path: `/api/drops/${dropId}/readings/${reading.id}`,
  });
  const figures = describeReadingFigures(reading);
  const meta = readingMeta(reading);
  const when = readingDate(reading);
  return (
    <li className={surfaces['row']}>
      <div className={surfaces['row-text']}>
        <p className={surfaces['row-name']}>
          {when}
          <StatusMark mark={readingResultMark(reading.result)} />
        </p>
        {figures === '' ? null : <p className={surfaces['facts']}>{figures}</p>}
        {meta === '' ? null : <p className={surfaces['facts']}>{meta}</p>}
        {reading.notes === '' ? null : <p className={surfaces['facts']}>{reading.notes}</p>}
      </div>
      {removes ? (
        <div className={surfaces['row-actions']}>
          <RowAction
            kind="remove"
            label={`Remove the reading from ${when}`}
            onClick={() => {
              setRemoving(true);
            }}
          />
        </div>
      ) : null}
      {removing ? (
        <RemoveSheet
          title={`Remove the reading from ${when}?`}
          verb="Remove"
          pendingLabel="Removing…"
          id={reading.id}
          mutation={remove}
          onClose={() => {
            setRemoving(false);
          }}
        >
          <p>
            {t('readings_list.this_removes_the')}{' '}
            {midSentence(readingResultMark(reading.result).label)} {t('readings_list.reading')}
          </p>
        </RemoveSheet>
      ) : null}
    </li>
  );
}

export function ReadingsList({ dropId, readings }: ReadingsListProps) {
  if (readings.length === 0) {
    return (
      <div className={surfaces['empty']}>
        <Icon name="cable" size="1.5rem" />
        <p>{t('readings_list.no_readings_yet_record_one')}</p>
      </div>
    );
  }
  return (
    <>
      <ul className={surfaces['rows']} aria-label={t('readings_list.tester_readings')}>
        {readings.map((reading) => (
          <ReadingRow key={reading.id} dropId={dropId} reading={reading} />
        ))}
      </ul>
      <StatusLegend label={t('readings_list.verdict_key')} marks={READING_RESULT_LEGEND} />
    </>
  );
}
