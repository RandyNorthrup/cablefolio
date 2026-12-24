// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// A small CSV writer for the download routes (worker/routes/csv.ts): RFC
// 4180 quoting (a cell with a comma, a quote, or a line break is wrapped in
// quotes with its quotes doubled), CRLF between records, and a guard against
// formula injection — a cell a spreadsheet would read as a formula
// (starting with =, +, -, @, a tab, or a carriage return) is prefixed with
// an apostrophe, the way OWASP recommends, so opening the file runs nothing.

export type CsvCell = string | number | null;

/** U+FEFF at the front of a CSV, so Excel reads the UTF-8 (a "›" in a path) as UTF-8. */
const BOM_CODE_POINT = 0xfe_ff;
const UTF8_BOM = String.fromCodePoint(BOM_CODE_POINT);

/** What Excel, Sheets, and LibreOffice treat as the start of a formula. */
const FORMULA_STARTS = new Set(['=', '+', '-', '@', '\t', '\r']);

const NEEDS_QUOTES = /[",\r\n]/u;

/** One cell as it appears in the file: numbers as written, null blank, text escaped. */
export function csvCell(value: CsvCell): string {
  if (value === null) {
    return '';
  }
  if (typeof value === 'number') {
    return String(value);
  }
  const first = value.charAt(0);
  const safe = FORMULA_STARTS.has(first) ? `'${value}` : value;
  return NEEDS_QUOTES.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** The whole file: the header, then one line per row, CRLF-terminated. */
export function csvDocument(
  header: readonly string[],
  rows: readonly (readonly CsvCell[])[],
): string {
  return [header, ...rows]
    .map((row) => row.map((cell) => csvCell(cell)).join(',') + '\r\n')
    .join('');
}

/** The whole file as a download: the byte-order mark, then the document. */
export function csvFile(header: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
  return `${UTF8_BOM}${csvDocument(header, rows)}`;
}
