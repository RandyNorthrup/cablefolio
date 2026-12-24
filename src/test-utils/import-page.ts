// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, screen } from '@testing-library/react';
import { expect } from 'vitest';

// Both import pages — devices into a room, and a property's rooms, racks, runs,
// and links — lead with a chooser for what the file holds and then take the
// file itself. Everything after the chooser is the same page, so the step that
// pastes and reaches the mapping table is shared.

/** Paste a file's contents, press Continue, and reach the mapping table. */
export async function pasteAndContinue(text: string): Promise<void> {
  fireEvent.change(screen.getByLabelText("Or paste the file's contents"), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(await screen.findByRole('table')).toBeInTheDocument();
}
