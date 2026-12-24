// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { SHARE_PATH_PREFIX } from './constants.ts';
import { type ReportSection, sectionsQuery } from './report-settings.ts';
import { columnsQuery } from './table-columns.ts';

// Report locations, shared by the SPA links and the Worker routes. The two
// /api forms require the session cookie, which the browser sends on
// navigation; the share form is the one anonymous address in the app and
// carries its own secret instead (worker/routes/shares.ts).

export type ReportScope = 'client' | 'property';

const SEGMENT: Readonly<Record<ReportScope, string>> = {
  client: 'clients',
  property: 'properties',
};

/** A download's chosen sections as its query string, or '' for the settings' defaults. */
function withSections(path: string, sections: readonly ReportSection[] | null): string {
  const query = sectionsQuery(sections);
  return query === '' ? path : `${path}?${query}`;
}

/** The viewable HTML report of a client or property, with only `sections` when some are chosen. */
export function reportHref(
  scope: ReportScope,
  id: string,
  sections: readonly ReportSection[] | null = null,
): string {
  return withSections(`/api/${SEGMENT[scope]}/${id}/report`, sections);
}

/** The same report rendered to PDF for download. */
export function reportPdfHref(
  scope: ReportScope,
  id: string,
  sections: readonly ReportSection[] | null = null,
): string {
  return withSections(`/api/${SEGMENT[scope]}/${id}/report.pdf`, sections);
}

/**
 * Where a share link's secret is redeemed: the client's read-only copy of
 * one property's report. Not under /api, because no session is involved.
 * There is no PDF form and no CSV form — only the page is shared.
 */
export function shareHref(secret: string): string {
  return `${SHARE_PATH_PREFIX}/${secret}`;
}

/**
 * The same link's read-only photo gallery: the property's current photos, laid
 * out as a gallery instead of scattered through the report. One secret, one
 * expiry, one revocation — it is the same link, shown another way, and it
 * carries nothing the shared report does not.
 */
export function shareGalleryHref(secret: string): string {
  return `${shareHref(secret)}/photos`;
}

/** The table downloads (worker/routes/csv.ts): equipment for either scope; the cable schedule, panels, and labels per property. */
export type CsvKind = 'equipment' | 'drops' | 'labels' | 'panels';

/** A table comes as CSV, or as an Excel workbook with the same rows. */
export type TableFormat = 'csv' | 'xlsx';
export const TABLE_FORMATS: readonly TableFormat[] = ['csv', 'xlsx'];

/**
 * Each table's columns, in the order the whole download has them; the column
 * picker offers these, and `?columns=` names them.
 */
export const TABLE_HEADERS: Readonly<Record<CsvKind, readonly string[]>> = {
  equipment: [
    'property',
    'type',
    'name',
    'make',
    'model',
    'serial',
    'ip',
    'mac',
    'other macs',
    'firmware',
    'room',
    'rack',
    'short ID',
  ],
  drops: [
    'label',
    'room',
    'from',
    'to',
    'port',
    'cable type',
    'termination',
    'length',
    'unit',
    'color',
    'status',
    'short ID',
  ],
  panels: ['panel', 'place', 'position', 'state', 'rear (run)', 'front (patch)', 'cable', 'tested'],
  labels: ['kind', 'name', 'type', 'path', 'url'],
};

/** A table download, with only `columns` in that order when some are chosen. */
export function tableHref(
  scope: ReportScope,
  id: string,
  kind: CsvKind,
  format: TableFormat,
  columns: readonly string[] | null = null,
): string {
  const query = columnsQuery(columns);
  return `/api/${SEGMENT[scope]}/${id}/${kind}.${format}${query === '' ? '' : `?${query}`}`;
}

export function csvHref(scope: ReportScope, id: string, kind: CsvKind): string {
  return tableHref(scope, id, kind, 'csv');
}

/** The report as a Word document: the same facts as the page, as text and tables. */
export function reportDocxHref(
  scope: ReportScope,
  id: string,
  sections: readonly ReportSection[] | null = null,
): string {
  return withSections(`/api/${SEGMENT[scope]}/${id}/report.docx`, sections);
}

/** One-click client-ready handover pack ZIP for a property. */
export function handoverPackHref(
  propertyId: string,
  sections: readonly ReportSection[] | null = null,
): string {
  return withSections(`/api/properties/${propertyId}/handover.zip`, sections);
}

/** File-name-safe version of a node name for a download, or `fallback` when nothing is left of it. */
export function safeFileName(name: string, fallback: string): string {
  const safe = name
    .replaceAll(/[^\w.-]+/gu, '-')
    .replaceAll(/^[-.]+|[-.]+$/gu, '')
    .slice(0, REPORT_FILE_NAME_MAX_LENGTH);
  return safe === '' ? fallback : safe;
}

/** File-name-safe version of a node name for the PDF download. */
export function reportFileName(name: string): string {
  return `${safeFileName(name, 'report')}-report.pdf`;
}

/**
 * The deployment's name (wrangler.jsonc `APP_NAME`) as the start of a file
 * name: lower case, dashes for the rest, so "Project Map" downloads as
 * `project-map-…`, as it always has, and every deployment's files say whose
 * they are.
 */
function appFileName(appName: string): string {
  return safeFileName(appName, 'app').toLowerCase();
}

/** The full-data export's download, dated the day it was made: `<app>-export-<YYYY-MM-DD>.json`. */
export function exportFileName(appName: string, day: string): string {
  return `${appFileName(appName)}-export-${day}.json`;
}

/** The preset library's download: `<app>-presets.json`. */
export function presetLibraryFileName(appName: string): string {
  return `${appFileName(appName)}-presets.json`;
}

const REPORT_FILE_NAME_MAX_LENGTH = 60;
