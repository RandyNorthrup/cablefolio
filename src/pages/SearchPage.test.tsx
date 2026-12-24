// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { IDS, signedInEmptyRoutes } from '../test-utils/fixtures.ts';
import { stubWideViewport } from '../test-utils/viewport.ts';
import type { SearchResult } from '../../shared/schemas/search.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const clientPath = [{ type: 'client', id: IDS.client, name: 'Acme Dental' }] as const;
const roomPath = [
  ...clientPath,
  { type: 'property', id: IDS.property, name: 'Clinic' },
  { type: 'room', id: IDS.room, name: 'Closet' },
] as const;

const switchHit: SearchResult = {
  type: 'item',
  id: IDS.switchItem,
  name: 'Core switch',
  matched: 'Port 1 label Uplink',
  path: [...roomPath, { type: 'rack', id: IDS.rack, name: 'Rack A' }],
};

const hits: SearchResult[] = [
  switchHit,
  {
    type: 'drop',
    id: IDS.drop,
    name: 'D-01',
    matched: 'Notes uplink run to the office',
    path: [...roomPath],
  },
  { type: 'client', id: IDS.client, name: 'Uplink Co', matched: 'Name Uplink Co', path: [] },
];

/** A result's link: named by the hit, then by what matched and where it sits. */
function hitLink(name: string): HTMLElement {
  return screen.getByRole('link', { name: (label) => label.startsWith(name) });
}

/** The icon a result's link draws in front of its name. */
function iconOf(name: string): string | undefined {
  return hitLink(name).querySelector('svg')?.dataset['icon'];
}

function found(query: string, results: SearchResult[], truncated = false) {
  return {
    ...signedInEmptyRoutes(),
    [`GET /api/search?q=${query}`]: {
      status: HTTP_STATUS.OK,
      body: { results, truncated },
    },
  };
}

