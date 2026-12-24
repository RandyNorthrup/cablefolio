// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { EXPORT_FORMAT_VERSION } from '../../shared/constants.ts';
import { readZipStored } from '../../shared/zip.ts';
import {
  MEMBERSHIP_FIELDS_OF_USER,
  ORGANIZATION_TABLES,
  RETIRED_COLUMNS,
} from '../db/export-columns.ts';
import {
  type ArchivedFile,
  type ArchivedTable,
  type ArchiveRow,
  EXPORT_ENTRY,
  type ExportTables,
  FILES_FOLDER,
  FILES_INDEX_ENTRY,
  filesIndexSchema,
  TABLES_ENTRY,
  tablesIndexSchema,
} from './contents.ts';

// Restoring a backup (docs/runbooks/restore-from-backup.md). Once
// worker/backup/archive.ts has opened an archive to its plain ZIP, this reads
// the ZIP back into the export, the tables' columns, and the stored objects,
// and writes the export as SQL for a freshly migrated D1 database (`wrangler d1
// execute --file`). scripts/backup-restore.ts drives it from the command line;
// the Worker tests run the same statements against D1 to prove an archive
// restores to the export it was made from. Nothing here reads D1, so it runs
// under Node as well as in the Worker.
//
// The SQL, in order:
//   1. `PRAGMA defer_foreign_keys = true`, so rows may arrive before the rows
//      they point at; every key is checked when the restore commits.
//   2. The guard: a scratch table whose one row must say the database holds
//      no client and no member of any organization but the target, which
//      exists; otherwise its CHECK fails and nothing below runs.
//   3. A scratch table for long values (below), dropped at the end.
//   4. The target organization's memberships and every exported table
//      emptied, last first — a table that names its organization only of the
//      target's rows — so the rows a fresh database's migrations seeded (the
//      three checklist templates, the naming scheme) give way to the
//      backup's own.
//   5. One INSERT per row, under the columns the archive's tables.json names,
//      with every JSON column written back as JSON text and the target's id
//      in `organization_id` where the table has one; then one membership per
//      account, and the organization's name.
// D1 refuses a statement over 100,000 bytes, and an article or a device's
// details can be longer than that. A value past RESTORE_LITERAL_MAX_BYTES is
// therefore built up in the scratch table a piece at a time and the INSERT
// reads it from there, so no statement is ever near the limit.
//
// Accounts: the export never carries a password hash (worker/db/export.ts),
// so the caller hands one per account. The restore script gives the owner the
// new deployment's AUTH_PASSWORD_HASH, so the owner signs in with the new
// login, and every other account a hash of a random password nobody holds, so
// each needs a new password from a manager (or a reset by email) first.
//
// One organization: an archive holds one organization's data
// (backup-archive/2), and the export inside leaves out the organization itself,
// its memberships, and every row's `organization_id`. A restore loads it into
// one organization of the database it runs against (`RestoreTarget`, the
// installation's own organization in a freshly migrated database): every row of
// a table that names its organization is filed under it, each account becomes
// its member again with the role, client scope, portal flag, field seat, and
// reveal grant the export carried (written into `memberships`, never `users`),
// and the organization takes the archive's name. Because it empties the tables
// it writes, it first refuses — before anything is deleted — a database that
// holds a client or a member of any other organization, so restoring one
// organization's archive can never erase another's data.

/** Keep every literal well under D1's 100,000-byte statement limit. */
export const RESTORE_LITERAL_MAX_BYTES = 30_000;
const SCRATCH_TABLE = '_restore_values';
const GUARD_TABLE = '_restore_guard';
const USERS_TABLE = 'users';
const MEMBERSHIP_TABLE = 'memberships';
/** The role an account's own row keeps: the membership holds the real one (0106). */
const PLAIN_ROLE = 'user';

/** The organization a restore loads an archive into, and the name it then takes. */
export interface RestoreTarget {
  readonly organizationId: string;
  readonly organizationName: string;
}
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class RestoreError extends Error {
  override readonly name = 'RestoreError';
}

/** An export as the restore reads it: every table by name, with when and by what it was made. */
export interface RestorableExport extends ExportTables {
  readonly exportedAt: string;
  readonly app: string;
}

/** What a plain archive holds: the export, its tables' columns, and each stored object with its type. */
export interface PlainArchive {
  readonly body: RestorableExport;
  readonly tables: readonly ArchivedTable[];
  readonly files: readonly (ArchivedFile & { readonly data: Uint8Array })[];
}

const exportShapeSchema = z.object({
  format: z.literal(EXPORT_FORMAT_VERSION),
  exportedAt: z.string(),
  app: z.string(),
  tables: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
});

function entryJson(entries: ReadonlyMap<string, Uint8Array>, name: string): unknown {
  const bytes = entries.get(name);
  if (bytes === undefined) {
    throw new RestoreError(`The archive has no ${name}`);
  }
  return JSON.parse(decoder.decode(bytes));
}

