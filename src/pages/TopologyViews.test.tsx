// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import { fieldSession } from '../test-utils/field-seat.tsx';
import {
  baseRoutes,
  client,
  clientPath,
  IDS,
  property,
  room,
  tree,
} from '../test-utils/fixtures.ts';
import { saveViewAs } from '../test-utils/saved-views.ts';
import type { TopologyView } from '../../shared/schemas/topology-view.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const VIEW_ID = 'ee1ee1ee-ee1e-4ee1-8ee1-ee1ee1ee1ee1';
const NEW_ID = 'ee2ee2ee-ee2e-4ee2-8ee2-ee2ee2ee2ee2';

const meshOnly: TopologyView = {
  id: VIEW_ID,
  clientId: IDS.client,
  name: 'Mesh only',
  propertyId: IDS.property,
  roomIds: [IDS.room],
  media: ['mesh'],
  passthrough: false,
  runStates: [],
  positions: {},
  createdAt: '2026-09-03T10:00:00.000Z',
  updatedAt: '2026-09-03T10:00:00.000Z',
};

const fiberOnly: TopologyView = {
  ...meshOnly,
  id: NEW_ID,
  name: 'Fiber only',
  propertyId: null,
  roomIds: [],
  media: ['fiber'],
};

/** Open the saved views, whose button wears the name of the one on the map. */
async function openViews(button = 'Saved views'): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: button }));
  return screen.getByRole('group', { name: 'Saved views' });
}

function routes(views: TopologyView[], extra: Record<string, FakeHandler> = {}) {
  return {
    ...baseRoutes(),
    [`GET /api/clients/${IDS.client}`]: {
      status: HTTP_STATUS.OK,
      body: { client, properties: [property], path: clientPath },
    },
    [`GET /api/clients/${IDS.client}/views`]: () => ({
      status: HTTP_STATUS.OK,
      body: { views },
    }),
    ...extra,
  };
}

