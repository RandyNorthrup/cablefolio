// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Every source file says whose it is and under which license, in the form
// SPDX tools read (CONTRIBUTING.md).

const ROOT = path.join(import.meta.dirname, '..');
const SOURCE = /\.(?:ts|tsx|mjs|css|sql|jsonc|sh|yml)$/u;
/** Written by Wrangler, and not ours. */
const GENERATED = 'worker-configuration.d.ts';
const LICENSE = 'SPDX-License-Identifier: AGPL-3.0-only';
const COPYRIGHT = 'SPDX-FileCopyrightText: ';
/** The lines are at the top: a script's `#!` line may come first. */
const TOP_LINES = 3;

function withoutHeader(): readonly string[] {
  return execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '--deduplicate'],
    { cwd: ROOT, encoding: 'utf8' },
  )
    .split('\n')
    .filter((file) => SOURCE.test(file) && !file.endsWith(GENERATED))
    .filter((file) => existsSync(path.join(ROOT, file)))
    .filter((file) => {
      const top = readFileSync(path.join(ROOT, file), 'utf8').split('\n', TOP_LINES).join('\n');
      return !top.includes(LICENSE) || !top.includes(COPYRIGHT);
    });
}

describe('the license lines', () => {
  it('open every source file', () => {
    expect(withoutHeader()).toEqual([]);
  });
});
