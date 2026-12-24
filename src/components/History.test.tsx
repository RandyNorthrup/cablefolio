// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import {
  baseRoutes,
  client,
  clientPath,
  IDS,
  property,
  signedInEmptyRoutes,
} from '../test-utils/fixtures.ts';
import { emptyNotesRoutes } from '../test-utils/notes.ts';
import type { Change } from '../../shared/schemas/history.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const roomPath = [
  ...clientPath,
  { type: 'property', id: IDS.property, name: 'Clinic' },
  { type: 'room', id: IDS.room, name: 'Closet' },
] as const;

const edited: Change = {
  id: 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1',
  at: '2026-09-03T14:05:00.000Z',
  userId: IDS.owner,
  username: 'randy',
  // The header names this account "Randy N"; so does the history.
  displayName: 'Randy N',
  action: 'updated',
  nodeType: 'room',
  nodeId: IDS.room,
  nodeName: 'Closet',
  summary: 'Name, Floor',
  fields: [
    { label: 'Name', before: 'Store', after: 'Closet' },
    { label: 'Floor', before: '', after: '2' },
  ],
  path: [...roomPath],
  before: { name: 'Store', floor: '' },
};

const added: Change = {
  id: 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2',
  at: '2026-09-03T13:00:00.000Z',
  userId: IDS.owner,
  username: 'randy',
  // No display name: the username stands in.
  displayName: '',
  action: 'created',
  nodeType: 'client',
  nodeId: IDS.client,
  nodeName: 'Acme Dental',
  summary: 'Client added',
  fields: [],
  path: [...clientPath],
  before: {},
};

const removed: Change = {
  ...added,
  id: 'c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3',
  at: '2026-09-03T15:00:00.000Z',
  username: 'sam',
  action: 'deleted',
  nodeType: 'rack',
  nodeId: IDS.rack,
  nodeName: 'Rack A',
  summary: 'Removed with 2 devices',
  path: [...roomPath, { type: 'rack', id: IDS.rack, name: 'Rack A' }],
};

const underRemoved: Change = {
  ...added,
  id: 'c4c4c4c4-c4c4-4c4c-8c4c-c4c4c4c4c4c4',
  at: '2026-09-03T13:30:00.000Z',
  action: 'created',
  nodeType: 'item',
  nodeId: IDS.switchItem,
  nodeName: 'Core switch',
  summary: 'Switch added',
  path: [...removed.path, { type: 'item', id: IDS.switchItem, name: 'Core switch' }],
};

/** The client's page, with `changes` behind the History section it carries. */
function clientRoutes(changes: readonly Change[], truncated: boolean) {
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    [`GET /api/clients/${IDS.client}`]: {
      status: HTTP_STATUS.OK,
      body: { client, properties: [property], path: clientPath },
    },
    [`GET /api/clients/${IDS.client}/history`]: {
      status: HTTP_STATUS.OK,
      body: { changes, truncated },
    },
  };
}

