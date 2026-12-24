// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { type RadioRow } from './item-form-state.ts';
import { RadiosEditor } from './RadiosEditor.tsx';

// The radios editor of a Wi-Fi device: a table of band/channel/width/TX-power
// rows, edited in place, with per-cell and list-level errors. ItemForm drives
// it in the app; this pins the row, error, and remove branches directly.

const ERROR_KEY = 'details.radios';

function renderEditor(radios: readonly RadioRow[], errors: Record<string, string> = {}) {
  const onChange = vi.fn();
  render(
    <RadiosEditor
      label="Wi-Fi radios"
      radios={radios}
      onChange={onChange}
      errors={errors}
      errorKey={ERROR_KEY}
    />,
  );
  return onChange;
}

describe('RadiosEditor', () => {
  it('says so and adds the first row when there are none', () => {
    const onChange = renderEditor([]);
    expect(screen.getByText(/No radios recorded/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add radio' }));
    expect(onChange).toHaveBeenCalledWith([{ band: '', channel: '', width: '', txPower: '' }]);
  });

  it('edits a row through its typed and chosen cells and flags a bad cell', () => {
    const onChange = renderEditor([{ band: '2.4 GHz', channel: '6', width: '80', txPower: '20' }], {
      [`${ERROR_KEY}.0.channel`]: 'Channel must be a number',
      [ERROR_KEY]: 'Every radio needs a band',
    });
    const table = screen.getByRole('table', { name: 'Wi-Fi radios' });
    // A select cell (band) reports its choice.
    fireEvent.change(within(table).getByLabelText('Radio 1 band'), { target: { value: '5 GHz' } });
    expect(onChange).toHaveBeenCalledWith([
      { band: '5 GHz', channel: '6', width: '80', txPower: '20' },
    ]);
    // A typed cell (channel) reports its text, and shows its error and aria-invalid.
    const channel = within(table).getByLabelText('Radio 1 channel');
    expect(channel).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Channel must be a number')).toBeInTheDocument();
    fireEvent.change(channel, { target: { value: '11' } });
    expect(onChange).toHaveBeenCalledWith([
      { band: '2.4 GHz', channel: '11', width: '80', txPower: '20' },
    ]);
    // The list-level error is shown once, under the table.
    expect(screen.getByText('Every radio needs a band')).toBeInTheDocument();
    // Removing the row empties the list.
    fireEvent.click(within(table).getByRole('button', { name: 'Remove Radio 1' }));
    expect(onChange).toHaveBeenCalledWith([]);
  });
});
