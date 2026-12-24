// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { foldHeader } from '../../shared/import-origin.ts';
import {
  PROPERTY_IMPORT_FIELDS,
  type PropertyImportKind,
  type PropertyImportRow,
} from '../../shared/schemas/import.ts';
import { lengthUnitFromHeader, type TesterDateOrder } from '../../shared/tester-results.ts';

// From a parsed table to the rows a property import sends. A mapping names the
// field each column feeds, or `ignore`; the preset reads the headers against
// each field's key and label, so a file whose headers are the words the app
// uses maps itself, and a tester's export maps itself by the headers its tool
// writes. Everything here is pure; the Worker reads the values.

export const IGNORE_COLUMN = 'ignore';

/** The field whose key, label, or one of whose aliases the header names, or `ignore`. */
export function presetPropertyMapping(
  kind: PropertyImportKind,
  headers: readonly string[],
): string[] {
  const fields = PROPERTY_IMPORT_FIELDS[kind];
  return headers.map((header) => {
    const folded = foldHeader(header);
    const match = fields.find((field) =>
      [field.key, field.label, ...field.aliases].some((name) => foldHeader(name) === folded),
    );
    return match === undefined ? IGNORE_COLUMN : match.key;
  });
}

/**
 * Every data row read through the mapping: one value per field from the
 * first non-empty cell among the columns mapped to it, and each of
 * `defaults` where the row has no value of its own. A row with no value at
 * all is left out, since a spreadsheet's trailing blank lines are not rooms.
 */
export function propertyImportRows(
  mapping: readonly string[],
  rows: readonly (readonly string[])[],
  defaults: Readonly<Record<string, string>> = {},
): PropertyImportRow[] {
  const mapped: PropertyImportRow[] = [];
  for (const cells of rows) {
    const row: Record<string, string> = {};
    for (const [column, key] of mapping.entries()) {
      const cell = (cells[column] ?? '').trim();
      if (key === IGNORE_COLUMN || cell === '' || row[key] !== undefined) {
        continue;
      }
      row[key] = cell;
    }
    if (Object.keys(row).length > 0) {
      mapped.push({ ...defaults, ...row });
    }
  }
  return mapped;
}

/**
 * What a tester file's header says that its cells do not: the unit of a length
 * column headed "Length (m)", for every row, unless a column is mapped to the
 * unit itself. Nothing for any other kind.
 */
export function headerDefaults(
  kind: PropertyImportKind,
  headers: readonly string[],
  mapping: readonly string[],
): Record<string, string> {
  if (kind !== 'readings' || mapping.includes('lengthUnit')) {
    return {};
  }
  const column = mapping.indexOf('lengthValue');
  const unit = column === -1 ? null : lengthUnitFromHeader(headers[column] ?? '');
  return unit === null ? {} : { lengthUnit: unit };
}

/** The cells of the columns mapped to a field, for reading the file's dates before the send. */
export function mappedCells(
  key: string,
  mapping: readonly string[],
  rows: readonly (readonly string[])[],
): string[] {
  const columns = mapping.flatMap((entry, column) => (entry === key ? [column] : []));
  return rows.flatMap((cells) => columns.map((column) => cells[column] ?? ''));
}

/** The required fields the mapping leaves unfed, by label, so the person is told before the send. */
export function missingRequired(kind: PropertyImportKind, mapping: readonly string[]): string[] {
  return PROPERTY_IMPORT_FIELDS[kind]
    .filter((field) => field.required && !mapping.includes(field.key))
    .map((field) => field.label);
}

/**
 * Whether a locale writes a numeric date day or month first: the order a
 * tester file's dates are offered in when none of them settles it, since the
 * PC that wrote the file most likely shares the reader's settings. The
 * person sees the choice and can change it.
 */
export function localeDateOrder(locale?: string): TesterDateOrder {
  const parts = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
  }).formatToParts(new Date(0));
  const day = parts.findIndex((part) => part.type === 'day');
  const month = parts.findIndex((part) => part.type === 'month');
  return day < month ? 'dmy' : 'mdy';
}
