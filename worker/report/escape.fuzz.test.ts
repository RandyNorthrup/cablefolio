// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { escapeHtml } from './escape.ts';

// Reports, share pages, and mail put people's text into HTML through this one
// function, so whatever the text, a browser has to read back that text and
// nothing else.

const hostile = fc.string({
  unit: fc.oneof(
    fc.constantFrom('<', '>', '"', "'", '&', '/', '=', ';', 'script', 'amp', '#39'),
    fc.string({ minLength: 1, maxLength: 1 }),
  ),
  maxLength: 40,
});

const ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
};

/** What a browser makes of the five entities the escaper writes. */
function unescape(html: string): string {
  return html.replaceAll(/&(?:amp|lt|gt|quot|#39);/gu, (entity) => ENTITIES[entity] ?? entity);
}

describe('escapeHtml, fuzzed', () => {
  it('leaves nothing that could open a tag, or end an attribute', async () => {
    await fc.assert(
      fc.property(hostile, (text) => {
        expect(escapeHtml(text)).not.toMatch(/[<>"']|&(?!(?:amp|lt|gt|quot|#39);)/u);
      }),
    );
  });

  it('loses nothing', async () => {
    await fc.assert(
      fc.property(hostile, (text) => {
        expect(unescape(escapeHtml(text))).toBe(text);
      }),
    );
  });
});
