// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import {
  baseRoutes,
  fixtureRooms,
  IDS,
  panel,
  powerFeed,
  rackPath,
  switchItem,
  tree,
  treeWithRackItems,
  ups,
  UPS_OUTLETS,
} from '../test-utils/fixtures.ts';
import { emptyNotesRoutes } from '../test-utils/notes.ts';
import type { PathEntry } from '../../shared/schemas/common.ts';
import type { PowerFeedView } from '../../shared/schemas/power.ts';

// The Power section of an item page: a UPS shows its outlets and what each
// one feeds, every device shows the outlet it draws from, and both ends can
// connect or disconnect.

afterEach(() => {
  vi.unstubAllGlobals();
});

const HEADER_ROWS = 1;

/** The Power section with its feeds in it, past the "Loading…" that keeps its place. */
async function loadedPower(): Promise<HTMLElement> {
  return await waitFor(() => {
    const power = screen.getByRole('region', { name: 'Power' });
    expect(power).not.toHaveTextContent('Loading…');
    return power;
  });
}

const upsPath: PathEntry[] = [...rackPath, { type: 'item', id: IDS.ups, name: ups.name }];
const switchPath: PathEntry[] = [
  ...rackPath,
  { type: 'item', id: IDS.switchItem, name: switchItem.name },
];

const feedView: PowerFeedView = {
  feed: powerFeed,
  sourceName: ups.name,
  sourcePath: upsPath,
  fedName: switchItem.name,
  fedPath: switchPath,
};

function powerRoutes(
  feeds: readonly PowerFeedView[],
  extra: Record<string, FakeHandler> = {},
): Record<string, FakeHandler> {
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    [`GET /api/items/${IDS.ups}/notes`]: { status: HTTP_STATUS.OK, body: { notes: [] } },
    [`GET /api/items/${IDS.ups}/history`]: {
      status: HTTP_STATUS.OK,
      body: { changes: [], truncated: false },
    },
    // The UPS is mounted in the rack beside the switch.
    [`GET /api/clients/${IDS.client}/tree`]: {
      status: HTTP_STATUS.OK,
      body: treeWithRackItems([switchItem, panel, ups]),
    },
    [`GET /api/clients/${IDS.client}/power`]: { status: HTTP_STATUS.OK, body: { feeds } },
    [`GET /api/items/${IDS.ups}`]: { status: HTTP_STATUS.OK, body: { item: ups, path: upsPath } },
    [`GET /api/items/${IDS.switchItem}`]: {
      status: HTTP_STATUS.OK,
      body: { item: switchItem, path: switchPath },
    },
    ...extra,
  };
}

