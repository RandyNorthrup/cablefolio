// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LABEL_STOCK_IDS, LABEL_STOCKS } from '../shared/labels.ts';

// The labels page prints each stock on a named @page of exactly its size. A
// page size cannot come from a custom property, so the sizes are written in the
// stylesheet as well as in the stocks' datasheet table; this holds the two to
// each other, reading the stylesheet as the browser gets it rather than as the
// test runner's stand-in for CSS.

const STYLESHEET = path.join(import.meta.dirname, '..', 'src', 'pages', 'LabelsPage.module.css');
const PAGE_RULE = /@page (?<name>[\w-]+) \{\s*size: (?<width>[\d.]+)mm (?<height>[\d.]+)mm;/gu;

/** Every named page in the stylesheet, by name, as [width, height] in mm. */
function namedPages(css: string): Map<string, readonly number[]> {
  return new Map(
    [...css.matchAll(PAGE_RULE)].map((match) => [
      match.groups?.['name'] ?? '',
      [Number(match.groups?.['width']), Number(match.groups?.['height'])],
    ]),
  );
}

describe('label stock pages', () => {
  it('sizes each stock’s printed page as its datasheet does and sends its labels there', () => {
    const css = readFileSync(STYLESHEET, 'utf8');
    const pages = namedPages(css);
    const wrong = LABEL_STOCK_IDS.filter((id) => {
      const stock = LABEL_STOCKS[id];
      const size =
        stock.kind === 'sheet'
          ? [stock.pageWidthMm, stock.pageHeightMm]
          : [stock.labelWidthMm, stock.labelHeightMm];
      return (
        JSON.stringify(pages.get(stock.page)) !== JSON.stringify(size) ||
        !css.includes(`[data-page='${stock.page}']`)
      );
    });
    expect(wrong).toEqual([]);
    // A page the stylesheet sizes differently is caught.
    const skewed = css.replace('size: 50mm 12mm;', 'size: 50mm 13mm;');
    expect(namedPages(skewed).get('tape-12')).toEqual([50, 13]);
    expect(namedPages(skewed).get('tape-12')).not.toEqual([
      LABEL_STOCKS['tape-12'].labelWidthMm,
      LABEL_STOCKS['tape-12'].labelHeightMm,
    ]);
  });
});
