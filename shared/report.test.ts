// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  csvHref,
  exportFileName,
  presetLibraryFileName,
  reportFileName,
  reportHref,
  reportPdfHref,
  safeFileName,
} from './report.ts';

describe('report locations', () => {
  it('point at the client or property report and its PDF', () => {
    expect(reportHref('client', 'abc')).toBe('/api/clients/abc/report');
    expect(reportPdfHref('client', 'abc')).toBe('/api/clients/abc/report.pdf');
    expect(reportHref('property', 'p1')).toBe('/api/properties/p1/report');
    expect(reportPdfHref('property', 'p1')).toBe('/api/properties/p1/report.pdf');
  });

  it('point at the CSV downloads of either scope', () => {
    expect(csvHref('client', 'abc', 'equipment')).toBe('/api/clients/abc/equipment.csv');
    expect(csvHref('property', 'p1', 'drops')).toBe('/api/properties/p1/drops.csv');
    expect(csvHref('property', 'p1', 'labels')).toBe('/api/properties/p1/labels.csv');
  });
});

describe('safeFileName', () => {
  it('keeps what is safe and falls back when nothing is', () => {
    expect(safeFileName('Acme Dental — Clinic', 'x')).toBe('Acme-Dental-Clinic');
    expect(safeFileName('???', 'labels')).toBe('labels');
  });
});

describe('download names after the deployment', () => {
  it('start with the name as it has always been written for Project Map', () => {
    expect(exportFileName('Project Map', '2026-11-13')).toBe('project-map-export-2026-11-13.json');
    expect(presetLibraryFileName('Project Map')).toBe('project-map-presets.json');
  });

  it("follow another deployment's name, and fall back when nothing in it is safe", () => {
    expect(exportFileName('Northwind', '2026-11-13')).toBe('northwind-export-2026-11-13.json');
    expect(presetLibraryFileName('Acme Docs & Co')).toBe('acme-docs-co-presets.json');
    expect(presetLibraryFileName('???')).toBe('app-presets.json');
  });
});

describe('reportFileName', () => {
  it('keeps word characters, collapses the rest to dashes, and trims the ends', () => {
    expect(reportFileName('Acme Dental — Clinic')).toBe('Acme-Dental-Clinic-report.pdf');
    expect(reportFileName('  /../etc/passwd  ')).toBe('etc-passwd-report.pdf');
    expect(reportFileName('v1.2')).toBe('v1.2-report.pdf');
  });

  it('falls back to "report" when nothing safe remains and caps the length', () => {
    expect(reportFileName('???')).toBe('report-report.pdf');
    expect(reportFileName('')).toBe('report-report.pdf');
    const long = reportFileName('x'.repeat(200));
    expect(long).toBe(`${'x'.repeat(60)}-report.pdf`);
  });
});
