// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Toolbar, TOOLBAR_INPUT_CLASS, ToolbarField, ToolbarSearch } from './Toolbar.tsx';

describe('Toolbar', () => {
  it('is a named group holding its controls, with the end controls after them', () => {
    render(
      <Toolbar label="Clients toolbar" end={<button type="button">Export</button>}>
        <span>3 of 10</span>
      </Toolbar>,
    );
    const bar = screen.getByRole('group', { name: 'Clients toolbar' });
    expect(within(bar).getByText('3 of 10')).toBeInTheDocument();
    const controls = within(bar).getAllByText(/3 of 10|Export/u);
    expect(controls.map((node) => node.textContent)).toEqual(['3 of 10', 'Export']);
  });

  it('names a search box for the reader and placeholders it for the eye', () => {
    const onChange = vi.fn();
    render(<ToolbarSearch label="Filter by tag" value="" onChange={onChange} />);
    const box = screen.getByRole('searchbox', { name: 'Filter by tag' });
    expect(box).toHaveAttribute('placeholder', 'Filter by tag');
    fireEvent.change(box, { target: { value: 'crit' } });
    expect(onChange).toHaveBeenCalledWith('crit');
  });

  it('lines its labeled controls up in columns when asked, and only then', () => {
    // The change log's filters stood wherever each word happened to end in a
    // narrow column; aligned, each is a column cell.
    const { rerender } = render(
      <Toolbar label="Filter the log" aligned>
        <ToolbarField label="From">
          <input className={TOOLBAR_INPUT_CLASS} type="date" defaultValue="" />
        </ToolbarField>
      </Toolbar>,
    );
    expect(screen.getByRole('group', { name: 'Filter the log' }).className).toContain('aligned');
    rerender(
      <Toolbar label="Filter the log">
        <ToolbarField label="From">
          <input className={TOOLBAR_INPUT_CLASS} type="date" defaultValue="" />
        </ToolbarField>
      </Toolbar>,
    );
    expect(screen.getByRole('group', { name: 'Filter the log' }).className).not.toContain(
      'aligned',
    );
  });

  it('labels a control on the row so the label names it', () => {
    render(
      <ToolbarField label="From">
        <input className={TOOLBAR_INPUT_CLASS} type="date" defaultValue="" />
      </ToolbarField>,
    );
    expect(screen.getByLabelText('From')).toHaveAttribute('type', 'date');
  });
});
