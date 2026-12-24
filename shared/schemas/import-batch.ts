// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  IMPORT_CHUNK_ROWS,
  IMPORT_DECIDE_MAX,
  IMPORT_REF_MAX_LENGTH,
  NOTE_MAX_LENGTH,
} from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import { articleInputSchema } from './article.ts';
import { dateSchema, idSchema, nameSchema, shortTextSchema, timestampSchema } from './common.ts';
import { contactInputSchema } from './contact.ts';
import { IMPORT_SOURCES, importFileNameSchema, importRowSchema } from './import.ts';
import { rackInputSchema } from './rack.ts';
import { recordInputSchema } from './record.ts';
import { vaultEntryInputSchema } from './vault.ts';
import { vlanTagNumberSchema } from './vlan.ts';

// The import review queue (migration 0120) and the rows a migration sends into
// it.
//
// Every import lands as a batch: the importer, the file, and the day the
// export describes. Each row of the file becomes one queue row saying what
// the import did with it — made a new record (`create`), found a record that
// differs and proposes the change (`change`), found one that matches
// (`same`), or could not use the row (`skip`). A create or a change waits for
// a person to accept it (the record is then verified, or the change applied
// through the record's own update) or reject it (the new record is removed,
// or the change dropped). Nothing an import finds already in the map is ever
// written over without that decision.
//
// A migration (a password manager's export, an IT Glue or Hudu export) is read
// in the browser into typed rows and sent a chunk at a time. Each row may name
// itself by a `ref` (the key the export gives it, `org:512`) and name the row
// it belongs under by `parent`, so a device sent in a later chunk lands in
// the property sent in an earlier one; a blank parent is the batch's own
// client.

/** What a queue row's record is. */
export const IMPORT_ROW_KINDS = [
  'client',
  'property',
  'room',
  'rack',
  'item',
  'drop',
  'link',
  'reading',
  'contact',
  'article',
  'record',
  'vault',
  'vlan',
  'note',
  'attachment',
] as const;
export type ImportRowKind = (typeof IMPORT_ROW_KINDS)[number];
export const importRowKindSchema = z.enum(IMPORT_ROW_KINDS);

/** Kind → the word the review shows. */
export const IMPORT_ROW_KIND_LABELS: Readonly<Record<ImportRowKind, string>> = commonRecord({
  client: 'label.import_row_kind.client',
  property: 'label.import_row_kind.property',
  room: 'label.import_row_kind.room',
  rack: 'label.import_row_kind.rack',
  item: 'label.import_row_kind.item',
  drop: 'label.import_row_kind.drop',
  link: 'label.import_row_kind.link',
  reading: 'label.import_row_kind.reading',
  contact: 'label.import_row_kind.contact',
  article: 'label.import_row_kind.article',
  record: 'label.import_row_kind.record',
  vault: 'label.import_row_kind.vault',
  vlan: 'label.import_row_kind.vlan',
  note: 'label.import_row_kind.note',
  attachment: 'label.import_row_kind.attachment',
});

/** Kind → how many of it read ("3 vault entries"), for a count. */
export const IMPORT_ROW_KIND_PLURALS: Readonly<Record<ImportRowKind, string>> = {
  client: 'clients',
  property: 'properties',
  room: 'rooms',
  rack: 'racks',
  item: 'devices',
  drop: 'cable runs',
  link: 'links',
  reading: 'tester readings',
  contact: 'contacts',
  article: 'articles',
  record: 'records',
  vault: 'vault entries',
  vlan: 'VLANs',
  note: 'notes',
  attachment: 'files',
};

export const IMPORT_ROW_ACTIONS = ['create', 'change', 'same', 'skip'] as const;
export type ImportRowAction = (typeof IMPORT_ROW_ACTIONS)[number];

export const IMPORT_ROW_STATES = ['pending', 'accepted', 'rejected', 'none'] as const;
export type ImportRowState = (typeof IMPORT_ROW_STATES)[number];

