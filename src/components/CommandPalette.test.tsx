// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Router, useLocation, useSearch } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { createQueryClient } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { IDS, signedInSession } from '../test-utils/fixtures.ts';
import { CommandPalette } from './CommandPalette.tsx';
import type { SearchResult } from '../../shared/schemas/search.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  delete document.documentElement.dataset['theme'];
  localStorage.clear();
});

const coreHit: SearchResult = {
  type: 'item',
  id: IDS.switchItem,
  name: 'Core switch',
  itemType: 'switch',
  matched: 'IP 10.0.0.2',
  path: [{ type: 'client', id: IDS.client, name: 'Acme' }],
};

function Location() {
  const [location] = useLocation();
  const search = useSearch();
  return <div data-testid="location">{search === '' ? location : `${location}?${search}`}</div>;
}

function renderPalette() {
  fakeApi(routes);
  const onClose = vi.fn();
  const memory = memoryLocation({ path: '/' });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <Router hook={memory.hook} searchHook={memory.searchHook}>
        <Location />
        <CommandPalette open onClose={onClose} />
      </Router>
    </QueryClientProvider>,
  );
  return { onClose };
}

/** A hit with nothing to say about where it sits, so its row has no hint. */
const bareHit: SearchResult = {
  type: 'item',
  id: IDS.panel,
  name: 'Bare device',
  matched: '',
  path: [],
};

const routes = {
  'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
  'GET /api/search?q=core': {
    status: HTTP_STATUS.OK,
    body: { results: [coreHit], truncated: false },
  },
  'GET /api/search?q=bare': {
    status: HTTP_STATUS.OK,
    body: { results: [bareHit], truncated: false },
  },
  'GET /api/search?q=guide': {
    status: HTTP_STATUS.OK,
    body: { results: [], truncated: false },
  },
  // A page's name that the map also holds: the hit is listed, after the page.
  'GET /api/search?q=stock': {
    status: HTTP_STATUS.OK,
    body: { results: [{ ...bareHit, name: 'Stock shelf' }], truncated: false },
  },
};

