// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod/mini';
import {
  client,
  connection,
  IDS,
  property,
  signedInSession,
  switchItem,
  tree,
} from '../test-utils/fixtures.ts';
import { renderAt } from '../test-utils/render-at.tsx';
import { ResourceView } from './ResourcesPage.tsx';
import type { ResourceRow } from '../../shared/schemas/resources.ts';

// Bulk edit from the estate tables: rows chosen by checkbox — one, a page, or
// every row the filters match — and a "Set…" sheet that sends each chosen row
// the request its own form sends, one after another, counting them off and
// naming the ones that failed.

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const AT = '2026-11-10T00:00:00.000Z';
const CONTACT = '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c';
const TAG = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e';

function deviceRow(id: string, name: string): ResourceRow {
  return {
    id,
    clientId: IDS.client,
    propertyId: IDS.property,
    cells: { name, type: 'Switch', status: 'Installed', client: 'Acme Dental' },
    links: { name: `/items/${id}` },
  };
}

const DEVICES = [
  deviceRow('i1', 'Core switch'),
  deviceRow('i2', 'Edge switch'),
  deviceRow('i3', 'Lab switch'),
];

const LINKS: ResourceRow[] = [
  {
    id: IDS.connection,
    clientId: IDS.client,
    cells: { from: 'Core switch', to: 'Panel A', medium: 'Cable', client: 'Acme Dental' },
    links: {},
  },
];

interface Call {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

/**
 * The Worker as the bulk edit sees it: the devices table in pages of two
 * (three rows match), the client's tree and people, and the per-record
 * writes, with `refuse` naming the rows whose writes answer 409.
 */
function stubWorker(refuse: ReadonlySet<string> = new Set()) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const parsed = new URL(url, 'http://localhost');
      const path = parsed.pathname;
      const method = init?.method ?? 'GET';
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ method, path, body });
      const answer = (value: unknown, status = 200) =>
        Promise.resolve(Response.json(value, { status }));
      if (path === '/api/auth/session') {
        return await answer(signedInSession);
      }
      if (path === '/api/clients') {
        return await answer({ clients: [client] });
      }
      if (path === '/api/map/properties') {
        return await answer({ properties: [{ ...property, clientName: 'Acme Dental' }] });
      }
      if (path === '/api/resources/devices') {
        const page = Number(parsed.searchParams.get('page') ?? '0');
        const size = Number(parsed.searchParams.get('size') ?? '50');
        const pageSize = Math.min(size, 2);
        const typed = z
          .object({ name: z.optional(z.string()) })
          .parse(JSON.parse(parsed.searchParams.get('filters') ?? '{}')).name;
        const matching = DEVICES.filter((row) => row.cells['name']?.includes(typed ?? ''));
        return await answer({
          rows: matching.slice(page * pageSize, page * pageSize + pageSize),
          total: matching.length,
          page,
          pageSize,
        });
      }
      if (path === '/api/resources/racks') {
        return await answer({ rows: [], total: 0, page: 0, pageSize: 50 });
      }
      if (path === '/api/resources/links') {
        return await answer({ rows: LINKS, total: 1, page: 0, pageSize: 50 });
      }
      if (path === `/api/clients/${IDS.client}/tree`) {
        return await answer(tree);
      }
      if (path.endsWith('/people')) {
        return await answer({
          people: [
            { kind: 'contact', id: CONTACT, name: 'Ana Ruiz' },
            { kind: 'account', id: IDS.owner, name: 'Randy' },
          ],
        });
      }
      const refused = [...refuse].find((id) => path.includes(`/${id}`));
      if (refused !== undefined) {
        return await answer(
          { error: 'conflict', message: `${refused} was changed elsewhere` },
          409,
        );
      }
      if (method === 'PATCH' && path.startsWith('/api/items/')) {
        return await answer({ item: switchItem, brokenLinks: 0 });
      }
      if (method === 'POST' && path.endsWith('/move')) {
        return await answer({ item: switchItem, brokenLinks: 0 });
      }
      if (method === 'POST' && path.endsWith('/tags')) {
        return await answer(
          { tag: { id: TAG, name: 'Phase 2', color: '', createdAt: AT, updatedAt: AT } },
          201,
        );
      }
      if (method === 'PUT' && path.endsWith('/responsible')) {
        return await answer({ responsible: { kind: 'account', id: IDS.owner, name: 'Randy' } });
      }
      if (method === 'PATCH' && path.startsWith('/api/connections/')) {
        return await answer({ connection: { ...connection, linkStatus: 'decommissioning' } });
      }
      return await answer({ error: 'not_found', message: 'Not found' }, 404);
    }),
  );
  return { calls };
}

