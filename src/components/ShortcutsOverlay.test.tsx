// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ShortcutsOverlay } from './ShortcutsOverlay.tsx';

describe('ShortcutsOverlay', () => {
  it('renders nothing while closed', () => {
    render(<ShortcutsOverlay open={false} onClose={vi.fn()} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('lists the app shortcuts when open', () => {
    render(<ShortcutsOverlay open onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(dialog).toHaveTextContent('Open the command palette');
    expect(dialog).toHaveTextContent('Show or hide the sidebar');
    expect(dialog).toHaveTextContent('Show this list of shortcuts');
    // The keys are shown as real key chips.
    expect(screen.getAllByText('Ctrl / ⌘').length).toBeGreaterThan(0);
    expect(screen.getByText('K')).toBeInTheDocument();
  });

  it('closes on the close button', () => {
    const onClose = vi.fn();
    render(<ShortcutsOverlay open onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });
});