/** Read a plain archive (the stored ZIP inside an encrypted backup) back into the export and the objects. */
export function readPlainArchive(zip: Uint8Array): PlainArchive {
  const entries = new Map(readZipStored(zip).map((entry) => [entry.name, entry.data]));
  const parsed = z.safeParse(exportShapeSchema, entryJson(entries, EXPORT_ENTRY));
  if (!parsed.success) {
    throw new RestoreError(
      `${EXPORT_ENTRY} is not an export of format ${String(EXPORT_FORMAT_VERSION)}, which this restore reads`,
    );
  }
  const tables = z.parse(tablesIndexSchema, entryJson(entries, TABLES_ENTRY));
  const missingTable = tables.find((table) => parsed.data.tables[table.table] === undefined);
  if (missingTable !== undefined) {
    throw new RestoreError(`${EXPORT_ENTRY} has no ${missingTable.table} table`);
  }
  const index = z.parse(filesIndexSchema, entryJson(entries, FILES_INDEX_ENTRY));
  const files = index.map((file) => {
    const data = entries.get(`${FILES_FOLDER}${file.key}`);
    if (data?.length !== file.bytes) {
      throw new RestoreError(
        `${file.key} is listed in ${FILES_INDEX_ENTRY} but not in the archive whole`,
      );
    }
    return { ...file, data };
  });
  const listed = new Set(index.map((file) => `${FILES_FOLDER}${file.key}`));
  const stray = [...entries.keys()].find(
    (name) => name.startsWith(FILES_FOLDER) && !listed.has(name),
  );
  if (stray !== undefined) {
    throw new RestoreError(`${stray} is in the archive but not in ${FILES_INDEX_ENTRY}`);
  }
  return { body: parsed.data, tables, files };
}

/** `address_line1` as the export spells it: `addressLine1`. */
function camelCase(column: string): string {
  return column.replaceAll(/_(\w)/gu, (_match, letter: string) => letter.toUpperCase());
}

function quoted(text: string): string {
  return `'${text.replaceAll("'", "''")}'`;
}

/** Cut `text` into pieces of at most `maxBytes` UTF-8 bytes, never inside a character. */
function pieces(text: string, maxBytes: number): string[] {
  const out: string[] = [];
  let current = '';
  let size = 0;
  for (const character of text) {
    const width = encoder.encode(character).length;
    if (size + width > maxBytes) {
      out.push(current);
      current = '';
      size = 0;
    }
    current += character;
    size += width;
  }
  out.push(current);
  return out;
}

/** Statements that build the long values, and the SQL each value is then written as. */
class Literals {
  readonly setup: string[] = [];
  private next = 0;

  sql(value: unknown): string {
    if (value === null || value === undefined) {
      return 'NULL';
    }
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        throw new RestoreError(`A number in the export is not finite: ${String(value)}`);
      }
      return String(value);
    }
    if (typeof value === 'boolean') {
      return value ? '1' : '0';
    }
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    if (encoder.encode(text).length <= RESTORE_LITERAL_MAX_BYTES) {
      return quoted(text);
    }
    this.next += 1;
    const key = quoted(`v${String(this.next)}`);
    const [first = '', ...rest] = pieces(text, RESTORE_LITERAL_MAX_BYTES);
    this.setup.push(`INSERT INTO ${SCRATCH_TABLE} (k, v) VALUES (${key}, ${quoted(first)})`);
    for (const piece of rest) {
      this.setup.push(`UPDATE ${SCRATCH_TABLE} SET v = v || ${quoted(piece)} WHERE k = ${key}`);
    }
    return `(SELECT v FROM ${SCRATCH_TABLE} WHERE k = ${key})`;
  }
}

function insertRow(
  table: ArchivedTable,
  row: ArchiveRow,
  literals: Literals,
  extra: Readonly<Record<string, string>>,
): string {
  const known = new Map(table.columns.map((column) => [camelCase(column), column]));
  const columns: string[] = [];
  const values: string[] = [];
  for (const [camel, value] of Object.entries(row)) {
    const column = known.get(camel);
    if (column === undefined) {
      throw new RestoreError(`${table.table} has no column ${camel} in the archive's tables.json`);
    }
    columns.push(column);
    values.push(
      literals.sql(table.json.includes(column) && value !== null ? JSON.stringify(value) : value),
    );
  }
  for (const [column, value] of Object.entries(extra)) {
    columns.push(column);
    values.push(literals.sql(value));
  }
  return `INSERT INTO ${table.table} (${columns.join(', ')}) VALUES (${values.join(', ')})`;
}

/** What a row holds in its table's retired columns (RETIRED_COLUMNS): its own id. */
function retiredColumns(table: ArchivedTable, row: ArchiveRow): Record<string, string> {
  return Object.fromEntries(
    Object.keys(RETIRED_COLUMNS[table.table] ?? {}).map((column) => [column, String(row['id'])]),
  );
}

