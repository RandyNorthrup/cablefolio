// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// What the deploy publishes as static assets is everything Vite writes to
// dist/client, less what public/.assetsignore names. Until 3.2.1 the build
// wrote source maps beside every chunk and the deploy uploaded them, so
// /assets/*.js.map served the client's original TypeScript, comments and
// all, to anyone. Maps are now written 'hidden' (no sourceMappingURL in the
// bundles) and never uploaded.

const ROOT = path.join(import.meta.dirname, '..');

/** The patterns of a gitignore-syntax file: no comments, no blank lines. */
function patterns(file: string): string[] {
  return readFileSync(path.join(ROOT, file), 'utf8')
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
}

describe('published assets', () => {
  it('leave every source map out of the deploy', () => {
    expect(patterns('public/.assetsignore')).toContain('*.map');
  });

  it('build source maps hidden, so no bundle names a map', () => {
    const config = readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
    expect(config).toMatch(/^\s*sourcemap: 'hidden',$/mu);
  });
});
