// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  CONTENT_TYPES_NS,
  OFFICE_RELS,
  PACKAGE_RELS_NS,
  SPREADSHEET_NS,
  XML_HEAD,
} from './namespaces.ts';
import { escapeXml } from './xml.ts';
import { zipStored } from './zip.ts';

// An Excel workbook written as SpreadsheetML: one worksheet per table, the
// first row the header, every text cell an inline string and every number a
// number. Inline strings are text to Excel whatever they start with — a cell
// holding "=1+1" is the four characters, not a formula, which is the one thing
// the CSV writer has to defend against with an apostrophe — so what the map
// recorded is what the sheet shows. No shared-string table, no formatting
// beyond a bold header: the tables are for sorting and filtering, not for
// presentation.

/** A cell: text, a number, or nothing. */
export type SheetCell = string | number | null;

export interface Sheet {
  /** Up to 31 characters, as Excel allows; the writer trims and sanitizes. */
  readonly name: string;
  readonly header: readonly string[];
  readonly rows: readonly (readonly SheetCell[])[];
}

export const XLSX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const SHEET_NAME_MAX_LENGTH = 31;
/** Room left at the end of a sheet name for " 2", " 3" … when names collide. */
const SUFFIX_ROOM = 3;
const SHEET_NAME_FORBIDDEN = /[[\]:*?/\\]/gu;
const LETTERS = 26;
const CHAR_A = 'A'.codePointAt(0) ?? 0;
/** The header row's style index in styles.xml: bold. */
const HEADER_STYLE = 1;
const FIRST_SUFFIX = 2;

/** "A", "Z", "AA": the column letters for a 0-based index. */
export function columnName(index: number): string {
  let name = '';
  let remaining = index + 1;
  while (remaining > 0) {
    const digit = (remaining - 1) % LETTERS;
    name = String.fromCodePoint(CHAR_A + digit) + name;
    remaining = Math.floor((remaining - 1) / LETTERS);
  }
  return name;
}

/** A sheet name Excel accepts: trimmed to 31, the forbidden characters replaced, never blank. */
export function sheetName(name: string): string {
  const cleaned = name.replaceAll(SHEET_NAME_FORBIDDEN, ' ').trim().slice(0, SHEET_NAME_MAX_LENGTH);
  return cleaned === '' ? 'Sheet' : cleaned;
}

function cellXml(reference: string, cell: SheetCell, style: number | null): string {
  const styled = style === null ? '' : ` s="${String(style)}"`;
  if (cell === null || cell === '') {
    return style === null ? '' : `<c r="${reference}"${styled}/>`;
  }
  if (typeof cell === 'number' && Number.isFinite(cell)) {
    return `<c r="${reference}"${styled}><v>${String(cell)}</v></c>`;
  }
  return `<c r="${reference}" t="inlineStr"${styled}><is><t xml:space="preserve">${escapeXml(String(cell))}</t></is></c>`;
}

function rowXml(index: number, cells: readonly SheetCell[], style: number | null): string {
  const reference = String(index + 1);
  const body = cells
    .map((cell, column) => cellXml(`${columnName(column)}${reference}`, cell, style))
    .join('');
  return `<row r="${reference}">${body}</row>`;
}

function worksheetXml(sheet: Sheet): string {
  const rows = [
    rowXml(0, sheet.header, HEADER_STYLE),
    ...sheet.rows.map((row, index) => rowXml(index + 1, row, null)),
  ].join('');
  const last = `${columnName(Math.max(sheet.header.length, 1) - 1)}${String(sheet.rows.length + 1)}`;
  // A frozen header row and a filter across the table, since that is what the sheet is for.
  return `${XML_HEAD}<worksheet xmlns="${SPREADSHEET_NS}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetData>${rows}</sheetData><autoFilter ref="A1:${last}"/></worksheet>`;
}

const STYLES_XML = `${XML_HEAD}<styleSheet xmlns="${SPREADSHEET_NS}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`;

/** Sheet names made unique in order: "Equipment", "Equipment 2", … */
function uniqueNames(sheets: readonly Sheet[]): Sheet[] {
  const taken = new Set<string>();
  return sheets.map((sheet) => {
    const base = sheetName(sheet.name);
    let name = base;
    let suffix = FIRST_SUFFIX;
    while (taken.has(name.toLowerCase())) {
      name = `${base.slice(0, SHEET_NAME_MAX_LENGTH - SUFFIX_ROOM)} ${String(suffix)}`;
      suffix += 1;
    }
    taken.add(name.toLowerCase());
    return { ...sheet, name };
  });
}

/** The workbook as .xlsx bytes. */
export function xlsxWorkbook(sheets: readonly Sheet[]): Uint8Array<ArrayBuffer> {
  if (sheets.length === 0) {
    throw new Error('A workbook needs at least one sheet');
  }
  const named = uniqueNames(sheets);
  const encoder = new TextEncoder();
  const sheetPart = (index: number) => `xl/worksheets/sheet${String(index + 1)}.xml`;
  const overrides = named
    .map(
      (_sheet, index) =>
        `<Override PartName="/${sheetPart(index)}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('');
  const contentTypes = `${XML_HEAD}<Types xmlns="${CONTENT_TYPES_NS}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${overrides}</Types>`;
  const rootRels = `${XML_HEAD}<Relationships xmlns="${PACKAGE_RELS_NS}"><Relationship Id="rId1" Type="${OFFICE_RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const sheetsXml = named
    .map(
      (sheet, index) =>
        `<sheet name="${escapeXml(sheet.name)}" sheetId="${String(index + 1)}" r:id="rId${String(index + 1)}"/>`,
    )
    .join('');
  const workbook = `${XML_HEAD}<workbook xmlns="${SPREADSHEET_NS}" xmlns:r="${OFFICE_RELS}"><sheets>${sheetsXml}</sheets></workbook>`;
  const sheetRels = named
    .map(
      (_sheet, index) =>
        `<Relationship Id="rId${String(index + 1)}" Type="${OFFICE_RELS}/worksheet" Target="worksheets/sheet${String(index + 1)}.xml"/>`,
    )
    .join('');
  const workbookRels = `${XML_HEAD}<Relationships xmlns="${PACKAGE_RELS_NS}">${sheetRels}<Relationship Id="rId${String(named.length + 1)}" Type="${OFFICE_RELS}/styles" Target="styles.xml"/></Relationships>`;
  return zipStored([
    { name: '[Content_Types].xml', data: encoder.encode(contentTypes) },
    { name: '_rels/.rels', data: encoder.encode(rootRels) },
    { name: 'xl/workbook.xml', data: encoder.encode(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: encoder.encode(workbookRels) },
    { name: 'xl/styles.xml', data: encoder.encode(STYLES_XML) },
    ...named.map((sheet, index) => ({
      name: sheetPart(index),
      data: encoder.encode(worksheetXml(sheet)),
    })),
  ]);
}
