// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SHEET_HISTORY_STATE } from '../constants.ts';
import { Sheet, useReportDirty } from './Sheet.tsx';
import { tooltipText } from './TooltipLayer.tsx';

function Harness({
  onClose,
  initialFocus,
  dirty,
}: {
  readonly onClose: () => void;
  readonly initialFocus?: 'close' | 'first-field';
  readonly dirty?: boolean;
}) {
  return (
    <>
      <button type="button">Opener</button>
      <Sheet
        title="Edit thing"
        onClose={onClose}
        initialFocus={initialFocus ?? 'close'}
        dirty={dirty ?? false}
      >
        <label>
          First
          <input />
        </label>
        <button type="button">Last</button>
      </Sheet>
    </>
  );
}

/** A form that tells the sheet about its edits the way FormFrame does. */
function Edited({ dirty }: { readonly dirty: boolean }) {
  useReportDirty(dirty);
  return <p>{dirty ? 'edited' : 'untouched'}</p>;
}

/** Let a closed sheet's history entry be popped before going on. */
async function settleHistory(): Promise<void> {
  await waitFor(() => {
    if (history.state !== null) {
      throw new Error('a sheet entry is still on the history stack');
    }
  });
}

// Unmount here rather than in the setup file's own afterEach, which would
// run later: the next test must start with the sheet's entry popped.
afterEach(async () => {
  cleanup();
  await settleHistory();
});

describe('Sheet', () => {
  it('is a labeled modal dialog that focuses Close, locks scrolling, and closes on Escape', () => {
    const onClose = vi.fn();
    const { unmount } = render(<Harness onClose={onClose} />);
    expect(screen.getByRole('dialog', { name: 'Edit thing' })).toHaveAttribute(
      'aria-modal',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    expect(document.body.style.overflow).toBe('hidden');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    unmount();
    expect(document.body.style.overflow).toBe('');
  });

  it('is a side panel by default and a centered dialog only when asked', async () => {
    const { unmount } = render(<Harness onClose={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'Edit thing' }).parentElement).not.toHaveAttribute(
      'data-centred',
    );
    unmount();
    // The first sheet's history entry is popped before the next one pushes its own.
    await settleHistory();
    render(
      <Sheet title="Go to" onClose={vi.fn()} centred>
        <p>Body</p>
      </Sheet>,
    );
    expect(screen.getByRole('dialog', { name: 'Go to' }).parentElement).toHaveAttribute(
      'data-centred',
    );
  });

  it('can start on the first field and keeps Tab inside the panel in both directions', () => {
    render(<Harness onClose={vi.fn()} initialFocus="first-field" />);
    const first = screen.getByLabelText('First');
    expect(first).toHaveFocus();
    const close = screen.getByRole('button', { name: 'Close' });
    const last = screen.getByRole('button', { name: 'Last' });
    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(close).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
    fireEvent.keyDown(document, { key: 'a' });
    expect(last).toHaveFocus();
  });

  it('closes on a tap outside the panel and hands focus back to the opener', () => {
    const onClose = vi.fn();
    const { unmount } = render(<Harness onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onClose).toHaveBeenCalledOnce();
    unmount();
    expect(document.activeElement).toBe(document.body);
  });

  it('shows no tooltip over the scrim, which is the page around the panel, not a control', () => {
    render(<Harness onClose={vi.fn()} />);
    expect(tooltipText(screen.getByRole('button', { name: 'Dismiss' }))).toBeNull();
  });

  it('asks before closing over unsaved changes, from Escape, the scrim, or Close', () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} dirty />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    const question = screen.getByRole('alert');
    expect(question).toHaveTextContent('You have unsaved changes.');
    expect(screen.getByRole('button', { name: 'Keep editing' })).toHaveFocus();
    // Escape while asking withdraws the question; so does Keep editing.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('learns about edits from the form inside it, and forgets them when the form is clean', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Sheet title="Edit thing" onClose={onClose}>
        <Edited dirty />
      </Sheet>,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('alert')).toHaveTextContent('You have unsaved changes.');
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    rerender(
      <Sheet title="Edit thing" onClose={onClose}>
        <Edited dirty={false} />
      </Sheet>,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('pushes a history entry so Back closes it, and pops that entry when closed otherwise', async () => {
    const onClose = vi.fn();
    expect(history.state).toBeNull();
    const { unmount } = render(<Harness onClose={onClose} />);
    expect(history.state).toEqual(SHEET_HISTORY_STATE);
    expect(window.location.pathname).toBe('/');
    // The phone's back button: the entry goes, and the sheet is told to close.
    history.back();
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expect(history.state).toBeNull();
    unmount();
    // Closed some other way: the sheet pops its own entry without leaving the page.
    const { unmount: unmountSecond } = render(<Harness onClose={onClose} />);
    expect(history.state).toEqual(SHEET_HISTORY_STATE);
    unmountSecond();
    await settleHistory();
    expect(window.location.pathname).toBe('/');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps its history entry when Back is answered with Keep editing', async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} dirty />);
    history.back();
    await screen.findByRole('alert');
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(history.state).toEqual(SHEET_HISTORY_STATE);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
