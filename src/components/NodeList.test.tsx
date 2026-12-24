// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ClientIndex, indexClient } from '../../shared/connections.ts';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { formatDay } from '../../shared/date-format.ts';
import { createQueryClient } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { IDS, tree } from '../test-utils/fixtures.ts';
import { stubWideViewport } from '../test-utils/viewport.ts';
import { NodeList, type NodeListEntry } from './NodeList.tsx';

// The shared row list: a day in a row's text reads as the reader's locale
// writes it and stays whole, and an empty list draws the one empty state with
// nothing of its own on top.

const ORDER: NodeListEntry = {
  id: IDS.switchItem,
  href: `/items/${IDS.switchItem}`,
  title: 'Re-terminate the lot pole run',
  subtitle: 'Planned · 2026-11-18 · Alex Moreno',
  facts: [
    { label: 'What it is', value: 'Switch · warranty ends 2026-12-03' },
    // Text that only looks like a day is left as typed: no such day, a timestamp, a serial.
    { label: 'Note', value: 'Due 2026-02-30, logged 2026-11-01T09:00Z, serial SN2026-11-18X' },
  ],
};

function renderList(entries: readonly NodeListEntry[], index?: ClientIndex) {
  fakeApi({ 'GET /api/annotations': { status: HTTP_STATUS.OK, body: { nodes: [] } } });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <NodeList
        label="Orders"
        entries={entries}
        emptyText="Nothing yet."
        filterable={false}
        index={index}
      />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('NodeList', () => {
  it.each([
    ['a table', 'table'],
    ['a phone’s rows', 'list'],
  ])('holds still under the pointer as the card about a row shows, drawn as %s', (_, role) => {
    // The card once stood before the list as its sibling. The list's margins go
    // by its being the first thing in the section, so it jumped, the row left
    // the pointer, the card went, and a press landed on nothing.
    if (role === 'table') {
      stubWideViewport();
    }
    renderList([ORDER], indexClient(tree));
    const list = screen.getByRole(role, { name: 'Orders' });
    const box = role === 'table' ? list.parentElement : list;
    expect(box?.matches(':first-child:last-child')).toBe(true);
    fireEvent.mouseOver(within(list).getByRole('link'));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Core switch');
    expect(box?.matches(':first-child:last-child')).toBe(true);
  });

  it('writes a day in a row’s line as the locale does, kept whole, on a phone', () => {
    renderList([ORDER]);
    const row = within(screen.getByRole('list', { name: 'Orders' })).getByRole('link');
    expect(row).toHaveTextContent(`Planned · ${formatDay('2026-11-18')} · Alex Moreno`);
    expect(row).not.toHaveTextContent('2026-11-18');
    const day = row.querySelector('time');
    expect(day).toHaveAttribute('dateTime', '2026-11-18');
    // Its own class keeps it on one line; the words around it wrap as they like.
    expect(day?.className).toContain('day');
    expect(row.querySelectorAll('time')).toHaveLength(1);
  });

  it('does the same in a desktop table’s cells, and leaves what is not a day alone', () => {
    stubWideViewport();
    renderList([ORDER]);
    const table = screen.getByRole('table', { name: 'Orders' });
    const [, what, note] = within(table).getAllByRole('cell');
    expect(what).toHaveTextContent(`Switch · warranty ends ${formatDay('2026-12-03')}`);
    expect(what?.querySelector('time')).toHaveAttribute('dateTime', '2026-12-03');
    expect(note).toHaveTextContent(
      'Due 2026-02-30, logged 2026-11-01T09:00Z, serial SN2026-11-18X',
    );
    expect(note?.querySelector('time')).toBeNull();
  });

  it('keeps each phrase of a table cell whole, so a path breaks between places', () => {
    // A path broke at a place's hyphen ("MDF-" above "A"); held to one line it
    // took the room what the device is needed.
    stubWideViewport();
    renderList([
      {
        ...ORDER,
        facts: [{ label: 'Where', value: 'Acme Dental › Main Clinic › MDF-A' }],
      },
    ]);
    const [, where] = within(screen.getByRole('table', { name: 'Orders' })).getAllByRole('cell');
    const phrases = [...(where?.querySelectorAll('span') ?? [])];
    expect(phrases.map((phrase) => phrase.textContent)).toEqual([
      'Acme Dental',
      'Main Clinic',
      'MDF-A',
    ]);
    expect(phrases.every((phrase) => phrase.className.includes('phrase'))).toBe(true);
    // The words read as before, separators and all.
    expect(where).toHaveTextContent('Acme Dental › Main Clinic › MDF-A');
  });

  it('lines every cell of a row with a tile up with the name, and none of a row without', () => {
    stubWideViewport();
    renderList([ORDER, { ...ORDER, id: IDS.panel, key: 'tiled', title: 'Tiled', icon: 'switch' }]);
    const [, plain, tiled] = within(screen.getByRole('table', { name: 'Orders' })).getAllByRole(
      'row',
    );
    expect(plain).not.toHaveAttribute('data-badge');
    expect(tiled).toHaveAttribute('data-badge', '');
  });

  it('draws the shared empty state, its icon sized by it alone', () => {
    renderList([]);
    const empty = screen.getByText('Nothing yet.').parentElement;
    expect(empty?.className).toContain('empty');
    const icon = empty?.querySelector('svg');
    expect(icon).toHaveAttribute('data-icon', 'layers');
    // No class of the list's own: the empty surface sizes and fades it.
    expect(icon?.getAttribute('class')).toBeNull();
  });
});
