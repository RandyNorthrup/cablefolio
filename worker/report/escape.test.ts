// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { escapeHtml, escapeKeepingWords } from './escape.ts';

describe('escapeHtml', () => {
  it('escapes every character that could open markup or end an attribute', () => {
    expect(escapeHtml(`<a href="x">Tom's & co</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;Tom&#39;s &amp; co&lt;/a&gt;',
    );
  });
});

// On a phone the report's IDs and phone numbers broke after their hyphen,
// "CBL-/0001" and "555-/0101".
describe('escapeKeepingWords', () => {
  it('holds a short hyphenated word on one line and escapes the rest', () => {
    expect(escapeKeepingWords('CBL-0001 → <AP>')).toBe(
      '<span class="nobr">CBL-0001</span> → &lt;AP&gt;',
    );
    expect(escapeKeepingWords('Call 555-0101 & ask')).toBe(
      'Call <span class="nobr">555-0101</span> &amp; ask',
    );
  });

  it('escapes the word it holds', () => {
    expect(escapeKeepingWords('8841-<2207>')).toBe('<span class="nobr">8841-&lt;2207&gt;</span>');
  });

  it('leaves plain words, a lone dash, and a long hyphenated run free to break', () => {
    expect(escapeKeepingWords('Front desk - main')).toBe('Front desk - main');
    const long = 'frontdesk-manager@brightwater-dental.example';
    expect(escapeKeepingWords(long)).toBe(long);
  });
});
