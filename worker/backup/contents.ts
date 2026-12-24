// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';

// What a backup archive holds (docs/backup-format.md): the full export as
// `export.json`, every stored object the export names under `files/<its key>`,
// `files.json`, the list of those objects with the content type each was stored
// with, so a restore can put each back exactly, and `tables.json`, each
// exported table's stored column names and which hold JSON, so a restore writes
// the archive's own columns back and never guesses a column's name from its
// camel case. Nothing here reads D1, so the restore script runs it under Node.
// The export carries photos, files, signatures, pictures, the report logo, and
// avatars as rows with their object keys (worker/db/export.ts); the columns
// below are where those keys are, read off the export itself so the archive
// holds exactly the objects the export names. test/backups.test.ts holds this
// list to every `*_key` column of an exported table.

export const EXPORT_ENTRY = 'export.json';
export const FILES_INDEX_ENTRY = 'files.json';
export const FILES_FOLDER = 'files/';
export const TABLES_ENTRY = 'tables.json';

/** A row of the export: camel-cased columns and their values. */
export type ArchiveRow = Readonly<Record<string, unknown>>;

/** The camel-cased columns of exported tables that hold an object key in the photos bucket. */
export const OBJECT_KEY_COLUMNS: readonly (readonly [string, readonly string[]])[] = [
  ['organization_report_settings', ['logoKey']],
  ['photos', ['r2Key', 'thumbKey']],
  ['attachments', ['r2Key']],
  ['signoffs', ['imageKey']],
  ['item_presets', ['pictureKey']],
  ['users', ['avatarKey']],
];

/** An export's tables by name: the Worker's own ExportBody, or an export.json read back. */
export interface ExportTables {
  readonly tables: Readonly<Record<string, readonly ArchiveRow[]>>;
}

/** Every object key the export names, each once, in the order the tables list them. */
export function objectKeysOf(body: ExportTables): string[] {
  const keys = new Set<string>();
  for (const [table, columns] of OBJECT_KEY_COLUMNS) {
    for (const row of body.tables[table] ?? []) {
      for (const column of columns) {
        const value = row[column];
        if (typeof value === 'string' && value !== '') {
          keys.add(value);
        }
      }
    }
  }
  return [...keys];
}

/** How many tables and rows the export holds, for the manifest. */
export function exportCounts(body: ExportTables): { tables: number; rows: number } {
  const tables = Object.values(body.tables);
  return { tables: tables.length, rows: tables.reduce((sum, rows) => sum + rows.length, 0) };
}

/** One stored object in the archive: its key, the content type it was stored with, its size. */
export const archivedFileSchema = z.object({
  key: z.string(),
  contentType: z.string(),
  bytes: z.int(),
});
export type ArchivedFile = z.infer<typeof archivedFileSchema>;
export const filesIndexSchema = z.array(archivedFileSchema);

/** One exported table as stored: its columns and which of them hold JSON text. */
export const archivedTableSchema = z.object({
  table: z.string().check(z.regex(/^[a-z_]+$/u, 'A table name')),
  columns: z.array(z.string().check(z.regex(/^[a-z0-9_]+$/u, 'A column name'))),
  json: z.array(z.string()),
});
export type ArchivedTable = z.infer<typeof archivedTableSchema>;
export const tablesIndexSchema = z.array(archivedTableSchema);
