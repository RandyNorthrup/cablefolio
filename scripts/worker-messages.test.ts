// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { WORKER_EN } from '../shared/i18n/locales/en/worker.ts';

// The refusals the Worker writes as plain text are looked up in its catalog by
// their English words (worker/i18n.ts), so one the catalog does not hold would
// stay in English for a reader of another language, with nothing to show it.

const ROOT = path.join(import.meta.dirname, '..');
const REFUSAL =
  /\b(?:forbidden|conflict|invalid|badRequest|unavailable)\(\s*'(?<text>(?:[^'\\]|\\.)*)'/gu;

function sources(folder: string): string[] {
  return readdirSync(path.join(ROOT, folder), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .map((file) => readFileSync(path.join(ROOT, folder, file), 'utf8'));
}

describe('the Worker message catalog', () => {
  it('holds every refusal the Worker writes as plain text', () => {
    const held = new Set<string>(Object.values(WORKER_EN));
    const missing = sources('worker')
      .flatMap((source) =>
        [...source.matchAll(REFUSAL)].map((match) => match.groups?.['text'] ?? ''),
      )
      .filter((text) => !held.has(text));
    expect(missing.join('\n')).toBe('');
  });
});
