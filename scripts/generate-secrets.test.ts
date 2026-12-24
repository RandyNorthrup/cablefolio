// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { describeChange, loginNote, setVars, varValue } from './secrets-file.ts';

// The secrets command run as the README runs it, against throwaway files in
// a temporary directory: `--force` replaces what it says it replaces and
// keeps every other line of .dev.vars, because pushing that file with
// `npm run secrets:push` overwrites the Worker's secrets — a dropped
// CREDENTIAL_KEY would leave every sealed value unreadable, and a dropped
// MAIL_FROM or MAPBOX_TOKEN would switch mail or maps off in production.

const SCRIPT = path.join(import.meta.dirname, 'generate-secrets.ts');

// Each run starts Node on the script, several times a test: two to four
// seconds alone, and past the default five beside the client suite (the
// refusals' test was seen at over five). The ceiling is not a delay.
vi.setConfig({ testTimeout: 30_000 });

// Stand-ins for the values a real file holds; none of them is a secret.
const KEPT_LINES = [
  'CREDENTIAL_KEY=current-key-stand-in',
  'CREDENTIAL_KEY_PREVIOUS=previous-key-stand-in',
  'MAIL_FROM=Northwind Docs <no-reply@example.com>',
  'MAPBOX_TOKEN=pk.stand-in',
  'SOMETHING_ELSE=added by hand',
];
const EXISTING = [
  '# Generated 2026-09-01T00:00:00.000Z by scripts/generate-secrets.ts — do not commit.',
  'AUTH_USERNAME=randy',
  'AUTH_PASSWORD_HASH=pbkdf2-sha256$100000$old-salt$old-hash',
  'SESSION_SECRET=old-session-secret',
  ...KEPT_LINES,
  '',
].join('\n');

interface Run {
  readonly dir: string;
  readonly vars: string;
  readonly output: string;
}

/** Run the command in a fresh directory, over `existing` when given; what it wrote and said. */
function run(args: readonly string[], existing: string | null = EXISTING): Run {
  const dir = mkdtempSync(path.join(tmpdir(), 'secrets-'));
  const varsFile = path.join(dir, '.dev.vars');
  if (existing !== null) {
    writeFileSync(varsFile, existing);
  }
  const result = spawnSync(
    process.execPath,
    [SCRIPT, '--out', varsFile, '--login-file', path.join(dir, 'LOGIN.local.md'), ...args],
    { cwd: dir, encoding: 'utf8' },
  );
  if (result.status !== 0) {
    throw new Error(result.stderr);
  }
  // What it tells its operator goes to stderr; stdout is kept for --print-env.
  return { dir, vars: readFileSync(varsFile, 'utf8'), output: result.stderr };
}

/** The value a .dev.vars text gives a key, or undefined when it has none. */
function valueOf(vars: string, key: string): string | undefined {
  return vars
    .split('\n')
    .find((line) => line.startsWith(`${key}=`))
    ?.slice(key.length + 1);
}

