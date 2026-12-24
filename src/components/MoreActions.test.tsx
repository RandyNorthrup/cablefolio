// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { MoreActions } from './MoreActions.tsx';
import { Sheet } from './Sheet.tsx';

/** An action that opens a sheet of its own, as Move and Delete do. */
function Rename() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
      >
        Rename
      </button>
      {open ? (
        <Sheet
          title="Rename it"
          onClose={() => {
            setOpen(false);
          }}
        >
          <button type="button">Suggest a name</button>
        </Sheet>
      ) : null}
    </>
  );
}

function openMenu(): HTMLElement {
  render(
    <MoreActions>
      <Rename />
    </MoreActions>,
  );
  const more = screen.getByRole('button', { name: 'More actions' });
  fireEvent.click(more);
  expect(more).toHaveAttribute('aria-expanded', 'true');
  return more;
}

describe('MoreActions', () => {
  it('closes when an action is chosen, and the action’s sheet hands the focus back to More', () => {
    const more = openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    expect(more).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('group', { name: 'More actions' })).not.toBeInTheDocument();
    // What is pressed in the sheet is no choice from the menu: the sheet stays.
    fireEvent.click(screen.getByRole('button', { name: 'Suggest a name' }));
    const sheet = screen.getByRole('dialog', { name: 'Rename it' });
    fireEvent.keyDown(sheet, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(more).toHaveFocus();
  });

  it('stays open for a press between its actions', () => {
    const more = openMenu();
    fireEvent.click(screen.getByRole('group', { name: 'More actions' }));
    expect(more).toHaveAttribute('aria-expanded', 'true');
  });
});
