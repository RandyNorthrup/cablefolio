// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';

// One way to page a long list, used wherever an estate makes a list longer than
// anybody scrolls: the "Needs attention" lists, the dashboard's clients table
// and its cards, and the rail's client list. A page of rows is drawn and the
// rest wait behind a button that says how many they are, so the browser lays
// out — and an accessibility scan walks — a page rather than every row the
// database holds.

/** A list drawn a page at a time, and the way to ask for the next page. */
export interface PagedRows<T> {
  /** The rows drawn now: the first page, plus every page asked for since. */
  readonly drawn: readonly T[];
  /** How many rows the next page would add; 0 once every row is drawn. */
  readonly more: number;
  /** Draw one page more. */
  readonly showMore: () => void;
}

/**
 * The first `pageSize` of `rows`, growing by a page each time `showMore` is
 * called. Whatever narrows or orders a list — a filter, a sort — does so
 * before this, so the page is a page of the answer and not of the estate.
 */
export function usePagedRows<T>(rows: readonly T[], pageSize: number): PagedRows<T> {
  const [shown, setShown] = useState(pageSize);
  const drawn = rows.slice(0, shown);
  return {
    drawn,
    more: Math.min(pageSize, rows.length - drawn.length),
    showMore: () => {
      setShown((was) => was + pageSize);
    },
  };
}

interface ShowMoreProps {
  /** `PagedRows.more`: how many the next page adds. Nothing is drawn at 0. */
  readonly more: number;
  readonly onShowMore: () => void;
}

/** The button under a paged list, saying how many rows are still waiting. */
export function ShowMore({ more, onShowMore }: ShowMoreProps) {
  return more > 0 ? (
    <button
      className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
      type="button"
      onClick={onShowMore}
    >
      {t('node_notices.show')} {more} {t('completeness.more')}
    </button>
  ) : null;
}
