// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Every directive that switches a check off has a row in docs/exceptions.md
// (AGENTS.md), and every row there still has its directive.

const ROOT = path.join(import.meta.dirname, '..');
const LEDGER = readFileSync(path.join(ROOT, 'docs', 'exceptions.md'), 'utf8');
/** A comment that opens with a directive, so that prose about one does not count. */
const DIRECTIVE = /(?:\/\/|\/\*|\{\/\*)\s*(?:eslint-disable|stylelint-disable|@ts-|nosemgrep)/u;
const SOURCE = /\.(?:ts|tsx|mjs|css)$/u;

/** The tracked files and the new ones git would track, as this checkout has them. */
function sources(): readonly string[] {
  const listed = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '--deduplicate'],
    { cwd: ROOT, encoding: 'utf8' },
  );
  return listed.split('\n').filter((file) => SOURCE.test(file) && !file.endsWith('.d.ts'));
}

function switchedOff(): readonly string[] {
  const found: string[] = [];
  for (const file of sources()) {
    let text: string;
    try {
      text = readFileSync(path.join(ROOT, file), 'utf8');
    } catch (error) {
      // Deleted here and not yet committed: git still lists it.
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        continue;
      }
      throw error;
    }
    if (DIRECTIVE.test(text)) {
      found.push(file);
    }
  }
  return found.toSorted();
}

/** The files the first table of the ledger names. */
function recorded(): readonly string[] {
  const table = LEDGER.slice(
    LEDGER.indexOf('## In the code'),
    LEDGER.indexOf('## In the configuration'),
  );
  return [...table.matchAll(/^\| `([^`]+)`/gmu)].map((row) => row[1] ?? '').toSorted();
}

describe('docs/exceptions.md', () => {
  it('has a row for every file that switches a check off, and no others', () => {
    expect(switchedOff()).toEqual(recorded());
  });
});
