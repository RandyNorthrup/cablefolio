// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type CsvCell, csvFile } from './csv.ts';
import {
  detailLines,
  LABEL_KIND_LABELS,
  type LabelField,
  type LabelRow,
  type WireLabel,
  wireLabelFacts,
} from './labels.ts';
import type { NodeType } from './schemas/common.ts';

// Labeler software CSV exports for DYMO, Brady, Brother, and Epson. Each
// profile uses the UTF-8 BOM, RFC 4180 quoting, CRLF endings, and OWASP
// formula-injection guard from shared/csv.ts, emitting columns mapped straight
// to that vendor's desktop/mobile import wizard. Both node stickers and
// two-ended wire flags travel together when wire flags are enabled.

export const LABEL_EXPORT_VENDORS = ['dymo', 'brady', 'brother', 'epson'] as const;
export type LabelExportVendor = (typeof LABEL_EXPORT_VENDORS)[number];

export interface LabelExportProfile {
  readonly id: LabelExportVendor;
  readonly label: string;
  readonly hint: string;
  readonly headers: readonly string[];
}

export const LABEL_EXPORT_PROFILES: Readonly<Record<LabelExportVendor, LabelExportProfile>> = {
  dymo: {
    id: 'dymo',
    label: 'DYMO Connect / Rhino (CSV)',
    hint: 'Open in DYMO Connect via Import Data; map Label, Line1–Line3, and QRCode.',
    headers: [
      'Label',
      'Line1',
      'Line2',
      'Line3',
      'ID',
      'Type',
      'Path',
      'CableID',
      'FarEnd',
      'Serial',
      'IP',
      'QRCode',
    ],
  },
  brady: {
    id: 'brady',
    label: 'Brady Workstation (CSV)',
    hint: 'Import in Brady Workstation or Express Labels; map PrimaryText, SecondaryText, and BarcodeData.',
    headers: [
      'PrimaryText',
      'SecondaryText',
      'Line3',
      'Line4',
      'BarcodeData',
      'Identifier',
      'Kind',
      'Location',
      'CableID',
      'FarEnd',
      'Serial',
      'IPAddress',
      'Quantity',
    ],
  },
  brother: {
    id: 'brother',
    label: 'Brother P-touch Editor (CSV)',
    hint: 'Connect in P-touch Editor via File → Database → Connect; bind QR_URL to a QR object.',
    headers: [
      'Title',
      'Subtitle',
      'Detail1',
      'Detail2',
      'QR_URL',
      'Short_ID',
      'Cable_ID',
      'Far_End',
      'Serial',
      'IP',
      'Location',
      'Category',
    ],
  },
  epson: {
    id: 'epson',
    label: 'Epson LabelWorks (CSV)',
    hint: 'Import in Epson Label Editor; link Text1–Text4 and QRCode to your tape layout.',
    headers: [
      'Text1',
      'Text2',
      'Text3',
      'Text4',
      'QRCode',
      'ID',
      'CableID',
      'Destination',
      'Serial',
      'IP',
      'Location',
      'Type',
    ],
  },
};

const MAX_SLUG_LENGTH = 60;
const THIRD_DETAIL_INDEX = 2;

interface NormalizedRecord {
  readonly title: string;
  readonly line1: string;
  readonly line2: string;
  readonly line3: string;
  readonly identifier: string;
  readonly kindLabel: string;
  readonly type: string;
  readonly path: string;
  readonly cableId: string;
  readonly farEnd: string;
  readonly serial: string;
  readonly ipAddress: string;
  readonly qrUrl: string;
}

