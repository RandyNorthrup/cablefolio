// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { LOCATION_PAGE_ROWS } from '../constants.ts';
import { applyBaseStyles } from '../test-utils/base-styles.ts';
import { fakeApi, type FakeHandler, heldAnswer } from '../test-utils/fake-api.ts';
import {
  baseRoutes,
  client,
  emptyOverview,
  IDS,
  locationCardsRoute,
  manyClients,
  overview,
} from '../test-utils/fixtures.ts';
import type { ClientListEntry } from '../../shared/schemas/responses.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Acme Dental as the dashboard tables it: two properties, seven rooms, 31 devices. */
const acme = {
  ...client,
  summary: { properties: 2, residential: 1, rooms: 7, items: 31, drops: 12 },
};

/**
 * The busy overview and the given client rows, with anything else the test
 * asks for. A row is a partial one because one test sends a client carrying
 * no counts, as an older Worker did.
 */
function dashboardRoutes(
  clients: readonly Partial<ClientListEntry>[],
  extra: Record<string, FakeHandler> = {},
): Record<string, FakeHandler> {
  return {
    ...baseRoutes(),
    'GET /api/overview': { status: HTTP_STATUS.OK, body: overview },
    'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients } },
    ...extra,
  };
}

/** The busy overview, and Acme Dental with a second client beside it. */
function renderDashboard(other: Partial<ClientListEntry>) {
  fakeApi(dashboardRoutes([acme, { ...client, id: IDS.owner, name: 'Bare Co', ...other }]));
  render(<App initialPath="/" />);
}

