// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, screen, within } from '@testing-library/react';
import { expect } from 'vitest';

/** Open a part of a record's page from the row of links under its name. */
export function openPart(name: string): void {
  const parts = screen.getByRole('navigation', { name: 'Parts of this page' });
  fireEvent.click(within(parts).getByRole('link', { name }));
}

/** The names of the sections on the page, in reading order, without their counts. */
export function sectionNames(): (string | null | undefined)[] {
  return within(screen.getByRole('main'))
    .getAllByRole('region')
    .map(
      // The figures at the top have a name and no heading.
      (region) =>
        region.getAttribute('aria-label') ??
        within(region).getAllByRole('heading')[0]?.firstChild?.textContent,
    );
}

/** Open a part and wait until its lists say they are empty, so what is offered on it is all drawn. */
export async function openSettled(part: string, settled: readonly RegExp[]): Promise<void> {
  openPart(part);
  for (const text of settled) {
    expect(await screen.findByText(text)).toBeInTheDocument();
  }
}
