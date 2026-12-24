// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { IDS, signedInEmptyRoutes, signedInSession } from '../test-utils/fixtures.ts';
import type { StockItem, StockPlace } from '../../shared/schemas/stock-place.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const AT = '2026-09-15T00:00:00.000Z';
const WAREHOUSE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const VAN_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const warehouse: StockPlace = {
  id: WAREHOUSE_ID,
  name: 'Main warehouse',
  kind: 'warehouse',
  notes: 'Bay 3',
  sortOrder: 0,
  createdAt: AT,
  updatedAt: AT,
};

const van: StockPlace = {
  ...warehouse,
  id: VAN_ID,
  name: 'Van 2',
  kind: 'van',
  notes: '',
  sortOrder: 1,
};

const spare: StockItem = {
  id: IDS.switchItem,
  name: 'Spare switch',
  identifier: 'SW02',
  type: 'switch',
  stockPlaceId: WAREHOUSE_ID,
  clientId: IDS.client,
  clientName: 'Acme',
  propertyId: IDS.property,
  propertyName: 'Head office',
};

function routes(
  places: readonly StockPlace[] = [warehouse, van],
  items: readonly StockItem[] = [spare],
  session: object = signedInSession,
) {
  return {
    ...signedInEmptyRoutes(),
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: session },
    'GET /api/stock-places': { status: HTTP_STATUS.OK, body: { places, items } },
  };
}

/** The stock page as the signed-in owner, unless another session is given. */
async function openPage(
  places?: readonly StockPlace[],
  items?: readonly StockItem[],
  session?: object,
) {
  const api = fakeApi(routes(places, items, session));
  render(<App initialPath="/stock" />);
  await screen.findByRole('heading', { level: 1, name: 'Stock' });
  return api;
}

describe('StockPage', () => {
  it('lists each place with its kind, how many are in it, and where each device belongs', async () => {
    await openPage();
    const list = await screen.findByRole('list', { name: 'Stock places' });
    // The places themselves, not the device rows nested inside them.
    const rows = within(list)
      .getAllByRole('listitem')
      .filter((row) => row.parentElement === list);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Main warehouse');
    // The kind is a tag beside the name; the notes and the count are the line under it.
    expect(within(rows[0]!).getByText('Warehouse')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('Bay 3')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('1 device')).toBeInTheDocument();
    // A van with nothing written about it says only what kind it is.
    expect(rows[1]).toHaveTextContent(/^Van 2Van0 devices$/u);

    const contents = within(list).getByRole('list', { name: 'Devices in Main warehouse' });
    expect(contents).toHaveTextContent('Spare switch');
    expect(contents).toHaveTextContent('Acme');
    expect(contents).toHaveTextContent('Head office');
    expect(within(contents).getByRole('link', { name: /Spare switch/u })).toHaveAttribute(
      'href',
      `/items/${IDS.switchItem}`,
    );
    // A place holding nothing has no list of its own.
    expect(within(list).queryByRole('list', { name: 'Devices in Van 2' })).not.toBeInTheDocument();
  });

  it('says so when no place has been added yet', async () => {
    await openPage([], []);
    expect(await screen.findByText(/No stock places yet/u)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Stock places' })).not.toBeInTheDocument();
  });

  it('adds a place with its kind and notes', async () => {
    const api = await openPage([], []);
    fireEvent.click(await screen.findByRole('button', { name: 'Add place' }));
    const form = screen.getByRole('form', { name: 'Add place' });
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Van 3' } });
    fireEvent.change(within(form).getByLabelText('Kind'), { target: { value: 'van' } });
    fireEvent.change(within(form).getByLabelText('Notes'), { target: { value: 'Reg WX21 ABC' } });
    fireEvent.submit(form);

    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'POST')).toBe(true);
    });
    expect(api.calls.find((call) => call.method === 'POST')).toMatchObject({
      path: '/api/stock-places',
      body: { name: 'Van 3', kind: 'van', notes: 'Reg WX21 ABC' },
    });
  });

  it('edits a place in place and removes one only after the confirm', async () => {
    const api = await openPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Van 2' }));
    const form = screen.getByRole('form', { name: 'Save place' });
    expect(within(form).getByLabelText('Name')).toHaveValue('Van 2');
    fireEvent.change(within(form).getByLabelText('Notes'), { target: { value: 'Reg WX21 ABC' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'PATCH')).toBe(true);
    });
    expect(api.calls.find((call) => call.method === 'PATCH')).toMatchObject({
      path: `/api/stock-places/${VAN_ID}`,
      body: { name: 'Van 2', notes: 'Reg WX21 ABC' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Remove Main warehouse' }));
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(false);
    const confirm = screen.getByRole('dialog', { name: 'Remove stock place' });
    expect(confirm).toHaveTextContent('Main warehouse');
    expect(confirm).toHaveTextContent('come out of stock');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'DELETE')?.path).toBe(
        `/api/stock-places/${WAREHOUSE_ID}`,
      );
    });
  });

  it('shows a plain user the list without the buttons that change it', async () => {
    await openPage(undefined, undefined, { ...signedInSession, role: 'user' });
    expect(await screen.findByRole('list', { name: 'Stock places' })).toHaveTextContent(
      'Main warehouse',
    );
    expect(screen.queryByRole('button', { name: 'Add place' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Van 2' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove Van 2' })).not.toBeInTheDocument();
  });
});
