// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// How wide a line of words runs, estimated before anything is drawn: the floor
// plan and the topology map lay their words out in pure code that must give the
// same answer in the page, in the downloads, and in the report on the server,
// where nothing can be measured. One estimator for both drawings (moved here
// from the floor plan's labels, when the map began sizing its device names by
// it too).

/** The width a glyph of no known kind is taken to have, and the even average once used for all. */
export const CHAR_WIDTH_EM = 0.6;
/**
 * Glyph widths by kind, in ems, each erring a little wide of the app's sans.
 * One average for every glyph undercounted a device's name, which
 * is mostly capitals: "WS-FRONT" and "MFP-FRONT" were placed side by side as
 * if they fitted and printed into each other on a phone.
 */
const GLYPH_EM = { narrow: 0.36, lower: 0.56, digit: 0.6, upper: 0.72, wide: 0.95 } as const;
const NARROW_GLYPHS = new Set(" .,:;'|!()[]-/iljtfrI");
const WIDE_GLYPHS = new Set('MWmw@');

function glyphEm(glyph: string): number {
  if (NARROW_GLYPHS.has(glyph)) {
    return GLYPH_EM.narrow;
  }
  if (WIDE_GLYPHS.has(glyph)) {
    return GLYPH_EM.wide;
  }
  if (/\p{Lu}/u.test(glyph)) {
    return GLYPH_EM.upper;
  }
  if (/\p{Ll}/u.test(glyph)) {
    return GLYPH_EM.lower;
  }
  return /\p{Nd}/u.test(glyph) ? GLYPH_EM.digit : CHAR_WIDTH_EM;
}

/** The width of a line of words, in ems of its font size, glyph by glyph. */
export function glyphEms(text: string): number {
  let ems = 0;
  for (const glyph of text) {
    ems += glyphEm(glyph);
  }
  return ems;
}
