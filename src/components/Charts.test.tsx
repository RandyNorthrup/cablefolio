// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Bars, ChartCard, Columns, Wheel } from './Charts.tsx';

describe('Wheel', () => {
  it('splits the ring by share, naming a sliver and graying the rest', () => {
    render(
      <Wheel
        title="Devices by type"
        slices={[
          { label: 'Camera', value: 150 },
          { label: 'Switch', value: 49 },
          { label: 'Other', value: 1, rest: true },
        ]}
        centre={{ value: '200', label: 'items' }}
        emptyText="Nothing yet."
      />,
    );
    const figure = screen.getByRole('figure', { name: 'Devices by type' });
    expect(figure).toHaveTextContent('200items');
    const rows = within(figure).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      'Camera15075%',
      'Switch4925%',
      'Other1<1%',
    ]);
    // Colors follow the series; the gathered slice is gray.
    const swatches = rows.map((row) => row.querySelector('span')?.getAttribute('style') ?? '');
    expect(swatches).toEqual([
      'background: var(--chart-1);',
      'background: var(--chart-2);',
      'background: var(--chart-rest);',
    ]);
    // Three arcs, each starting where the one before ended.
    const arcs = [...figure.querySelectorAll('circle[stroke-dashoffset]')];
    expect(arcs.map((arc) => arc.getAttribute('stroke-dashoffset'))).toEqual(['0', '-75', '-99.5']);
  });

  it('leaves out slices with nothing and says so when every slice is empty', () => {
    const { rerender } = render(
      <Wheel
        title="Properties by kind"
        slices={[
          { label: 'Business', value: 2 },
          { label: 'Residential', value: 0 },
        ]}
        centre={{ value: '2', label: 'properties' }}
        emptyText="No properties yet."
      />,
    );
    expect(
      within(screen.getByRole('figure'))
        .getAllByRole('listitem')
        .map((row) => row.textContent),
    ).toEqual(['Business2100%']);
    rerender(
      <Wheel
        title="Properties by kind"
        slices={[{ label: 'Business', value: 0 }]}
        centre={{ value: '0', label: 'properties' }}
        emptyText="No properties yet."
      />,
    );
    expect(screen.getByText('No properties yet.')).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('gauges one share against a track and names what is free', () => {
    render(
      <Wheel
        title="Ports in use"
        slices={[{ label: 'In use', value: 6 }]}
        outOf={8}
        centre={{ value: '75%', label: 'in use' }}
        emptyText="No ports."
      />,
    );
    expect(
      within(screen.getByRole('figure'))
        .getAllByRole('listitem')
        .map((row) => row.textContent),
    ).toEqual(['In use675%', 'Free225%']);
  });

  it('fills the whole ring for a gauge past its track, and says by how much', () => {
    render(
      <Wheel
        title="PoE watts in use"
        slices={[{ label: 'In use', value: 450 }]}
        outOf={370}
        centre={{ value: '122%', label: 'in use' }}
        emptyText="No budget."
      />,
    );
    const figure = screen.getByRole('figure', { name: 'PoE watts in use' });
    expect(
      within(figure)
        .getAllByRole('listitem')
        .map((row) => row.textContent),
    ).toEqual(['In use450122%', 'Free00%']);
    // The arc stops at the full ring rather than wrapping round or going negative.
    const [arc] = figure.querySelectorAll('circle[stroke-dashoffset]');
    expect(arc?.getAttribute('stroke-dasharray')).toBe('100 0');
  });
});

