// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  IMPORT_COLUMN_NAME_MAX_LENGTH,
  IMPORT_COLUMNS_MAX,
  IMPORT_FILE_NAME_MAX_LENGTH,
  IMPORT_MAX_ROWS,
  WLAN_SSID_MAX_LENGTH,
} from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import { competitorOfSource } from '../import-origin.ts';
import { testerDateOrderSchema } from '../tester-results.ts';
import { dateSchema, idSchema } from './common.ts';
import { extraMacsSchema, itemInputSchema } from './item.ts';

// Importing devices into a room from a file (POST /api/rooms/:id/import).
// The browser parses the file and maps its columns (src/import); the Worker
// receives finished rows and creates each through the same path as a device
// added by hand. A row's fields are the item input's own, so every limit is
// the one the form has.

/** Where the file came from; the preset the mapping starts from, and the words in the history. */
export const IMPORT_SOURCES = [
  'generic',
  'fing',
  'meraki',
  'unifi',
  'wifi-explorer',
  'itglue',
  'hudu',
] as const;
export type ImportSourceId = (typeof IMPORT_SOURCES)[number];
export const importSourceSchema = z.enum(IMPORT_SOURCES);

/**
 * The sources that are another documentation product's export: importing from
 * them is the `competitor_imports` feature, on every paid plan and not the Free
 * plan, which keeps the spreadsheet and the network tools' own exports. The
 * import page draws them locked; the Worker refuses an import by what it
 * carries as well as by the source it names (shared/import-origin.ts,
 * worker/routes/import.ts).
 */
export const COMPETITOR_IMPORT_SOURCES: ReadonlySet<ImportSourceId> = new Set(
  IMPORT_SOURCES.filter((source) => competitorOfSource(source) !== null),
);

/** "12 devices from a Fing export": the phrase the room's history uses. */
export const IMPORT_SOURCE_LABELS: Readonly<Record<ImportSourceId, string>> = commonRecord({
  generic: 'label.import_source.generic',
  fing: 'label.import_source.fing',
  meraki: 'label.import_source.meraki',
  unifi: 'label.import_source.unifi',
  'wifi-explorer': 'label.import_source.wifi_explorer',
  itglue: 'label.import_source.itglue',
  hudu: 'label.import_source.hudu',
});

/** The file a batch was read from: the most migration 0120 keeps of its name. */
export const importFileNameSchema = z.string().check(z.maxLength(IMPORT_FILE_NAME_MAX_LENGTH));

/**
 * The file's own columns as the browser read them (its header row, or the
 * keys of its records), sent beside the rows so the Worker can tell an IT
 * Glue or Hudu export by its columns whatever importer read it
 * (shared/import-origin.ts). Absent for pasted text the browser read no
 * columns from.
 */
const importColumnsSchema = z
  .array(z.string().check(z.maxLength(IMPORT_COLUMN_NAME_MAX_LENGTH)))
  .check(z.maxLength(IMPORT_COLUMNS_MAX));

/**
 * Where an import's rows came from, as every import request carries it: the
 * file's name ('' for pasted text), the day the export describes, which the
 * person may correct before sending, and the file's own columns.
 */
const importProvenanceShape = {
  fileName: z._default(importFileNameSchema, ''),
  asOf: z.optional(dateSchema),
  columns: z._default(importColumnsSchema, []),
};

/**
 * What every import reply adds since V1: the batch the rows landed in, for
 * the review, and how many rows differ from a record already in the map and
 * wait there as a proposed change (none is ever written over).
 */
const importQueueShape = {
  batchId: z._default(z.nullable(idSchema), null),
  proposed: z._default(z.int(), 0),
};

const fields = itemInputSchema.shape;

/**
 * One device to add: the plain item fields, with the details and extras
 * optional. The SSID a wireless scan reports rides beside the details rather
 * than in them: a WLAN is a record of the client, so the Worker turns the name
 * into that client's WLAN — reusing the row when the table already holds it —
 * and puts its id on the device.
 */
export const importRowSchema = z.object({
  type: fields.type,
  name: fields.name,
  make: fields.make,
  model: fields.model,
  serial: fields.serial,
  ipAddress: fields.ipAddress,
  macAddress: fields.macAddress,
  // A device's other MACs, each checked against the property like the main one.
  // A file mapped in the browser carries none.
  extraMacs: z.optional(extraMacsSchema),
  firmware: fields.firmware,
  ssid: z._default(z.string().check(z.trim(), z.maxLength(WLAN_SSID_MAX_LENGTH)), ''),
  details: z._default(fields.details, {}),
  extras: z._default(fields.extras, []),
});
export type ImportRow = z.infer<typeof importRowSchema>;