describe('CommandPalette', () => {
  it('offers quick links and actions before typing', async () => {
    renderPalette();
    const list = await screen.findByRole('listbox');
    expect(list).toHaveTextContent('Clients');
    expect(list).toHaveTextContent('Resources');
    expect(list).toHaveTextContent('Racks');
    expect(list).toHaveTextContent('Settings');
    expect(list).toHaveTextContent('Open the user guide');
    // The sections of Settings would bury the views, so they wait to be asked for.
    expect(within(list).queryByText('Audit log')).not.toBeInTheDocument();
  });

  it('finds a section of Settings by its name or by what it holds, as Settings lists it', async () => {
    const { onClose } = renderPalette();
    const input = await screen.findByRole('combobox', { name: /search or jump/iu });
    fireEvent.change(input, { target: { value: 'audit' } });
    // The owner session manages accounts, so the manager's sections show once it loads.
    expect(await screen.findByRole('option', { name: /^Audit log/u })).toBeInTheDocument();
    // "language" is no section's name; it is what Profile and Organization hold.
    fireEvent.change(input, { target: { value: 'language' } });
    expect(await screen.findByRole('option', { name: /^Organization/u })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /^Profile/u }).querySelector('button')!);
    expect(screen.getByTestId('location')).toHaveTextContent('/profile');
    expect(onClose).toHaveBeenCalled();
  });

  it('gives every page and action a glyph of its own, in a dialog centered on a wide screen', async () => {
    renderPalette();
    const list = await screen.findByRole('listbox');
    const glyphs = within(list)
      .getAllByRole('option')
      .map((option) => option.querySelector('svg')?.dataset['icon']);
    expect(glyphs.length).toBeGreaterThan(10);
    expect(new Set(glyphs).size).toBe(glyphs.length);
    // The sheet's centered form (Sheet `centered`), not a column at the
    // screen's edge.
    expect(screen.getByRole('dialog', { name: 'Go to' }).parentElement).toHaveAttribute(
      'data-centred',
    );
  });

  it('jumps to a page when a quick link is chosen', async () => {
    const { onClose } = renderPalette();
    await screen.findByRole('listbox');
    fireEvent.click(screen.getByRole('option', { name: /^Resources/u }).querySelector('button')!);
    expect(screen.getByTestId('location')).toHaveTextContent('/resources');
    expect(onClose).toHaveBeenCalled();
  });

  it('opens the user guide inside the app rather than in another site', async () => {
    const opened = vi.fn();
    vi.stubGlobal('open', opened);
    const { onClose } = renderPalette();
    await screen.findByRole('listbox');
    fireEvent.click(
      screen.getByRole('option', { name: /^Open the user guide/u }).querySelector('button')!,
    );
    expect(screen.getByTestId('location')).toHaveTextContent('/help');
    expect(onClose).toHaveBeenCalled();
    expect(opened).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('searches the map as you type and opens a result with Enter', async () => {
    const { onClose } = renderPalette();
    const input = await screen.findByRole('combobox', { name: /search or jump/iu });
    fireEvent.change(input, { target: { value: 'core' } });
    expect(await screen.findByText('Core switch')).toBeInTheDocument();
    // A device wears its own type's glyph, as on the search page.
    const hit = screen.getByRole('option', { name: /Core switch/u });
    expect(hit.querySelector('svg')?.dataset['icon']).toBe('switch');
    // The quick links give way to results.
    expect(screen.queryByText('Property map')).not.toBeInTheDocument();
    expect(screen.getByText(/See all results for/u)).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent(`/items/${IDS.switchItem}`);
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('moves the selection with the arrow keys before opening it', async () => {
    renderPalette();
    const input = await screen.findByRole('combobox', { name: /search or jump/iu });
    fireEvent.change(input, { target: { value: 'core' } });
    await screen.findByText('Core switch');
    // Down past the one result lands on the "see all" action; Enter opens the search page.
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent('/search?q=core');
    });
  });

  it('switches the theme from the action list', async () => {
    renderPalette();
    await screen.findByRole('listbox');
    fireEvent.click(screen.getByText(/Switch theme to/u).closest('button')!);
    expect(document.documentElement.dataset['theme']).toBe('light');
  });

  it('cycles on from a forced dark theme', async () => {
    localStorage.setItem('project-map.theme', 'dark');
    renderPalette();
    await screen.findByRole('listbox');
    // From dark, the single action moves on to following the system.
    expect(screen.getByText('Switch theme to system')).toBeInTheDocument();
  });

  it('narrows the quick links and actions with a short, non-searching query', async () => {
    renderPalette();
    const input = await screen.findByRole('combobox', { name: /search or jump/iu });
    // One character is below the search threshold, so it filters the lists instead.
    fireEvent.change(input, { target: { value: 'r' } });
    const list = screen.getByRole('listbox');
    expect(within(list).getByText('Resources')).toBeInTheDocument();
    expect(within(list).getByText('Open the user guide')).toBeInTheDocument();
    // Entries without the letter drop out.
    expect(within(list).queryByText('Clients')).not.toBeInTheDocument();
    expect(within(list).queryByText(/Switch theme/u)).not.toBeInTheDocument();
  });

  it('keeps the pages and actions a searching query names, ahead of the map’s hits', async () => {
    const { onClose } = renderPalette();
    const input = await screen.findByRole('combobox', { name: /search or jump/iu });
    // Long enough to search the map, and the name of an action and of no page.
    fireEvent.change(input, { target: { value: 'guide' } });
    const list = screen.getByRole('listbox');
    expect(within(list).getByText('See all results for “guide”')).toBeInTheDocument();
    const options = within(list).getAllByRole('option');
    expect(options[0]).toHaveTextContent(/^Open the user guide/u);
    // What the query does not name gives way, as before.
    expect(within(list).queryByText('Clients')).not.toBeInTheDocument();
    expect(within(list).queryByText(/Switch theme/u)).not.toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByTestId('location')).toHaveTextContent('/help');
    expect(onClose).toHaveBeenCalled();
  });

  it('lists a page a searching query names before the hits, which still follow', async () => {
    renderPalette();
    const input = await screen.findByRole('combobox', { name: /search or jump/iu });
    fireEvent.change(input, { target: { value: 'core' } });
    await screen.findByText('Core switch');
    // "core" names no page or action, so the map's hit leads.
    expect(within(screen.getByRole('listbox')).getAllByRole('option')[0]).toHaveTextContent(
      /^Core switch/u,
    );
    fireEvent.change(input, { target: { value: 'stock' } });
    await screen.findByText('Stock shelf');
    const options = within(screen.getByRole('listbox')).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([
      'StockGo to page',
      'Stock shelf',
      'See all results for “stock”Open the search page',
    ]);
  });

  it('says nothing matches a short query with no hits', async () => {
    renderPalette();
    const input = await screen.findByRole('combobox', { name: /search or jump/iu });
    fireEvent.change(input, { target: { value: 'q' } });
    expect(screen.getByText('No matches.')).toBeInTheDocument();
  });

  it('renders a result that has no location hint', async () => {
    renderPalette();
    const input = await screen.findByRole('combobox', { name: /search or jump/iu });
    fireEvent.change(input, { target: { value: 'bare' } });
    expect(await screen.findByText('Bare device')).toBeInTheDocument();
  });
});
