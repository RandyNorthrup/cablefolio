// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Every piece of user text that reaches the report passes through here.
// Attribute values are quoted with double quotes in the templates, so the
// same escaping serves text nodes and attributes alike.

function replacement(character: string): string {
  switch (character) {
    case '&': {
      return '&amp;';
    }
    case '<': {
      return '&lt;';
    }
    case '>': {
      return '&gt;';
    }
    case '"': {
      return '&quot;';
    }
    default: {
      return '&#39;';
    }
  }
}

/** Escape text for an HTML text node or a double-quoted attribute. */
export function escapeHtml(text: string): string {
  return text.replaceAll(/[&<>"']/gu, replacement);
}

/** A hyphenated word longer than this may still break: held whole it could run out of a phone's column. */
const WHOLE_WORD_MAX = 24;

/**
 * Escape text, and hold each short hyphenated word in it on one line on a
 * screen ("CBL-0001", "555-0101", "Brightwater-Guest", "MDF-A"). A browser
 * breaks a line after a hyphen, and on a phone the report's IDs and phone
 * numbers came out as "CBL-/0001" and "555-/0101". The `nobr` class is a screen
 * rule only: on paper the word may still break, so a table of many columns
 * keeps fitting the page.
 */
export function escapeKeepingWords(text: string): string {
  return text
    .split(/(\s+)/u)
    .map((part) =>
      part.length <= WHOLE_WORD_MAX && /\S-\S/u.test(part)
        ? `<span class="nobr">${escapeHtml(part)}</span>`
        : escapeHtml(part),
    )
    .join('');
}
