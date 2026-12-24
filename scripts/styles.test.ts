// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// A stylesheet that names a custom property nobody sets, or a component that
// asks a CSS module for a class it does not have, fails silently: the browser
// drops the declaration, `undefined` drops the class, and the page is a little
// wrong with no error anywhere. This holds the two sides to each other.

const ROOT = path.resolve(import.meta.dirname, '..');
const SOURCE = /(?<!\.test)\.(?:css|ts|tsx)$/u;

/** Each source file under `src/` and `site/`, by its path from the root. */
function sources(): Map<string, string> {
  const files = new Map<string, string>();
  for (const root of ['src', 'site/src', 'site/styles']) {
    const directory = path.join(ROOT, root);
    for (const name of readdirSync(directory, { recursive: true, encoding: 'utf8' })) {
      if (SOURCE.test(name)) {
        const file = path.posix.join(root, name.replaceAll(path.sep, '/'));
        files.set(file, readFileSync(path.join(ROOT, file), 'utf8'));
      }
    }
  }
  return files;
}

const FILES = sources();

/** Every match's first group, in one file. */
function named(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map((match) => match[1] ?? '');
}

describe('styles', () => {
  it('set every custom property a stylesheet reads without a fallback', () => {
    // `--x: 1px` in a stylesheet, `'--x': width` in a style object, or `setProperty('--x', …)`.
    const set = new Set(
      [...FILES.values()].flatMap((text) => [
        ...named(text, /(--[\w-]+)'?\s*:/gu),
        ...named(text, /setProperty\(\s*'(--[\w-]+)'/gu),
      ]),
    );
    const unset = [...FILES].flatMap(([file, text]) =>
      named(text, /var\(\s*(--[\w-]+)\s*\)/gu)
        .filter((property) => !set.has(property))
        .map((property) => `${file}: ${property}`),
    );
    expect(unset.join('\n')).toBe('');
  });

  it('have every class a component asks its CSS module for', () => {
    const missing = [...FILES].flatMap(([file, text]) =>
      [...text.matchAll(/^import (\w+) from '([^']+\.module\.css)';$/gmu)].flatMap(
        ([, local = '', specifier = '']) => {
          const css = FILES.get(path.posix.join(path.posix.dirname(file), specifier)) ?? '';
          const classes = new Set(named(css, /\.([A-Za-z][\w-]*)/gu));
          return named(text, new RegExp(String.raw`\b${local}\['([\w-]+)'\]`, 'gu'))
            .filter((name) => !classes.has(name))
            .map((name) => `${file}: ${specifier} .${name}`);
        },
      ),
    );
    expect(missing.join('\n')).toBe('');
  });
});
