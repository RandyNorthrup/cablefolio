// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { FilterMenu } from './FilterMenu.tsx';

const OPTIONS = [
  { value: 'cable', label: 'Ethernet cable' },
  { value: 'fiber', label: 'Fiber' },
];

function Harness({
  options,
  initial = [],
}: {
  readonly options: { value: string; label: string }[];
  readonly initial?: string[];
}) {
  const [selected, setSelected] = useState<string[]>(initial);
  return (
    <FilterMenu
      label="Links"
      options={options}
      selected={selected}
      onToggle={(value) => {
        setSelected((current) =>
          current.includes(value)
            ? current.filter((entry) => entry !== value)
            : [...current, value],
        );
      }}
      emptyLabel="No links yet."
    />
  );
}

describe('FilterMenu', () => {
  it('opens, checks an option, and shows a count badge', () => {
    render(<Harness options={OPTIONS} />);
    const button = screen.getByRole('button', { name: 'Links' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Fiber' }));
    expect(screen.getByRole('checkbox', { name: 'Fiber' })).toBeChecked();
    // The badge folds the count into the button's accessible name.
    expect(screen.getByRole('button', { name: /Links\s*1/u })).toBeInTheDocument();
  });

  it('shows the empty label when there is nothing to choose', () => {
    render(<Harness options={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Links' }));
    expect(screen.getByText('No links yet.')).toBeInTheDocument();
  });

  it('falls back to a default empty message when none is given', () => {
    render(<FilterMenu label="Links" options={[]} selected={[]} onToggle={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Links' }));
    expect(screen.getByText('Nothing to choose')).toBeInTheDocument();
  });

  it('closes on Escape or an outside pointer, but not on other keys or inside pointers', () => {
    render(<Harness options={OPTIONS} />);
    const button = screen.getByRole('button', { name: 'Links' });
    fireEvent.click(button);

    // A non-Escape key and a pointer inside the menu leave it open.
    fireEvent.keyDown(document.body, { key: 'a' });
    fireEvent.pointerDown(screen.getByRole('checkbox', { name: 'Fiber' }));
    expect(screen.getByRole('checkbox', { name: 'Fiber' })).toBeInTheDocument();

    // Escape closes it.
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('checkbox', { name: 'Fiber' })).not.toBeInTheDocument();

    // Reopened, a pointer outside closes it.
    fireEvent.click(button);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('checkbox', { name: 'Fiber' })).not.toBeInTheDocument();
  });
});