function renderView(type: 'devices' | 'links' | 'racks') {
  renderAt('/resources', <ResourceView type={type} />);
}

/** How many rows are chosen, as the bar that takes the toolbar's place says it. */
const selectionCount = () =>
  within(screen.getByRole('group', { name: 'Selected rows' })).getByRole('status');

const writes = (calls: readonly Call[]) => calls.filter((call) => call.method !== 'GET');

describe('bulk edit on the Resources tables', () => {
  it('chooses rows one by one and a page at a time, and keeps them across pages', async () => {
    stubWorker();
    renderView('devices');
    const table = await screen.findByRole('table', { name: 'Devices' });
    fireEvent.click(within(table).getByRole('checkbox', { name: 'Select Core switch' }));
    expect(selectionCount()).toHaveTextContent('1 selected');
    const page = within(table).getByRole('checkbox', { name: 'Select every row on this page' });
    expect(page).not.toBeChecked();
    expect(page).toHaveProperty('indeterminate', true);
    fireEvent.click(page);
    expect(selectionCount()).toHaveTextContent('2 selected');
    expect(page).toBeChecked();
    // The next page holds the third device; the first two stay chosen.
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    const third = await within(table).findByRole('checkbox', { name: 'Select Lab switch' });
    expect(third).not.toBeChecked();
    fireEvent.click(third);
    expect(selectionCount()).toHaveTextContent('3 selected');
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(third).not.toBeChecked();
    expect(screen.queryByRole('group', { name: 'Selected rows' })).not.toBeInTheDocument();
  });

  it('puts what is done with the checked rows in the toolbar’s place, and gives it back', async () => {
    stubWorker();
    renderView('devices');
    const table = await screen.findByRole('table', { name: 'Devices' });
    const box = within(table).getByRole('checkbox', { name: 'Select Core switch' });
    // Nothing checked: the ordinary toolbar, and no word of a selection.
    expect(screen.getByRole('group', { name: 'Resources toolbar' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Selected rows' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set…' })).not.toBeInTheDocument();

    fireEvent.click(box);
    expect(screen.queryByRole('group', { name: 'Resources toolbar' })).not.toBeInTheDocument();
    const bar = screen.getByRole('group', { name: 'Selected rows' });
    expect(
      within(bar)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Select all 3 matching', 'Clear selection', 'Set…']);

    // Unchecking the last row is as good as Clear selection.
    fireEvent.click(box);
    expect(screen.getByRole('group', { name: 'Resources toolbar' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Selected rows' })).not.toBeInTheDocument();
  });

  it('chooses every row the filters match, across pages, in one press', async () => {
    const { calls } = stubWorker();
    renderView('devices');
    const table = await screen.findByRole('table', { name: 'Devices' });
    fireEvent.click(within(table).getByRole('checkbox', { name: 'Select Core switch' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select all 3 matching' }));
    expect(await screen.findByText('3 selected')).toBeInTheDocument();
    // It read the matching rows at the largest page, not only the one on screen.
    expect(
      calls.some((call) => call.path === '/api/resources/devices' && call.method === 'GET'),
    ).toBe(true);
    // With every one of them chosen there is no more to select, and the button
    // is still there: gone, it would take a keyboard's place in the page with it.
    expect(screen.getByRole('button', { name: 'Select all 3 matching' })).toBeDisabled();
  });

  it('still offers the rows that match when as many others are chosen', async () => {
    stubWorker();
    renderView('devices');
    const table = await screen.findByRole('table', { name: 'Devices' });
    fireEvent.click(within(table).getByRole('checkbox', { name: 'Select Core switch' }));
    // One row matches the filter and one row is chosen, but not that one.
    fireEvent.change(within(table).getByLabelText('Filter by name'), {
      target: { value: 'Lab' },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Select all 1 matching' }));
    expect(await within(table).findByRole('checkbox', { name: 'Select Lab switch' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Select all 1 matching' })).toBeDisabled();
  });

  it('sends each chosen device its own write, counts them, and names the one refused', async () => {
    const { calls } = stubWorker(new Set(['i2']));
    renderView('devices');
    const table = await screen.findByRole('table', { name: 'Devices' });
    fireEvent.click(within(table).getByRole('checkbox', { name: 'Select every row on this page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Set…' }));
    const sheet = await screen.findByRole('dialog', { name: 'Set on 2 devices' });
    fireEvent.change(within(sheet).getByLabelText('Status'), { target: { value: 'spare' } });
    fireEvent.change(within(sheet).getByLabelText('Add a tag'), { target: { value: 'Phase 2' } });
    await waitFor(() => {
      expect(
        within(within(sheet).getByLabelText('Responsible person')).getAllByRole('option').length,
      ).toBe(4);
    });
    fireEvent.change(within(sheet).getByLabelText('Responsible person'), {
      target: { value: `account:${IDS.owner}` },
    });
    await waitFor(() => {
      expect(
        within(within(sheet).getByLabelText('Move to room')).getAllByRole('option').length,
      ).toBe(3);
    });
    fireEvent.change(within(sheet).getByLabelText('Move to room'), {
      target: { value: IDS.subRoom },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Set on 2 devices' }));
    // One device went through, one was refused: never reported as all done.
    expect(await within(sheet).findByText(/Set on 1 of 2 devices/u)).toHaveTextContent(
      'Set on 1 of 2 devices; 1 could not be changed.',
    );
    expect(within(sheet).queryByText(/Set on 2 devices\./u)).not.toBeInTheDocument();
    expect(within(sheet).getByRole('list', { name: 'Not changed' })).toHaveTextContent(
      'Edge switch — i2 was changed elsewhere',
    );
    // The first device took the same four requests its own pages make, in order.
    expect(
      writes(calls)
        .filter((call) => call.path.includes('/i1'))
        .map((call) => [call.method, call.path, call.body]),
    ).toEqual([
      ['PATCH', '/api/items/i1', { status: 'spare' }],
      ['POST', '/api/annotations/item/i1/tags', { name: 'Phase 2', color: '' }],
      ['PUT', '/api/annotations/item/i1/responsible', { kind: 'account', id: IDS.owner }],
      ['POST', '/api/items/i1/move', { roomId: IDS.subRoom }],
    ]);
    // The refused device stopped at its first write.
    expect(writes(calls).filter((call) => call.path.includes('/i2'))).toHaveLength(1);
  });

  it('asks for something to set rather than sending nothing', async () => {
    const { calls } = stubWorker();
    renderView('devices');
    const table = await screen.findByRole('table', { name: 'Devices' });
    fireEvent.click(within(table).getByRole('checkbox', { name: 'Select Core switch' }));
    fireEvent.click(screen.getByRole('button', { name: 'Set…' }));
    const sheet = await screen.findByRole('dialog', { name: 'Set on 1 device' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Set on 1 device' }));
    expect(await within(sheet).findByText('Choose something to set')).toBeInTheDocument();
    expect(writes(calls)).toEqual([]);
  });

  it('sets a link’s status through the link’s own write', async () => {
    const { calls } = stubWorker();
    renderView('links');
    const table = await screen.findByRole('table', { name: 'Links' });
    fireEvent.click(within(table).getByRole('checkbox', { name: 'Select Core switch → Panel A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Set…' }));
    const sheet = await screen.findByRole('dialog', { name: 'Set on 1 link' });
    // A link takes a status alone: no tag, person, or room.
    expect(within(sheet).queryByLabelText('Add a tag')).not.toBeInTheDocument();
    fireEvent.change(within(sheet).getByLabelText('Status'), {
      target: { value: 'decommissioning' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Set on 1 link' }));
    expect(await within(sheet).findByText('Set on 1 link.')).toBeInTheDocument();
    expect(writes(calls).map((call) => [call.method, call.path, call.body])).toEqual([
      ['PATCH', `/api/connections/${IDS.connection}`, { linkStatus: 'decommissioning' }],
    ]);
  });

  it('offers no selection on a table it cannot set', async () => {
    stubWorker();
    renderView('racks');
    expect(await screen.findByRole('table', { name: 'Racks' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /^Select/u })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set…' })).not.toBeInTheDocument();
  });
});
