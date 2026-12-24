// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Route } from 'wouter';
import { formatDay } from '../../shared/date-format.ts';
import { resourceCellText } from '../../shared/schemas/resources.ts';
import { CAPACITY_LEGEND_MARKS, capacityMark } from '../../shared/status-marks.ts';
import { App } from '../App.tsx';
import { CurrentClientProvider } from '../context/current-client.tsx';
import { client, IDS, property, signedInSession } from '../test-utils/fixtures.ts';
import { renderAt } from '../test-utils/render-at.tsx';
import { saveViewAs } from '../test-utils/saved-views.ts';
import { RacksPage } from './RacksPage.tsx';
import { ResourcesPage, ResourceView } from './ResourcesPage.tsx';
import type { ResourceRow } from '../../shared/schemas/resources.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const ROW_A: ResourceRow = {
  id: 'i1',
  cells: {
    name: 'Core switch',
    type: 'Switch',
    make: 'Ubiquiti',
    model: 'US-24',
    serial: 'SN1',
    ip: '10.0.0.2',
    mac: '',
    status: 'Installed',
    room: 'Closet',
    rack: 'Rack A',
    property: 'Clinic',
    client: 'Acme Dental',
    updated: '2026-09-01',
  },
  links: { name: '/items/i1', room: '/rooms/r1', client: `/clients/${IDS.client}` },
};
const ROW_B: ResourceRow = {
  id: 'i2',
  cells: { ...ROW_A.cells, name: 'Edge switch', serial: 'SN2' },
  links: { name: '/items/i2' },
};

/** A rack whose units are past the "filling up" mark. */
const RACK_ROW: ResourceRow = {
  id: 'k1',
  cells: { name: 'Rack A', used: '3 of 4U', poe: '—', client: 'Acme Dental' },
  links: { name: '/racks/k1' },
  bands: { used: 'busy' },
};

/** A contact with a number to call and an address to write to. */
const CONTACT_ROW: ResourceRow = {
  id: 'c1',
  cells: { name: 'Pat Doe', phone: '555 0101', email: 'pat@example.com', client: 'Acme Dental' },
  links: { phone: 'tel:5550101', email: 'mailto:pat@example.com' },
};

/** The rows a tab answers with, before the request's filters and scope narrow them. */
function rowsOf(path: string): readonly ResourceRow[] {
  if (path.endsWith('/racks')) return [RACK_ROW];
  if (path.endsWith('/contacts')) return [CONTACT_ROW];
  // An estate with no files at all.
  if (path.endsWith('/files')) return [];
  return [ROW_A, ROW_B];
}

/**
 * A canned resource page that reflects the request's filters, scope, and
 * paging: "zzz" matches nothing, "one" matches a single row, and a property
 * scope holds nothing. The devices tab has three rows over two pages.
 */
function resourcePage(path: string, params: URLSearchParams): unknown {
  const filters = params.get('filters') ?? '';
  const all = rowsOf(path);
  const rows =
    filters.includes('zzz') || (params.get('scope') ?? '').startsWith('property')
      ? []
      : filters.includes('one')
        ? all.slice(0, 1)
        : all;
  const several = rows.length > 1 && path.endsWith('/devices');
  return {
    rows,
    total: several ? rows.length + 1 : rows.length,
    page: Number(params.get('page') ?? '0'),
    pageSize: Number(params.get('size') ?? '50'),
  };
}

function stubFetch(session: unknown = signedInSession) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      calls.push(url);
      const parsed = new URL(url, 'http://localhost');
      const path = parsed.pathname;
      if (path === '/api/auth/session') {
        return await Promise.resolve(Response.json(session));
      }
      if (path === '/api/clients') {
        return await Promise.resolve(Response.json({ clients: [client] }));
      }
      if (path === '/api/map/properties') {
        return await Promise.resolve(
          Response.json({ properties: [{ ...property, clientName: 'Acme Dental' }] }),
        );
      }
      if (path.startsWith('/api/resources/')) {
        return await Promise.resolve(Response.json(resourcePage(path, parsed.searchParams)));
      }
      return await Promise.resolve(Response.json({ error: 'not_found' }, { status: 404 }));
    }),
  );
  return { calls };
}