/** The password managers and documentation tools whose password exports V2 reads. */
export const PASSWORD_SOURCES = [
  '1password-1pux',
  '1password-csv',
  'bitwarden-json',
  'bitwarden-csv',
  'keeper-json',
  'keeper-csv',
  'lastpass-csv',
  'passportal-csv',
  'itglue-passwords',
  'hudu-passwords',
  'generic-passwords',
] as const;
export type PasswordSource = (typeof PASSWORD_SOURCES)[number];
export const passwordSourceSchema = z.enum(PASSWORD_SOURCES);

/** The full exports V3, V4, and V24 read. */
export const EXPORT_SOURCES = ['itglue-export', 'hudu-export', 'netbox-export'] as const;

/** Cloud directory / productivity snapshots, always labeled "as of". */
export const CLOUD_SOURCES = ['m365-snapshot', 'google-workspace-snapshot'] as const;
export type CloudSource = (typeof CLOUD_SOURCES)[number];
export const cloudSourceSchema = z.enum(CLOUD_SOURCES);

/** No-gate PSA exports and API snapshots, always labeled "as of". */
export const PSA_SOURCES = ['halopsa-snapshot', 'syncro-snapshot'] as const;
export type PsaSource = (typeof PSA_SOURCES)[number];
export const psaSourceSchema = z.enum(PSA_SOURCES);

/**
 * Every importer that starts a batch and then fills it a chunk at a time
 * (worker/routes/imports.ts takes these and no others). A new group of
 * importers is added here, and the batch's sources and the routes follow.
 */
export const MIGRATION_SOURCES = [
  ...PASSWORD_SOURCES,
  ...EXPORT_SOURCES,
  ...CLOUD_SOURCES,
  ...PSA_SOURCES,
] as const;

/** The migrations that can go into one client: their rows name no client, or name it by the login. */
export const CLIENT_MIGRATION_SOURCES = [...PASSWORD_SOURCES, ...CLOUD_SOURCES] as const;

/**
 * Every importer a batch can come from: the device import's sources, a
 * property's spreadsheet and a tester's file, and the migrations.
 */
export const BATCH_SOURCES = [
  ...IMPORT_SOURCES,
  'spreadsheet',
  'tester',
  ...MIGRATION_SOURCES,
] as const;
export type BatchSource = (typeof BATCH_SOURCES)[number];
export const batchSourceSchema = z.enum(BATCH_SOURCES);

/** Importer → its name, as the review and the history say it. */
export const BATCH_SOURCE_LABELS: Readonly<Record<BatchSource, string>> = commonRecord({
  generic: 'label.batch_source.generic',
  fing: 'label.batch_source.fing',
  meraki: 'label.batch_source.meraki',
  unifi: 'label.batch_source.unifi',
  'wifi-explorer': 'label.batch_source.wifi_explorer',
  itglue: 'label.batch_source.itglue',
  hudu: 'label.batch_source.hudu',
  spreadsheet: 'label.batch_source.spreadsheet',
  tester: 'label.batch_source.tester',
  '1password-1pux': 'label.batch_source.1password_1pux',
  '1password-csv': 'label.batch_source.1password_csv',
  'bitwarden-json': 'label.batch_source.bitwarden_json',
  'bitwarden-csv': 'label.batch_source.bitwarden_csv',
  'keeper-json': 'label.batch_source.keeper_json',
  'keeper-csv': 'label.batch_source.keeper_csv',
  'lastpass-csv': 'label.batch_source.lastpass_csv',
  'passportal-csv': 'label.batch_source.passportal_csv',
  'itglue-passwords': 'label.batch_source.itglue_passwords',
  'hudu-passwords': 'label.batch_source.hudu_passwords',
  'generic-passwords': 'label.batch_source.generic_passwords',
  'itglue-export': 'label.batch_source.itglue_export',
  'hudu-export': 'label.batch_source.hudu_export',
  'netbox-export': 'label.batch_source.netbox_export',
  'm365-snapshot': 'label.batch_source.m365_snapshot',
  'google-workspace-snapshot': 'label.batch_source.google_workspace_snapshot',
  'halopsa-snapshot': 'label.batch_source.halopsa_snapshot',
  'syncro-snapshot': 'label.batch_source.syncro_snapshot',
});

