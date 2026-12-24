// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { SEARCH_MAX_RESULTS, SEARCH_MIN_QUERY_LENGTH } from '../constants.ts';
import type { SearchEntry } from '../src/files.ts';

// The help search's ranking, pure so it is tested apart from the page
// (site/client/search.ts draws the results). An entry matches when every word
// of the query is somewhere in it; a word in the title counts most, then the
// description, then the text.

const WEIGHTS = { title: 5, description: 2, text: 1 } as const;

/** The query's words: lower-case, each at least SEARCH_MIN_QUERY_LENGTH long. */
export function queryWords(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= SEARCH_MIN_QUERY_LENGTH);
}

/** The entries every word matches, best first, at most SEARCH_MAX_RESULTS. */
export function searchEntries(entries: readonly SearchEntry[], query: string): SearchEntry[] {
  const words = queryWords(query);
  if (words.length === 0) {
    return [];
  }
  const scored = entries.flatMap((entry, order) => {
    const title = entry.title.toLowerCase();
    const description = entry.description.toLowerCase();
    const text = entry.text.toLowerCase();
    let score = 0;
    for (const word of words) {
      const points =
        (title.includes(word) ? WEIGHTS.title : 0) +
        (description.includes(word) ? WEIGHTS.description : 0) +
        (text.includes(word) ? WEIGHTS.text : 0);
      if (points === 0) {
        return [];
      }
      score += points;
    }
    return [{ entry, score, order }];
  });
  return scored
    .toSorted((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, SEARCH_MAX_RESULTS)
    .map((match) => match.entry);
}
