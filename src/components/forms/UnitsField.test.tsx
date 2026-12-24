// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { UnitsField } from './UnitsField.tsx';

describe('UnitsField', () => {
  it('offers half-unit choices and keeps an odd value the list lacks while editing', () => {
    render(<UnitsField value="3.5" onChange={vi.fn()} hint="Rack units the device takes" />);
    const select = screen.getByLabelText('Height (U)');
    const options = within(select)
      .getAllByRole('option')
      .map((option) => option.textContent);
    // The usual half-U sizes are offered…
    expect(options).toContain('0.5U');
    expect(options).toContain('1.5U');
    // …and a valid half-U height the list does not carry still shows, selected.
    expect(options).toContain('3.5U');
    expect(select).toHaveValue('3.5');
  });

  it('does not list a value twice when it is already a usual size', () => {
    render(<UnitsField value="2" onChange={vi.fn()} hint="Rack units the device takes" />);
    const labels = within(screen.getByLabelText('Height (U)'))
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(labels.filter((label) => label === '2U')).toHaveLength(1);
  });
});
