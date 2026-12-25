// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Restore a backup archive (docs/runbooks/restore-from-backup.md).
//
//   node scripts/backup-restore.ts --archive <backup-….enc> --manifest <backup-….manifest.json>
//        --out <empty folder> --owner-password-hash <hash>
//        [--apply-database <d1 name>] [--upload-bucket <r2 name>]
//        [--local [--persist-to <state dir>] | --remote]
//
// The passphrase is read from BACKUP_PASSPHRASE, or from the file named by
// --passphrase-file, never from the command line (it would sit in the shell's
// history). The script:
//
//   1. checks the archive's size and every part's SHA-256 against the manifest,
//      then opens each part with the passphrase (worker/backup/archive.ts);
//   2. writes what the archive holds into --out: export.json (the full
//      export), files.json, and every stored object under files/<key>;
//   3. writes restore.sql, which loads the export into a freshly migrated D1
//      database (worker/backup/restore.ts). An archive is one organization's
//      (backup-archive/2): its rows are filed under the
//      database's own organization (DEFAULT_ORGANIZATION_ID, which every
//      migrated database has), which takes the archive's organization's name,
//      and every account becomes its member again with the role, client
//      scope, portal flag, and field seat it had. restore.sql refuses a
//      database that holds a client or a member of any other organization
//      before it deletes anything. The owner account gets the hash given with
//      --owner-password-hash — the new deployment's AUTH_PASSWORD_HASH, so the
//      owner signs in with the new login — and every other account a hash of
//      a random password nobody holds, so a manager sets each a new one (or
//      they reset it by email);
//   4. with --apply-database, runs restore.sql through `wrangler d1 execute`;
//      with --upload-bucket, puts every object back through
//      `wrangler r2 object put` with the content type it was stored with,
//      several at a time to a remote bucket, trying one that fails again
//      before giving up on it.
//      --local (with --persist-to for a state folder) or --remote picks where.
//
// Runs directly under Node 24 (type stripping), which is why every relative
// import carries its .ts extension; it reuses the Worker's own archive,
// restore, and password code, so what it reads is exactly what the Worker wrote.

import { randomBytes } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import * as z from 'zod/mini';
import { DEFAULT_ORGANIZATION_ID } from '../shared/constants.ts';
import { backupManifestSchema } from '../shared/schemas/backup.ts';
import { hashPassword } from '../worker/auth/password.ts';
import { type ArchiveSource, openArchive } from '../worker/backup/archive.ts';
import { readPlainArchive, restoreSql, restoreStatements } from '../worker/backup/restore.ts';
import { atOnce } from './at-once.ts';
import { runWrangler, startWrangler } from './deploy-config.ts';

const RANDOM_PASSWORD_BYTES = 24;
/** How much of a failed wrangler command the message repeats: the command and its first argument. */
const COMMAND_WORDS_SHOWN = 3;
/** Each file is one wrangler command of a second or more, so several go up at a time. */
const REMOTE_UPLOADS = 8;
/** A local state folder is one database file, which one command at a time may write. */
const LOCAL_UPLOADS = 1;
const UPLOAD_TRIES = 3;
/** How often the upload says how far it is, in files. */
const UPLOADS_PER_LINE = 100;

const { values } = parseArgs({
  options: {
    archive: { type: 'string' },
    manifest: { type: 'string' },
    out: { type: 'string' },
    'owner-password-hash': { type: 'string' },
    'passphrase-file': { type: 'string' },
    'apply-database': { type: 'string' },
    'upload-bucket': { type: 'string' },
    local: { type: 'boolean', default: false },
    remote: { type: 'boolean', default: false },
    'persist-to': { type: 'string' },
  },
});

function fail(message: string): never {
  throw new Error(`backup-restore: ${message}`);
}

function required(name: 'archive' | 'manifest' | 'out' | 'owner-password-hash'): string {
  const value = values[name];
  if (value === undefined || value === '') {
    fail(`--${name} is required`);
  }
  return value;
}

function passphrase(): string {
  const file = values['passphrase-file'];
  const text = file === undefined ? process.env['BACKUP_PASSPHRASE'] : readFileSync(file, 'utf8');
  if (text === undefined || text === '') {
    fail('set BACKUP_PASSPHRASE, or name a file holding the passphrase with --passphrase-file');
  }
  // A passphrase file usually ends with a newline the editor added; the passphrase never does.
  return text.replace(/\r?\n$/u, '');
}

/** Where wrangler should act: `--local [--persist-to dir]` or `--remote`, as asked. */
function wranglerWhere(): string[] {
  if (values.local === values.remote) {
    fail('say where to restore: --local or --remote');
  }
  if (values.remote) {
    return ['--remote'];
  }
  const persist = values['persist-to'];
  return persist === undefined ? ['--local'] : ['--local', '--persist-to', persist];
}

