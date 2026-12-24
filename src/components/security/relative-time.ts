// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { MILLISECONDS_PER_SECOND } from '../../../shared/constants.ts';
import { formatDay } from '../../../shared/date-format.ts';
import { formatRelativeUnit } from '../../../shared/number-format.ts';
import {
  HOURS_PER_DAY,
  MINUTES_PER_HOUR,
  RELATIVE_TIME_MAX_DAYS,
  SECONDS_PER_MINUTE,
} from '../../constants.ts';

// "Last active" on a signed-in device: recent moments read as a distance
// ("just now", "5 minutes ago", "yesterday"); anything older is a date,
// which is what a person checks against a calendar anyway.

const MILLISECONDS_PER_MINUTE = MILLISECONDS_PER_SECOND * SECONDS_PER_MINUTE;
const MILLISECONDS_PER_HOUR = MILLISECONDS_PER_MINUTE * MINUTES_PER_HOUR;
const MILLISECONDS_PER_DAY = MILLISECONDS_PER_HOUR * HOURS_PER_DAY;

/** `at` (ISO) as seen from `now` (ms since the epoch). */
export function describeRelativeTime(at: string, now: number): string {
  const elapsed = now - new Date(at).getTime();
  if (elapsed < MILLISECONDS_PER_MINUTE) {
    return 'just now';
  }
  if (elapsed < MILLISECONDS_PER_HOUR) {
    return formatRelativeUnit(-Math.floor(elapsed / MILLISECONDS_PER_MINUTE), 'minute');
  }
  if (elapsed < MILLISECONDS_PER_DAY) {
    return formatRelativeUnit(-Math.floor(elapsed / MILLISECONDS_PER_HOUR), 'hour');
  }
  const days = Math.floor(elapsed / MILLISECONDS_PER_DAY);
  if (days <= RELATIVE_TIME_MAX_DAYS) {
    return formatRelativeUnit(-days, 'day');
  }
  return formatDay(at);
}
