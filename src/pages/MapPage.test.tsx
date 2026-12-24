// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
  MAP_OVERVIEW_HEIGHT_PX,
  MAP_OVERVIEW_WIDTH_PX,
} from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { fieldSession } from '../test-utils/field-seat.tsx';
import { IDS, property, signedInEmptyRoutes, signedInSession } from '../test-utils/fixtures.ts';
import { stubWideViewport } from '../test-utils/viewport.ts';
import type { MapProperty } from '../../shared/schemas/map.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  delete document.documentElement.dataset['theme'];
});

const PLACED_AT = '2026-09-06T08:00:00.000Z';

const clinic: MapProperty = {
  ...property,
  clientName: 'Acme Dental',
  latitude: 44.05,
  longitude: -123.02,
  placedAt: PLACED_AT,
};

const depot: MapProperty = {
  ...property,
  id: '22222222-2222-4222-8222-222222222223',
  clientId: '11111111-1111-4111-8111-111111111112',
  clientName: 'Zed Logistics',
  name: 'Depot',
  addressLine1: '9 Nowhere St',
  placedAt: PLACED_AT,
};

const unaddressed: MapProperty = {
  ...property,
  id: '22222222-2222-4222-8222-222222222224',
  clientName: 'Acme Dental',
  name: 'Lot',
  addressLine1: '',
  addressLine2: '',
  city: '',
  region: '',
  postalCode: '',
};

/** The owner of the organization that runs the server, who can set the lookup up. */
const operatorSession = { ...signedInSession, organizationId: DEFAULT_ORGANIZATION_ID };

function openMap(
  properties: MapProperty[],
  addressLookup: boolean,
  session: Record<string, unknown> = operatorSession,
) {
  fakeApi({
    ...signedInEmptyRoutes(),
    'GET /api/auth/session': {
      status: HTTP_STATUS.OK,
      body: { ...session, addressLookup },
    },
    'GET /api/map/properties': { status: HTTP_STATUS.OK, body: { properties } },
  });
  render(<App initialPath="/map" />);
}