function wrangler(args: readonly string[]): void {
  if (runWrangler(args) !== 0) {
    fail(`wrangler ${args.slice(0, COMMAND_WORDS_SHOWN).join(' ')} … failed`);
  }
}

/** The object's path under files/, refused if the key would climb out of it. */
function filePath(filesDir: string, key: string): string {
  const target = path.resolve(filesDir, key);
  if (!target.startsWith(`${filesDir}${path.sep}`)) {
    fail(`refusing an object key that leaves the files folder: ${key}`);
  }
  return target;
}

/** The archive's bytes from an open file, a part at a time (`ArchiveSource` says why). */
function fileSource(file: number): ArchiveSource {
  return {
    bytes: fstatSync(file).size,
    read: (offset, length) => {
      const part = new Uint8Array(length);
      let filled = 0;
      while (filled < length) {
        const read = readSync(file, part, filled, length - filled, offset + filled);
        if (read === 0) {
          fail('the archive ended early; copy it again');
        }
        filled += read;
      }
      return part;
    },
  };
}

const out = path.resolve(required('out'));
if (existsSync(out) && readdirSync(out).length > 0) {
  fail(`${out} is not empty; give an empty or new folder`);
}
const manifest = z.parse(
  backupManifestSchema,
  JSON.parse(readFileSync(required('manifest'), 'utf8')),
);
const archive = openSync(required('archive'), 'r');
const ownerHash = required('owner-password-hash');

console.info(
  `Opening ${String(manifest.parts.length)} part(s) of ${manifest.organization.name}'s data, written ${manifest.createdAt} by ${manifest.app}…`,
);
const plain = await openArchive(manifest, fileSource(archive), passphrase());
closeSync(archive);
const { body, tables, files } = readPlainArchive(plain);

const filesDir = path.join(out, 'files');
mkdirSync(filesDir, { recursive: true });
writeFileSync(path.join(out, 'export.json'), JSON.stringify(body, null, 2));
writeFileSync(
  path.join(out, 'files.json'),
  JSON.stringify(
    files.map(({ key, contentType, bytes }) => ({ key, contentType, bytes })),
    null,
    2,
  ),
);
for (const file of files) {
  const target = filePath(filesDir, file.key);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, file.data);
}

const hashes = new Map<string, string>();
for (const user of body.tables['users'] ?? []) {
  const id = String(user['id']);
  hashes.set(
    id,
    user['role'] === 'owner'
      ? ownerHash
      : await hashPassword(randomBytes(RANDOM_PASSWORD_BYTES).toString('base64url')),
  );
}
const sqlFile = path.join(out, 'restore.sql');
writeFileSync(
  sqlFile,
  restoreSql(
    restoreStatements(body, tables, hashes, {
      organizationId: DEFAULT_ORGANIZATION_ID,
      organizationName: manifest.organization.name,
    }),
  ),
);
const rows = Object.values(body.tables).reduce((sum, table) => sum + table.length, 0);
console.info(
  `Wrote ${String(rows)} rows to ${sqlFile} and ${String(files.length)} file(s) under ${filesDir}.`,
);
if (manifest.contents.missing.length > 0) {
  console.warn(
    `${String(manifest.contents.missing.length)} object(s) the export names were not in storage when the backup ran; the manifest lists them.`,
  );
}

const database = values['apply-database'];
const bucket = values['upload-bucket'];
if (database !== undefined || bucket !== undefined) {
  const where = wranglerWhere();
  if (database !== undefined) {
    wrangler(['d1', 'execute', database, '--file', sqlFile, '--yes', ...where]);
  }
  if (bucket !== undefined) {
    let sent = 0;
    const turns = {
      limit: values.remote ? REMOTE_UPLOADS : LOCAL_UPLOADS,
      tries: UPLOAD_TRIES,
    };
    const failed = await atOnce(files, turns, async (file) => {
      const code = await startWrangler([
        'r2',
        'object',
        'put',
        `${bucket}/${file.key}`,
        '--file',
        filePath(filesDir, file.key),
        '--content-type',
        file.contentType,
        ...where,
      ]);
      if (code !== 0) {
        return false;
      }
      sent += 1;
      if (sent % UPLOADS_PER_LINE === 0 || sent === files.length) {
        console.info(`${String(sent)} of ${String(files.length)} file(s) uploaded.`);
      }
      return true;
    });
    if (failed.length > 0) {
      fail(
        `${String(failed.length)} file(s) did not upload; put each one back as the runbook's step 3 shows:\n${failed.map(({ key }) => key).join('\n')}`,
      );
    }
  }
  console.info('Restored.');
}
