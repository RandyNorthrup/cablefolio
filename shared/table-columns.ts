// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Column pick and order on a table download. Every table route — the equipment
// list, the cable and patch schedules, the labels, the Resources exports —
// takes `?columns=a,b,c` naming header cells, and answers with those columns in
// that order and nothing else. The names are the header's own words, so a link
// a person saved keeps working as long as the column exists; one that does not
// is refused rather than dropped, so a spreadsheet never silently loses a
// column it was built around.

export const COLUMNS_PARAM = 'columns';
const SEPARATOR = ',';

/**
 * A comma-separated query value as a list: trimmed, blanks dropped, a repeat
 * kept once; null when the parameter is absent. The column pick and the
 * report's section pick both travel this way.
 */
export function parseList(raw?: string | null): string[] | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  const seen = new Set<string>();
  const chosen: string[] = [];
  for (const part of raw.split(SEPARATOR)) {
    const name = part.trim();
    if (name !== '' && !seen.has(name)) {
      seen.add(name);
      chosen.push(name);
    }
  }
  return chosen;
}

/** `name=a,b` for a link's query string, or '' when nothing is chosen. */
export function listQuery(name: string, chosen: readonly string[] | null): string {
  return chosen === null || chosen.length === 0
    ? ''
    : `${name}=${encodeURIComponent(chosen.join(SEPARATOR))}`;
}

/** The `columns` query value as a list, or null when absent (every column, as before). */
export function parseColumns(raw?: string | null): string[] | null {
  return parseList(raw);
}

/** `columns=a,b` for a link's query string, or '' for every column. */
export function columnsQuery(chosen: readonly string[] | null): string {
  return listQuery(COLUMNS_PARAM, chosen);
}

export class UnknownColumnError extends Error {
  readonly column: string;

  constructor(column: string) {
    super(`No such column: ${column}`);
    this.name = 'UnknownColumnError';
    this.column = column;
  }
}

export interface ColumnSelection<T> {
  readonly header: readonly string[];
  readonly rows: readonly (readonly T[])[];
}

/**
 * The table with only `chosen` columns, in that order; the whole table when
 * nothing is chosen. A name not in the header throws UnknownColumnError.
 */
export function selectColumns<T>(
  header: readonly string[],
  rows: readonly (readonly T[])[],
  chosen: readonly string[] | null,
): ColumnSelection<T> {
  if (chosen === null || chosen.length === 0) {
    return { header, rows };
  }
  const indexes = chosen.map((name) => {
    const index = header.indexOf(name);
    if (index === -1) {
      throw new UnknownColumnError(name);
    }
    return index;
  });
  return {
    header: indexes.map((index) => header[index] ?? ''),
    // Every row is built to the header's width, so a picked index always lands on a cell.
    rows: rows.map((row) => indexes.map((index) => row[index] as T)),
  };
}