function renderView(type: 'devices' | 'racks' | 'contacts' | 'files') {
  const stub = stubFetch();
  renderAt('/resources', <ResourceView type={type} />);
  return stub;
}

/** The whole tabbed Resources page mounted at a route, for the tab tests. */
function renderResourcesPage(path: string) {
  stubFetch();
  renderAt(
    path,
    <CurrentClientProvider>
      <Route path="/resources/:type" component={ResourcesPage} />
    </CurrentClientProvider>,
  );
}

/** Open the toolbar's saved views and hand back the panel behind the button. */
function openSavedViews(): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: 'Saved views' }));
  return screen.getByRole('group', { name: 'Saved views' });
}

describe('ResourceView', () => {
  it('offers a field seat the table and not the export it is refused', async () => {
    stubFetch({ ...signedInSession, role: 'field' });
    renderAt('/resources', <ResourceView type="devices" />);
    expect(await screen.findByRole('table', { name: 'Devices' })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Export' })).not.toBeInTheDocument();
    });
    expect(screen.queryByRole('link', { name: /CSV|Excel/u })).not.toBeInTheDocument();
  });

  it('renders a row per record with links to the node', async () => {
    renderView('devices');
    const table = await screen.findByRole('table', { name: 'Devices' });
    expect(within(table).getByRole('link', { name: 'Core switch' })).toHaveAttribute(
      'href',
      '/items/i1',
    );
    expect(within(table).getByText('Edge switch')).toBeInTheDocument();
  });

  it('keeps a long name on one line with the whole of it in the cell’s title', async () => {
    renderView('devices');
    const table = await screen.findByRole('table', { name: 'Devices' });
    const row = within(table).getByRole('row', { name: /Core switch/u });
    const cells = within(row).getAllByRole('cell');
    const named = cells.find((cell) => cell.textContent === 'Core switch');
    // A text cell carries the whole value, so an ellipsized name is readable
    // by pointing at it; a number is short and carries none.
    expect(named).toHaveAttribute('data-tooltip', 'Core switch');
    const property = cells.find((cell) => cell.textContent === 'Clinic');
    expect(property).toHaveAttribute('data-tooltip', 'Clinic');
    // A blank cell says nothing rather than an empty tooltip.
    const blank = cells.find((cell) => cell.textContent === '');
    expect(blank).not.toHaveAttribute('data-tooltip');
    // The table sits in its own sideways-scrolling box, so the columns after a
    // long name are reachable rather than squeezed off the edge.
    expect(table.parentElement?.className).toContain('scroll');
  });

  it('filters a column server-side and shows the empty state when nothing matches', async () => {
    const { calls } = renderView('devices');
    await screen.findByRole('table', { name: 'Devices' });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter by name' }), {
      target: { value: 'zzz' },
    });
    expect(await screen.findByText('Nothing matches these filters.')).toBeInTheDocument();
    expect(calls.some((url) => url.includes('filters='))).toBe(true);
  });

  it('says there is nothing to show, not that filters match nothing, when none are set', async () => {
    renderView('files');
    const table = await screen.findByRole('table', { name: 'Files' });
    expect(within(table).getByText('No files to show.')).toBeInTheDocument();
    expect(within(table).queryByText('Nothing matches these filters.')).not.toBeInTheDocument();
  });

  it('says an empty table once: the count under it is spoken, not shown', async () => {
    renderView('files');
    const table = await screen.findByRole('table', { name: 'Files' });
    expect(within(table).getByText('No files to show.')).toBeInTheDocument();
    // "No rows" printed under "No files to show." said the same thing twice.
    expect(screen.getByRole('status')).toHaveTextContent('No rows');
    expect(screen.getByRole('status').className).toContain('visually-hidden');
  });

  it('shows the count under a table that has rows', async () => {
    renderView('devices');
    await screen.findByRole('table', { name: 'Devices' });
    const count = screen.getByText('Showing 1–2 of 3');
    expect(count.className).not.toContain('visually-hidden');
  });

  it('says a scope holds nothing of the kind, in the tab’s own word', async () => {
    renderView('devices');
    await screen.findByRole('table', { name: 'Devices' });
    fireEvent.change(screen.getByLabelText('Scope'), {
      target: { value: `property:${IDS.property}` },
    });
    expect(await screen.findByText('No devices in this scope.')).toBeInTheDocument();
  });

  it('sorts by a column header, both ways, on the server', async () => {
    const { calls } = renderView('devices');
    await screen.findByRole('table', { name: 'Devices' });
    fireEvent.click(screen.getByRole('button', { name: 'Name' }));
    await waitFor(() => {
      expect(calls.some((url) => url.includes('sort=name') && url.includes('dir=asc'))).toBe(true);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Name' }));
    await waitFor(() => {
      expect(calls.some((url) => url.includes('sort=name') && url.includes('dir=desc'))).toBe(true);
    });
  });

  it('narrows to a scope', async () => {
    const { calls } = renderView('devices');
    await screen.findByRole('table', { name: 'Devices' });
    fireEvent.change(screen.getByLabelText('Scope'), {
      target: { value: `client:${IDS.client}` },
    });
    await waitFor(() => {
      expect(calls.some((url) => url.includes(`scope=client%3A${IDS.client}`))).toBe(true);
    });
  });

  it('hides a column from the column menu', async () => {
    renderView('devices');
    await screen.findByRole('table', { name: 'Devices' });
    expect(screen.getByRole('columnheader', { name: 'Serial' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    // Every column is shown, which the button does not count.
    expect(screen.getByRole('button', { name: 'Columns' })).toHaveTextContent(/^Columns$/u);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Serial' }));
    expect(screen.queryByRole('columnheader', { name: 'Serial' })).not.toBeInTheDocument();
    // With one hidden it says how many are left.
    const left = within(screen.getByRole('group', { name: 'Columns to show' })).getAllByRole(
      'checkbox',
      { checked: true },
    );
    expect(screen.getByRole('button', { name: /^Columns/u })).toHaveTextContent(
      `Columns${String(left.length)}`,
    );
  });

  it('pages forward and reports the total', async () => {
    const { calls } = renderView('devices');
    await screen.findByRole('table', { name: 'Devices' });
    expect(screen.getByText('Showing 1–2 of 3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(calls.some((url) => url.includes('page=1'))).toBe(true);
    });
  });

  it('offers no paging when every row is on one page', async () => {
    renderView('devices');
    await screen.findByRole('table', { name: 'Devices' });
    expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter by name' }), {
      target: { value: 'one' },
    });
    expect(await screen.findByText('Showing 1–1 of 1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Previous' })).not.toBeInTheDocument();
  });

  it('draws a capacity figure with its band’s mark, and names the band', async () => {
    renderView('racks');
    const table = await screen.findByRole('table', { name: 'Racks' });
    const busy = capacityMark('busy');
    const cell = within(table).getByText('3 of 4U').closest('td');
    // The figure wears the key's own swatch, in the band's color and shape.
    expect(cell?.querySelector(`[data-state="${CSS.escape(busy.id)}"]`)).not.toBeNull();
    // The band is said as well as colored: to a screen reader, and on pointing.
    expect(cell).toHaveTextContent(`3 of 4U (${busy.label})`);
    expect(cell).toHaveAttribute('data-tooltip', `3 of 4U · ${busy.label}`);
    // A cell with no band is plain text with no mark.
    const blank = within(table).getByText('—').closest('td');
    expect(blank?.querySelector('[data-state]')).toBeNull();
  });

  it('gives a text cell the floor its column may shrink to, and none to a mark or a blank', async () => {
    renderView('racks');
    const table = await screen.findByRole('table', { name: 'Racks' });
    const row = within(table).getByRole('row', { name: /Rack A/u });
    // A name and a client can be cut with an ellipsis, so each says how far.
    expect(within(row).getByRole('link', { name: 'Rack A' }).closest('td')).toHaveAttribute(
      'data-floor',
      'Rack A',
    );
    expect(within(row).getByText('Acme Dental').closest('td')).toHaveAttribute(
      'data-floor',
      'Acme Dental',
    );
    // A capacity mark is never cut, and a blank cell has nothing to measure.
    expect(within(row).getByText('3 of 4U').closest('td')).not.toHaveAttribute('data-floor');
    const blank = within(row)
      .getAllByRole('cell')
      .find((cell) => cell.textContent === '');
    expect(blank).not.toHaveAttribute('data-floor');
  });

  it('gives a filter box no width of its own, and marks a figure’s column', async () => {
    renderView('files');
    await screen.findByRole('table', { name: 'Files' });
    // A box twenty characters wide set every column at least that wide.
    expect(screen.getByRole('searchbox', { name: 'Filter by size (KB)' })).toHaveAttribute(
      'size',
      '1',
    );
    expect(screen.getByRole('columnheader', { name: 'Size (KB)' }).className).toContain('number');
    expect(screen.getByRole('columnheader', { name: 'Title' }).className).not.toContain('number');
  });

  it('shows the day a record changed in words, in the cell and its tooltip', async () => {
    renderView('devices');
    const table = await screen.findByRole('table', { name: 'Devices' });
    const row = within(table).getByRole('row', { name: /Core switch/u });
    const cell = within(row).getByText(formatDay('2026-09-01')).closest('td');
    expect(cell).toHaveAttribute('data-tooltip', formatDay('2026-09-01'));
    expect(row).not.toHaveTextContent('2026-09-01');
  });

  it('keys the capacity marks under the racks table, and under no other', async () => {
    renderView('racks');
    await screen.findByRole('table', { name: 'Racks' });
    const key = screen.getByRole('list', { name: 'Capacity key' });
    expect(
      within(key)
        .getAllByRole('listitem')
        .map((entry) => entry.textContent),
    ).toEqual(CAPACITY_LEGEND_MARKS.map((mark) => mark.label));
    cleanup();
    renderView('devices');
    await screen.findByRole('table', { name: 'Devices' });
    expect(screen.queryByRole('list', { name: 'Capacity key' })).not.toBeInTheDocument();
  });

  it('keeps the saved views together behind one button on the toolbar', async () => {
    renderView('devices');
    await screen.findByRole('table', { name: 'Devices' });
    const toolbar = screen.getByRole('group', { name: 'Resources toolbar' });
    expect(within(toolbar).getByRole('button', { name: 'Saved views' })).toBeInTheDocument();
    // Closed, it takes no room on the toolbar for a name nobody is typing.
    expect(screen.queryByLabelText('Name this view')).not.toBeInTheDocument();
    const panel = openSavedViews();
    expect(within(panel).getByText(/^None yet\./u)).toBeInTheDocument();
    expect(within(panel).getByLabelText('Name this view')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Save' })).toBeInTheDocument();
    // The scope is a control of its own, outside the panel.
    expect(panel).not.toContainElement(screen.getByLabelText('Scope'));
  });

  it('links a contact’s number and address for the browser to open', async () => {
    renderView('contacts');
    const table = await screen.findByRole('table', { name: 'Contacts' });
    const phone = within(table).getByRole('link', { name: '555 0101' });
    expect(phone).toHaveAttribute('href', 'tel:5550101');
    expect(within(table).getByRole('link', { name: 'pat@example.com' })).toHaveAttribute(
      'href',
      'mailto:pat@example.com',
    );
    // The router leaves an outside address alone: a click reaches the browser
    // un-canceled, where a route link would cancel it and navigate in-app.
    let cancelled: boolean | null = null;
    window.addEventListener(
      'click',
      (event) => {
        cancelled = event.defaultPrevented;
        event.preventDefault();
      },
      { once: true },
    );
    fireEvent.click(phone);
    expect(cancelled).toBe(false);
  });

  it('exports every matching row as CSV or Excel, and offers no page-only twin', async () => {
    renderView('devices');
    await screen.findByRole('table', { name: 'Devices' });
    // One Export button on the heading's row; the formats are behind it.
    expect(screen.queryByRole('link', { name: 'CSV' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    const menu = screen.getByRole('group', { name: 'Export' });
    expect(
      within(menu)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['CSV', 'Excel']);
    const csv = within(menu).getByRole('link', { name: 'CSV' }).getAttribute('href') ?? '';
    const excel = within(menu).getByRole('link', { name: 'Excel' }).getAttribute('href') ?? '';
    expect(csv).toContain('/api/resources/devices/export.csv?');
    expect(excel).toContain('/api/resources/devices/export.xlsx?');
    // The Worker exports every matching row whatever the page; the links say so.
    for (const href of [csv, excel]) {
      expect(href).toContain('all=1');
      expect(href).not.toContain('page=');
    }
  });

  it('narrows to a property scope and clears it back to everywhere', async () => {
    const { calls } = renderView('devices');
    await screen.findByRole('table', { name: 'Devices' });
    const scope = screen.getByLabelText('Scope');
    await within(scope).findByRole('option', { name: /Clinic/u });
    fireEvent.change(scope, { target: { value: `property:${IDS.property}` } });
    await waitFor(() => {
      expect(calls.some((url) => url.includes('scope=property'))).toBe(true);
    });
    // Choosing "Everywhere" again drops the scope.
    fireEvent.change(scope, { target: { value: '' } });
    expect(scope).toHaveValue('');
  });

  it('re-shows a column that was hidden', async () => {
    renderView('devices');
    await screen.findByRole('table', { name: 'Devices' });
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Serial' }));
    expect(screen.queryByRole('columnheader', { name: 'Serial' })).not.toBeInTheDocument();
    // Toggling the same column again brings it back.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Serial' }));
    expect(screen.getByRole('columnheader', { name: 'Serial' })).toBeInTheDocument();
  });

  it('clears the filters with the Clear control', async () => {
    renderView('devices');
    await screen.findByRole('table', { name: 'Devices' });
    const filter = screen.getByRole('searchbox', { name: 'Filter by name' });
    fireEvent.change(filter, { target: { value: 'switch' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Clear' }));
    expect(filter).toHaveValue('');
  });

  it('ignores a blank saved-view name', async () => {
    renderView('devices');
    await screen.findByRole('table', { name: 'Devices' });
    const panel = openSavedViews();
    const name = within(panel).getByLabelText<HTMLInputElement>('Name this view');
    const save = within(panel).getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    fireEvent.change(name, { target: { value: ' ' } });
    expect(save).toBeDisabled();
    // Enter in the box submits the form without the button.
    if (name.form === null) {
      throw new Error('the name box is in no form');
    }
    fireEvent.submit(name.form);
    // Still only the hint; nothing was saved.
    expect(within(panel).getByText(/^None yet\./u)).toBeInTheDocument();
    expect(within(panel).queryByRole('listitem')).not.toBeInTheDocument();
  });

  it('opens a saved view with its filters, scope, sort, and columns, then removes it', async () => {
    renderView('devices');
    await screen.findByRole('table', { name: 'Devices' });
    const filter = () => screen.getByRole('searchbox', { name: 'Filter by name' });
    fireEvent.change(filter(), { target: { value: 'switch' } });
    fireEvent.change(screen.getByLabelText('Scope'), {
      target: { value: `client:${IDS.client}` },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Name' }));
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Serial' }));
    saveViewAs(openSavedViews(), 'Switches');

    // Everything the view keeps is undone by hand…
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Serial' }));
    expect(filter()).toHaveValue('');
    expect(screen.getByLabelText('Scope')).toHaveValue('');
    expect(screen.getByRole('columnheader', { name: 'Serial' })).toBeInTheDocument();

    // …and put back by choosing it, which closes the panel and hands the
    // focus, on the choice as a real press leaves it, back to the button.
    const panel = screen.getByRole('group', { name: 'Saved views' });
    const choice = within(panel).getByRole('button', { name: 'Switches' });
    choice.focus();
    fireEvent.click(choice);
    expect(filter()).toHaveValue('switch');
    expect(screen.getByLabelText('Scope')).toHaveValue(`client:${IDS.client}`);
    expect(screen.getByRole('columnheader', { name: 'Name' })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
    expect(screen.queryByRole('columnheader', { name: 'Serial' })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Saved views' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Saved views' })).toHaveFocus();

    const again = openSavedViews();
    fireEvent.click(within(again).getByRole('button', { name: 'Remove Switches' }));
    expect(within(again).queryByRole('button', { name: 'Switches' })).not.toBeInTheDocument();
    expect(within(again).getByText(/^None yet\./u)).toBeInTheDocument();
    // Forgetting a view leaves the table as it is.
    expect(filter()).toHaveValue('switch');
  });

  it('saves a named view, lists it, and empties the box for the next', async () => {
    renderView('devices');
    await screen.findByRole('table', { name: 'Devices' });
    const panel = openSavedViews();
    saveViewAs(panel, '  Switches ');
    const list = within(panel).getByRole('list', { name: 'Saved views' });
    expect(within(list).getByRole('button', { name: 'Switches' })).toBeInTheDocument();
    expect(within(panel).getByLabelText('Name this view')).toHaveValue('');
    saveViewAs(panel, 'Everything');
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
  });

  it('has a saved view waiting on the next visit, on its own tab alone', async () => {
    stubFetch();
    render(<App initialPath="/resources/devices" />);
    await screen.findByRole('table', { name: 'Devices' });
    saveViewAs(openSavedViews(), 'Switches');
    cleanup();

    render(<App initialPath="/resources/devices" />);
    await screen.findByRole('table', { name: 'Devices' });
    expect(within(openSavedViews()).getByRole('button', { name: 'Switches' })).toBeInTheDocument();
    cleanup();

    render(<App initialPath="/resources/racks" />);
    await screen.findByRole('table', { name: 'Racks' });
    expect(within(openSavedViews()).getByText(/^None yet\./u)).toBeInTheDocument();
  });
});

describe('resourceCellText', () => {
  it('writes the day columns in words and leaves every other cell alone', () => {
    expect(resourceCellText('updated', '2026-09-01')).toBe(formatDay('2026-09-01'));
    expect(resourceCellText('created', '2026-09-01')).toBe(formatDay('2026-09-01'));
    // A support end goes on to say when it is the model's and not the device's.
    expect(resourceCellText('supportEnds', '2027-01-31')).toBe(formatDay('2027-01-31'));
    expect(resourceCellText('supportEnds', '2027-01-31 (model)')).toBe(
      `${formatDay('2027-01-31')} (model)`,
    );
    // A blank day stays blank, so the table draws its dash.
    expect(resourceCellText('updated', '')).toBe('');
    // A serial can look like a day; it is what was typed.
    expect(resourceCellText('serial', '2026-09-01')).toBe('2026-09-01');
  });
});

describe('ResourcesPage', () => {
  it('shows the tabs and switches the active one', async () => {
    renderResourcesPage('/resources/devices');
    expect(await screen.findByRole('heading', { name: 'Resources' })).toBeInTheDocument();
    const kinds = screen.getByRole('navigation', { name: 'Record types' });
    const devices = within(kinds).getByRole('link', { name: 'Devices' });
    expect(devices).toHaveAttribute('aria-current', 'page');
    // Each kind has an address of its own, to open beside another or send on.
    const racks = within(kinds).getByRole('link', { name: 'Racks' });
    expect(racks).toHaveAttribute('href', '/resources/racks');
    fireEvent.click(racks);
    await waitFor(() => {
      expect(within(kinds).getByRole('link', { name: 'Racks' })).toHaveAttribute(
        'aria-current',
        'page',
      );
    });
    expect(devices).not.toHaveAttribute('aria-current');
    expect(await screen.findByRole('table', { name: 'Racks' })).toBeInTheDocument();
  });

  it('falls back to the first tab for an unknown type', async () => {
    renderResourcesPage('/resources/bogus');
    expect(await screen.findByRole('heading', { name: 'Resources' })).toBeInTheDocument();
    // An unrecognized tab name lands on the first tab, Clients.
    expect(
      within(screen.getByRole('navigation', { name: 'Record types' })).getByRole('link', {
        name: 'Clients',
      }),
    ).toHaveAttribute('aria-current', 'page');
  });
});

describe('RacksPage', () => {
  it('is the racks table on its own page', async () => {
    stubFetch();
    renderAt(
      '/racks',
      <CurrentClientProvider>
        <RacksPage />
      </CurrentClientProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'Racks' })).toBeInTheDocument();
    expect(await screen.findByRole('table', { name: 'Racks' })).toBeInTheDocument();
  });
});
