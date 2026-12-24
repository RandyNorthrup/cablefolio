// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { EXPORT_FORMAT_VERSION } from '../../shared/constants.ts';
import { exportTableColumns } from '../db/export.ts';
import { zipStored } from '../office/zip.ts';
import {
  type ArchiveRow,
  EXPORT_ENTRY,
  exportCounts,
  FILES_INDEX_ENTRY,
  objectKeysOf,
  TABLES_ENTRY,
} from './contents.ts';
import {
  readPlainArchive,
  RESTORE_LITERAL_MAX_BYTES,
  RestoreError,
  restoreSql,
  restoreStatements,
  type RestorableExport,
} from './restore.ts';

// The restore's pure half: reading a plain archive back, and the SQL it writes
// for a fresh database. test/backups.test.ts runs the same statements against
// D1 and reads the export back; here every refusal and the long-value path are
// pinned without a database.

const encoder = new TextEncoder();
/** The columns the Worker writes into every archive's tables.json. */
const TABLES = exportTableColumns();

function exportWith(rows: Readonly<Record<string, readonly ArchiveRow[]>> = {}): RestorableExport {
  return {
    exportedAt: '2026-11-14T03:00:00.000Z',
    app: 'Test',
    tables: Object.fromEntries(TABLES.map((spec) => [spec.table, rows[spec.table] ?? []])),
  };
}

function plainZip(
  body: unknown,
  index: unknown,
  files: Record<string, Uint8Array> = {},
  tables: unknown = TABLES,
): Uint8Array {
  return zipStored([
    { name: EXPORT_ENTRY, data: encoder.encode(JSON.stringify(body)) },
    { name: TABLES_ENTRY, data: encoder.encode(JSON.stringify(tables)) },
    ...Object.entries(files).map(([name, data]) => ({ name, data })),
    { name: FILES_INDEX_ENTRY, data: encoder.encode(JSON.stringify(index)) },
  ]);
}

const CLIENT: ArchiveRow = {
  id: 'c1',
  identifier: 'ACM',
  name: "O'Brien & Sons",
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  archivedAt: null,
  archivedBy: null,
};

describe('readPlainArchive', () => {
  it('reads the export and each object with the type it was stored with', () => {
    const body = { format: EXPORT_FORMAT_VERSION, ...exportWith({ clients: [CLIENT] }) };
    const archive = readPlainArchive(
      plainZip(body, [{ key: 'photos/a.jpg', contentType: 'image/jpeg', bytes: 3 }], {
        'files/photos/a.jpg': new Uint8Array([1, 2, 3]),
      }),
    );
    expect(archive.body.tables['clients']).toEqual([CLIENT]);
    expect(archive.tables).toEqual(TABLES);
    expect(archive.files).toEqual([
      { key: 'photos/a.jpg', contentType: 'image/jpeg', bytes: 3, data: new Uint8Array([1, 2, 3]) },
    ]);
  });

  it('refuses an archive missing its export, columns, or index, of another format, or missing a table', () => {
    expect(() =>
      readPlainArchive(zipStored([{ name: 'other.txt', data: new Uint8Array() }])),
    ).toThrow(/no export.json/u);
    const body = { format: EXPORT_FORMAT_VERSION, ...exportWith() };
    expect(() =>
      readPlainArchive(
        zipStored([{ name: EXPORT_ENTRY, data: encoder.encode(JSON.stringify(body)) }]),
      ),
    ).toThrow(/no tables.json/u);
    expect(() =>
      readPlainArchive(plainZip(body, [], {}, [{ table: 'Bad Name', columns: [], json: [] }])),
    ).toThrow(/A table name/u);
    expect(() => readPlainArchive(plainZip({ ...exportWith(), format: 1 }, []))).toThrow(
      RestoreError,
    );
    const { tables } = exportWith();
    const { clients: _clients, ...withoutClients } = tables;
    expect(() =>
      readPlainArchive(
        plainZip({ format: EXPORT_FORMAT_VERSION, ...exportWith(), tables: withoutClients }, []),
      ),
    ).toThrow(/no clients table/u);
  });

  it('refuses an object listed but absent or short, and one present but not listed', () => {
    const body = { format: EXPORT_FORMAT_VERSION, ...exportWith() };
    expect(() =>
      readPlainArchive(
        plainZip(body, [{ key: 'k', contentType: 'x', bytes: 2 }], {
          'files/k': new Uint8Array(1),
        }),
      ),
    ).toThrow(/not in the archive whole/u);
    expect(() =>
      readPlainArchive(plainZip(body, [], { 'files/stray': new Uint8Array(1) })),
    ).toThrow(/files\/stray is in the archive but not in files.json/u);
  });
});

