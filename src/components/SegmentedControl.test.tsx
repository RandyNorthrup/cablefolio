// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SegmentedControl } from './SegmentedControl.tsx';

const OPTIONS = [
  { value: 'list', label: 'List', icon: 'list' },
  { value: 'cards', label: 'Cards', icon: 'grid', hint: 'One card per property' },
] as const;

describe('SegmentedControl', () => {
  it('is a named group of toggle buttons with exactly the chosen one pressed', () => {
    render(
      <SegmentedControl label="Property view" value="list" onChange={vi.fn()} options={OPTIONS} />,
    );
    const group = screen.getByRole('group', { name: 'Property view' });
    expect(within(group).getByRole('button', { name: 'List', pressed: true })).toBeInTheDocument();
    expect(
      within(group).getByRole('button', { name: 'Cards', pressed: false }),
    ).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'Cards' })).toHaveAttribute(
      'data-tooltip',
      'One card per property',
    );
  });

  it('reports a new choice and ignores a press on the one already in force', () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl label="Property view" value="list" onChange={onChange} options={OPTIONS} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cards' }));
    expect(onChange).toHaveBeenCalledWith('cards');
  });

  it('keeps each option word for the reader when only the glyphs are shown', () => {
    render(
      <SegmentedControl label="View" value="list" onChange={vi.fn()} options={OPTIONS} iconOnly />,
    );
    const cards = screen.getByRole('button', { name: 'Cards' });
    expect(cards).toHaveAttribute('data-tooltip', 'One card per property');
    expect(screen.getByRole('button', { name: 'List' })).toHaveAttribute('data-tooltip', 'List');
  });

  it('wraps into the rows a narrow column asks for', () => {
    render(
      <SegmentedControl
        label="View"
        value="list"
        onChange={vi.fn()}
        options={OPTIONS}
        columns={2}
      />,
    );
    expect(screen.getByRole('group', { name: 'View' })).toHaveAttribute('data-columns', '2');
  });

  it('stretches the last button over the rest of a row that is not full', () => {
    const three = [...OPTIONS, { value: 'map', label: 'Map' }] as const;
    const draw = (columns: number) => (
      <SegmentedControl
        label="View"
        value="list"
        onChange={vi.fn()}
        options={three}
        columns={columns}
      />
    );
    const { rerender } = render(draw(2));
    expect(screen.getByRole('button', { name: 'Map' }).style.gridColumn).toBe('span 2');
    expect(screen.getByRole('button', { name: 'Cards' }).style.gridColumn).toBe('');
    // A full row is left as it is.
    rerender(draw(3));
    expect(screen.getByRole('button', { name: 'Map' }).style.gridColumn).toBe('');
  });
});
