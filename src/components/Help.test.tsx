// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Help } from './Help.tsx';

// The words are behind an icon, not gone. The button names them, the panel is a
// note, and Escape or a press outside puts it away.

describe('Help', () => {
  it('keeps the words behind an icon that names them, and opens on a press', () => {
    render(
      <Help label="the filters">
        <p>Leave a filter empty to draw everything of its kind.</p>
      </Help>,
    );
    const button = screen.getByRole('button', { name: 'Help: the filters' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/Leave a filter empty/u)).not.toBeInTheDocument();
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const note = screen.getByRole('note', { name: 'the filters' });
    expect(note).toHaveTextContent('Leave a filter empty to draw everything of its kind.');
    // The button points at the panel it opened.
    expect(button.getAttribute('aria-controls')).toBe(note.getAttribute('id'));
  });

  it('ends with a link to the user guide’s section when it names one', () => {
    const { unmount } = render(
      <Help label="notes" guide="/help/photos-files-and-notes#write-a-note">
        <p>Notes are a log.</p>
      </Help>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Help: notes' }));
    expect(screen.getByRole('link', { name: 'More in the user guide' })).toHaveAttribute(
      'href',
      '/help/photos-files-and-notes#write-a-note',
    );
    unmount();
    render(
      <Help label="files">
        <p>Files are kept as they are.</p>
      </Help>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Help: files' }));
    expect(screen.queryByRole('link', { name: 'More in the user guide' })).toBeNull();
  });

  it('closes on Escape and on a press outside, and reopens on the button', () => {
    render(
      <>
        <button type="button">Elsewhere</button>
        <Help label="the rack list">
          <p>Top to bottom, as mounted.</p>
        </Help>
      </>,
    );
    const button = screen.getByRole('button', { name: 'Help: the rack list' });
    fireEvent.click(button);
    expect(screen.getByRole('note', { name: 'the rack list' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    fireEvent.click(button);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    fireEvent.click(button);
    expect(screen.getByRole('note', { name: 'the rack list' })).toBeInTheDocument();
  });
});