describe('restoreStatements', () => {
  const ORG = '00000000-0000-4000-8000-0000000000aa';
  const TARGET = { organizationId: ORG, organizationName: 'Harbor IT' };
  const ORG_LITERAL = `'${ORG}'`;

  it('defers foreign keys, guards the other organizations, empties last first, and files each row', () => {
    const statements = restoreStatements(
      exportWith({ clients: [CLIENT] }),
      TABLES,
      new Map(),
      TARGET,
    );
    expect(statements[0]).toBe('PRAGMA defer_foreign_keys = true');
    expect(statements[1]).toBe(
      'CREATE TABLE _restore_guard (alone INTEGER NOT NULL CHECK (alone = 1))',
    );
    expect(statements[2]).toContain(
      `EXISTS (SELECT 1 FROM organizations WHERE id = ${ORG_LITERAL})`,
    );
    expect(statements[2]).toContain(
      `NOT EXISTS (SELECT 1 FROM clients WHERE organization_id IS NOT ${ORG_LITERAL})`,
    );
    expect(statements[2]).toContain(
      `NOT EXISTS (SELECT 1 FROM memberships WHERE organization_id IS NOT ${ORG_LITERAL})`,
    );
    expect(statements[4]).toMatch(/^CREATE TABLE _restore_values/u);
    const deletes = statements.filter((statement) => statement.startsWith('DELETE FROM '));
    // The target's memberships, then every exported table.
    expect(deletes).toHaveLength(TABLES.length + 1);
    expect(deletes[0]).toBe(`DELETE FROM memberships WHERE organization_id = ${ORG_LITERAL}`);
    expect(deletes).toContain(`DELETE FROM clients WHERE organization_id = ${ORG_LITERAL}`);
    expect(deletes).toContain(
      `DELETE FROM organization_naming WHERE organization_id = ${ORG_LITERAL}`,
    );
    expect(deletes).toContain('DELETE FROM properties');
    // Nothing is emptied before the guard has passed.
    expect(
      statements.findIndex((statement) => statement.startsWith('DELETE FROM ')),
    ).toBeGreaterThan(3);
    expect(statements).toContain(
      `INSERT INTO clients (id, identifier, name, created_at, updated_at, archived_at, archived_by, organization_id) VALUES ('c1', 'ACM', 'O''Brien & Sons', '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', NULL, NULL, ${ORG_LITERAL})`,
    );
    expect(statements.at(-2)).toBe(
      `UPDATE organizations SET name = 'Harbor IT' WHERE id = ${ORG_LITERAL}`,
    );
    expect(statements.at(-1)).toBe('DROP TABLE _restore_values');
    expect(restoreSql(['A', 'B'])).toBe('A;\nB;\n');
  });

  it('writes JSON columns back as JSON text, gives each account its hash, and its membership back', () => {
    const account = {
      avatarKey: null,
      clientScope: null,
      portal: 0,
      createdAt: 'a',
      updatedAt: 'b',
    };
    const statements = restoreStatements(
      exportWith({
        organization_naming: [
          {
            separator: '-',
            pad: 2,
            enforced: 1,
            prefixes: { room: 'R' },
            createdAt: 'a',
            updatedAt: 'a',
          },
        ],
        users: [
          { id: 'u1', username: 'owner', role: 'owner', field: 0, revealGranted: 0, ...account },
          { id: 'u2', username: 'tech', role: 'user', field: 1, revealGranted: 1, ...account },
        ],
      }),
      TABLES,
      new Map([
        ['u1', 'pbkdf2-sha256$x'],
        ['u2', 'pbkdf2-sha256$y'],
      ]),
      TARGET,
    );
    expect(statements).toContain(
      `INSERT INTO organization_naming (separator, pad, enforced, prefixes, created_at, updated_at, organization_id) VALUES ('-', 2, 1, '{"room":"R"}', 'a', 'a', ${ORG_LITERAL})`,
    );
    // The account keeps the plain role; the membership says what it is.
    expect(statements).toContain(
      "INSERT INTO users (id, username, avatar_key, created_at, updated_at, password_hash, role) VALUES ('u1', 'owner', NULL, 'a', 'b', 'pbkdf2-sha256$x', 'user')",
    );
    expect(statements).toContain(
      `INSERT INTO memberships (organization_id, user_id, created_at, updated_at, role, client_scope, portal, field, reveal_granted) VALUES (${ORG_LITERAL}, 'u1', 'a', 'b', 'owner', NULL, 0, 0, 0)`,
    );
    // A field seat comes back a field seat, with its grant.
    expect(statements).toContain(
      `INSERT INTO memberships (organization_id, user_id, created_at, updated_at, role, client_scope, portal, field, reveal_granted) VALUES (${ORG_LITERAL}, 'u2', 'a', 'b', 'user', NULL, 0, 1, 1)`,
    );
    const accounts = statements.filter((statement) => statement.startsWith('INSERT INTO users'));
    expect(accounts.join('\n')).not.toMatch(/field|reveal_granted|client_scope|portal/u);
  });

  it('builds a value past the literal limit in pieces, never splitting a character', () => {
    const long = `${'é'.repeat(RESTORE_LITERAL_MAX_BYTES)}x`;
    const statements = restoreStatements(
      exportWith({ clients: [{ ...CLIENT, name: long }] }),
      TABLES,
      new Map(),
      TARGET,
    );
    const first = "INSERT INTO _restore_values (k, v) VALUES ('v1', '";
    const more = "UPDATE _restore_values SET v = v || '";
    const setup = statements.filter(
      (statement) => statement.startsWith(first) || statement.startsWith(more),
    );
    expect(setup.length).toBeGreaterThan(1);
    expect(statements.every((statement) => encoder.encode(statement).length < 100_000)).toBe(true);
    const insert = statements.find((statement) => statement.startsWith('INSERT INTO clients'));
    expect(insert).toContain("(SELECT v FROM _restore_values WHERE k = 'v1')");
    const pieces = setup.map((statement) =>
      statement.startsWith(first)
        ? statement.slice(first.length, -"')".length)
        : statement.slice(more.length, -"' WHERE k = 'v1'".length),
    );
    expect(pieces.every((piece) => encoder.encode(piece).length <= RESTORE_LITERAL_MAX_BYTES)).toBe(
      true,
    );
    expect(pieces.join('')).toBe(long);
  });

  it('writes the keyless tables, booleans, and refuses what it cannot write honestly', () => {
    const statements = restoreStatements(
      exportWith({
        switch_stack_members: [{ stackId: 's', itemId: 'i', position: 1, isMaster: true }],
      }),
      TABLES,
      new Map(),
      TARGET,
    );
    expect(statements).toContain(
      "INSERT INTO switch_stack_members (stack_id, item_id, position, is_master) VALUES ('s', 'i', 1, 1)",
    );
    const restoring = (rows: Readonly<Record<string, readonly ArchiveRow[]>>, hashes = new Map()) =>
      restoreStatements(exportWith(rows), TABLES, hashes, TARGET);
    expect(() => restoring({ users: [{ id: 'u9', username: 'x' }] })).toThrow(
      /No password hash was given for the account x/u,
    );
    expect(() =>
      restoring({ users: [{ id: 'u9', username: 'x', role: 'user' }] }, new Map([['u9', 'h']])),
    ).toThrow(/The account x carries no client_scope/u);
    expect(() => restoring({ clients: [{ ...CLIENT, colour: 'red' }] })).toThrow(
      /clients has no column colour/u,
    );
    expect(() => restoring({ clients: [{ ...CLIENT, name: Number.NaN }] })).toThrow(/not finite/u);
    const { tables } = exportWith();
    const { clients: _clients, ...rest } = tables;
    expect(() =>
      restoreStatements({ ...exportWith(), tables: rest }, TABLES, new Map(), TARGET),
    ).toThrow(/no clients table/u);
  });
});

describe('contents', () => {
  it('names each stored object once, from every column that holds one, and counts the rows', () => {
    const body = {
      format: EXPORT_FORMAT_VERSION,
      ...exportWith({
        photos: [
          { r2Key: 'p/1.jpg', thumbKey: 'p/1-t.jpg' },
          { r2Key: 'p/1.jpg', thumbKey: '' },
        ],
        users: [{ avatarKey: null }, { avatarKey: 'a/u.png' }],
        organization_report_settings: [{ logoKey: 'logo.png' }],
      }),
    };
    expect(objectKeysOf(body)).toEqual(['logo.png', 'p/1.jpg', 'p/1-t.jpg', 'a/u.png']);
    expect(exportCounts(body)).toEqual({ tables: TABLES.length, rows: 5 });
  });
});
