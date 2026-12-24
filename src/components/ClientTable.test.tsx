// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { createQueryClient } from '../App.tsx';
import { LOCATION_PAGE_ROWS } from '../constants.ts';
import { client, IDS, manyClients } from '../test-utils/fixtures.ts';
import { ANY_COUNT, ClientTable, filterClients, nextSort, sortClients } from './ClientTable.tsx';
import type { ClientListEntry } from '../../shared/schemas/responses.ts';

const CLIENTS: readonly ClientListEntry[] = [
  {
    ...client,
    name: 'Mercy Hospital',
    updatedAt: '2026-09-02T00:00:00.000Z',
    summary: { properties: 3, residential: 0, rooms: 12, items: 40, drops: 9 },
  },
  {
    ...client,
    id: IDS.owner,
    name: 'acme dental',
    updatedAt: '2026-09-04T00:00:00.000Z',
    summary: { properties: 1, residential: 0, rooms: 2, items: 5, drops: 0 },
  },
  {
    ...client,
    id: IDS.property,
    name: 'Bayside Cafe',
    updatedAt: '2026-09-03T00:00:00.000Z',
    summary: { properties: 2, residential: 0, rooms: 4, items: 12, drops: 3 },
  },
];

/** What the box above the table is called. */
const FIND = 'Find a client by name, tag, or person';

function names(list: readonly ClientListEntry[]): string[] {
  return list.map((entry) => entry.name);
}