/**
 * One field a proposed change would set: its label, what the record holds
 * and what the file says, both as words. A sealed field (a vault entry's
 * password) is named with `secret` and never carries a value either way.
 */
export const importFieldChangeSchema = z.object({
  key: z.string(),
  label: z.string(),
  before: z.string(),
  after: z.string(),
  secret: z._default(z.boolean(), false),
});
export type ImportFieldChange = z.infer<typeof importFieldChangeSchema>;

/** A batch's rows by where they stand. */
export const importBatchCountsSchema = z.object({
  pending: z.int(),
  accepted: z.int(),
  rejected: z.int(),
  same: z.int(),
  skipped: z.int(),
  /** Of the pending rows, those that are proposed changes. */
  changes: z.int(),
  total: z.int(),
});
export type ImportBatchCounts = z.infer<typeof importBatchCountsSchema>;

export const importBatchSchema = z.object({
  id: idSchema,
  /** The client every row landed under; null for an account-wide migration. */
  clientId: z.nullable(idSchema),
  clientName: z.string(),
  propertyId: z.nullable(idSchema),
  propertyName: z.string(),
  source: batchSourceSchema,
  fileName: z.string(),
  /** The day the export describes, YYYY-MM-DD. */
  asOf: dateSchema,
  createdAt: timestampSchema,
  createdByName: z.string(),
  counts: importBatchCountsSchema,
});
export type ImportBatch = z.infer<typeof importBatchSchema>;

export const importBatchListSchema = z.object({ batches: z.array(importBatchSchema) });

export const importBatchEnvelopeSchema = z.object({ batch: importBatchSchema });

/** One row of the queue as the review lists it. */
export const importQueueRowSchema = z.object({
  id: idSchema,
  position: z.int(),
  kind: importRowKindSchema,
  action: z.enum(IMPORT_ROW_ACTIONS),
  state: z.enum(IMPORT_ROW_STATES),
  /** The record; '' for a skipped row. */
  targetId: z.string(),
  label: z.string(),
  /** Where it lands ("Server closet · 10.0.0.2"), or why it was skipped. */
  detail: z.string(),
  changes: z.array(importFieldChangeSchema),
  /** Whether the record is still there: a person may have removed it since. */
  exists: z.boolean(),
  decidedAt: z.nullable(timestampSchema),
  decidedByName: z.string(),
});
export type ImportQueueRow = z.infer<typeof importQueueRowSchema>;

/** Which rows the review lists. */
export const IMPORT_REVIEW_FILTERS = [
  'pending',
  'accepted',
  'rejected',
  'same',
  'skipped',
  'all',
] as const;
export type ImportReviewFilter = (typeof IMPORT_REVIEW_FILTERS)[number];
export const importReviewFilterSchema = z.enum(IMPORT_REVIEW_FILTERS);

export const importBatchPageSchema = z.object({
  batch: importBatchSchema,
  rows: z.array(importQueueRowSchema),
  /** How many rows the filter matches in all. */
  matching: z.int(),
  /** Where the next page starts, or null on the last. */
  nextOffset: z.nullable(z.int()),
});
export type ImportBatchPage = z.infer<typeof importBatchPageSchema>;

/** Starting a migration's batch: the importer, the file, and the day it describes. */
export const importBatchInputSchema = z.object({
  source: batchSourceSchema,
  fileName: z._default(importFileNameSchema, ''),
  asOf: dateSchema,
});

/**
 * A decision on rows of a batch: the rows named, or every pending row (of
 * one kind, when given). One request settles at most IMPORT_DECIDE_MAX rows;
 * the reply says how many are left, and the app asks again.
 */