function normalizeLabelRow(
  row: LabelRow,
  chosenFields: readonly LabelField[],
  urlFor: (nodeType: NodeType, id: string) => string,
): NormalizedRecord {
  const details = detailLines(row, chosenFields);
  return {
    title: row.name,
    line1: details[0]?.text ?? '',
    line2: details[1]?.text ?? '',
    line3: details[THIRD_DETAIL_INDEX]?.text ?? '',
    identifier: row.identifier,
    kindLabel: LABEL_KIND_LABELS[row.kind],
    type: row.type,
    path: row.path,
    cableId: row.cableId,
    farEnd: row.farEnd,
    serial: row.serial,
    ipAddress: row.ipAddress,
    qrUrl: urlFor(row.nodeType, row.id),
  };
}

function normalizeWireFlag(
  flag: WireLabel,
  chosenFields: readonly LabelField[],
  urlFor: (nodeType: NodeType, id: string) => string,
): NormalizedRecord {
  const facts = wireLabelFacts(flag);
  const details = detailLines(facts, chosenFields);
  return {
    title: flag.cableId === '' ? flag.runLabel : flag.cableId,
    line1: details[0]?.text ?? '',
    line2: details[1]?.text ?? '',
    line3: details[THIRD_DETAIL_INDEX]?.text ?? '',
    identifier: '',
    kindLabel: 'Wire flag',
    type: facts.type,
    path: flag.path,
    cableId: flag.cableId,
    farEnd: flag.toText,
    serial: '',
    ipAddress: '',
    qrUrl: urlFor('drop', flag.dropId),
  };
}

function formatRecord(vendor: LabelExportVendor, rec: NormalizedRecord): readonly CsvCell[] {
  switch (vendor) {
    case 'dymo': {
      return [
        rec.title,
        rec.line1,
        rec.line2,
        rec.line3,
        rec.identifier,
        rec.type,
        rec.path,
        rec.cableId,
        rec.farEnd,
        rec.serial,
        rec.ipAddress,
        rec.qrUrl,
      ];
    }
    case 'brady': {
      return [
        rec.title,
        rec.line1,
        rec.line2,
        rec.line3,
        rec.qrUrl,
        rec.identifier,
        rec.kindLabel,
        rec.path,
        rec.cableId,
        rec.farEnd,
        rec.serial,
        rec.ipAddress,
        1,
      ];
    }
    case 'brother': {
      return [
        rec.title,
        rec.line1,
        rec.line2,
        rec.line3,
        rec.qrUrl,
        rec.identifier,
        rec.cableId,
        rec.farEnd,
        rec.serial,
        rec.ipAddress,
        rec.path,
        rec.kindLabel,
      ];
    }
    case 'epson': {
      return [
        rec.title,
        rec.line1,
        rec.line2,
        rec.line3,
        rec.qrUrl,
        rec.identifier,
        rec.cableId,
        rec.farEnd,
        rec.serial,
        rec.ipAddress,
        rec.path,
        rec.type,
      ];
    }
  }
}

export interface LabelExportInput {
  readonly vendor: LabelExportVendor;
  readonly rows: readonly LabelRow[];
  readonly wireRows: readonly WireLabel[];
  readonly fields: readonly LabelField[];
  readonly urlFor: (nodeType: NodeType, id: string) => string;
}

/** Build a UTF-8 BOM, formula-safe CSV tailored to the chosen label printer software. */
export function buildLabelExportCsv(input: LabelExportInput): string {
  const profile = LABEL_EXPORT_PROFILES[input.vendor];
  const normalized = [
    ...input.rows.map((row) => normalizeLabelRow(row, input.fields, input.urlFor)),
    ...input.wireRows.map((flag) => normalizeWireFlag(flag, input.fields, input.urlFor)),
  ];
  return csvFile(
    profile.headers,
    normalized.map((record) => formatRecord(input.vendor, record)),
  );
}

/** Safe download filename: `<slug>-<vendor>-labels.csv`. */
export function labelExportFileName(title: string, vendor: LabelExportVendor): string {
  const slug = title
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-|-$/gu, '')
    .slice(0, MAX_SLUG_LENGTH);
  return `${slug === '' ? 'labels' : slug}-${vendor}-labels.csv`;
}