describe('ClientsPage', () => {
  it('leaves an archived client out until Show archived is on, then marks it', async () => {
    renderDashboard({
      name: 'Gone Co',
      archivedAt: '2026-09-01T00:00:00.000Z',
      archivedBy: 'Randy',
    });
    const table = await screen.findByRole('table', { name: 'Clients' });
    expect(within(table).queryByRole('row', { name: /Gone Co/u })).toBeNull();
    expect(within(table).getByRole('row', { name: /Acme Dental/u })).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Show archived' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    const row = within(table).getByRole('row', { name: /Gone Co/u });
    expect(row).toHaveTextContent('Archived');
    expect(within(table).getByRole('row', { name: /Acme Dental/u })).not.toHaveTextContent(
      'Archived',
    );
  });

  it.each(['Table', 'Cards'])(
    'keeps Show archived in reach when every client is archived, seen as %s',
    async (view) => {
      fakeApi(
        dashboardRoutes(
          [{ ...acme, archivedAt: '2026-09-01T00:00:00.000Z' }],
          locationCardsRoute('client', [acme]),
        ),
      );
      render(<App initialPath="/" />);
      const list = within(await screen.findByRole('region', { name: /^All clients/u }));
      fireEvent.click(await list.findByRole('button', { name: view }));
      expect(
        await list.findByText('Every client is archived — turn on Show archived to see 1.'),
      ).toBeInTheDocument();
      fireEvent.click(list.getByRole('button', { name: 'Show archived' }));
      expect(await list.findByRole('link', { name: 'Acme Dental' })).toBeInTheDocument();
    },
  );

  it('offers no way to see clients differently before there is one', async () => {
    fakeApi(dashboardRoutes([]));
    render(<App initialPath="/" />);
    const list = within(await screen.findByRole('region', { name: /^All clients/u }));
    expect(await list.findByText(/^No clients yet/u)).toBeInTheDocument();
    expect(list.queryByRole('group', { name: 'Client view' })).toBeNull();
    expect(list.queryByRole('button', { name: 'Show archived' })).toBeNull();
  });

  it('tables clients with what each holds, the name a link', async () => {
    renderDashboard({});
    const table = await screen.findByRole('table', { name: 'Clients' });
    // The clients come first, then the figures; what needs attention and the
    // newest changes are the page's aside, after both.
    const attention = screen.getByRole('region', { name: 'Needs attention' });
    const figures = screen.getByRole('region', { name: 'At a glance' });
    expect(table.compareDocumentPosition(figures)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(figures.compareDocumentPosition(attention)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const tiles = await screen.findByRole('region', { name: 'Across every client' });
    expect(
      within(tiles)
        .getAllByRole('listitem')
        .map((tile) => tile.textContent),
    ).toEqual([
      '2Clients',
      '2Business',
      '1Residential',
      '7Rooms',
      '31Devices',
      '12Cable runs',
      '9Links',
      '4Photos',
    ]);
    const changes = screen.getByRole('region', { name: 'Recent changes' });
    expect(attention.compareDocumentPosition(changes)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // No client here carries a tag or a responsible person, so neither has a column.
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Client', 'Properties', 'Rooms', 'Devices', 'Cable runs', 'Updated']);
    // The filters are on the list's toolbar, above the table.
    const toolbar = screen.getByRole('group', { name: 'Clients toolbar' });
    expect(
      within(toolbar).getByRole('searchbox', { name: 'Find a client by name, tag, or person' }),
    ).toBeInTheDocument();
    expect(toolbar.compareDocumentPosition(table)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const row = within(table).getByRole('row', { name: /Acme Dental/u });
    const link = within(row).getByRole('link', { name: /Acme Dental/u });
    expect(link).toHaveAttribute('href', `/clients/${IDS.client}`);
    expect(link).toHaveTextContent(/^Acme Dental$/u);
    expect(
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['2', '7', '31', '12', expect.stringMatching(/2026/u)]);
    // A client the API sent without counts (an older Worker) shows zeros.
    const bare = within(table).getByRole('row', { name: /Bare Co/u });
    expect(within(bare).getByRole('link', { name: 'Bare Co' })).toHaveTextContent(/^Bare Co$/u);
    expect(
      within(bare)
        .getAllByRole('cell')
        .slice(0, 4)
        .map((cell) => cell.textContent),
    ).toEqual(['0', '0', '0', '0']);
  });

  it('gives a client’s tags and responsible person their own columns', async () => {
    fakeApi(
      dashboardRoutes([acme, { ...client, id: IDS.owner, name: 'Bare Co' }], {
        'GET /api/annotations': {
          status: HTTP_STATUS.OK,
          body: {
            nodes: [
              {
                type: 'client',
                id: IDS.client,
                tags: [
                  {
                    id: IDS.switchItem,
                    name: 'Critical',
                    color: 'red',
                    createdAt: '2026-09-08T12:00:00.000Z',
                    updatedAt: '2026-09-08T12:00:00.000Z',
                  },
                ],
                responsible: { kind: 'contact', id: IDS.room, name: 'Ana Site Lead' },
              },
            ],
          },
        },
      }),
    );
    render(<App initialPath="/" />);
    const table = await screen.findByRole('table', { name: 'Clients' });
    // The two columns arrive with the tags, which are a request of their own.
    await within(table).findByRole('columnheader', { name: 'Tags' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual([
      'Client',
      'Properties',
      'Rooms',
      'Devices',
      'Cable runs',
      'Updated',
      'Tags',
      'Responsible',
    ]);
    const row = within(table).getByRole('row', { name: /Acme Dental/u });
    // The name cell is the name; the pill and the person are cells of their own.
    expect(within(row).getByRole('link', { name: /Acme Dental/u })).toHaveTextContent(
      /^Acme Dental$/u,
    );
    const lastCells = (name: RegExp) =>
      within(within(table).getByRole('row', { name }))
        .getAllByRole('cell')
        .map((cell) => cell.textContent)
        .slice(-2);
    expect(lastCells(/Acme Dental/u)).toEqual(['Critical', 'Ana Site Lead']);
    // A client carrying neither has the two cells empty.
    expect(lastCells(/Bare Co/u)).toEqual(['', '']);
  });

  it('draws the clients as cards a page at a time, the rest behind one button', async () => {
    const extra = 3;
    const clients = manyClients(LOCATION_PAGE_ROWS + extra);
    fakeApi({
      ...baseRoutes(),
      'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients } },
      ...locationCardsRoute('client', clients),
    });
    render(<App initialPath="/" />);
    // The view picker is a segmented control on the list's toolbar.
    fireEvent.click(
      within(await screen.findByRole('group', { name: 'Client view' })).getByRole('button', {
        name: 'Cards',
      }),
    );
    const cards = await screen.findByRole('list', { name: 'Client cards' });
    expect(within(cards).getAllByRole('listitem').length).toBe(LOCATION_PAGE_ROWS);
    fireEvent.click(screen.getByRole('button', { name: `Show ${String(extra)} more` }));
    expect(within(cards).getAllByRole('listitem').length).toBe(LOCATION_PAGE_ROWS + extra);
    expect(
      within(cards).getByRole('link', { name: `Client ${String(LOCATION_PAGE_ROWS + extra - 1)}` }),
    ).toBeInTheDocument();
  });

  it('draws the map: the splits as wheels, the capacity as gauges, the gaps in words', async () => {
    renderDashboard({ summary: { properties: 1, residential: 0, rooms: 1, items: 3, drops: 0 } });
    const legend = (name: string) =>
      within(screen.getByRole('figure', { name }))
        .getAllByRole('listitem')
        .map((entry) => entry.textContent);
    // Properties split by kind, the total in the middle.
    const properties = await screen.findByRole('figure', { name: 'Properties by kind' });
    expect(properties).toHaveTextContent('3properties');
    expect(legend('Properties by kind')).toEqual(['Business267%', 'Residential133%']);
    // Eight device types: five named, the rest gathered.
    expect(legend('Devices by type')).toEqual([
      'Camera1239%',
      'Access point619%',
      'Switch413%',
      'Patch panel310%',
      'Computer26%',
      '3 other types413%',
    ]);
    // Cable by type, the length in the middle, the runs' state under the title.
    expect(screen.getByRole('figure', { name: 'Cable runs by cable type' })).toHaveTextContent(
      '640 ftof cable',
    );
    expect(screen.getByText('10 active · 2 spare · 3 without a length')).toBeInTheDocument();
    // Gauges: what is taken against what is free.
    expect(legend('Switch ports in use')).toEqual(['In use3751%', 'Free3549%']);
    expect(screen.getByRole('figure', { name: 'Switch ports in use' })).toHaveTextContent(
      '51%in use',
    );
    expect(screen.getByText('37 of 72 ports carry a link or a run')).toBeInTheDocument();
    expect(screen.getByText('12 of 42 rack units taken across 2 racks')).toBeInTheDocument();
    // PoE: what the ports draw against the budget the switches declare.
    expect(legend('PoE watts in use')).toEqual(['In use18525%', 'Free55575%']);
    expect(screen.getByRole('figure', { name: 'PoE watts in use' })).toHaveTextContent('25%in use');
    expect(screen.getByText('185 of 740 W of PoE budget in use')).toBeInTheDocument();
    // The clients ranked by devices, each a link.
    const ranked = screen.getByRole('list', { name: 'Clients by devices' });
    expect(
      within(ranked)
        .getAllByRole('listitem')
        .map((row) => row.textContent),
    ).toEqual(['Acme Dental31', 'Bare Co3']);
    expect(within(ranked).getByRole('link', { name: 'Bare Co' })).toHaveAttribute(
      'href',
      `/clients/${IDS.owner}`,
    );
    // What still misses a detail, only the kinds with any, each the way to its list.
    const missing = within(
      screen.getByRole('list', { name: 'What is missing a detail' }),
    ).getAllByRole('link');
    expect(missing.map((row) => row.textContent)).toEqual([
      '5 network devices without an IP address',
      '2 warranties ending within 90 days or ended',
      '1 active run with no far end',
      '3 runs without a length',
      '1 address the map could not place',
      '2 active runs never tested',
      '1 run failed the last test',
      '2 devices share an IP address',
      '1 device carries a VLAN not in the table',
      '1 record expiring within 90 days',
      '1 record already expired',
    ]);
    expect(missing.map((row) => row.getAttribute('href'))).toEqual([
      '/attention#devices-without-ip',
      '/attention#warranty-ending-soon',
      '/attention#runs-without-far-end',
      '/attention#runs-without-length',
      '/attention#addresses-unplaced',
      '/attention#runs-never-tested',
      '/attention#runs-failed-test',
      '/attention#duplicate-ip-addresses',
      '/attention#vlans-not-in-the-table',
      '/attention#records-expiring-soon',
      '/attention#records-expired',
    ]);
    // The activity chart describes itself.
    expect(
      screen.getByRole('figure', { name: 'Changes per day over the last 30 days' }),
    ).toBeInTheDocument();
  });

  it('opens on the clients, with the figures below them and what needs attention beside', async () => {
    renderDashboard({});
    const missing = await screen.findByRole('list', { name: 'What is missing a detail' });
    const headings = screen
      .getAllByRole('heading', { level: 2 })
      .map((heading) => heading.textContent);
    const place = (name: string) => headings.findIndex((heading) => heading.startsWith(name));
    expect(place('All clients')).toBeGreaterThanOrEqual(0);
    expect(place('At a glance')).toBeGreaterThan(place('All clients'));
    expect(place('Needs attention')).toBeGreaterThan(place('At a glance'));
    expect(place('Recent changes')).toBeGreaterThan(place('Needs attention'));
    // Beside, on a wide screen: the two are the page's aside, and the clients
    // and the figures its main column.
    const aside = missing.closest('[data-page-aside]');
    expect(aside).not.toBeNull();
    expect(aside).toContainElement(screen.getByRole('region', { name: 'Recent changes' }));
    expect(aside).not.toContainElement(screen.getByRole('table', { name: 'Clients' }));
    expect(aside).not.toContainElement(screen.getByRole('region', { name: 'At a glance' }));
  });

  it('says so when nothing needs attention and nothing is drawn yet', async () => {
    fakeApi({
      ...baseRoutes(),
      'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients: [] } },
    });
    render(<App initialPath="/" />);
    expect(
      await screen.findByText('Every device, run, and property has its details.'),
    ).toBeInTheDocument();
    expect(screen.getByText('No properties yet.')).toBeInTheDocument();
    expect(screen.getByText('No switch has its ports declared yet.')).toBeInTheDocument();
    expect(screen.getByText('No rack has its height set yet.')).toBeInTheDocument();
    expect(screen.getAllByText('No devices recorded yet.')).toHaveLength(2);
    expect(screen.getByRole('img', { name: 'No changes in this stretch' })).toBeInTheDocument();
  });

  it('holds back what follows the clients until the clients are there', async () => {
    applyBaseStyles();
    const clients = heldAnswer({ clients: [] });
    fakeApi({
      ...baseRoutes(),
      'GET /api/clients': clients.handler,
      'GET /api/overview': { status: HTTP_STATUS.OK, body: overview },
    });
    render(<App initialPath="/" />);
    await waitFor(() => {
      expect(screen.getByText('Loading client list…')).toBeVisible();
    });
    expect(screen.getByText('At a glance')).not.toBeVisible();
    clients.release();
    await waitFor(() => {
      expect(screen.getByText('At a glance')).toBeVisible();
    });
  });

  it('keeps its shape while the figures load, so nothing below jumps', async () => {
    let answer: (() => void) | null = null;
    fakeApi({
      ...baseRoutes(),
      'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients: [] } },
      'GET /api/overview': async () => {
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
        return { status: HTTP_STATUS.OK, body: overview };
      },
    });
    render(<App initialPath="/" />);
    // The tiles and every card are there at once, marked busy, before any figure is.
    const tiles = await screen.findByRole('region', { name: 'Across every client' });
    expect(tiles).toHaveAttribute('aria-busy', 'true');
    expect(
      within(tiles)
        .getAllByRole('listitem')
        .map((tile) => tile.textContent),
    ).toEqual([
      '…Clients',
      '…Business',
      '…Residential',
      '…Rooms',
      '…Devices',
      '…Cable runs',
      '…Links',
      '…Photos',
    ]);
    expect(screen.getByRole('region', { name: 'Activity' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Devices per client' })).toBeInTheDocument();
    expect(screen.queryByRole('figure')).not.toBeInTheDocument();
    // Then the figures land in the same places.
    (answer as (() => void) | null)?.();
    expect(await screen.findByRole('figure', { name: 'Properties by kind' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Across every client' })).toHaveAttribute(
      'aria-busy',
      'false',
    );
  });

  it('speaks in the singular when there is one of a thing', async () => {
    fakeApi({
      ...baseRoutes(),
      'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients: [] } },
      'GET /api/overview': {
        status: HTTP_STATUS.OK,
        body: {
          ...emptyOverview,
          business: 1,
          items: 1,
          racks: 1,
          itemsByType: [{ type: 'switch', count: 1 }],
          rackUnits: { capacity: 4, used: 1 },
        },
      },
    });
    render(<App initialPath="/" />);
    expect(await screen.findByRole('figure', { name: 'Properties by kind' })).toHaveTextContent(
      '1property',
    );
    expect(screen.getByRole('figure', { name: 'Devices by type' })).toHaveTextContent('1device');
    expect(screen.getByText('1 of 4 rack units taken across 1 rack')).toBeInTheDocument();
  });

  it('counts half a rack unit in use when a device sits at a half unit', async () => {
    fakeApi({
      ...baseRoutes(),
      'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients: [] } },
      'GET /api/overview': {
        status: HTTP_STATUS.OK,
        body: { ...emptyOverview, racks: 1, rackUnits: { capacity: 4, used: 2.5 } },
      },
    });
    render(<App initialPath="/" />);
    expect(await screen.findByText('2.5 of 4 rack units taken across 1 rack')).toBeInTheDocument();
    expect(screen.queryByText(/Could not load the overview/u)).toBeNull();
  });

  it('shows an empty state and adds a client through the inline form', async () => {
    const clients = [] as (typeof client)[];
    const api = fakeApi({
      ...baseRoutes(),
      'GET /api/clients': () => ({ status: HTTP_STATUS.OK, body: { clients } }),
      'POST /api/clients': (body) => {
        const input = body as { name: string };
        clients.push({ ...client, name: input.name });
        return { status: HTTP_STATUS.CREATED, body: { client: clients[0] } };
      },
    });
    render(<App initialPath="/" />);
    expect(await screen.findByText(/No clients yet/u)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add client' }));
    fireEvent.change(screen.getByLabelText('Client name'), { target: { value: '  New Co ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add client', hidden: false }));

    expect(await screen.findByRole('link', { name: /New Co/u })).toBeInTheDocument();
    const post = api.calls.find((call) => call.method === 'POST');
    expect(post?.body).toEqual({ id: expect.any(String), name: 'New Co', identifier: '' });
    // The form closed on success; the toast is what says it worked.
    expect(screen.getByText('Client added')).toBeInTheDocument();
  });

  it('rejects a blank name before calling the API', async () => {
    const api = fakeApi({
      ...baseRoutes(),
      'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients: [] } },
    });
    render(<App initialPath="/" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add client' }));
    fireEvent.change(screen.getByLabelText('Client name'), { target: { value: ' '.repeat(3) } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add client' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Required');
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);
  });
});