export const importDecisionSchema = z.object({
  decision: z.enum(['accept', 'reject']),
  rowIds: z.optional(z.array(idSchema).check(z.maxLength(IMPORT_DECIDE_MAX))),
  all: z._default(z.boolean(), false),
  kind: z.optional(importRowKindSchema),
});
export type ImportDecision = z.infer<typeof importDecisionSchema>;

export const importDecisionResultSchema = z.object({
  decided: z.int(),
  /** Rows the decision could not settle, each with the reason. */
  refused: z.array(z.object({ rowId: idSchema, label: z.string(), reason: z.string() })),
  /** Pending rows left in the batch (of the kind, when one was given). */
  remaining: z.int(),
  counts: importBatchCountsSchema,
});
export type ImportDecisionResult = z.infer<typeof importDecisionResultSchema>;

/** A record's provenance: the import that made or proposes to change it. */
export const importProvenanceSchema = z.object({
  batchId: idSchema,
  rowId: idSchema,
  source: batchSourceSchema,
  fileName: z.string(),
  asOf: dateSchema,
  action: z.enum(IMPORT_ROW_ACTIONS),
  state: z.enum(IMPORT_ROW_STATES),
  /**
   * Whether the account may open the batch: an account limited to one client
   * cannot open an account-wide migration, though it reads what it made.
   */
  reviewable: z.boolean(),
});
export type ImportProvenance = z.infer<typeof importProvenanceSchema>;

export const importProvenanceListSchema = z.object({
  provenance: z.array(importProvenanceSchema),
});

// --- The rows a migration sends ------------------------------------

const refSchema = z.string().check(z.trim(), z.maxLength(IMPORT_REF_MAX_LENGTH));
const shape = {
  /** The key the export names this row by; '' when the row has none. */
  ref: z._default(refSchema, ''),
  /** The ref of the row it belongs under; '' for the batch's own client. */
  parent: z._default(refSchema, ''),
};
const text = shortTextSchema;

export const migrationClientRowSchema = z.object({
  kind: z.literal('client'),
  ...shape,
  name: nameSchema,
});

export const migrationPropertyRowSchema = z.object({
  kind: z.literal('property'),
  ...shape,
  name: nameSchema,
  addressLine1: z._default(text, ''),
  addressLine2: z._default(text, ''),
  city: z._default(text, ''),
  region: z._default(text, ''),
  postalCode: z._default(text, ''),
});

/** A room of a property, which a migration files racks in (a Hudu rack names a site, not a room). */
export const migrationRoomRowSchema = z.object({
  kind: z.literal('room'),
  ...shape,
  name: nameSchema,
});

const contactFields = contactInputSchema.shape;
export const migrationContactRowSchema = z.object({
  kind: z.literal('contact'),
  ...shape,
  name: contactFields.name,
  role: z._default(contactFields.role, ''),
  phone: z._default(contactFields.phone, ''),
  email: z._default(contactFields.email, ''),
});

/**
 * A device of a migration: the device import's own row, filed in its
 * property's sorting room — or in a rack of the batch, when the export places
 * it there. A rack holds its devices in order, top down, so the rows come in
 * that order.
 */
export const migrationItemRowSchema = z.object({
  kind: z.literal('item'),
  ...shape,
  ...importRowSchema.shape,
  rack: z._default(refSchema, ''),
  /** How many units it fills in that rack. */
  units: z._default(z.nullable(z.int().check(z.gte(1))), null),
  warrantyEnds: z._default(z.nullable(dateSchema), null),
});

const rackFields = rackInputSchema.shape;
export const migrationRackRowSchema = z.object({
  kind: z.literal('rack'),
  ...shape,
  name: rackFields.name,
  units: rackFields.units,
  role: rackFields.role,
});

const articleFields = articleInputSchema.shape;
export const migrationArticleRowSchema = z.object({
  kind: z.literal('article'),
  ...shape,
  title: articleFields.title,
  body: articleFields.body,
  folder: articleFields.folder,
});