/**
 * The request. Rows are left unshaped here on purpose: the Worker judges
 * each one on its own, so a bad row is skipped with its reason rather than
 * refusing the whole file.
 */
export const importRequestSchema = z.object({
  source: importSourceSchema,
  rows: z
    .array(z.unknown())
    .check(
      z.minLength(1, 'Nothing to import'),
      z.maxLength(IMPORT_MAX_ROWS, `At most ${String(IMPORT_MAX_ROWS)} rows in one import`),
    ),
  // Where the rows came from: the file's name and the day the export describes,
  // kept on the batch the import lands in. Absent, the batch names no file and
  // is as of the day it arrives.
  ...importProvenanceShape,
  /**
   * When true, installed devices at the property that carry a MAC or serial and
   * do not appear in `rows` are queued as pending changes proposing status =
   * 'retired' for per-row review.
   */
  reconcile: z.optional(z.boolean()),
});
export type ImportRequest = z.infer<typeof importRequestSchema>;

export const importSkipSchema = z.object({
  /** The row's position in the request, from 0. */
  index: z.int(),
  reason: z.string(),
  /** A tester result already recorded, or twice in the file; absent for every other skip. */
  duplicate: z.optional(z.literal(true)),
});
export type ImportSkip = z.infer<typeof importSkipSchema>;

export const importResultSchema = z.object({
  created: z.int(),
  skipped: z.array(importSkipSchema),
  items: z.array(z.object({ id: idSchema, name: z.string() })),
  ...importQueueShape,
  /** Installed property devices with a MAC or serial missing from a reconciled export. */
  missing: z.optional(z.int()),
});
export type ImportResult = z.infer<typeof importResultSchema>;

// --- A property's rooms, racks, cable runs, and links from a spreadsheet ---
//
// POST /api/properties/:id/import. The browser maps the file's columns onto
// the kind's fields and sends each row as the mapped field keys to the cell
// text; the Worker reads every value the way the matching form would (a
// name resolved to the room, device, or rack of that name in the property;
// a cable type by its label or key; a number as a number) and creates each
// row through the same repository call the form uses, skipping a row it
// cannot with the reason.
//
// Tester results are the one kind that adds to what is there rather than making
// new nodes: each row is one reading on the run whose cable ID it names. They
// can be previewed first (POST …/import/preview): the same reading of every
// row, nothing written.

export const PROPERTY_IMPORT_KINDS = ['rooms', 'racks', 'drops', 'links', 'readings'] as const;
export type PropertyImportKind = (typeof PROPERTY_IMPORT_KINDS)[number];
export const propertyImportKindSchema = z.enum(PROPERTY_IMPORT_KINDS);
export const PROPERTY_IMPORT_KIND_LABELS: Readonly<Record<PropertyImportKind, string>> =
  commonRecord({
    rooms: 'label.property_import_kind.rooms',
    racks: 'label.property_import_kind.racks',
    drops: 'label.property_import_kind.drops',
    links: 'label.property_import_kind.links',
    readings: 'label.property_import_kind.readings',
  });

/** One column a kind takes: its key on the wire, the words the mapping shows, and whether a row needs it. */
export interface PropertyImportField {
  readonly key: string;
  readonly label: string;
  readonly required: boolean;
  /** How the value is read; '' when the label says it all. */
  readonly hint: string;
  /**
   * Other headers that mean this field, as a tool's export writes them
   * ("Main S/N", "Date / Time"); the mapping compares them the way it
   * compares the key and the label, so such a file maps itself.
   */
  readonly aliases: readonly string[];
}

const field = (
  key: string,
  label: string,
  required = false,
  hint = '',
  aliases: readonly string[] = [],
): PropertyImportField => ({
  key,
  label,
  required,
  hint,
  aliases,
});

/** The columns each kind takes, in the order the mapping lists them. */
export const PROPERTY_IMPORT_FIELDS: Readonly<
  Record<PropertyImportKind, readonly PropertyImportField[]>