describe('TopologyPage saved views', () => {
  it('applies the view named in the address, and lets a filter change depart from it', async () => {
    const branch = { ...property, id: '22222222-2222-4222-8222-222222222223', name: 'Branch' };
    fakeApi(
      routes([meshOnly], {
        // A second property, so the page says which one the view is of.
        [`GET /api/clients/${IDS.client}/tree`]: {
          status: HTTP_STATUS.OK,
          body: { ...tree, properties: [...tree.properties, { property: branch, rooms: [] }] },
        },
      }),
    );
    render(<App initialPath={`/clients/${IDS.client}/topology?view=${VIEW_ID}`} />);
    expect(await screen.findByRole('button', { name: 'Mesh only' })).toBeInTheDocument();
    expect(screen.getByLabelText('Show')).toHaveValue(IDS.property);
    // The view's filters read back as applied pills…
    const applied = screen.getByRole('group', { name: 'Active filters' });
    expect(applied).toHaveTextContent(`Room: ${room.name}`);
    expect(applied).toHaveTextContent('Link: Mesh (wireless)');
    // …and inside the Links menu, Mesh is on and Ethernet cable is off.
    fireEvent.click(screen.getByRole('button', { name: /Links/u }));
    expect(screen.getByRole('checkbox', { name: 'Mesh (wireless)' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Ethernet cable' })).not.toBeChecked();

    // Touching a filter departs from the view, which stays chosen so it can be updated.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mesh (wireless)' }));
    expect(screen.getByRole('checkbox', { name: 'Mesh (wireless)' })).not.toBeChecked();
    const panel = await openViews('Mesh only');
    expect(within(panel).getByRole('button', { name: 'Update Mesh only' })).toBeInTheDocument();
  });

  it('opens a view from the menu, wears its name, and marks it as the one shown', async () => {
    fakeApi(routes([meshOnly, fiberOnly]));
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    const panel = await openViews();
    // No view is on the map yet, so there is none to update.
    const names = await within(panel).findAllByRole('listitem');
    expect(names.map((row) => row.textContent)).toEqual(['Mesh only', 'Fiber only']);
    expect(within(panel).queryByRole('button', { name: /^Update/u })).not.toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Fiber only' }));
    // The menu closes on the choice, and the map is the view's.
    expect(screen.queryByRole('group', { name: 'Saved views' })).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Active filters' })).toHaveTextContent('Link: Fiber');

    const again = await openViews('Fiber only');
    expect(within(again).getByRole('button', { name: 'Fiber only' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(within(again).getByRole('button', { name: 'Mesh only' })).not.toHaveAttribute(
      'aria-current',
    );
    // Another choice replaces the whole arrangement, not only what it adds.
    fireEvent.click(within(again).getByRole('button', { name: 'Mesh only' }));
    const applied = screen.getByRole('group', { name: 'Active filters' });
    expect(applied).toHaveTextContent('Link: Mesh (wireless)');
    expect(applied).not.toHaveTextContent('Link: Fiber');
  });

  it('leaves a view for the map as it was, without deleting it', async () => {
    fakeApi(routes([meshOnly]));
    render(<App initialPath={`/clients/${IDS.client}/topology?view=${VIEW_ID}`} />);
    const panel = await openViews('Mesh only');
    fireEvent.click(within(panel).getByRole('button', { name: 'Leave this view' }));
    expect(screen.queryByRole('group', { name: 'Saved views' })).not.toBeInTheDocument();
    // The filters it brought go with it, and the button stops wearing its name.
    expect(screen.queryByRole('group', { name: 'Active filters' })).not.toBeInTheDocument();
    const again = await openViews();
    expect(within(again).getByRole('button', { name: 'Mesh only' })).not.toHaveAttribute(
      'aria-current',
    );
    expect(within(again).queryByRole('button', { name: 'Leave this view' })).toBeNull();
  });

  it('keeps a refused name in the box, to be corrected and not typed again', async () => {
    fakeApi(
      routes([meshOnly], {
        [`POST /api/clients/${IDS.client}/views`]: {
          status: HTTP_STATUS.CONFLICT,
          body: { error: 'conflict', message: 'A view of that name is already saved' },
        },
      }),
    );
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    const panel = await openViews();
    saveViewAs(panel, 'Mesh only');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A view of that name is already saved',
    );
    expect(within(panel).getByLabelText('Name this view')).toHaveValue('Mesh only');
  });

  it('saves the current arrangement as a named view and chooses it', async () => {
    const views: TopologyView[] = [];
    const api = fakeApi(
      routes(views, {
        [`POST /api/clients/${IDS.client}/views`]: (body) => {
          const input = body as Omit<TopologyView, 'id' | 'clientId' | 'createdAt' | 'updatedAt'>;
          const saved: TopologyView = {
            ...meshOnly,
            ...input,
            id: NEW_ID,
          };
          views.push(saved);
          return { status: HTTP_STATUS.CREATED, body: { view: saved } };
        },
      }),
    );
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    const panel = await openViews();
    expect(within(panel).getByText(/^None yet\./u)).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Links/u }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'VPN' }));
    // The fixture link is not a VPN, so the filter leaves it out and the note says so
    expect(screen.getByText(/1 link is left out by the filters/u)).toBeInTheDocument();
    saveViewAs(panel, ' VPN links ');
    // The button takes the new view's name: it is the one on the map now.
    await waitFor(() => {
      expect(within(panel).getByRole('button', { name: 'VPN links' })).toHaveAttribute(
        'aria-current',
        'true',
      );
    });
    const post = api.calls.find((call) => call.method === 'POST');
    expect(post?.body).toEqual({
      name: 'VPN links',
      propertyId: null,
      roomIds: [],
      media: ['vpn'],
      passthrough: false,
      runStates: [],
      // Nothing was dragged, so the view keeps the automatic layout.
      positions: {},
    });
    expect(within(panel).getByLabelText('Name this view')).toHaveValue('');
  });

  it('updates and deletes the chosen view', async () => {
    let views = [meshOnly];
    const api = fakeApi(
      routes(views, {
        [`GET /api/clients/${IDS.client}/views`]: () => ({
          status: HTTP_STATUS.OK,
          body: { views },
        }),
        [`PATCH /api/views/${VIEW_ID}`]: (body) => ({
          status: HTTP_STATUS.OK,
          body: { view: { ...meshOnly, ...(body as Partial<TopologyView>) } },
        }),
        [`DELETE /api/views/${VIEW_ID}`]: () => {
          views = [];
          return { status: HTTP_STATUS.NO_CONTENT };
        },
      }),
    );
    render(<App initialPath={`/clients/${IDS.client}/topology?view=${VIEW_ID}`} />);
    const panel = await openViews('Mesh only');
    fireEvent.click(screen.getByRole('button', { name: /Links/u }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fiber' }));
    fireEvent.click(screen.getByRole('button', { name: 'Layout' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pass through patch panels' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Update Mesh only' }));
    expect(screen.queryByRole('group', { name: 'Saved views' })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'PATCH')).toBe(true);
    });
    expect(api.calls.find((call) => call.method === 'PATCH')?.body).toEqual({
      name: 'Mesh only',
      propertyId: IDS.property,
      roomIds: [IDS.room],
      media: ['mesh', 'fiber'],
      passthrough: true,
      runStates: [],
      positions: {},
    });

    // Removing asks first, naming the view.
    const again = await openViews('Mesh only');
    fireEvent.click(within(again).getByRole('button', { name: 'Remove Mesh only' }));
    const confirm = screen.getByRole('form', { name: 'Delete view' });
    expect(confirm).toHaveTextContent('Delete the view “Mesh only”?');
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(false);
    fireEvent.submit(confirm);
    // The map is no longer that view's, and the menu has forgotten it.
    expect(await within(again).findByText(/^None yet\./u)).toBeInTheDocument();
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    expect(within(again).queryByRole('button', { name: /^Update/u })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Active filters' })).not.toBeInTheDocument();
  });

  it('removes a view that is not on the map and leaves the map as it is', async () => {
    let views = [meshOnly, fiberOnly];
    fakeApi(
      routes(views, {
        [`GET /api/clients/${IDS.client}/views`]: () => ({
          status: HTTP_STATUS.OK,
          body: { views },
        }),
        [`DELETE /api/views/${NEW_ID}`]: () => {
          views = [meshOnly];
          return { status: HTTP_STATUS.NO_CONTENT };
        },
      }),
    );
    render(<App initialPath={`/clients/${IDS.client}/topology?view=${VIEW_ID}`} />);
    const panel = await openViews('Mesh only');
    fireEvent.click(within(panel).getByRole('button', { name: 'Remove Fiber only' }));
    fireEvent.submit(screen.getByRole('form', { name: 'Delete view' }));
    await waitFor(() => {
      expect(within(panel).getAllByRole('listitem')).toHaveLength(1);
    });
    expect(within(panel).getByRole('button', { name: 'Mesh only' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(screen.getByRole('group', { name: 'Active filters' })).toHaveTextContent(
      'Link: Mesh (wireless)',
    );
  });

  it('lets a field seat open a view, and not save, update, or remove one', async () => {
    fakeApi(
      routes([meshOnly], {
        'GET /api/auth/session': { status: HTTP_STATUS.OK, body: fieldSession },
      }),
    );
    render(<App initialPath={`/clients/${IDS.client}/topology?view=${VIEW_ID}`} />);
    const panel = await openViews('Mesh only');
    // The names alone: no box to save under, no Update, no trash can.
    expect(
      within(panel)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Mesh only', 'Leave this view']);
    expect(within(panel).queryByLabelText('Name this view')).not.toBeInTheDocument();
  });

  it('filters by run state and keeps that in the saved arrangement', async () => {
    const api = fakeApi(
      routes([], {
        [`POST /api/clients/${IDS.client}/views`]: (body) => ({
          status: HTTP_STATUS.CREATED,
          body: { view: { ...meshOnly, ...(body as Partial<TopologyView>), id: NEW_ID } },
        }),
      }),
    );
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    fireEvent.click(await screen.findByRole('button', { name: /Runs/u }));
    const spare = screen.getByRole('checkbox', { name: 'Spare' });
    expect(spare).not.toBeChecked();
    fireEvent.click(spare);
    saveViewAs(await openViews(), 'Spares');
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toMatchObject({
        name: 'Spares',
        runStates: ['spare'],
      });
    });
  });

  it('shows the server complaint when a view cannot be saved', async () => {
    fakeApi(
      routes([meshOnly], {
        [`POST /api/clients/${IDS.client}/views`]: {
          status: HTTP_STATUS.BAD_REQUEST,
          body: { error: 'invalid', message: 'A view named “Mesh only” already exists' },
        },
      }),
    );
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    const panel = await openViews();
    saveViewAs(panel, 'Mesh only');
    expect(await screen.findByRole('alert')).toHaveTextContent('already exists');
    // Nothing was saved, so no view is on the map.
    expect(within(panel).getAllByRole('listitem')).toHaveLength(1);
    expect(within(panel).getByRole('button', { name: 'Mesh only' })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('keeps the view when its removal is canceled', async () => {
    const api = fakeApi(routes([meshOnly]));
    render(<App initialPath={`/clients/${IDS.client}/topology?view=${VIEW_ID}`} />);
    const panel = await openViews('Mesh only');
    fireEvent.click(within(panel).getByRole('button', { name: 'Remove Mesh only' }));
    const deleteForm = screen.getByRole('form', { name: 'Delete view' });
    fireEvent.click(within(deleteForm).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: 'Delete view' })).not.toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Mesh only' })).toBeInTheDocument();
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(false);
  });

  it('narrows with the filter menus and clears with the applied pills', async () => {
    fakeApi(routes([]));
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);

    // Check the property's room, a run state, and turn pass-through on.
    fireEvent.click(await screen.findByRole('button', { name: /Rooms/u }));
    fireEvent.click(screen.getByRole('checkbox', { name: room.name }));
    fireEvent.click(screen.getByRole('button', { name: /Runs/u }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Spare' }));
    fireEvent.click(screen.getByRole('button', { name: 'Layout' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pass through patch panels' }));

    const applied = screen.getByRole('group', { name: 'Active filters' });
    expect(applied).toHaveTextContent(`Room: ${room.name}`);
    expect(applied).toHaveTextContent('Run: Spare');
    expect(applied).toHaveTextContent('Pass through patch panels');

    // A pill drops just its own filter…
    fireEvent.click(screen.getByRole('button', { name: `Remove Room: ${room.name}` }));
    expect(screen.getByRole('group', { name: 'Active filters' })).not.toHaveTextContent(
      `Room: ${room.name}`,
    );
    // …and Clear all removes the rest, so the summary disappears.
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(screen.queryByRole('group', { name: 'Active filters' })).not.toBeInTheDocument();

    // The Runs menu is still open from above; Escape closes it, and after
    // reopening, a pointer outside closes it too.
    expect(screen.getByRole('checkbox', { name: 'Spare' })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('checkbox', { name: 'Spare' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Runs/u }));
    expect(screen.getByRole('checkbox', { name: 'Spare' })).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('checkbox', { name: 'Spare' })).not.toBeInTheDocument();
  });
});