describe('Columns', () => {
  it('draws a column per point, marks the busiest, and sums itself up', () => {
    render(
      <Columns
        title="Changes per day"
        points={[
          { key: '2026-09-01', label: '1 Sep', value: 2 },
          { key: '2026-09-02', label: '2 Sep', value: 5 },
          { key: '2026-09-03', label: '3 Sep', value: 0 },
        ]}
        unit="changes"
      />,
    );
    const drawing = screen.getByRole('img', { name: '7 changes, most on 2 Sep with 5' });
    const columns = [...drawing.querySelectorAll('rect')];
    expect(columns.map((column) => column.querySelector('title')?.textContent)).toEqual([
      '1 Sep: 2 changes',
      '2 Sep: 5 changes',
      '3 Sep: 0 changes',
    ]);
    expect(columns.map((column) => column.getAttribute('height'))).toEqual(['38', '95', '0']);
    expect(columns.map((column) => column.classList.length)).toEqual([1, 2, 1]);
    // The axis names the first and the last day, the summary between them.
    expect(
      screen.getByRole('figure', { name: 'Changes per day' }).querySelector('figcaption'),
    ).toHaveTextContent(/^1 Sep7 changes, most on 2 Sep with 53 Sep$/u);
  });

  it('says when there was nothing, with or without days', () => {
    const { rerender } = render(<Columns title="Changes per day" points={[]} unit="changes" />);
    expect(screen.getByRole('img', { name: 'No changes in this stretch' })).toBeInTheDocument();
    rerender(
      <Columns
        title="Changes per day"
        points={[{ key: '2026-09-01', label: '1 Sep', value: 0 }]}
        unit="changes"
      />,
    );
    expect(screen.getByRole('img', { name: 'No changes in this stretch' })).toBeInTheDocument();
  });
});

describe('Bars', () => {
  it('scales every bar to the first and keeps the rank', () => {
    render(
      <Bars
        title="Clients by devices"
        unit="devices"
        bars={[
          { key: 'a', label: 'Acme', value: 40 },
          { key: 'b', label: 'Bare', value: 10 },
        ]}
        emptyText="No devices."
      />,
    );
    const rows = within(screen.getByRole('list', { name: 'Clients by devices' })).getAllByRole(
      'listitem',
    );
    expect(rows.map((row) => row.textContent)).toEqual(['Acme40', 'Bare10']);
    expect(rows.map((row) => row.querySelector('span span')?.getAttribute('style'))).toEqual([
      'width: 100%;',
      'width: 25%;',
    ]);
  });

  it('says the figures tie rather than drawing bars of one length', () => {
    render(
      <Bars
        title="Clients by devices"
        unit="devices"
        bars={[
          { key: 'a', label: 'Acme', value: 9 },
          { key: 'b', label: 'Bare', value: 9 },
          { key: 'c', label: 'Cove', value: 9 },
        ]}
        emptyText="No devices."
      />,
    );
    expect(screen.getByText('All 3 tie on 9 devices.')).toBeInTheDocument();
    const rows = within(screen.getByRole('list', { name: 'Clients by devices' })).getAllByRole(
      'listitem',
    );
    // The names and their figures stay; the bars that would all be full go.
    expect(rows.map((row) => row.textContent)).toEqual(['Acme9', 'Bare9', 'Cove9']);
    for (const row of rows) {
      expect(row.querySelector('span span')).toBeNull();
    }
  });

  it('shows the empty text when no bar has a value', () => {
    render(
      <Bars
        title="Clients"
        unit="devices"
        bars={[{ key: 'a', label: 'Acme', value: 0 }]}
        emptyText="None."
      />,
    );
    expect(screen.getByText('None.')).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });
});

describe('ChartCard', () => {
  it('is a titled region, with a note only when there is one', () => {
    const { rerender } = render(
      <ChartCard title="Cable" note="12 active">
        <p>drawing</p>
      </ChartCard>,
    );
    const card = screen.getByRole('region', { name: 'Cable' });
    expect(card).toHaveTextContent('12 active');
    rerender(
      <ChartCard title="Cable" note="" wide>
        <p>drawing</p>
      </ChartCard>,
    );
    expect(screen.getByRole('region', { name: 'Cable' })).toHaveTextContent(/^Cabledrawing$/u);
  });
});