describe('History', () => {
  it("names the page's own node as 'this client', links the rest, and says where they sit", async () => {
    fakeApi(clientRoutes([removed, edited, underRemoved, added], true));
    render(<App initialPath={`/clients/${IDS.client}/history`} />);
    const list = await screen.findByRole('list', { name: 'Changes' });
    const rows = within(list)
      .getAllByRole('listitem')
      .filter((row) => row.parentElement === list);
    expect(rows).toHaveLength(4);
    const row = (index: number): HTMLElement => {
      const found = rows[index];
      if (found === undefined) {
        throw new Error(`no row ${String(index)}`);
      }
      return found;
    };

    // A removed rack is named but not linked; the place is the path below this client
    expect(rows[0]).toHaveTextContent('sam removed Rack A · Removed with 2 devices');
    expect(within(row(0)).queryByRole('link')).not.toBeInTheDocument();
    expect(rows[0]).toHaveTextContent('Clinic › Closet');

    // An edit links its node and lists the fields that moved
    expect(rows[1]).toHaveTextContent('Randy N edited Closet · Name, Floor');
    expect(within(row(1)).getByRole('link', { name: 'Closet' })).toHaveAttribute(
      'href',
      `/rooms/${IDS.room}`,
    );
    const fields = within(row(1)).getByRole('list', { name: 'Changed fields' });
    expect(fields).toHaveTextContent('Name: Store → Closet');
    expect(fields).toHaveTextContent('Floor: (empty) → 2');
    expect(rows[1]).toHaveTextContent('Clinic');

    // A device added under the rack that was later removed is named, not linked
    expect(rows[2]).toHaveTextContent('randy added Core switch · Switch added');
    expect(within(row(2)).queryByRole('link')).not.toBeInTheDocument();

    // The client itself is "this client", with no place
    expect(rows[3]).toHaveTextContent('randy added this client · Client added');
    expect(rows[3]).not.toHaveTextContent('›');
    expect(within(row(3)).getByRole('time')).toHaveAttribute(
      'datetime',
      '2026-09-03T13:00:00.000Z',
    );

    expect(screen.getByText('Showing the latest 50 changes.')).toBeInTheDocument();
  });

  it('shows the whole map on the home page, and says when nothing has happened', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/history': {
        status: HTTP_STATUS.OK,
        body: { changes: [edited], truncated: false },
      },
    });
    render(<App initialPath="/" />);
    const recent = await screen.findByRole('region', { name: 'Recent changes' });
    await waitFor(() => {
      expect(recent).toHaveTextContent('Randy N edited Closet · Name, Floor');
    });
    expect(recent).toHaveTextContent('Acme Dental › Clinic');
    expect(screen.queryByText(/Showing the latest/u)).not.toBeInTheDocument();

    vi.unstubAllGlobals();
    fakeApi(signedInEmptyRoutes());
    render(<App initialPath="/" />);
    expect(await screen.findByText('No changes recorded yet.')).toBeInTheDocument();
  });

  it('draws the newest few and as many more a press, then says the page is the latest fifty', async () => {
    const many = Array.from({ length: 12 }, (_, index) => ({
      ...edited,
      id: `${edited.id.slice(0, -4)}${String(index).padStart(4, '0')}`,
    }));
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/history': { status: HTTP_STATUS.OK, body: { changes: many, truncated: true } },
    });
    render(<App initialPath="/" />);
    const recent = await screen.findByRole('region', { name: 'Recent changes' });
    // One entry per change: the list's own items, not the path list inside each.
    const rows = async () => {
      const list = await within(recent).findByRole('list', { name: 'Changes' });
      return [...list.children];
    };
    expect(await rows()).toHaveLength(5);
    // The note waits until every fetched change is drawn.
    expect(within(recent).queryByText(/Showing the latest/u)).not.toBeInTheDocument();
    fireEvent.click(within(recent).getByRole('button', { name: 'Show 5 more' }));
    expect(await rows()).toHaveLength(10);
    fireEvent.click(within(recent).getByRole('button', { name: 'Show 2 more' }));
    expect(await rows()).toHaveLength(12);
    expect(
      within(recent).queryByRole('button', { name: /^Show \d+ more$/u }),
    ).not.toBeInTheDocument();
    expect(within(recent).getByText('Showing the latest 50 changes.')).toBeInTheDocument();
  });

  it('says in words when a tester reading was typed in on a run or removed from it', async () => {
    const dropPath = [...roomPath, { type: 'drop', id: IDS.drop, name: 'D-07' }] as const;
    const reading: Change = {
      ...added,
      id: 'c5c5c5c5-c5c5-4c5c-8c5c-c5c5c5c5c5c5',
      at: '2026-09-03T16:00:00.000Z',
      action: 'reading_added',
      nodeType: 'drop',
      nodeId: IDS.drop,
      nodeName: 'D-07',
      summary: 'Pass · 2026-09-01 · Fluke DSX',
      path: [...dropPath],
    };
    const removal: Change = {
      ...reading,
      id: 'c6c6c6c6-c6c6-4c6c-8c6c-c6c6c6c6c6c6',
      at: '2026-09-03T16:30:00.000Z',
      action: 'reading_removed',
      summary: 'Fail · no date · no tester named',
    };
    fakeApi(clientRoutes([removal, reading], false));
    render(<App initialPath={`/clients/${IDS.client}/history`} />);
    const list = await screen.findByRole('list', { name: 'Changes' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent(
      'randy removed a tester reading from D-07 · Fail · no date · no tester named',
    );
    expect(rows[1]).toHaveTextContent(
      'randy recorded a tester reading on D-07 · Pass · 2026-09-01 · Fluke DSX',
    );
    // The run is still there, so both name it by a link to its page; neither is an edit to revert.
    expect(within(list).getAllByRole('link', { name: 'D-07' })).toHaveLength(2);
    expect(within(list).getAllByRole('link', { name: 'D-07' })[0]).toHaveAttribute(
      'href',
      `/drops/${IDS.drop}`,
    );
    expect(within(list).queryByRole('button', { name: /^Revert/u })).not.toBeInTheDocument();
    expect(list).toHaveTextContent('Clinic › Closet');
  });

  it('offers the reading actions in the activity log’s action filter', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/history': { status: HTTP_STATUS.OK, body: { changes: [edited], truncated: false } },
    });
    render(<App initialPath="/" />);
    const recent = await screen.findByRole('region', { name: 'Recent changes' });
    fireEvent.click(within(recent).getByRole('button', { name: 'Filter' }));
    const action = await within(recent).findByLabelText('Action');
    const options = within(action)
      .getAllByRole('option')
      .map((option) => [option.getAttribute('value'), option.textContent]);
    expect(options).toEqual(
      expect.arrayContaining([
        ['reading_added', 'recorded a tester reading on'],
        ['reading_removed', 'removed a tester reading from'],
      ]),
    );
    expect(options).not.toContainEqual(['reading_added', 'reading_added']);
  });

  it('filters the global activity log by action', async () => {
    const api = fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/history': { status: HTTP_STATUS.OK, body: { changes: [edited], truncated: false } },
      'GET /api/history?action=created': {
        status: HTTP_STATUS.OK,
        body: { changes: [added], truncated: false },
      },
    });
    render(<App initialPath="/" />);
    const recent = await screen.findByRole('region', { name: 'Recent changes' });
    await waitFor(() => {
      expect(recent).toHaveTextContent('Randy N edited Closet');
    });
    // The filters wait behind the heading's button, which says so once one is set.
    const toggle = within(recent).getByRole('button', { name: 'Filter' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(recent).queryByLabelText('Action')).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.change(within(recent).getByLabelText('Action'), { target: { value: 'created' } });
    expect(toggle).toHaveTextContent('Filter (on)');
    await waitFor(() => {
      expect(api.calls.some((call) => call.path === '/api/history?action=created')).toBe(true);
    });
    await waitFor(() => {
      expect(recent).toHaveTextContent('Client added');
    });
  });
});

describe('History revert', () => {
  it('offers a revert on an edit whose replaced values were kept, asks first, then sends it', async () => {
    const api = fakeApi({
      ...clientRoutes([edited, added], false),
      [`POST /api/changes/${edited.id}/revert`]: {
        status: HTTP_STATUS.OK,
        body: { path: edited.path, fields: ['name', 'floor'] },
      },
    });
    render(<App initialPath={`/clients/${IDS.client}/history`} />);
    const list = await screen.findByRole('list', { name: 'Changes' });
    // The edit can be reverted; the create, which kept nothing, cannot.
    expect(within(list).getAllByRole('button', { name: /^Revert this edit of/u })).toHaveLength(1);
    fireEvent.click(within(list).getByRole('button', { name: 'Revert this edit of Closet' }));
    expect(screen.getByText(/go back to what they were before it/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
    await waitFor(() => {
      expect(api.calls).toContainEqual({
        method: 'POST',
        path: `/api/changes/${edited.id}/revert`,
        body: undefined,
      });
    });
  });
});
