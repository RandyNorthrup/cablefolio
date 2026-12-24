// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, within } from '@testing-library/react';

/** Keep what the page shows under `name`, from its open panel of saved views. */
export function saveViewAs(panel: HTMLElement, name: string): void {
  fireEvent.change(within(panel).getByLabelText('Name this view'), { target: { value: name } });
  fireEvent.click(within(panel).getByRole('button', { name: 'Save' }));
}
