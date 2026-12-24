// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EditRemove, MoveUpDown, RowAction } from './RowAction.tsx';

describe('RowAction', () => {
  it('draws Edit then Remove as glyphs, each named by whose it is', () => {
    const onEdit = vi.fn();
    const onRemove = vi.fn();
    render(<EditRemove subject="Dana Whitfield" onEdit={onEdit} onRemove={onRemove} />);
    const [edit, remove] = screen.getAllByRole('button');
    expect(edit).toHaveAccessibleName('Edit Dana Whitfield');
    expect(remove).toHaveAccessibleName('Remove Dana Whitfield');
    expect(edit).toHaveTextContent('');
    expect(edit?.querySelector('svg')?.dataset['icon']).toBe('pencil');
    expect(remove?.querySelector('svg')?.dataset['icon']).toBe('trash');
    fireEvent.click(screen.getByRole('button', { name: 'Edit Dana Whitfield' }));
    expect(onEdit).toHaveBeenCalledOnce();
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('does nothing while it is disabled', () => {
    const onClick = vi.fn();
    render(<RowAction kind="relate" label="Relationships for NVR" onClick={onClick} disabled />);
    fireEvent.click(screen.getByRole('button', { name: 'Relationships for NVR' }));
    expect(onClick).not.toHaveBeenCalled();
  });

  it('moves an entry one place, and stops at either end of the list', () => {
    const onMove = vi.fn();
    const { rerender } = render(
      <MoveUpDown subject="step 1" index={0} count={2} onMove={onMove} />,
    );
    expect(screen.getByRole('button', { name: 'Move step 1 up' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Move step 1 down' }));
    expect(onMove).toHaveBeenLastCalledWith(1);
    rerender(<MoveUpDown subject="step 2" index={1} count={2} onMove={onMove} />);
    expect(screen.getByRole('button', { name: 'Move step 2 down' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Move step 2 up' }));
    expect(onMove).toHaveBeenLastCalledWith(-1);
    rerender(<MoveUpDown subject="step 2" index={1} count={3} disabled onMove={onMove} />);
    expect(screen.getByRole('button', { name: 'Move step 2 up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move step 2 down' })).toBeDisabled();
  });
});
