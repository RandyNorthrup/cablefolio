// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import {
  baseRoutes,
  IDS,
  property,
  propertyPath,
  signedInSession,
} from '../test-utils/fixtures.ts';
import type { Property } from '../../shared/schemas/property.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  delete document.documentElement.dataset['theme'];
});

function openProperty(
  data: Property,
  addressLookup: boolean,
  session: Record<string, unknown> = signedInSession,
) {
  fakeApi({
    ...baseRoutes(),
    'GET /api/auth/session': {
      status: HTTP_STATUS.OK,
      body: { ...session, addressLookup },
    },
    [`GET /api/properties/${IDS.property}`]: {
      status: HTTP_STATUS.OK,
      body: { property: data, rooms: [], path: propertyPath },
    },
  });
  render(<App initialPath={`/properties/${IDS.property}`} />);
}

describe('PlaceCard', () => {
  it('shows the map beside the address, with directions, when the address was placed', async () => {
    openProperty({ ...property, latitude: 44.05, longitude: -123.02 }, true);
    const map = await screen.findByRole('img', { name: /Map around 1 Main St/u });
    expect(map).toHaveAttribute(
      'src',
      `/api/properties/${IDS.property}/map?v=${encodeURIComponent('44.05,-123.02')}`,
    );
    // The map and the address share the header card, and there is no second address.
    expect(screen.getAllByText(/1 Main St/u)).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: 'Location' })).not.toBeInTheDocument();
    expect(screen.getByText('© Mapbox © OpenStreetMap')).toBeInTheDocument();
    const google = screen.getByRole('link', { name: 'Google Maps' });
    expect(google).toHaveAttribute(
      'href',
      'https://www.google.com/maps/dir/?api=1&destination=44.05%2C-123.02',
    );
    expect(google).toHaveAttribute('target', '_blank');
    expect(screen.getByRole('link', { name: 'Apple Maps' })).toHaveAttribute(
      'href',
      'https://maps.apple.com/?daddr=44.05%2C-123.02',
    );
    // The picture itself opens the directions too.
    expect(map.closest('a')).toHaveAttribute('href', google.getAttribute('href'));
    // The two directions are one pair, so they wrap together.
    const directions = screen.getByRole('group', { name: 'Directions' });
    expect(
      within(directions)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Google Maps', 'Apple Maps']);
    // A map the server could not draw falls back to the words.
    fireEvent.error(map);
    expect(await screen.findByText(/could not be placed/u)).toBeInTheDocument();
  });

  it('asks for the dark map on a dark page, and follows the theme as it changes', async () => {
    document.documentElement.dataset['theme'] = 'dark';
    openProperty({ ...property, latitude: 44.05, longitude: -123.02 }, true);
    const map = await screen.findByRole('img', { name: /Map around 1 Main St/u });
    expect(map.getAttribute('src')).toMatch(/&theme=dark$/u);
    // Chosen light on this device: the streets map again, without a reload.
    act(() => {
      document.documentElement.dataset['theme'] = 'light';
    });
    await waitFor(() => {
      expect(map.getAttribute('src')).not.toContain('theme=');
    });
  });

  it('offers directions from the address when address lookup is off, and says nothing of a map', async () => {
    openProperty(property, false);
    expect(await screen.findByRole('link', { name: 'Google Maps' })).toHaveAttribute(
      'href',
      expect.stringContaining('destination=1%20Main%20St'),
    );
    expect(screen.queryByRole('img', { name: /Map around/u })).not.toBeInTheDocument();
    // Nobody can put it right from here; the Property map tells the administrator.
    expect(screen.queryByText(/No map/u)).not.toBeInTheDocument();
  });

  it('tells anyone when an address could not be placed, since anyone may correct it', async () => {
    openProperty(property, true, { ...signedInSession, role: 'user' });
    expect(await screen.findByText(/this address could not be placed/u)).toBeInTheDocument();
  });

  it('shows nothing about a map when there is no address', async () => {
    openProperty(
      { ...property, addressLine1: '', addressLine2: '', city: '', region: '', postalCode: '' },
      true,
    );
    await screen.findByRole('heading', { level: 1, name: property.name });
    expect(screen.queryByText(/No map/u)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Maps$/u })).not.toBeInTheDocument();
  });
});
