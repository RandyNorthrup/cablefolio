// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { foldHeader } from '../../shared/import-origin.ts';

// A CSV reader for the exports technicians bring: RFC 4180 (quoted fields,
// doubled quotes inside them, CRLF row ends) plus the tolerances real files
// need — LF or lone CR row ends, a UTF-8 byte-order mark, a semicolon or
// tab delimiter, blank lines, and ragged rows, which are kept as they are
// so the mapping step can treat a missing cell as empty.

/** U+FEFF, which Excel and Windows tools put at the front of a UTF-8 file. */
const BOM_CODE_POINT = 0xfe_ff;
const BOM = String.fromCodePoint(BOM_CODE_POINT);
const QUOTE = '"';
const DELIMITERS = [',', ';', '\t'] as const;
export type Delimiter = (typeof DELIMITERS)[number];

/** The delimiter that splits the first line into the most fields, outside quotes; comma when tied. */
export function detectDelimiter(text: string): Delimiter {
  const firstLine = text.split(/\r\n|\r|\n/u, 1)[0] ?? '';
  let best: Delimiter = ',';
  let bestCount = 0;
  for (const delimiter of DELIMITERS) {
    let count = 0;
    let quoted = false;
    for (const character of firstLine) {
      if (character === QUOTE) {
        quoted = !quoted;
      } else if (character === delimiter && !quoted) {
        count += 1;
      }
    }
    if (count > bestCount) {
      best = delimiter;
      bestCount = count;
    }
  }
  return best;
}

/**
 * Every row of the text as its cells. A quoted cell may hold the
 * delimiter, quotes written twice, and line breaks; a quote inside an
 * unquoted cell is kept as it is. Rows that are entirely empty are dropped.
 */
export function parseCsv(text: string, delimiter: Delimiter = detectDelimiter(text)): string[][] {
  const source = text.startsWith(BOM) ? text.slice(BOM.length) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let index = 0;
  const endRow = () => {
    row.push(cell);
    if (row.some((value) => value !== '')) {
      rows.push(row);
    }
    row = [];
    cell = '';
  };
  while (index < source.length) {
    const character = source[index] ?? '';
    if (quoted) {
      if (character === QUOTE) {
        if (source[index + 1] === QUOTE) {
          cell += QUOTE;
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += character;
      }
    } else if (character === QUOTE && cell === '') {
      quoted = true;
    } else if (character === delimiter) {
      row.push(cell);
      cell = '';
    } else if (character === '\r' || character === '\n') {
      endRow();
      if (character === '\r' && source[index + 1] === '\n') {
        index += 1;
      }
    } else {
      cell += character;
    }
    index += 1;
  }
  if (cell !== '' || row.length > 0) {
    endRow();
  }
  return rows;
}

export interface RawTable {
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

/** The first row as the headers (trimmed) and the rest as the rows. */
export function csvTable(text: string): RawTable {
  const [first, ...rows] = parseCsv(text);
  if (first === undefined) {
    throw new Error('The file has no rows');
  }
  return { headers: first.map((header) => header.trim()), rows };
}

/** The text of a file and how it was written: what `decodeText` read it as. */
export interface DecodedText {
  readonly text: string;
  /** 'utf8', 'utf-16le', 'utf-16be', or 'windows-1252' when the bytes were not UTF-8. */
  readonly encoding: string;
}

/** The byte-order mark as UTF-8 writes it. */
const UTF8_BOM = new TextEncoder().encode(BOM);
const MARK_BYTES = 2;

/** The UTF-16 byte order a file's first two bytes mark, or null when they mark none. */
function utf16Order(bytes: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  if (bytes.length < MARK_BYTES) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, MARK_BYTES);
  if (view.getUint16(0, true) === BOM_CODE_POINT) {
    return 'utf-16le';
  }
  return view.getUint16(0, false) === BOM_CODE_POINT ? 'utf-16be' : null;
}

/**
 * The text of an export whatever it was saved as: UTF-8 with or without its
 * byte-order mark, UTF-16 as Excel's "Unicode text" saves it (by its mark),
 * and, when the bytes are not UTF-8 at all, Windows-1252 — what an older
 * Windows tool writes — rather than replacement characters.
 */
export function decodeText(bytes: Uint8Array): DecodedText {
  const order = utf16Order(bytes);
  if (order !== null) {
    return { text: new TextDecoder(order).decode(bytes.subarray(MARK_BYTES)), encoding: order };
  }
  const marked = UTF8_BOM.every((byte, index) => bytes[index] === byte);
  const body = marked ? bytes.subarray(UTF8_BOM.length) : bytes;
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body);
    return { text, encoding: 'utf8' };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(body), encoding: 'windows-1252' };
  }
}

/**
 * A table's rows as records keyed by folded header (`foldHeader`, words in
 * brackets dropped), so a renamed, reordered, or re-cased column still reads.
 */
export function keyedRows(table: RawTable): Map<string, string>[] {
  const keys = table.headers.map((header) => foldHeader(header.replaceAll(/\([^)]*\)/gu, '')));
  return table.rows.map((cells) => {
    const record = new Map<string, string>();
    for (const [index, key] of keys.entries()) {
      if (!record.has(key) || record.get(key) === '') {
        record.set(key, cells[index] ?? '');
      }
    }
    return record;
  });
}

/** The first non-empty cell among the folded names. */
export function cellOf(record: ReadonlyMap<string, string>, ...names: readonly string[]): string {
  for (const name of names) {
    const value = record.get(name);
    if (value !== undefined && value.trim() !== '') {
      return value;
    }
  }
  return '';
}
