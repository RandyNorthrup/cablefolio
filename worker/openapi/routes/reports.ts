// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  IMPORT_MAX_ROWS,
  IMPORTS_PER_HOUR,
  PDF_RENDERS_PER_HOUR,
  PHOTO_CONTENT_TYPES,
} from '../../../shared/constants.ts';
import {
  REPORT_SECTIONS,
  reportSettingsInputSchema,
  reportSettingsSchema,
  SECTIONS_PARAM,
} from '../../../shared/report-settings.ts';
import { type CsvKind, TABLE_HEADERS, type TableFormat } from '../../../shared/report.ts';
import {
  importRequestSchema,
  importResultSchema,
  PROPERTY_IMPORT_KINDS,
  propertyImportRequestSchema,
  propertyImportResultSchema,
} from '../../../shared/schemas/import.ts';
import { PHOTO_FORM_FIELDS } from '../../../shared/schemas/photo.ts';
import {
  SNAPSHOT_SIGNOFF_FIELDS,
  snapshotEnvelopeSchema,
  snapshotInputSchema,
  snapshotListSchema,
  snapshotVerificationSchema,
} from '../../../shared/schemas/snapshot.ts';
import { COLUMNS_PARAM } from '../../../shared/table-columns.ts';
import { DOCX_CONTENT_TYPE } from '../../office/docx.ts';
import { XLSX_CONTENT_TYPE } from '../../office/xlsx.ts';
import { MEDIA_TYPE } from '../constants.ts';
import { tOpenApi } from '../i18n.ts';
import {
  created,
  file,
  fileField,
  formBody,
  html,
  json,
  jsonBody,
  noContent,
  type RouteDoc,
  type RouteDocs,
  textField,
  untyped,
} from '../route-doc.ts';

// worker/routes/reports.ts, worker/routes/report-settings.ts, worker/routes/csv.ts,
// worker/routes/export.ts, worker/routes/import.ts, and worker/routes/property-import.ts,
// all mounted at /api.

/** `?sections=a,b`, which every form of the report reads. */
const sectionsQuery = z.object({
  [SECTIONS_PARAM]: z.optional(
    z
      .string()
      .check(
        z.describe(
          `The sections to include, comma-separated (${REPORT_SECTIONS.join(', ')}); absent: the report settings’ defaults. A name that is not a section is refused.`,
        ),
      ),
  ),
});

/** Who gets which copy of a report. */
const REPORT_AUDIENCE =
  'A client’s portal account gets the client’s own copy, as a share link shows it.';

/** What only the page (and the PDF made from it) carries. */
const REPORT_QR = 'The team’s copy carries QR codes to the live records.';

/** `?columns=a,b` on a table download (worker/http/table-columns.ts). */
function columnsQuery(kind: CsvKind): z.ZodMiniObject {
  return z.object({
    [COLUMNS_PARAM]: z.optional(
      z
        .string()
        .check(
          z.describe(
            `Header cells to keep, comma-separated, in the order wanted (${TABLE_HEADERS[kind].join(', ')}); absent: every column. A name the table lacks is refused.`,
          ),
        ),
    ),
  });
}

/** One table download in one format: the same rows as CSV or as an Excel workbook. */
function tableDoc(kind: CsvKind, format: TableFormat, what: string, detail: string): RouteDoc {
  const csv = format === 'csv';
  return {
    tag: 'Reports and exports',
    summary: `Download ${what} as ${csv ? 'CSV' : 'an Excel workbook'}`,
    description: csv
      ? `${detail} UTF-8 with a byte-order mark; a cell that would start a formula is prefixed with an apostrophe.`
      : `${detail} Text stays text, numbers are numbers, and the header is bold, frozen, and filtered.`,
    query: columnsQuery(kind),
    reply: csv
      ? file(MEDIA_TYPE.csv, 'The table, as a download named for the node')
      : file(XLSX_CONTENT_TYPE, 'The workbook, as a download named for the node'),
  };
}

const EQUIPMENT =
  'Every device in tree order, rack parts and unplaced inventory too, with its property, room, and rack.';
