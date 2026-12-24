// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EMPTY_LOG_FILTERS, type LogFilters } from '../../shared/log-filters.ts';
import { type FilterOption, LogFilterBar } from './LogFilterBar.tsx';

const ACTIONS: FilterOption[] = [
  { value: 'created', label: 'added' },
  { value: 'updated', label: 'edited' },
];
const NODE_TYPES: FilterOption[] = [
  { value: 'item', label: 'device' },
  { value: 'room', label: 'room' },
];

function renderBar(filters: LogFilters = EMPTY_LOG_FILTERS, withTypes = true) {
  const onChange = vi.fn();
  render(
    <LogFilterBar
      filters={filters}
      onChange={onChange}
      actions={ACTIONS}
      {...(withTypes ? { nodeTypes: NODE_TYPES } : {})}
    />,
  );
  return onChange;
}

describe('LogFilterBar', () => {
  it('reports each filter as it changes', () => {
    const onChange = renderBar();
    fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'created' } });
    expect(onChange).toHaveBeenCalledWith({ ...EMPTY_LOG_FILTERS, action: 'created' });
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-09-01' } });
    expect(onChange).toHaveBeenCalledWith({ ...EMPTY_LOG_FILTERS, from: '2026-09-01' });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-09-30' } });
    expect(onChange).toHaveBeenCalledWith({ ...EMPTY_LOG_FILTERS, to: '2026-09-30' });
    fireEvent.change(screen.getByLabelText('User'), { target: { value: 'randy' } });
    expect(onChange).toHaveBeenCalledWith({ ...EMPTY_LOG_FILTERS, user: 'randy' });
    fireEvent.change(screen.getByLabelText('Record'), { target: { value: 'item' } });
    expect(onChange).toHaveBeenCalledWith({ ...EMPTY_LOG_FILTERS, nodeType: 'item' });
  });

  it('leaves out the record type when the log has none', () => {
    renderBar(EMPTY_LOG_FILTERS, false);
    expect(screen.queryByLabelText('Record')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Action')).toBeInTheDocument();
  });

  it('offers a clear-all only once a filter is set', () => {
    renderBar();
    expect(screen.queryByRole('button', { name: /clear filters/iu })).not.toBeInTheDocument();
    const onChange = renderBar({ ...EMPTY_LOG_FILTERS, action: 'created' });
    fireEvent.click(screen.getByRole('button', { name: /clear filters/iu }));
    expect(onChange).toHaveBeenCalledWith(EMPTY_LOG_FILTERS);
  });
});
