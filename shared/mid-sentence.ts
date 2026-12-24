// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** A capital that is not the word's first letter: "NVR", "PoE", "IPv6", "Wi-Fi". */
const KEEPS_ITS_CAPITALS = /^.+\p{Lu}/u;

/**
 * A label as it reads inside a sentence: "Patch panel" becomes "patch panel",
 * and "NVR", "SSL certificate" and "Server / NAS" keep the capitals that are
 * part of the word. Labels are written in sentence case, so only the first word
 * can carry a capital that belongs to the start of a line.
 */
export function midSentence(label: string): string {
  const firstWord = label.split(' ', 1)[0] ?? '';
  return KEEPS_ITS_CAPITALS.test(firstWord)
    ? label
    : `${label.charAt(0).toLowerCase()}${label.slice(1)}`;
}