describe('ItemPower', () => {
  it('tables a UPS’s outlets with what each one feeds', async () => {
    fakeApi(powerRoutes([feedView]));
    render(<App initialPath={`/items/${IDS.ups}/connections`} />);
    const outlets = await screen.findByRole('table', { name: 'Outlets' });
    expect(within(outlets).getAllByRole('row')).toHaveLength(UPS_OUTLETS + HEADER_ROWS);
    const first = within(outlets).getAllByRole('row')[1];
    expect(within(first ?? outlets).getByRole('link', { name: switchItem.name })).toHaveAttribute(
      'href',
      `/items/${IDS.switchItem}`,
    );
    // The outlets nothing is plugged into say so and offer a way to fill them.
    expect(within(outlets).getAllByText('Free')).toHaveLength(UPS_OUTLETS - 1);
    expect(
      within(outlets).getByRole('button', { name: `Connect outlet ${String(UPS_OUTLETS)}` }),
    ).toBeInTheDocument();
    expect(
      within(outlets).queryByRole('button', { name: 'Connect outlet 1' }),
    ).not.toBeInTheDocument();
  });

  it('gauges a UPS’s load against its capacity and marks it over', async () => {
    const { property, closet } = fixtureRooms();
    const rack = closet.racks[0];
    if (rack === undefined) {
      throw new Error('fixture closet has a rack');
    }
    const hungry = { ...switchItem, details: { ...switchItem.details, drawWatts: 950 } };
    const ap = closet.rooms[0]?.items[0];
    if (ap === undefined) {
      throw new Error('fixture desk has an access point');
    }
    const drawingAp = { ...ap, details: { ...ap.details, drawWatts: 12 } };
    fakeApi(
      powerRoutes([feedView], {
        [`GET /api/clients/${IDS.client}/tree`]: {
          status: HTTP_STATUS.OK,
          body: {
            ...tree,
            properties: [
              {
                ...property,
                rooms: [
                  {
                    ...closet,
                    rooms: closet.rooms.map((room) => ({ ...room, items: [drawingAp] })),
                    racks: [{ rack: rack.rack, items: [hungry, panel, ups] }],
                  },
                ],
              },
            ],
          },
        },
      }),
    );
    render(<App initialPath={`/items/${IDS.ups}/connections`} />);
    // 950 W on a 1500 VA unit, which at the stated power factor supplies 900 W.
    expect(await screen.findByText(/950 of 900 W/u)).toHaveTextContent(
      'Load: 950 of 900 W · from the VA rating at 0.6 · over capacity',
    );
    const gauge = screen.getByRole('figure', { name: 'Power drawn of its capacity' });
    expect(gauge).toHaveTextContent('950');
    expect(gauge).toHaveTextContent('of 900 W');
    expect(screen.getByText('Over capacity')).toBeInTheDocument();
    // The feed form says what one more device would bring, without refusing it.
    fireEvent.click(screen.getByRole('button', { name: 'Connect outlet 2' }));
    const form = await screen.findByRole('form', { name: 'Connect' });
    fireEvent.change(within(form).getByLabelText('Device on outlet 2'), {
      target: { value: drawingAp.id },
    });
    expect(within(form).getByRole('status')).toHaveTextContent(
      'With it, UPS 1 carries 962 of 900 W · from the VA rating at 0.6 · over capacity',
    );
    expect(within(form).getByRole('button', { name: 'Connect' })).toBeEnabled();
  });

  it('plugs a device into a free outlet through the sheet', async () => {
    const api = fakeApi(
      powerRoutes([feedView], {
        [`POST /api/clients/${IDS.client}/power`]: {
          status: HTTP_STATUS.CREATED,
          body: { feed: { ...powerFeed, outlet: 2, fedItemId: IDS.panel } },
        },
      }),
    );
    render(<App initialPath={`/items/${IDS.ups}/connections`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Connect outlet 2' }));
    const form = await screen.findByRole('form', { name: 'Connect' });
    const picker = within(form).getByLabelText('Device on outlet 2');
    // Only devices at the property that nothing feeds yet are offered.
    expect(
      within(picker)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Choose a device', 'AP Lobby · Under the desk', 'Panel A · Server closet · Rack 1']);
    fireEvent.change(picker, { target: { value: IDS.panel } });
    fireEvent.click(within(form).getByRole('button', { name: 'Connect' }));
    await waitFor(() => {
      expect(api.calls.filter((call) => call.method === 'POST')).toHaveLength(1);
    });
    expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
      sourceItemId: IDS.ups,
      outlet: 2,
      fedItemId: IDS.panel,
    });
  });

  it('asks before unplugging an outlet', async () => {
    const api = fakeApi(
      powerRoutes([feedView], {
        [`DELETE /api/power/${IDS.powerFeed}`]: { status: HTTP_STATUS.NO_CONTENT },
      }),
    );
    render(<App initialPath={`/items/${IDS.ups}/connections`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect outlet 1' }));
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(false);
    const confirm = await screen.findByRole('dialog', { name: 'Disconnect power?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => {
      expect(api.calls.filter((call) => call.method === 'DELETE')).toHaveLength(1);
    });
  });

  it('names the outlet a device draws from, on the device’s own page', async () => {
    fakeApi(powerRoutes([feedView]));
    render(<App initialPath={`/items/${IDS.switchItem}/connections`} />);
    const power = await loadedPower();
    expect(power).toHaveTextContent('Fed by UPS 1 outlet 1');
    expect(within(power).getByRole('link', { name: ups.name })).toHaveAttribute(
      'href',
      `/items/${IDS.ups}`,
    );
    expect(within(power).queryByRole('table')).not.toBeInTheDocument();
  });

  it('offers the sources with a free outlet to a device that draws from none', async () => {
    const api = fakeApi(
      powerRoutes([], {
        [`POST /api/clients/${IDS.client}/power`]: {
          status: HTTP_STATUS.CREATED,
          body: { feed: powerFeed },
        },
      }),
    );
    render(<App initialPath={`/items/${IDS.switchItem}/connections`} />);
    const power = await loadedPower();
    expect(power).toHaveTextContent('Nothing recorded as powering this device.');
    fireEvent.click(within(power).getByRole('button', { name: 'Connect power' }));
    const form = await screen.findByRole('form', { name: 'Connect' });
    fireEvent.change(within(form).getByLabelText('Power source'), { target: { value: IDS.ups } });
    expect(within(within(form).getByLabelText('Outlet')).getAllByRole('option')).toHaveLength(
      UPS_OUTLETS,
    );
    fireEvent.click(within(form).getByRole('button', { name: 'Connect' }));
    await waitFor(() => {
      expect(api.calls.filter((call) => call.method === 'POST')).toHaveLength(1);
    });
    expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
      sourceItemId: IDS.ups,
      outlet: 1,
      fedItemId: IDS.switchItem,
    });
  });
});