> = {
  rooms: [
    field('name', 'Room name', true),
    field('identifier', 'Short ID', false, 'Left blank, the naming scheme gives one'),
    field('floor', 'Floor'),
    field('spaceType', 'Space', false, 'interior (the default) or external'),
    field('parent', 'Inside room', false, 'The name of the room this one is inside, if any'),
  ],
  racks: [
    field('name', 'Rack name', true),
    field('room', 'Room', true, 'The name of a room of the property'),
    field('identifier', 'Short ID'),
    field('units', 'Height (U)', false, 'A whole number of rack units'),
    field('depth', 'Depth'),
    field('mountType', 'Mount', false, 'Wall, Floor-standing, or Ceiling'),
    field('kind', 'Form factor', false, 'Wall-mount, Open frame, Two-post, or Cabinet'),
    field('role', 'Role', false, 'MDF, IDF, AV…'),
  ],
  drops: [
    field('label', 'Label', true),
    field('room', 'Room', true, 'The room the run is filed under'),
    field('cableId', 'Cable ID', false, 'Left blank, the property’s sequence gives one'),
    field('identifier', 'Short ID'),
    field('cableType', 'Cable type', false, 'Cat6, Cat6a, OS2… (Cat6 when blank)'),
    field(
      'terminationType',
      'Termination',
      false,
      'Keystone, RJ45, Patch panel port… (Keystone when blank)',
    ),
    field('lengthValue', 'Length', false, 'A number'),
    field('lengthUnit', 'Length unit', false, 'ft or m (ft when blank)'),
    field('fromLocationText', 'From (place)', false, 'Where the run starts, in words'),
    field('from', 'From (device or rack)', false, 'The name of a device or rack it starts at'),
    field('fromPort', 'From port'),
    field('to', 'To (device, rack, or room)', false, 'The name of what it reaches'),
    field('toPort', 'To port'),
    field('color', 'Color'),
    field('status', 'Status', false, 'active (the default) or spare'),
  ],
  links: [
    field('a', 'Device A', true, 'The name of a device of the property'),
    field('aPort', 'Port A'),
    field('b', 'Device B', true),
    field('bPort', 'Port B'),
    field('medium', 'Medium', false, 'cable (the default), fiber, mesh, or vpn'),
    field(
      'termination',
      'Termination',
      false,
      'RJ45 or Keystone for a cable (RJ45 when blank), LC or SC for fiber (LC when blank)',
    ),
    field('fiberMode', 'Fiber mode', false, 'Single-mode or Multi-mode, for fiber only'),
    field(
      'drop',
      'Cable run',
      false,
      'The label or cable ID of the run that carries a link between two rooms',
    ),
    field('cableType', 'Cable type'),
    field('label', 'Label'),
    field('lengthValue', 'Length'),
    field('lengthUnit', 'Length unit'),
    field('color', 'Color'),
  ],
  // The headers Fluke LinkWare PC (its "Options > CSV" fields and the
  // Autotest summary), LinkWare Live, and NetAlly Link-Live export, so their
  // files map themselves; anything else is mapped by hand. The figures a
  // reading has no field for (the return loss, the test limit, the operator)
  // are kept in its notes, so nothing the tester said is lost.
  readings: [
    field('cableId', 'Cable ID', true, 'Matched to the run with that cable ID in this property', [
      'Cable ID',
      'Cable Name',
      'Cable Label',
      'Link ID',
      'ID',
    ]),
    field('testedAt', 'Date and time', false, 'When the test was taken; a time may be in it', [
      'Date / Time',
      'Date/Time',
      'Date Time',
      'Test Date',
      'Test Date Time',
      'Date Tested',
      'Timestamp',
      'Date',
    ]),
    field('time', 'Time', false, 'For a file that keeps the time in its own column', [
      'Time',
      'Test Time',
    ]),
    field('result', 'Result', true, 'PASS, FAIL, PASS* (marginal), FAIL*, or Warning', [
      'Result',
      'Summary',
      'Summary Result',
      'Overall Result',
      'Test Result',
      'Status',
      'Pass/Fail',
      'Verdict',
    ]),
    field('wiremap', 'Wire map', false, 'PASS or FAIL', ['Wire Map', 'Wiremap', 'Wire Map Result']),
    field('lengthValue', 'Length', false, 'A number, with ft or m after it or in the header', [
      'Length',
      'Length (ft)',
      'Length (m)',
      'Measured Length',
    ]),
    field(
      'lengthUnit',
      'Length unit',
      false,
      'ft or m, when neither the length nor its header says',
      ['Length Unit', 'Length Units', 'Units'],
    ),
    field('nextDb', 'NEXT margin (dB)', false, 'The worst-pair NEXT margin, or the headroom', [
      'NEXT Margin',
      'NEXT Margin (dB)',
      'Worst NEXT Margin',
      'NEXT Headroom',
      'Headroom',
    ]),
    field('attenuationDb', 'Insertion loss (dB)', false, '', [
      'Insertion Loss',
      'Insertion Loss (dB)',
      'Attenuation',
      'IL',
    ]),
    field('returnLossDb', 'Return loss (dB)', false, 'Kept in the reading’s notes', [
      'Return Loss',
      'Return Loss (dB)',
      'RL',
    ]),
    field('limit', 'Test limit', false, 'The standard tested to; kept in the notes', [
      'Test Limit',
      'Limit',
      'Standard',
      'Test Standard',
    ]),
    field('testerModel', 'Tester', false, 'The tester’s model', [
      'Tester',
      'Tester Type',
      'Tester Model',
      'Main Model',
      'Model',
      'Unit Name',
    ]),
    field('testerSerial', 'Tester serial', false, '', [
      'Main S/N',
      'Main Serial',
      'Tester Serial',
      'Serial Number',
      'Serial',
      'S/N',
    ]),
    field('calibratedOn', 'Calibration date', false, 'When the tester was last calibrated', [
      'Calibration Date',
      'Calibrated',
      'Calibrated On',
      'Cal Date',
      'Last Calibration',
      'Main Calibration Date',
      'Tester Calibration Date',
      'Calibration',
    ]),
    field('operator', 'Operator', false, 'Kept in the notes', [
      'Operator',
      'Technician',
      'Tested By',
    ]),
    field('notes', 'Notes', false, '', ['Notes', 'Comment', 'Comments']),
  ],
};

