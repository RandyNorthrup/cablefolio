// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { PORT_NAME_DISPLAY_LENGTH, PORT_NAME_MAX_LENGTH } from './constants.ts';

// Port naming rules, opt-in per template (shared/schemas/item-preset.ts
// `layout.enforceNames`). Where a template asks for them a port name is:
//   - uppercase (a lower-case letter is a mistake, not a second name);
//   - unique within the device (two "SW1"s cannot both be right);
//   - at most PORT_NAME_MAX_LENGTH characters, shown as the first
//     PORT_NAME_DISPLAY_LENGTH with an ellipsis so a long name still fits a
//     port square while the full name is kept.
// These are pure so the template editor, the ports table, and the tests
// share one rule rather than each restating it.

/** A port name put into the shape an enforcing template stores: trimmed and upper-cased. */
export function normalizePortName(name: string): string {
  return name.trim().toUpperCase();
}

/**
 * Why an enforced port name is not allowed, or null when it is: blank, too
 * long, not upper-case, or already used by another port of the device.
 * `others` are the other ports' names, compared after normalization.
 */
export function portNameProblem(name: string, others: readonly string[]): string | null {
  const trimmed = name.trim();
  if (trimmed === '') {
    return 'A port name is required under this template';
  }
  if (trimmed.length > PORT_NAME_MAX_LENGTH) {
    return `A port name is at most ${String(PORT_NAME_MAX_LENGTH)} characters`;
  }
  if (trimmed !== trimmed.toUpperCase()) {
    return 'A port name is upper-case';
  }
  const seen = new Set(others.map((entry) => normalizePortName(entry)));
  if (seen.has(normalizePortName(trimmed))) {
    return `Another port is already named ${trimmed}`;
  }
  return null;
}

/** "SW1", or "SWITC…" when a name is longer than what a port square shows. */
export function displayPortName(name: string): string {
  return name.length > PORT_NAME_DISPLAY_LENGTH
    ? `${name.slice(0, PORT_NAME_DISPLAY_LENGTH - 1)}…`
    : name;
}
