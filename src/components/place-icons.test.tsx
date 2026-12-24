// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { baseRoutes, client, clientPath, IDS, property, tree } from '../test-utils/fixtures.ts';
import { clientIconFromSummary } from './place-icons.ts';

// A home is drawn as a house and a business as an office, on the property
// and on the client above it, everywhere either is listed.

afterEach(() => {
  vi.unstubAllGlobals();
});

const home = { ...property, kind: 'residential' as const };
const homeTree = { ...tree, properties: [{ ...tree.properties[0], property: home }] };

function iconOf(element: HTMLElement): string | null {
  return element.querySelector<SVGElement>('[data-icon]')?.dataset['icon'] ?? null;
}

describe('clientIconFromSummary', () => {
  it('draws a client whose every property is a home as a house', () => {
    expect(
      clientIconFromSummary({ properties: 2, residential: 2, rooms: 0, items: 0, drops: 0 }),
    ).toBe('home');
    expect(
      clientIconFromSummary({ properties: 2, residential: 1, rooms: 0, items: 0, drops: 0 }),
    ).toBe('building');
    expect(
      clientIconFromSummary({ properties: 0, residential: 0, rooms: 0, items: 0, drops: 0 }),
    ).toBe('building');
  });
});

describe('place icons in the app', () => {
  it('draws a residential property and its client as homes on the client page and in the tree', async () => {
    fakeApi({
      ...baseRoutes(),
      [`GET /api/clients/${IDS.client}/tree`]: { status: HTTP_STATUS.OK, body: homeTree },
      [`GET /api/clients/${IDS.client}`]: {
        status: HTTP_STATUS.OK,
        body: { client, properties: [home], path: clientPath },
      },
    });
    render(<App initialPath={`/clients/${IDS.client}`} />);
    const heading = await screen.findByRole('heading', { level: 1, name: 'Acme Dental' });
    expect(iconOf(heading.closest('header') ?? heading)).toBe('home');
    const main = screen.getByRole('main');
    const link = within(main).getByRole('link', { name: /Clinic/u });
    expect(iconOf(link)).toBe('home');
    expect(link).toHaveTextContent('Residential');
  });

  it('draws a business property and its client as offices', async () => {
    fakeApi({
      ...baseRoutes(),
      [`GET /api/clients/${IDS.client}`]: {
        status: HTTP_STATUS.OK,
        body: { client, properties: [property], path: clientPath },
      },
    });
    render(<App initialPath={`/clients/${IDS.client}`} />);
    const heading = await screen.findByRole('heading', { level: 1, name: 'Acme Dental' });
    expect(iconOf(heading.closest('header') ?? heading)).toBe('building');
    const link = within(screen.getByRole('main')).getByRole('link', { name: /Clinic/u });
    expect(iconOf(link)).toBe('building');
    expect(link).toHaveTextContent('Business');
  });

  it('draws the client list entries from their summaries', async () => {
    fakeApi({
      ...baseRoutes(),
      'GET /api/clients': {
        status: HTTP_STATUS.OK,
        body: {
          clients: [
            {
              ...client,
              summary: { properties: 1, residential: 1, rooms: 0, items: 0, drops: 0 },
            },
            {
              ...client,
              id: IDS.owner,
              name: 'Office Co',
              summary: { properties: 2, residential: 1, rooms: 0, items: 0, drops: 0 },
            },
          ],
        },
      },
    });
    render(<App initialPath="/" />);
    const table = await screen.findByRole('table', { name: 'Clients' });
    expect(iconOf(within(table).getByRole('row', { name: /Acme Dental/u }))).toBe('home');
    expect(iconOf(within(table).getByRole('row', { name: /Office Co/u }))).toBe('building');
  });
});