describe('SearchPage', () => {
  it('lists what matched, grouped by kind, each linking to its node', async () => {
    fakeApi(found('uplink', hits));
    render(<App initialPath="/search?q=uplink" />);
    expect(await screen.findByText('3 results for “uplink”.')).toBeInTheDocument();
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent),
      // Each kind with how many of it were found.
    ).toEqual(['Clients1', 'Devices1', 'Cable runs1']);
    // A hit with no part of its own to open opens the node's page.
    expect(hitLink('Core switch')).toHaveAttribute('href', `/items/${IDS.switchItem}`);
    expect(hitLink('D-01')).toHaveAttribute('href', `/drops/${IDS.drop}`);
    expect(hitLink('Uplink Co')).toHaveAttribute('href', `/clients/${IDS.client}`);
    // What matched, then where the hit sits.
    expect(screen.getByRole('list', { name: 'Devices' })).toHaveTextContent(
      'Port 1 label Uplink · Acme Dental › Clinic › Closet › Rack A',
    );
    // A client sits at the top, so it has no path to show
    expect(screen.getByRole('list', { name: 'Clients' })).not.toHaveTextContent('›');
    expect(screen.getByLabelText(/Names, addresses/u)).toHaveValue('uplink');
  });

  // B3: each place is an element of its own, so the line breaks between places
  // and never inside one ("MDF-A" whole at a line's end).
  it.each([
    ['a phone', false],
    ['a desktop', true],
  ])('keeps each place a hit sits in whole on %s', async (_width, wide) => {
    if (wide) {
      stubWideViewport();
    }
    fakeApi(found('uplink', hits));
    render(<App initialPath="/search?q=uplink" />);
    const devices = await screen.findByRole('region', { name: /^Devices/u });
    expect(within(devices).getByText('Closet').textContent).toBe('Closet');
    expect(within(devices).queryByText('Clinic › Closet')).not.toBeInTheDocument();
  });

  it('lists what matched and where as columns on a desktop', async () => {
    stubWideViewport();
    fakeApi(found('uplink', hits));
    render(<App initialPath="/search?q=uplink" />);
    const devices = await screen.findByRole('table', { name: 'Devices' });
    expect(
      within(devices)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Name', 'What matched', 'Where']);
    expect(
      within(devices)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['Core switch', 'Port 1 label Uplink', 'Acme Dental › Clinic › Closet › Rack A']);
  });

  it('opens the part of a record its hit is in, when the server names one', async () => {
    const wlanHit: SearchResult = {
      type: 'client',
      id: IDS.client,
      name: 'Acme Dental',
      matched: 'WLAN Uplink guest',
      path: [],
      href: `/clients/${IDS.client}/network`,
    };
    fakeApi(found('uplink', [{ ...switchHit, href: `/items/${IDS.switchItem}/files` }, wlanHit]));
    render(<App initialPath="/search?q=uplink" />);
    expect(await screen.findByText('2 results for “uplink”.')).toBeInTheDocument();
    expect(hitLink('Acme Dental')).toHaveAttribute('href', `/clients/${IDS.client}/network`);
    expect(hitLink('Core switch')).toHaveAttribute('href', `/items/${IDS.switchItem}/files`);
  });

  it('draws a device with its own type’s icon and any other hit with its kind’s', async () => {
    const camera: SearchResult = {
      type: 'item',
      id: IDS.ap,
      name: 'Uplink cam',
      matched: 'Name Uplink cam',
      path: [...roomPath],
      itemType: 'camera',
    };
    // A hit from a cache made before the type was sent draws the kind's icon.
    const untyped: SearchResult = {
      type: 'item',
      id: IDS.owner,
      name: 'Uplink box',
      matched: 'Name Uplink box',
      path: [...roomPath],
    };
    fakeApi(
      found('uplink', [
        { ...switchHit, itemType: 'switch' },
        camera,
        untyped,
        ...hits.filter((hit) => hit !== switchHit),
      ]),
    );
    render(<App initialPath="/search?q=uplink" />);
    await screen.findByText('5 results for “uplink”.');
    expect(iconOf('Core switch')).toBe('switch');
    expect(iconOf('Uplink cam')).toBe('camera');
    expect(iconOf('Uplink box')).toBe('device');
    expect(iconOf('D-01')).toBe('cable');
    expect(iconOf('Uplink Co')).toBe('building');
  });

  it('says when nothing matched, and when the list was cut short', async () => {
    fakeApi({
      ...found('nothing', []),
      ...found('lots', hits, true),
      'GET /api/auth/session': signedInEmptyRoutes()['GET /api/auth/session'],
    });
    render(<App initialPath="/search?q=nothing" />);
    expect(await screen.findByText('Nothing contains “nothing”.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Names, addresses/u), { target: { value: ' lots ' } });
    fireEvent.submit(screen.getByRole('search', { name: 'Search everything' }));
    expect(
      await screen.findByText('3 results for “lots”; narrow the search to see the rest.'),
    ).toBeInTheDocument();
  });

  it('asks for two characters before searching, and the header box leads here', async () => {
    const api = fakeApi(found('core', [switchHit]));
    render(<App initialPath="/search?q=c" />);
    expect(
      await screen.findByText('Type at least 2 characters and press Search.'),
    ).toBeInTheDocument();
    expect(api.calls.some((call) => call.path.startsWith('/api/search'))).toBe(false);

    const box = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(box, { target: { value: ' core ' } });
    fireEvent.submit(screen.getByRole('search', { name: 'Search' }));
    expect(await screen.findByText('1 result for “core”.')).toBeInTheDocument();
    expect(api.calls.map((call) => call.path)).toContain('/api/search?q=core');

    // An empty header box goes nowhere
    fireEvent.change(box, { target: { value: '  ' } });
    fireEvent.submit(screen.getByRole('search', { name: 'Search' }));
    expect(screen.getByText('1 result for “core”.')).toBeInTheDocument();
  });
});
