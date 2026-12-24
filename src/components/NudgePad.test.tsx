// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NudgePad } from './NudgePad.tsx';

describe('NudgePad', () => {
  it('emits unit direction deltas for every arrow button and invokes reset when provided', () => {
    const onMove = vi.fn();
    const onReset = vi.fn();
    render(<NudgePad label="Move device" onMove={onMove} onReset={onReset} />);

    expect(screen.getByRole('group', { name: 'Move device' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Move left' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move down' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move right' }));
    expect(onMove.mock.calls).toEqual([
      [-1, 0],
      [0, -1],
      [0, 1],
      [1, 0],
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('omits reset when no handler is given and honors disabled state', () => {
    const onMove = vi.fn();
    render(<NudgePad label="Move shape" onMove={onMove} disabled />);

    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
    const left = screen.getByRole('button', { name: 'Move left' });
    expect(left).toBeDisabled();
    fireEvent.click(left);
    expect(onMove).not.toHaveBeenCalled();
  });
});