const recordFields = recordInputSchema.shape;
export const migrationRecordRowSchema = z.object({
  kind: z.literal('record'),
  ...shape,
  recordKind: recordFields.kind,
  name: recordFields.name,
  identifier: recordFields.identifier,
  expiresOn: recordFields.expiresOn,
  renewalNotes: recordFields.renewalNotes,
});

const vaultFields = vaultEntryInputSchema.shape;
/**
 * A login of a password export. The password, seed, and notes are sealed by the
 * Worker the moment they arrive and never written anywhere in the clear; `link`
 * is the ref of a device or property of the batch the export ties the login to,
 * which the entry is related to.
 */
export const migrationVaultRowSchema = z.object({
  kind: z.literal('vault'),
  ...shape,
  label: vaultFields.label,
  category: z._default(vaultFields.category, 'other'),
  username: z._default(vaultFields.username, ''),
  password: z._default(vaultFields.password, ''),
  totpSeed: z._default(vaultFields.totpSeed, ''),
  notes: z._default(vaultFields.notes, ''),
  link: z._default(refSchema, ''),
});

export const migrationVlanRowSchema = z.object({
  kind: z.literal('vlan'),
  ...shape,
  tag: vlanTagNumberSchema,
  name: z.string().check(z.trim(), z.minLength(1)),
  subnet: z._default(text, ''),
  gateway: z._default(text, ''),
  notes: z._default(z.string(), ''),
});

/** A fact the export holds that has no field of its own: kept as a note on its record. */
export const migrationNoteRowSchema = z.object({
  kind: z.literal('note'),
  ...shape,
  text: z.string().check(z.trim(), z.minLength(1), z.maxLength(NOTE_MAX_LENGTH)),
});

export const migrationRowSchema = z.discriminatedUnion('kind', [
  migrationClientRowSchema,
  migrationPropertyRowSchema,
  migrationRoomRowSchema,
  migrationContactRowSchema,
  migrationItemRowSchema,
  migrationRackRowSchema,
  migrationArticleRowSchema,
  migrationRecordRowSchema,
  migrationVaultRowSchema,
  migrationVlanRowSchema,
  migrationNoteRowSchema,
]);
export type MigrationRow = z.infer<typeof migrationRowSchema>;

/**
 * One chunk of a migration. `offset` is the batch position of its first row;
 * the browser numbers the rows, so a chunk sent twice (a reply lost on a bad
 * connection) is recognized and not imported twice. Rows are left unshaped
 * so a bad one is skipped with its reason rather than refusing the chunk.
 */
export const migrationChunkSchema = z.object({
  offset: z.int().check(z.gte(0)),
  rows: z
    .array(z.unknown())
    .check(
      z.minLength(1, 'Nothing to import'),
      z.maxLength(IMPORT_CHUNK_ROWS, `At most ${String(IMPORT_CHUNK_ROWS)} rows in one request`),
    ),
});
export type MigrationChunk = z.infer<typeof migrationChunkSchema>;

/** What became of one row of a chunk. */
export const migrationOutcomeSchema = z.object({
  position: z.int(),
  action: z.enum(IMPORT_ROW_ACTIONS),
  label: z.string(),
  detail: z.string(),
});
export type MigrationOutcome = z.infer<typeof migrationOutcomeSchema>;

export const migrationChunkResultSchema = z.object({
  outcomes: z.array(migrationOutcomeSchema),
  counts: importBatchCountsSchema,
});
export type MigrationChunkResult = z.infer<typeof migrationChunkResultSchema>;

/** Query of POST /api/imports/:id/files: where the file belongs and its place in the batch. */
export const migrationFileQuerySchema = z.object({
  parent: z._default(refSchema, ''),
  name: z.string().check(z.trim(), z.minLength(1), z.maxLength(IMPORT_REF_MAX_LENGTH)),
  /** The batch position, as the query's digits. */
  position: z.string().check(z.regex(/^\d{1,9}$/u, 'A position is a whole number')),
});
