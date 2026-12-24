// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, screen } from '@testing-library/react';

/**
 * Open a node page header's More panel, where its secondary actions live
 * (the page links, move, archive, duplicate, delete), once the page has drawn
 * it. Closed, the panel is hidden, and so is everything in it.
 */
export async function openMoreActions(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: 'More actions' }));
}
