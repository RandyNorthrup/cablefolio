// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  ARTICLE_REVIEW_INTERVAL_DAYS,
  ARTICLE_REVIEW_SOON_DAYS,
  MILLISECONDS_PER_SECOND,
  SECONDS_PER_DAY,
} from '../../shared/constants.ts';
import { localDay } from '../pages/dashboard.ts';

// The days an article's review-by date is judged against, in the browser's own
// zone: today, the "due soon" horizon, and the date "Mark reviewed" offers for
// next time. The clock is read once, when the list or the page first draws, so
// a render never reads it.

const MS_PER_DAY = SECONDS_PER_DAY * MILLISECONDS_PER_SECOND;

export interface ReviewDays {
  readonly today: string;
  /** A review-by date on or before this is due soon. */
  readonly horizon: string;
  /** What "Mark reviewed" offers as the next review-by date. */
  readonly next: string;
}

export function useReviewDays(): ReviewDays {
  const [now] = useState(() => Date.now());
  return {
    today: localDay(new Date(now)),
    horizon: localDay(new Date(now + ARTICLE_REVIEW_SOON_DAYS * MS_PER_DAY)),
    next: localDay(new Date(now + ARTICLE_REVIEW_INTERVAL_DAYS * MS_PER_DAY)),
  };
}
