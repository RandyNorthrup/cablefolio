// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIRST_LOAD_EN } from '../shared/i18n/locales/en/first-load.ts';

// What a browser must load before the sign-in page can be drawn. One import of
// the wrong module puts the whole message catalog in it, or the engine behind
// the offline copy, and nothing looks different except that the page opens
// later: it went from 152 to 230 KB that way before 4.0.0.

const ROOT = path.resolve(import.meta.dirname, '..');
const APP_CATALOG = 'shared/i18n/locales/en/app.ts';
/** An import or re-export that is still there once the types are gone. */
const STATIC_IMPORT = /^(?:import|export) (?!type )(?:[^;]*? from )?'(\.[^']+\.tsx?)';/gmu;

/** Every module `entry` loads before it runs, each with the module that asked for it. */
function loadedWith(entry: string): Map<string, string> {
  const askedBy = new Map([[entry, 'index.html']]);
  for (const file of askedBy.keys()) {
    const source = readFileSync(path.join(ROOT, file), 'utf8');
    for (const [, specifier = ''] of source.matchAll(STATIC_IMPORT)) {
      const target = path.posix.join(path.posix.dirname(file), specifier);
      if (!askedBy.has(target)) {
        askedBy.set(target, file);
      }
    }
  }
  return askedBy;
}

describe('the first script', () => {
  const modules = loadedWith('src/main.tsx');

  it('carries the sign-in page and its own messages', () => {
    expect([...modules.keys()]).toEqual(
      expect.arrayContaining([
        'src/pages/LoginPage.tsx',
        'shared/i18n/locales/en/first-load.ts',
        'src/offline/stop.ts',
      ]),
    );
  });

  it.each([
    APP_CATALOG,
    'src/authenticated/AuthenticatedApp.tsx',
    'src/offline/bundle.ts',
    'shared/status-marks.ts',
    'src/pages/SignupPage.tsx',
  ])('leaves %s to be loaded when it is needed', (module) => {
    const askedBy = modules.get(module);
    expect(askedBy, `${module} is imported by ${String(askedBy)}`).toBeUndefined();
  });

  it('shares no message with the rest of the catalog, where the second would win', () => {
    const rest = readFileSync(path.join(ROOT, APP_CATALOG), 'utf8');
    const twice = Object.keys(FIRST_LOAD_EN).filter((id) => rest.includes(`\n  '${id}':`));
    expect(twice).toEqual([]);
  });
});
