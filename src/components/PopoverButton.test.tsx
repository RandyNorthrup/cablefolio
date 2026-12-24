// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PopoverButton } from './PopoverButton.tsx';
import { Sheet } from './Sheet.tsx';

/** A toolbar button with one choice behind it that ends the job. */
function renderMenu(onChoose = vi.fn()): HTMLElement {
  render(
    <PopoverButton label="Export" icon="download" panelLabel="Export as" count={2}>
      {(close) => (
        <button
          type="button"
          onClick={() => {
            onChoose();
            close();
          }}
        >
          CSV
        </button>
      )}
    </PopoverButton>,
  );
  return screen.getByRole('button', { name: /^Export/u });
}

/** A choice that asks first, in a sheet of its own, and leaves the panel as it was. */
function ConfirmingAction() {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setAsking(true);
        }}
      >
        Delete view
      </button>
      {asking ? (
        <Sheet
          title="Delete view"
          onClose={() => {
            setAsking(false);
          }}
        >
          <p>Delete it?</p>
        </Sheet>
      ) : null}
    </>
  );
}

describe('PopoverButton', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hangs its panel from the other end of the button when it would leave the screen', () => {
    // jsdom lays nothing out: a screen 400 px wide, a panel of 300, and the
    // button at whichever end of its row.
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300);
    const at = vi.spyOn(Element.prototype, 'getBoundingClientRect');
    at.mockReturnValue(new DOMRect(300, 0, 90, 30));
    const button = renderMenu();
    fireEvent.click(button);
    expect(screen.getByRole('group', { name: 'Export as' })).toHaveAttribute('data-flipped');
    // Reopened where there is room, it hangs from the start again.
    fireEvent.click(button);
    at.mockReturnValue(new DOMRect(10, 0, 90, 30));
    fireEvent.click(button);
    expect(screen.getByRole('group', { name: 'Export as' })).not.toHaveAttribute('data-flipped');
  });

  it('says how many choices are on, and draws them only once it is opened', () => {
    const button = renderMenu();
    expect(button).toHaveTextContent('Export2');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('CSV')).not.toBeInTheDocument();
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const panel = screen.getByRole('group', { name: 'Export as' });
    expect(button).toHaveAttribute('aria-controls', panel.id);
    expect(within(panel).getByRole('button', { name: 'CSV' })).toBeInTheDocument();
  });

  it('closes when a choice ends the job, with the focus back on the button', () => {
    const onChoose = vi.fn();
    const button = renderMenu(onChoose);
    fireEvent.click(button);
    const choice = screen.getByRole('button', { name: 'CSV' });
    choice.focus();
    fireEvent.click(choice);
    expect(onChoose).toHaveBeenCalledOnce();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveFocus();
  });

  it('stays as it is beneath a sheet opened from it, whose press and Escape are the sheet’s', async () => {
    render(
      <PopoverButton label="Saved views" icon="star">
        {() => <ConfirmingAction />}
      </PopoverButton>,
    );
    const button = screen.getByRole('button', { name: 'Saved views' });
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('button', { name: 'Delete view' }));
    fireEvent.pointerDown(screen.getByText('Delete it?'));
    expect(button).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(button).toHaveAttribute('aria-expanded', 'true');
    // With no sheet in front, a press elsewhere closes it as usual.
    fireEvent.pointerDown(document.body);
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes on Escape, with the focus back on the button', () => {
    const button = renderMenu();
    fireEvent.click(button);
    const choice = screen.getByRole('button', { name: 'CSV' });
    choice.focus();
    fireEvent.keyDown(choice, { key: 'Escape' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveFocus();
  });
});