/** One row as the browser sends it: the mapped field keys to the cell text, every value still words. */
export const propertyImportRowSchema = z.record(z.string(), z.string());
export type PropertyImportRow = z.infer<typeof propertyImportRowSchema>;

export const propertyImportRequestSchema = z.object({
  kind: propertyImportKindSchema,
  rows: z
    .array(z.unknown())
    .check(
      z.minLength(1, 'Nothing to import'),
      z.maxLength(IMPORT_MAX_ROWS, `At most ${String(IMPORT_MAX_ROWS)} rows in one import`),
    ),
  /**
   * Tester results: whether a date written with numbers only is month or day
   * first. Absent, a date the numbers do not settle is skipped with the reason
   * rather than read one way or the other; the app always sends it.
   */
  dateOrder: z.optional(testerDateOrderSchema),
  ...importProvenanceShape,
});
export type PropertyImportRequest = z.infer<typeof propertyImportRequestSchema>;

/** Tester results reconciliation against the property's cable runs. */
const testerReconciliationSchema = z.object({
  totalRuns: z.int(),
  matchedInFile: z.int(),
  withoutCableId: z.int(),
  stillUntested: z.array(
    z.object({
      id: idSchema,
      cableId: z.string(),
      label: z.string(),
      roomName: z.string(),
    }),
  ),
});

export const propertyImportResultSchema = z.object({
  created: z.int(),
  skipped: z.array(importSkipSchema),
  /**
   * What was made, in file order: a room, rack, or run by name; a link by
   * "A → B"; for tester results, the run each reading went onto.
   */
  nodes: z.array(z.object({ id: idSchema, name: z.string() })),
  /** A preview of tester results: nothing was written, and `created` is 0. */
  preview: z._default(z.boolean(), false),
  /**
   * Tester results: each row that is (or, in a preview, would be) a reading,
   * with the run it matched ("CBL-0007 · Office 12") and what it records
   * ("Pass · 2026-10-01 14:03 · NEXT 4.2 dB").
   */
  matched: z._default(
    z.array(z.object({ index: z.int(), id: idSchema, name: z.string(), detail: z.string() })),
    [],
  ),
  /** Present on tester result previews and imports: runs matched vs still untested. */
  reconciliation: z.optional(testerReconciliationSchema),
  ...importQueueShape,
});
export type PropertyImportResult = z.infer<typeof propertyImportResultSchema>;
