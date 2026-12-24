// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  CAPACITY_LEGEND_MARKS,
  itemStatusMark,
  PANEL_POSITION_MARKS,
  portStateMarks,
  readingResultMark,
} from '../../shared/status-marks.ts';
import { StatusLegend, StatusMark } from './StatusMark.tsx';

// One mark, one key. The point of the mark is that a state is told apart by its
// shape as well as its color, and that the color is a token rather than a
// literal, so it follows the theme.

describe('StatusMark', () => {
  it('colors a mark from its token, never from a literal', () => {
    const { container } = render(<StatusMark mark={readingResultMark('fail')} />);
    const mark = container.querySelector('[data-state="fail"]');
    expect(mark).not.toBeNull();
    expect(mark?.getAttribute('style')).toBe('--status-colour: var(--status-bad);');
    expect(screen.getByText('Fail')).toBeInTheDocument();
  });

  it('gives states that share a color different shapes', () => {
    // A landed run and a device port with nothing on it are both quiet, and a
    // marginal reading and a device being pulled out are both amber: the shape
    // is what separates them when the color cannot.
    const marks = portStateMarks();
    const byId = new Map(marks.map((mark) => [mark.id, mark]));
    expect(byId.get('landed')?.shape).toBe('dashed');
    expect(byId.get('none')?.shape).toBe('outline');
    expect(byId.get('complete')?.shape).toBe('filled');
    expect(readingResultMark('marginal').shape).toBe('striped');
    // Every capacity band draws its own color: the key is a ramp, not a tone.
    const tokens = CAPACITY_LEGEND_MARKS.map((mark) => mark.token);
    expect(new Set(tokens).size).toBe(tokens.length);
  });

  it('draws a panel position in the device-port color it corresponds to', () => {
    expect(PANEL_POSITION_MARKS.linked.token).toBe('port-complete');
    expect(PANEL_POSITION_MARKS.half.token).toBe('port-incomplete');
    expect(PANEL_POSITION_MARKS.free.token).toBe('port-none');
  });

  it('leaves the norm without a chip, and marks every other status', () => {
    expect(itemStatusMark('installed')).toBeNull();
    expect(itemStatusMark('spare')?.label).toBe('Spare');
    expect(itemStatusMark('retired')?.shape).toBe('dashed');
  });

  it('shows a figure in the state’s place, and still says the state', () => {
    const busy = CAPACITY_LEGEND_MARKS.find((mark) => mark.id === 'busy');
    if (busy === undefined) throw new Error('no busy band in the capacity key');
    const { container } = render(<StatusMark mark={busy} value="3 of 4U" />);
    const mark = container.querySelector(`[data-state="${CSS.escape(busy.id)}"]`);
    // The swatch is the key's own; the figure is what shows beside it.
    expect(mark?.querySelector(`[data-shape="${CSS.escape(busy.shape)}"]`)).not.toBeNull();
    expect(screen.getByText('3 of 4U')).toBeInTheDocument();
    // The state's word is not drawn, but it is still read out after the figure.
    expect(mark).toHaveTextContent(`3 of 4U (${busy.label})`);
    expect(screen.queryByText(busy.label)).not.toBeInTheDocument();
  });

  it('keys a set of marks as a real list, with the words as text', () => {
    render(<StatusLegend label="Capacity key" marks={CAPACITY_LEGEND_MARKS} />);
    const key = screen.getByRole('list', { name: 'Capacity key' });
    const rows = within(key).getAllByRole('listitem');
    expect(rows).toHaveLength(CAPACITY_LEGEND_MARKS.length);
    expect(rows[0]).toHaveTextContent('Empty');
    // The swatch is decoration; the word is the meaning.
    expect(rows[0]?.querySelector('[aria-hidden="true"]')).not.toBeNull();
    // "Size not recorded" is the absence of a figure, not a level of fullness.
    expect(within(key).queryByText('Size not recorded')).not.toBeInTheDocument();
  });
});
