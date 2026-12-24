// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { within } from '@testing-library/react';
import { expect } from 'vitest';

/**
 * A table that is one card per row on a phone (surfaces .stack, seven columns
 * scrolled sideways read as cut off): it wears the class, and each cell of its
 * first row names its own column, all but the last, which holds the row's
 * actions.
 */
export function expectCardPerRowOnPhone(table: HTMLElement): void {
  expect(table.className).toContain('stack');
  const columns = within(table)
    .getAllByRole('columnheader')
    .map((header) => header.textContent);
  // The first row's cells are the table's first cells, a column each.
  const cells = within(table).getAllByRole('cell').slice(0, columns.length);
  expect(cells.slice(0, -1).map((cell) => cell.dataset['label'])).toEqual(columns.slice(0, -1));
}

/** The actions at the end of a row are drawn as glyphs, each named for a reader by `names`. */
export function expectGlyphActions(table: HTMLElement, names: readonly string[]): void {
  for (const name of names) {
    expect(within(table).getByRole('button', { name })).toHaveTextContent('');
  }
}
