// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import packageJson from '../package.json' with { type: 'json' };
import { NOTICES_FILE, noticesText } from './third-party-notices.ts';

const published = readFileSync(path.join(import.meta.dirname, '..', NOTICES_FILE), 'utf8');

describe('the third-party notices', () => {
  it('are what `npm run notices` writes for the installed packages', () => {
    expect(published === noticesText(), 'run `npm run notices` and commit the result').toBe(true);
  });

  it('name every runtime dependency at its installed version', () => {
    for (const [name, version] of Object.entries(packageJson.dependencies)) {
      expect(published).toContain(`\n${name} ${version}\n`);
    }
  });
});