const DROPS = 'The property’s cable schedule: a row per run, with its ends, cable, and status.';
const PANELS = 'The property’s patch-panel schedule: a row per landed position of every panel.';
const LABELS = 'The labels page’s rows, each with the node’s URL built from the request’s origin.';

export const reportDocs: RouteDocs = {
  'GET /api/:kind{clients|properties}/:id/report': {
    tag: 'Reports and exports',
    summary: tOpenApi('openapi.reports.get_a_client_or_property_report'),
    description: `A self-contained HTML page with its own Content-Security-Policy: inline styles and embedded images only, no scripts, no network. ${REPORT_AUDIENCE} ${REPORT_QR}`,
    query: sectionsQuery,
    reply: html('The report page'),
  },
  'GET /api/:kind{clients|properties}/:id/report.docx': {
    tag: 'Reports and exports',
    summary: tOpenApi('openapi.reports.download_a_client_or_property_report'),
    description: `The report’s facts as headings, tables, and lists, built in the Worker; what is only drawn on the page (maps, floor plans, the patch schedule) is named, and photos are counted. ${REPORT_AUDIENCE}`,
    query: sectionsQuery,
    reply: file(DOCX_CONTENT_TYPE, 'The Word document, as a download'),
  },
  'GET /api/:kind{clients|properties}/:id/report.pdf': {
    tag: 'Reports and exports',
    summary: tOpenApi('openapi.reports.download_a_client_or_property_report_2'),
    description: `The report page rendered by Browser Rendering. ${String(PDF_RENDERS_PER_HOUR)} PDF exports an hour per account; 429 when the renderer is busy, 503 where none exists — to a request that accepts \`text/html\` that refusal is a short page linking to the report. ${REPORT_AUDIENCE} ${REPORT_QR}`,
    query: sectionsQuery,
    reply: file(MEDIA_TYPE.pdf, 'The PDF, as a download'),
  },
  'GET /api/properties/:id/handover.zip': {
    tag: 'Reports and exports',
    summary: 'Download a client-ready property handover pack as a ZIP',
    description: `Streams a stored ZIP bundling the client-audience as-built report (HTML, Word, and PDF when Browser Rendering is available), equipment matrix, cable schedule with tests, detailed tester readings (including calibration dates), patch schedule, warranties and end-of-support dates, customer sign-offs (with drawn signature images), and non-invoice attachments (staff downloads only; portal accounts receive checklist sign-offs and no staff files). Never carries credentials, vault secrets, access codes, internal notes, or vendor invoices, and its reports never name a supplier, an order, or a cost. Counts as one of the ${String(PDF_RENDERS_PER_HOUR)} PDF exports an hour an account has, with 429 past them. Audited as export_downloaded.`,
    query: sectionsQuery,
    reply: file('application/zip', 'The property handover pack ZIP archive'),
  },
  'GET /api/report-settings': {
    tag: 'Reports and exports',
    summary: tOpenApi('openapi.reports.get_the_report_branding_and_section'),
    description: tOpenApi('openapi.reports.the_company_name_cover_and_footer'),
    reply: json('ReportSettings', reportSettingsSchema),
  },
  'PUT /api/report-settings': {
    tag: 'Reports and exports',
    summary: tOpenApi('openapi.reports.change_the_report_branding_and_section'),
    description: tOpenApi('openapi.reports.an_admin_or_owner_not_limited'),
    body: jsonBody(reportSettingsInputSchema),
    reply: json('ReportSettings', reportSettingsSchema),
  },
  'PUT /api/report-settings/logo': {
    tag: 'Reports and exports',
    summary: tOpenApi('openapi.reports.upload_the_report_logo'),
    description: tOpenApi('openapi.reports.an_admin_or_owner_not_limited_2'),
    body: formBody({
      [PHOTO_FORM_FIELDS.file]: fileField('The logo: a JPEG, PNG, or WebP, told by its bytes'),
    }),
    reply: json('ReportSettings', reportSettingsSchema),
  },
  'DELETE /api/report-settings/logo': {
    tag: 'Reports and exports',
    summary: tOpenApi('openapi.reports.remove_the_report_logo'),
    description: tOpenApi('openapi.reports.an_admin_or_owner_not_limited_3'),
    reply: json('ReportSettings', reportSettingsSchema),
  },
  'GET /api/report-settings/logo': {
    tag: 'Reports and exports',
    summary: tOpenApi('openapi.reports.download_the_report_logo'),
    description: tOpenApi('openapi.reports.404_when_no_logo_is_set'),
    reply: file([...PHOTO_CONTENT_TYPES], 'The logo’s bytes'),
  },
  'GET /api/:kind{clients|properties}/:id/equipment.csv': tableDoc(
    'equipment',
    'csv',
    'the equipment list',
    EQUIPMENT,
  ),
  'GET /api/:kind{clients|properties}/:id/equipment.xlsx': tableDoc(
    'equipment',
    'xlsx',
    'the equipment list',
    EQUIPMENT,
  ),
  'GET /api/properties/:id/drops.csv': tableDoc('drops', 'csv', 'the cable schedule', DROPS),
  'GET /api/properties/:id/drops.xlsx': tableDoc('drops', 'xlsx', 'the cable schedule', DROPS),
  'GET /api/properties/:id/panels.csv': tableDoc('panels', 'csv', 'the patch schedule', PANELS),
  'GET /api/properties/:id/panels.xlsx': tableDoc('panels', 'xlsx', 'the patch schedule', PANELS),
  'GET /api/properties/:id/labels.csv': tableDoc('labels', 'csv', 'the labels', LABELS),
  'GET /api/properties/:id/labels.xlsx': tableDoc('labels', 'xlsx', 'the labels', LABELS),
  'GET /api/export': {
    tag: 'Reports and exports',
    summary: tOpenApi('openapi.reports.download_the_whole_map_as_json'),
    description: tOpenApi('openapi.reports.admin_or_owner_only_an_account'),
    reply: untyped(
      'JSON object: { format, exportedAt, app, tables } — the export format version, when it was taken, the app’s name, and each table’s rows by table name',
    ),
  },
  'POST /api/rooms/:id/import': {
    tag: 'Reports and exports',
    summary: tOpenApi('openapi.reports.import_devices_into_a_room'),
    description: `A one-time seed from a file the caller has already parsed and mapped: \`source\` names the tool it came from, and each of the 1–${String(IMPORT_MAX_ROWS)} \`rows\` is a device’s fields. Each row is created like a device added by hand; one that is invalid, or whose MAC address or serial is already on a device in the property (or earlier in the file), is skipped with its reason. ${String(IMPORTS_PER_HOUR)} imports an hour per account.`,
    body: jsonBody(importRequestSchema),
    reply: json('ImportResult', importResultSchema),
  },
  'POST /api/properties/:id/import': {
    tag: 'Reports and exports',
    summary: tOpenApi('openapi.reports.import_rooms_racks_cable_runs_or'),
    description: `A one-time seed from a spreadsheet the caller has already parsed and mapped: \`kind\` is ${PROPERTY_IMPORT_KINDS.join(', ')}, and each of the 1–${String(IMPORT_MAX_ROWS)} \`rows\` maps field keys to cell text. A room, device, or rack is found by its name in the property (a name two share is refused); each row goes through the form’s own rules, and one that cannot be made is skipped with its reason. ${String(IMPORTS_PER_HOUR)} imports an hour per account, shared with device imports.`,
    body: jsonBody(propertyImportRequestSchema),
    reply: json('PropertyImportResult', propertyImportResultSchema),
  },
  'POST /api/properties/:id/import/preview': {
    tag: 'Reports and exports',
    summary: tOpenApi('openapi.reports.check_a_property_import_without_writing'),
    description: tOpenApi('openapi.reports.takes_the_same_body_as_post'),
    body: jsonBody(propertyImportRequestSchema),
    reply: json('PropertyImportResult', propertyImportResultSchema),
  },
  'GET /api/properties/:id/snapshots': {
    tag: 'Reports and exports',
    summary: 'List point-in-time audit snapshots for a property',
    description:
      'Returns the property’s sealed point-in-time snapshots newest first, including manifest counts, SHA-256 digests, and client sign-off status. Readable by staff and client portal accounts.',
    reply: json('SnapshotList', snapshotListSchema),
  },
  'POST /api/properties/:id/snapshots': {
    tag: 'Reports and exports',
    summary: 'Freeze a new point-in-time audit snapshot',
    description:
      'Admin or owner only (Business plan). Packs the client-safe as-built report (HTML, DOCX, and PDF when the renderer is available), equipment matrix, cable schedule, checklist status, prior sign-offs, Contents.csv, and manifest.json into an immutable R2 ZIP archive sealed with SHA-256. Never includes device credentials, vault secrets, access codes, internal notes, or invoices.',
    body: jsonBody(snapshotInputSchema),
    reply: created('SnapshotEnvelope', snapshotEnvelopeSchema),
  },
  'GET /api/snapshots/:id': {
    tag: 'Reports and exports',
    summary: 'Read one point-in-time audit snapshot',
    description: 'Returns metadata, per-file SHA-256 manifest, and client sign-off status.',
    reply: json('SnapshotEnvelope', snapshotEnvelopeSchema),
  },
  'GET /api/snapshots/:id/download.zip': {
    tag: 'Reports and exports',
    summary: 'Download a sealed snapshot ZIP archive',
    description:
      'Streams the exact immutable ZIP bytes stored at capture time with `X-Content-SHA256` and `ETag` equal to the sealed SHA-256 digest. Recorded in the security audit log as `export_downloaded`.',
    reply: file(MEDIA_TYPE.zip, 'The sealed snapshot ZIP archive'),
  },
  'GET /api/snapshots/:id/attestation': {
    tag: 'Reports and exports',
    summary: 'Open the printable HTML attestation certificate',
    description:
      'Standalone, script-free HTML document served under `REPORT_CSP` listing archive SHA-256, per-file manifest digests, documented counts, exclusions, and client sign-off binding.',
    reply: html('The attestation certificate page'),
  },
  'GET /api/snapshots/:id/verify': {
    tag: 'Reports and exports',
    summary: 'Verify a sealed snapshot archive against its SHA-256 digest',
    description:
      'Re-hashes the live R2 object bytes and confirms exact byte length, archive SHA-256 match, and signed SHA-256 binding when signed off.',
    reply: json('SnapshotVerification', snapshotVerificationSchema),
  },
  'GET /api/snapshots/:id/signature': {
    tag: 'Reports and exports',
    summary: 'Download the drawn client signature image for a signed snapshot',
    description: '404 when the snapshot is unsigned or was signed with a typed signature.',
    reply: file([...PHOTO_CONTENT_TYPES], 'The drawn signature image'),
  },
  'POST /api/snapshots/:id/signoff': {
    tag: 'Reports and exports',
    summary: 'Record client sign-off on a sealed snapshot',
    description:
      'Callable by staff or the client’s portal account. Atomically binds `signedSha256` to `archiveSha256` and locks the snapshot against deletion. Returns 409 if already signed off.',
    body: formBody({
      [SNAPSHOT_SIGNOFF_FIELDS.signerName]: textField('Signer full name', true),
      [SNAPSHOT_SIGNOFF_FIELDS.signerRole]: textField('Signer title or role'),
      [SNAPSHOT_SIGNOFF_FIELDS.signerEmail]: textField('Signer email address'),
      [SNAPSHOT_SIGNOFF_FIELDS.method]: textField('Signature method: typed or drawn', true),
      [SNAPSHOT_SIGNOFF_FIELDS.attestation]: textField('Exact attestation text signed', true),
      [SNAPSHOT_SIGNOFF_FIELDS.file]: fileField(
        'Drawn signature image (required when method is drawn)',
        false,
      ),
    }),
    reply: json('SnapshotEnvelope', snapshotEnvelopeSchema),
  },
  'DELETE /api/snapshots/:id': {
    tag: 'Reports and exports',
    summary: 'Delete an unsigned point-in-time snapshot',
    description:
      'Admin or owner only. Removes the metadata row and R2 ZIP archive. Signed snapshots are permanently locked and return 409 Conflict.',
    reply: noContent('Unsigned snapshot removed'),
  },
};