describe('ClientTable filters', () => {
  it('narrows the rows from the Filters menu and says what is on, each filter removable', () => {
    renderTable(CLIENTS);
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    const rooms = screen.getByRole('combobox', { name: 'Rooms' });
    expect(
      within(rooms)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Any', '2', '4', '12']);
    fireEvent.change(rooms, { target: { value: '4' } });
    expect(rowNames()).toEqual(['Bayside Cafe']);
    fireEvent.change(screen.getByRole('searchbox', { name: FIND }), {
      target: { value: 'mercy' },
    });
    expect(rowNames()).toEqual([]);
    expect(screen.getByText('No clients match these filters.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Rooms: 4/u }));
    expect(rowNames()).toEqual(['Mercy Hospital']);
    fireEvent.change(screen.getByRole('searchbox', { name: FIND }), { target: { value: '' } });
    expect(rowNames()).toEqual(['Mercy Hospital', 'acme dental', 'Bayside Cafe']);
  });

  it('heads no column with an empty header cell, so the table passes axe on a desktop', () => {
    renderTable(CLIENTS);
    const empty = screen
      .getAllByRole('columnheader')
      .filter((header) => header.textContent.trim() === '');
    expect(empty).toEqual([]);
  });
});

describe('sortClients', () => {
  it('keeps the API order until a column is chosen', () => {
    expect(names(sortClients(CLIENTS, null))).toEqual([
      'Mercy Hospital',
      'acme dental',
      'Bayside Cafe',
    ]);
  });

  it('orders by name regardless of case, by each count, and by date, both ways', () => {
    expect(names(sortClients(CLIENTS, { key: 'name', direction: 'ascending' }))).toEqual([
      'acme dental',
      'Bayside Cafe',
      'Mercy Hospital',
    ]);
    expect(names(sortClients(CLIENTS, { key: 'items', direction: 'descending' }))).toEqual([
      'Mercy Hospital',
      'Bayside Cafe',
      'acme dental',
    ]);
    expect(names(sortClients(CLIENTS, { key: 'drops', direction: 'ascending' }))).toEqual([
      'acme dental',
      'Bayside Cafe',
      'Mercy Hospital',
    ]);
    expect(names(sortClients(CLIENTS, { key: 'updated', direction: 'descending' }))).toEqual([
      'acme dental',
      'Bayside Cafe',
      'Mercy Hospital',
    ]);
  });
});

describe('nextSort', () => {
  it('starts ascending, reverses on a second choice, and restarts on another column', () => {
    expect(nextSort(null, 'rooms')).toEqual({ key: 'rooms', direction: 'ascending' });
    expect(nextSort({ key: 'rooms', direction: 'ascending' }, 'rooms')).toEqual({
      key: 'rooms',
      direction: 'descending',
    });
    expect(nextSort({ key: 'rooms', direction: 'descending' }, 'rooms')).toEqual({
      key: 'rooms',
      direction: 'ascending',
    });
    expect(nextSort({ key: 'rooms', direction: 'descending' }, 'name')).toEqual({
      key: 'name',
      direction: 'ascending',
    });
  });
});

/** The client names in the order the table shows them. */
/** The client rows, below the two header rows (labels, then filters). */
function rowNames(): string[] {
  return within(screen.getByRole('table'))
    .getAllByRole('row')
    .filter((row) => within(row).queryByRole('rowheader') !== null)
    .map((row) => within(row).getByRole('rowheader').textContent);
}

describe('filterClients', () => {
  it('matches each count exactly, blank meaning any', () => {
    expect(names(filterClients(CLIENTS, ANY_COUNT))).toEqual(names(CLIENTS));
    expect(names(filterClients(CLIENTS, { ...ANY_COUNT, properties: '2' }))).toEqual([
      'Bayside Cafe',
    ]);
    expect(names(filterClients(CLIENTS, { ...ANY_COUNT, rooms: '2', drops: '0' }))).toEqual([
      'acme dental',
    ]);
    expect(names(filterClients(CLIENTS, { ...ANY_COUNT, rooms: '2', drops: '3' }))).toEqual([]);
    expect(filterClients(CLIENTS, { ...ANY_COUNT, rooms: '99' })).toEqual([]);
  });
});

/** Render the table alone, inside a router, the way the dashboard mounts it. */
function renderTable(clients: readonly ClientListEntry[]): void {
  const memory = memoryLocation({ path: '/' });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <Router hook={memory.hook}>
        <ClientTable clients={clients} emptyText="None" />
      </Router>
    </QueryClientProvider>,
  );
}

const SHOW_MORE = /^Show \d+ more$/u;

describe('ClientTable paging', () => {
  it('draws the first page of clients and keeps the rest behind one button', () => {
    const extra = 3;
    renderTable(manyClients(LOCATION_PAGE_ROWS + extra));
    expect(rowNames().length).toBe(LOCATION_PAGE_ROWS);
    fireEvent.click(screen.getByRole('button', { name: `Show ${String(extra)} more` }));
    expect(rowNames().length).toBe(LOCATION_PAGE_ROWS + extra);
    expect(screen.queryByRole('button', { name: SHOW_MORE })).not.toBeInTheDocument();
  });

  it('offers nothing more when the estate is exactly one page long', () => {
    renderTable(manyClients(LOCATION_PAGE_ROWS));
    expect(rowNames().length).toBe(LOCATION_PAGE_ROWS);
    expect(screen.queryByRole('button', { name: SHOW_MORE })).not.toBeInTheDocument();
  });

  it('filters before paging, so a search finds the clients past the first page', () => {
    renderTable(manyClients(LOCATION_PAGE_ROWS + 3));
    fireEvent.change(screen.getByRole('searchbox', { name: FIND }), {
      target: { value: 'Client 5' },
    });
    // Every word may stand anywhere in the name.
    expect(rowNames()).toEqual(
      ['05', '15', '25', '35', '45', '50', '51', '52'].map((place) => `Client ${place}`),
    );
    expect(screen.queryByRole('button', { name: SHOW_MORE })).not.toBeInTheDocument();
  });

  it('sorts every client before paging, so the last row can reach the first page', () => {
    renderTable(manyClients(LOCATION_PAGE_ROWS + 3));
    // The most devices is the last client the API sent, which without the
    // sort running over the whole set would never be drawn at all.
    fireEvent.click(screen.getByRole('button', { name: 'Devices' }));
    fireEvent.click(screen.getByRole('button', { name: 'Devices' }));
    expect(rowNames()[0]).toBe('Client 52');
    expect(rowNames().length).toBe(LOCATION_PAGE_ROWS);
  });
});

describe('ClientTable', () => {
  it('sorts by a column header, says so with aria-sort, and shows the direction', () => {
    renderTable(CLIENTS);
    expect(rowNames()).toEqual(['Mercy Hospital', 'acme dental', 'Bayside Cafe']);
    const headers = screen.getAllByRole('columnheader');
    for (const header of headers) {
      expect(header).not.toHaveAttribute('aria-sort');
    }
    fireEvent.click(screen.getByRole('button', { name: 'Devices' }));
    expect(rowNames()).toEqual(['acme dental', 'Bayside Cafe', 'Mercy Hospital']);
    const devices = screen.getByRole('columnheader', { name: 'Devices' });
    expect(devices).toHaveAttribute('aria-sort', 'ascending');
    expect(screen.getByRole('columnheader', { name: 'Client' })).not.toHaveAttribute('aria-sort');
    fireEvent.click(screen.getByRole('button', { name: 'Devices' }));
    expect(rowNames()).toEqual(['Mercy Hospital', 'Bayside Cafe', 'acme dental']);
    expect(devices).toHaveAttribute('aria-sort', 'descending');
    fireEvent.click(screen.getByRole('button', { name: 'Client' }));
    expect(rowNames()).toEqual(['acme dental', 'Bayside Cafe', 'Mercy Hospital']);
    expect(screen.getByRole('columnheader', { name: 'Client' })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
    expect(devices).not.toHaveAttribute('aria-sort');
  });
});