describe('generate-secrets --force', () => {
  it('rotates the session secret and keeps every other line of the file as it was', () => {
    const { dir, vars, output } = run(['--force']);
    expect(valueOf(vars, 'SESSION_SECRET')).not.toBe('old-session-secret');
    expect(valueOf(vars, 'SESSION_SECRET')).toMatch(/^[\w-]{43}$/u);
    for (const line of KEPT_LINES) {
      expect(vars.split('\n')).toContain(line);
    }
    // The login it was not asked to replace is the login the file had.
    expect(valueOf(vars, 'AUTH_USERNAME')).toBe('randy');
    expect(valueOf(vars, 'AUTH_PASSWORD_HASH')).toBe('pbkdf2-sha256$100000$old-salt$old-hash');
    // No new password was made, so no file claims to hold one.
    expect(existsSync(path.join(dir, 'LOGIN.local.md'))).toBe(false);
    expect(existsSync(path.join(dir, '.env.e2e'))).toBe(false);
    // It says exactly what it set and what it kept, and never a value.
    expect(output).toContain(
      'set SESSION_SECRET; kept AUTH_USERNAME, AUTH_PASSWORD_HASH, CREDENTIAL_KEY, CREDENTIAL_KEY_PREVIOUS, MAIL_FROM, MAPBOX_TOKEN, SOMETHING_ELSE unchanged.',
    );
    expect(output).not.toContain(valueOf(vars, 'SESSION_SECRET'));
  });

  it('replaces the seed login only when asked, keeping the keys and saying what the login can do', () => {
    const { dir, vars, output } = run(['--force', '--new-login']);
    expect(valueOf(vars, 'AUTH_PASSWORD_HASH')).toMatch(/^pbkdf2-sha256\$/u);
    expect(valueOf(vars, 'AUTH_PASSWORD_HASH')).not.toContain('old-hash');
    expect(valueOf(vars, 'AUTH_USERNAME')).toBe('randy');
    for (const line of KEPT_LINES) {
      expect(vars.split('\n')).toContain(line);
    }
    expect(output).toContain('set AUTH_PASSWORD_HASH, SESSION_SECRET; kept AUTH_USERNAME,');
    const note = readFileSync(path.join(dir, 'LOGIN.local.md'), 'utf8');
    expect(note).toContain('database that has no accounts yet');
    expect(readFileSync(path.join(dir, '.env.e2e'), 'utf8')).toMatch(/^E2E_USERNAME=randy\n/u);
    expect(output).toContain('creates the owner only on a database with no accounts yet');
  });

  it('refuses to touch an existing file without --force, and a CI print without a new login', () => {
    expect(() => run([])).toThrow(/already exists\. Re-run with --force/u);
    expect(() => run(['--force', '--print-env'])).toThrow(/--print-env prints a new login/u);
  });

  it('writes every key on a first run, the credential key included', () => {
    const { dir, vars } = run([], null);
    for (const key of ['AUTH_USERNAME', 'AUTH_PASSWORD_HASH', 'SESSION_SECRET', 'CREDENTIAL_KEY']) {
      expect({ key, set: (valueOf(vars, key) ?? '') !== '' }).toEqual({ key, set: true });
    }
    expect(vars.startsWith('# Generated ')).toBe(true);
    expect(vars.endsWith('\n')).toBe(true);
    expect(existsSync(path.join(dir, 'LOGIN.local.md'))).toBe(true);
  });
});

describe('setVars', () => {
  it('replaces the given keys in place, appends missing ones, and keeps every other line', () => {
    const change = setVars(
      '# comment\nA=1\n\nB=2\nA=3\n',
      new Map([
        ['A', 'new'],
        ['C', 'added'],
      ]),
    );
    // Both lines of a key given twice get the new value, so either reader agrees.
    expect(change.text).toBe('# comment\nA=new\n\nB=2\nA=new\nC=added\n');
    expect(change.rotated).toEqual(['A', 'C']);
    expect(change.kept).toEqual(['B']);
  });

  it('keeps a file’s CRLF line endings and its lack of a final newline', () => {
    expect(setVars('A=1\r\nB=2\r\n', new Map([['A', 'x']])).text).toBe('A=x\r\nB=2\r\n');
    expect(setVars('A=1', new Map([['B', 'y']])).text).toBe('A=1\nB=y');
  });

  it('reads the value a reader would take: the last assignment, or null', () => {
    expect(varValue('A=1\r\nA=two=2\n', 'A')).toBe('two=2');
    expect(varValue('# A=1\nAB=2\n', 'A')).toBeNull();
  });
});

describe('the words a run leaves behind', () => {
  it('says the login only seeds the owner, and never that a push makes it work in production', () => {
    const note = loginNote('randy', 'pw', '2026-11-11T00:00:00.000Z', 'Northwind Docs');
    expect(note.split('\n', 1)).toEqual(['# Northwind Docs login']);
    expect(note).toContain('creates the owner account the first time anyone signs in');
    expect(note).toContain('Once an owner exists');
    expect(note).not.toContain('in production\nafter `npm run secrets:push`');
  });

  it('names the keys it set and kept', () => {
    const fresh = { text: '', rotated: ['A', 'B'], kept: [] };
    expect(describeChange('.dev.vars', fresh)).toBe('.dev.vars: set A, B.');
    expect(describeChange('.dev.vars', { ...fresh, kept: ['C'] })).toBe(
      '.dev.vars: set A, B; kept C unchanged.',
    );
  });
});
