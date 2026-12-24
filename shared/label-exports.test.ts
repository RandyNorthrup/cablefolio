// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  buildLabelExportCsv,
  LABEL_EXPORT_PROFILES,
  LABEL_EXPORT_VENDORS,
  labelExportFileName,
} from './label-exports.ts';
import type { LabelRow, WireLabel } from './labels.ts';

const sampleRow: LabelRow = {
  kind: 'device',
  nodeType: 'item',
  id: '00000000-0000-4000-8000-000000000100',
  name: '=Core, "MDF"',
  type: 'Switch',
  path: 'Clinic › Server room › Rack 1',
  rackId: '00000000-0000-4000-8000-000000000030',
  identifier: 'SW-01',
  serial: 'SN12345',
  ipAddress: '10.0.0.1',
  cableId: '',
  farEnd: '',
};

const sampleWire: WireLabel = {
  id: 'drop-1:near',
  dropId: '00000000-0000-4000-8000-000000000200',
  cableId: 'C-01',
  runLabel: 'Reception AP',
  end: 'near',
  toText: '→ Reception',
  path: 'Clinic › Server room',
};

const urlFor = (nodeType: string, id: string) => `https://app.example/${nodeType}s/${id}`;

describe('vendor label CSV exports', () => {
  it.each(LABEL_EXPORT_VENDORS)(
    'emits UTF-8 BOM, CRLF, vendor headers, QR URL, wire flag row, and formula-safe cells for %s',
    (vendor) => {
      const csv = buildLabelExportCsv({
        vendor,
        rows: [sampleRow],
        wireRows: [sampleWire],
        fields: ['type', 'serial', 'ipAddress', 'farEnd'],
        urlFor,
      });
      expect(csv.startsWith('\uFEFF')).toBe(true);
      const lines = csv.slice(1).split('\r\n');
      expect(lines.at(-1)).toBe('');
      expect(lines[0]).toBe(LABEL_EXPORT_PROFILES[vendor].headers.join(','));
      // Formula-leading name is neutralized with leading apostrophe and RFC 4180 quotes.
      expect(lines[1]).toContain('"\'=Core, ""MDF"""');
      expect(lines[1]).toContain('S/N SN12345');
      expect(lines[1]).toContain('IP 10.0.0.1');
      expect(lines[1]).toContain('https://app.example/items/00000000-0000-4000-8000-000000000100');
      // Wire flag emits its cable ID, end label, and drop URL.
      expect(lines[2]).toContain('C-01');
      expect(lines[2]).toContain('→ Reception');
      expect(lines[2]).toContain('https://app.example/drops/00000000-0000-4000-8000-000000000200');
    },
  );

  it('includes Quantity = 1 on Brady exports and distinct vendor column names', () => {
    const brady = buildLabelExportCsv({
      vendor: 'brady',
      rows: [sampleRow],
      wireRows: [],
      fields: ['type'],
      urlFor,
    });
    const bradyRow = brady.slice(1).split('\r\n', 2)[1] ?? '';
    expect(bradyRow.endsWith(',1')).toBe(true);
    expect(LABEL_EXPORT_PROFILES.dymo.headers[0]).toBe('Label');
    expect(LABEL_EXPORT_PROFILES.brother.headers[0]).toBe('Title');
    expect(LABEL_EXPORT_PROFILES.epson.headers[0]).toBe('Text1');
  });

  it('slugifies download filenames safely for every vendor', () => {
    expect(labelExportFileName('Fifth Avenue Clinic / MDF', 'dymo')).toBe(
      'fifth-avenue-clinic-mdf-dymo-labels.csv',
    );
    expect(labelExportFileName('***', 'epson')).toBe('labels-epson-labels.csv');
  });
});