describe('MapPage', () => {
  it('draws the placed properties and lists every property with its client and directions', async () => {
    openMap([clinic, depot, unaddressed], true);
    const picture = await screen.findByRole('img', { name: 'Map of 1 placed property' });
    expect(picture).toHaveAttribute('src', `/api/map?v=${encodeURIComponent(`1-${PLACED_AT}`)}`);
    // Drawn at the size it is asked for, never stretched past it, with the
    // license's attribution once, as its caption.
    expect(picture).toHaveAttribute('width', String(MAP_OVERVIEW_WIDTH_PX));
    expect(picture).toHaveAttribute('height', String(MAP_OVERVIEW_HEIGHT_PX));
    expect(screen.getAllByText(/© Mapbox/u)).toHaveLength(1);
    expect(screen.getByText('© Mapbox © OpenStreetMap')).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Properties' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Clinic');
    expect(rows[0]).toHaveTextContent('Acme Dental');
    expect(rows[0]).toHaveTextContent('1 Main St, Springfield, OR, 97477');
    expect(rows[0]).toHaveTextContent('Placed');
    expect(within(rows[0]!).getByRole('link', { name: 'Google Maps' })).toHaveAttribute(
      'href',
      expect.stringContaining('44.05%2C-123.02'),
    );
    // The whole row is the way to the property, so its link says what the row does.
    expect(within(rows[0]!).getByRole('link', { name: /^Clinic/u })).toHaveAttribute(
      'href',
      `/properties/${clinic.id}`,
    );
    expect(rows[1]).toHaveTextContent('Not placed');
    expect(within(rows[1]!).getByRole('link', { name: 'Apple Maps' })).toHaveAttribute(
      'href',
      expect.stringContaining('9%20Nowhere%20St'),
    );
    // Without an address there is nowhere to send anyone.
    expect(rows[2]).toHaveTextContent('Acme Dental · Not placed');
    expect(within(rows[2]!).queryByRole('link', { name: /Maps$/u })).not.toBeInTheDocument();
    // B21: the two directions are one pair, so on a phone neither is left on a
    // line alone, and whether the map placed it is not a third thing beside them.
    const directions = within(rows[0]!).getByRole('group', { name: 'Directions' });
    expect(
      within(directions)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Google Maps', 'Apple Maps']);
    expect(directions).not.toHaveTextContent('Placed');
    expect(within(rows[2]!).queryByRole('group', { name: 'Directions' })).not.toBeInTheDocument();
    const count = () => screen.getByRole('heading', { level: 2, name: /^Properties/u });
    expect(count()).toHaveTextContent(/^Properties3$/u);

    fireEvent.change(screen.getByLabelText('Client'), { target: { value: 'Zed Logistics' } });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(list).toHaveTextContent('Depot');
    expect(count()).toHaveTextContent(/^Properties1$/u);
    // The picture is of every property still; only the list is narrowed.
    expect(picture).toBeInTheDocument();

    // A picture the server could not draw gives way to the words.
    fireEvent.error(picture);
    expect(await screen.findByText('The map could not be drawn right now.')).toBeInTheDocument();
  });

  it('lists the properties on a wide screen as a table, a dash for an address nobody recorded', async () => {
    stubWideViewport();
    openMap([clinic, depot, unaddressed], true);
    const table = await screen.findByRole('table', { name: 'Properties' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((heading) => heading.textContent),
    ).toEqual(['Property', 'Client', 'Address', 'On the map', 'Actions']);
    expect(within(table).getByRole('link', { name: 'Clinic' })).toHaveAttribute(
      'href',
      `/properties/${clinic.id}`,
    );
    const cells = (name: RegExp) =>
      within(within(table).getByRole('row', { name }))
        .getAllByRole('cell')
        .map((cell) => cell.textContent);
    expect(cells(/^Clinic/u).slice(1, 4)).toEqual([
      'Acme Dental',
      '1 Main St, Springfield, OR, 97477',
      'Placed',
    ]);
    // The two words of the state stay on one line of their narrow column.
    expect(cells(/^Lot/u)).toEqual(['Lot', 'Acme Dental', '—', 'Not\u00A0placed', '']);
  });

  it('has no column for being on the map where there is no map', async () => {
    stubWideViewport();
    openMap([clinic, depot], false);
    const table = await screen.findByRole('table', { name: 'Properties' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((heading) => heading.textContent),
    ).toEqual(['Property', 'Client', 'Address', 'Actions']);
  });

  it('offers a client to narrow to only when there is more than one', async () => {
    openMap([clinic, unaddressed], true);
    expect(await screen.findByRole('list', { name: 'Properties' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Client')).not.toBeInTheDocument();
  });

  it('asks for the dark map on a dark page, and follows the theme as it changes', async () => {
    document.documentElement.dataset['theme'] = 'dark';
    openMap([clinic], true);
    const picture = await screen.findByRole('img', { name: 'Map of 1 placed property' });
    expect(picture.getAttribute('src')).toMatch(/&theme=dark$/u);
    // Chosen light on this device: the streets map again, without a reload.
    act(() => {
      document.documentElement.dataset['theme'] = 'light';
    });
    await waitFor(() => {
      expect(picture.getAttribute('src')).not.toContain('theme=');
    });
    // Following the system, which is dark.
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-color-scheme: dark)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    act(() => {
      delete document.documentElement.dataset['theme'];
    });
    await waitFor(() => {
      expect(picture.getAttribute('src')).toMatch(/&theme=dark$/u);
    });
  });

  it('shows the list alone, with a note, when address lookup is off', async () => {
    openMap([clinic], false);
    expect(await screen.findByText(/address lookup is not set up/u)).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /^Map of/u })).not.toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Properties' })).toHaveTextContent('Clinic');
  });

  it.each([
    ['a user', { ...signedInSession, role: 'user' }],
    ['a field seat', fieldSession],
    ['another organization’s owner', { ...signedInSession, organizationId: IDS.client }],
  ])('does not tell %s that address lookup is off, and still lists', async (_who, session) => {
    // Setting the server up is the administrator's business; nobody else can act on it.
    openMap([clinic], false, session);
    expect(await screen.findByRole('list', { name: 'Properties' })).toHaveTextContent('Clinic');
    expect(screen.queryByText(/address lookup|MAPBOX_TOKEN/u)).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /^Map of/u })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Google Maps' })).toBeInTheDocument();
  });

  it('tells an admin, as it tells the owner, that address lookup is off', async () => {
    openMap([clinic], false, { ...operatorSession, role: 'admin' });
    expect(await screen.findByText(/address lookup is not set up/u)).toBeInTheDocument();
  });

  it('says when nothing has been placed, and when there are no properties', async () => {
    openMap([depot], true);
    expect(await screen.findByText(/no property has been placed/u)).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /^Map of/u })).not.toBeInTheDocument();
    vi.unstubAllGlobals();
    openMap([], true);
    const empty = await screen.findAllByText('No properties yet.');
    expect(empty.length).toBeGreaterThan(0);
  });

  it('is reachable from the views on the header, marked as the page being read', async () => {
    openMap([], true);
    const views = await screen.findByRole('navigation', { name: 'Views' });
    const way = within(views).getByRole('link', { name: 'Property map' });
    expect(way).toHaveAttribute('href', '/map');
    expect(way).toHaveAttribute('aria-current', 'page');
  });
});