/** An account's row without the membership's columns, which `memberships` holds (0106, 0111). */
function accountRow(row: ArchiveRow): ArchiveRow {
  const membership = new Set<string>(MEMBERSHIP_FIELDS_OF_USER.map((column) => camelCase(column)));
  return Object.fromEntries(Object.entries(row).filter(([key]) => !membership.has(key)));
}

/** The membership an exported account had, as one INSERT into the target organization. */
function membershipInsert(row: ArchiveRow, literals: Literals, organizationId: string): string {
  const columns = ['organization_id', 'user_id', 'created_at', 'updated_at'];
  const values = [organizationId, row['id'], row['createdAt'], row['updatedAt']].map((value) =>
    literals.sql(value),
  );
  for (const column of MEMBERSHIP_FIELDS_OF_USER) {
    const value = row[camelCase(column)];
    if (value === undefined) {
      throw new RestoreError(
        `The account ${String(row['username'])} carries no ${column}, which its membership needs`,
      );
    }
    columns.push(column);
    values.push(literals.sql(value));
  }
  return `INSERT INTO ${MEMBERSHIP_TABLE} (${columns.join(', ')}) VALUES (${values.join(', ')})`;
}

/**
 * The guard (step 2): the database holds nothing of any organization but the
 * target, and the target exists, or the CHECK fails before anything is emptied.
 */
function guardStatements(organization: string): string[] {
  return [
    `CREATE TABLE ${GUARD_TABLE} (alone INTEGER NOT NULL CHECK (alone = 1))`,
    `INSERT INTO ${GUARD_TABLE} (alone) SELECT
       EXISTS (SELECT 1 FROM organizations WHERE id = ${organization})
       AND NOT EXISTS (SELECT 1 FROM clients WHERE organization_id IS NOT ${organization})
       AND NOT EXISTS (SELECT 1 FROM ${MEMBERSHIP_TABLE} WHERE organization_id IS NOT ${organization})`,
    `DROP TABLE ${GUARD_TABLE}`,
  ];
}

/**
 * The SQL that writes `body` into the target organization of a database that
 * holds nothing of any other (a freshly migrated one, whose own organization is
 * the target), one statement per entry, table by table in the order `tables`
 * lists them, then each account's membership and the organization's name.
 * `passwordHashes` gives each account in the export the hash it is stored with;
 * an account without one is refused, since the column cannot be empty and no
 * hash may be made up here.
 */
export function restoreStatements(
  body: ExportTables,
  tables: readonly ArchivedTable[],
  passwordHashes: ReadonlyMap<string, string>,
  target: RestoreTarget,
): string[] {
  const literals = new Literals();
  const organization = literals.sql(target.organizationId);
  const organizationTables = new Set<string>(ORGANIZATION_TABLES);
  const inserts: string[] = [];
  const memberships: string[] = [];
  for (const table of tables) {
    const rows = body.tables[table.table];
    if (rows === undefined) {
      throw new RestoreError(`The export has no ${table.table} table`);
    }
    const filed: Record<string, string> = organizationTables.has(table.table)
      ? { organization_id: target.organizationId }
      : {};
    for (const row of rows) {
      if (table.table !== USERS_TABLE) {
        inserts.push(insertRow(table, row, literals, { ...filed, ...retiredColumns(table, row) }));
        continue;
      }
      const id = typeof row['id'] === 'string' ? row['id'] : '';
      const hash = passwordHashes.get(id);
      if (hash === undefined) {
        throw new RestoreError(
          `No password hash was given for the account ${String(row['username'])}`,
        );
      }
      // The account keeps the plain role; its membership carries what it is
      // here (and, for the installation's own organization, mirrors it back).
      inserts.push(
        insertRow(table, accountRow(row), literals, { password_hash: hash, role: PLAIN_ROLE }),
      );
      memberships.push(membershipInsert(row, literals, target.organizationId));
    }
  }
  const emptied = tables
    .toReversed()
    .map((table) =>
      organizationTables.has(table.table)
        ? `DELETE FROM ${table.table} WHERE organization_id = ${organization}`
        : `DELETE FROM ${table.table}`,
    );
  return [
    'PRAGMA defer_foreign_keys = true',
    ...guardStatements(organization),
    `CREATE TABLE ${SCRATCH_TABLE} (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
    `DELETE FROM ${MEMBERSHIP_TABLE} WHERE organization_id = ${organization}`,
    ...emptied,
    ...literals.setup,
    ...inserts,
    ...memberships,
    `UPDATE organizations SET name = ${literals.sql(target.organizationName)} WHERE id = ${organization}`,
    `DROP TABLE ${SCRATCH_TABLE}`,
  ];
}

/** The statements as one file for `wrangler d1 execute --file`. */
export function restoreSql(statements: readonly string[]): string {
  return `${statements.join(';\n')};\n`;
}
