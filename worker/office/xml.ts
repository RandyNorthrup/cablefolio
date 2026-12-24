// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The five characters XML text and attribute values cannot carry as they
// are, and the control characters the Office formats refuse outright.
// Everything the Word and Excel writers put into a document goes through
// here, the way the report's HTML goes through worker/report/escape.ts.

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

/** The C0 controls XML 1.0 allows: tab, line feed, carriage return. */
const TAB = '\t'.codePointAt(0) ?? 0;
const LINE_FEED = '\n'.codePointAt(0) ?? 0;
const CARRIAGE_RETURN = '\r'.codePointAt(0) ?? 0;
const ALLOWED_CONTROLS = new Set([TAB, LINE_FEED, CARRIAGE_RETURN]);
/** Below this, a code unit is a C0 control. */
const CONTROL_LIMIT = ' '.codePointAt(0) ?? 0;

/**
 * `text` as XML character data or an attribute value, with the forbidden
 * controls removed. Read by UTF-16 unit: a control is one unit, and every
 * other unit — surrogate halves included — passes through unchanged.
 */
export function escapeXml(text: string): string {
  let out = '';
  for (let index = 0; index < text.length; index += 1) {
    // eslint-disable-next-line unicorn/prefer-code-point -- reading UTF-16 units is the point; `codePointAt` is typed `number | undefined` and would force an unreachable fallback
    const code = text.charCodeAt(index);
    if (code < CONTROL_LIMIT && !ALLOWED_CONTROLS.has(code)) {
      continue;
    }
    const char = text.charAt(index);
    out += ESCAPES[char] ?? char;
  }
  return out;
}
