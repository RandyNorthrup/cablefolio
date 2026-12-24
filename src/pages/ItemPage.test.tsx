// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { formatDay } from '../../shared/date-format.ts';
import { App } from '../App.tsx';
import { fakeApi, heldAnswer } from '../test-utils/fake-api.ts';
import { expectNotOffered, expectOffered, fieldSession } from '../test-utils/field-seat.tsx';
import {
  ap,
  baseRoutes,
  connection,
  fixtureRooms,
  IDS,
  rackPath,
  subRoomPath,
  switchItem,
  tree,
  wlan,
  signedInSession,
} from '../test-utils/fixtures.ts';
import { openMoreActions } from '../test-utils/more-actions.ts';
import { emptyAttachmentRoutes, emptyNotesRoutes, emptyPhotoRoutes } from '../test-utils/notes.ts';
import { openPart } from '../test-utils/record-parts.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const itemPath = [
  ...rackPath,
  { type: 'item' as const, id: IDS.switchItem, name: switchItem.name },
];

/** The preset the Worker answers with once the switch is saved as one. */
const savedPreset = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  name: 'UniFi USW-24',
  type: 'switch',
  make: switchItem.make,
  model: switchItem.model,
  units: switchItem.units,
  details: switchItem.details,
  extras: switchItem.extras,
  createdBy: IDS.owner,
  username: 'randy',
  createdAt: switchItem.createdAt,
  updatedAt: switchItem.updatedAt,
};

/** The AP in its sub-room: a device that hangs in a room rather than a rack. */
function apRoutes() {
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    [`GET /api/items/${IDS.ap}`]: {
      status: HTTP_STATUS.OK,
      body: { item: ap, path: [...subRoomPath, { type: 'item', id: IDS.ap, name: ap.name }] },
    },
  };
}

function itemRoutes() {
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    [`GET /api/items/${IDS.switchItem}`]: {
      status: HTTP_STATUS.OK,
      body: { item: switchItem, path: itemPath },
    },
  };
}

/** The no-break space a link's warnings are held to the words before them by. */
const NO_BREAK_SPACE = 0xa0;

describe('ItemPage', () => {
  it('opens a port’s properties in a slide-out from the faceplate', async () => {
    fakeApi(itemRoutes());
    render(<App initialPath={`/items/${IDS.switchItem}/connections`} />);
    await screen.findByText('1 of 24 ports in use');

    // Port 1 is linked to Panel A; its square opens a sheet of its properties.
    fireEvent.click(screen.getByRole('button', { name: /^Port 1:/u }));
    const linked = screen.getByRole('dialog', { name: 'Port 1' });
    expect(within(linked).getByText('AP Lobby')).toBeInTheDocument();
    expect(within(linked).getByText('Panel A port 12')).toBeInTheDocument();
    expect(within(linked).getByRole('link', { name: 'Manage ports' })).toBeInTheDocument();
    fireEvent.click(within(linked).getByRole('button', { name: 'Close' }));

    // A free port opens too and reads "Nothing connected".
    fireEvent.click(screen.getByRole('button', { name: 'Port 2: free' }));
    expect(
      within(screen.getByRole('dialog', { name: 'Port 2' })).getByText('Nothing connected'),
    ).toBeInTheDocument();
  });

  it('shows the typed details and the extras on its overview', async () => {
    fakeApi(itemRoutes());
    render(<App initialPath={`/items/${IDS.switchItem}`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Core switch' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Switch')).toBeInTheDocument();
    expect(screen.getByText('10.0.0.2')).toBeInTheDocument();
    expect(screen.getByText('Port count').nextElementSibling).toHaveTextContent('24');
    expect(screen.getAllByText('PoE')[0]?.nextElementSibling).toHaveTextContent('Yes');
    expect(screen.getByText('Warranty').nextElementSibling).toHaveTextContent('2028');
  });

  it('shows the port summary and the links on Connections, and unlinks one after asking', async () => {
    const api = fakeApi({
      ...itemRoutes(),
      [`DELETE /api/connections/${connection.id}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    render(<App initialPath={`/items/${IDS.switchItem}/connections`} />);
    expect(await screen.findByText('1 of 24 ports in use')).toBeInTheDocument();
    // The ports are drawn, not listed: the table of them is the ports page's.
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Manage ports' })).toHaveAttribute(
      'href',
      `/items/${IDS.switchItem}/ports`,
    );
    const links = screen.getByRole('list', { name: 'Links' });
    expect(within(links).getByRole('listitem')).toHaveTextContent(
      'Port 1 → Panel A port 12 · RJ45 · Server closet · Rack 1',
    );
    expect(within(links).getByRole('link', { name: 'Panel A' })).toHaveAttribute(
      'href',
      `/items/${IDS.panel}`,
    );

    // Unlinking asks first; nothing is removed until confirmed.
    fireEvent.click(screen.getByRole('button', { name: 'Unlink Panel A' }));
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(false);
    fireEvent.click(await screen.findByRole('button', { name: 'Unlink' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    });
  });

  it('edits a link’s details from the Links list', async () => {
    const api = fakeApi({
      ...itemRoutes(),
      [`PATCH /api/connections/${connection.id}`]: {
        status: HTTP_STATUS.OK,
        body: { connection: { ...connection, linkStatus: 'planned' } },
      },
    });
    render(<App initialPath={`/items/${IDS.switchItem}/connections`} />);
    await screen.findByRole('list', { name: 'Links' });
    fireEvent.click(screen.getByRole('button', { name: 'Edit link to Panel A' }));
    const sheet = screen.getByRole('dialog', { name: 'Edit link' });
    // A direct patch cord records its own cable; the ends are not on offer.
    expect(within(sheet).getByLabelText('Cable type')).toBeInTheDocument();
    expect(within(sheet).queryByLabelText('Link to')).not.toBeInTheDocument();
    fireEvent.change(within(sheet).getByLabelText('Status'), { target: { value: 'planned' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save link' }));
    await waitFor(() => {
      const sent = api.calls.find((call) => call.method === 'PATCH');
      expect(sent?.body).toMatchObject({ linkStatus: 'planned', label: '', notes: '' });
    });
  });

  it('warns, without refusing, when a patch cord is too short for the rack units it spans', async () => {
    const short: typeof connection = { ...connection, lengthValue: 0.1, lengthUnit: 'm' };
    const ample: typeof connection = {
      ...connection,
      id: '11111111-1111-4111-8111-111111111111',
      a: { itemId: IDS.switchItem, port: 2 },
      b: { itemId: IDS.panel, port: 11 },
      lengthValue: 2,
      lengthUnit: 'm',
    };
    fakeApi({
      ...itemRoutes(),
      [`GET /api/clients/${IDS.client}/connections`]: {
        status: HTTP_STATUS.OK,
        body: { connections: [short, ample] },
      },
    });
    render(<App initialPath={`/items/${IDS.switchItem}/connections`} />);
    const links = await screen.findByRole('list', { name: 'Links' });
    const [first, second] = within(links).getAllByRole('listitem');
    // The switch and the panel sit one unit apart in the rack: 0.1 m cannot reach.
    expect(first).toHaveTextContent('cord shorter than the 1U between its ends');
    expect(second).not.toHaveTextContent('cord shorter');
    // Its "·" holds to the words before it (a no-break space), so a narrow row
    // never starts a line with it.
    expect(first?.textContent).toContain(`${String.fromCodePoint(NO_BREAK_SPACE)}· cord shorter`);
  });

  it('clears every link at once after confirming', async () => {
    const second: typeof connection = {
      ...connection,
      id: '11111111-1111-4111-8111-111111111111',
      a: { itemId: IDS.switchItem, port: 2 },
      b: { itemId: IDS.panel, port: 11 },
    };
    const api = fakeApi({
      ...itemRoutes(),
      [`GET /api/clients/${IDS.client}/connections`]: {
        status: HTTP_STATUS.OK,
        body: { connections: [connection, second] },
      },
      [`DELETE /api/connections/${connection.id}`]: { status: HTTP_STATUS.NO_CONTENT },
      [`DELETE /api/connections/${second.id}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    render(<App initialPath={`/items/${IDS.switchItem}/connections`} />);
    const links = await screen.findByRole('list', { name: 'Links' });
    expect(within(links).getAllByRole('listitem')).toHaveLength(2);

    // Clearing asks first; confirming removes both links.
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(false);
    const confirm = await screen.findByRole('dialog', { name: 'Clear all links?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Clear all' }));
    await waitFor(() => {
      expect(api.calls.filter((call) => call.method === 'DELETE')).toHaveLength(2);
    });
  });

  it('lists a gateway\u2019s WAN links with the tag beside the address', async () => {
    const router = {
      ...ap,
      type: 'router' as const,
      name: 'Edge',
      details: {
        wans: [
          {
            label: 'Fiber',
            isp: 'Quantum',
            mode: 'Static',
            ipAddress: '203.0.113.10/30',
            gateway: '203.0.113.9',
            vlan: '201',
            interfaceName: 'WAN1',
          },
          {
            label: '',
            isp: 'T-Mobile',
            mode: 'DHCP',
            ipAddress: '',
            gateway: '',
            vlan: '',
            interfaceName: '',
          },
          {
            label: 'Spare',
            isp: '',
            mode: '',
            ipAddress: '',
            gateway: '',
            vlan: '',
            interfaceName: '',
          },
        ],
        lanSubnets: '10.0.0.0/24',
      },
    };
    fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      [`GET /api/items/${IDS.ap}`]: {
        status: HTTP_STATUS.OK,
        body: { item: router, path: [...subRoomPath, { type: 'item', id: IDS.ap, name: 'Edge' }] },
      },
    });
    render(<App initialPath={`/items/${IDS.ap}`} />);
    const wans = await screen.findByRole('region', { name: 'WAN links' });
    expect(within(wans).getByText('Fiber')).toBeInTheDocument();
    expect(
      within(wans).getByText(
        'Quantum \u00B7 Static \u00B7 203.0.113.10/30 \u00B7 VLAN 201 \u00B7 via 203.0.113.9 \u00B7 on WAN1',
      ),
    ).toBeInTheDocument();
    expect(within(wans).getByText('WAN 2')).toBeInTheDocument();
    expect(within(wans).getByText('T-Mobile \u00B7 DHCP')).toBeInTheDocument();
    expect(within(wans).getByText('Spare')).toBeInTheDocument();
    expect(within(wans).getByText('Nothing recorded')).toBeInTheDocument();
    // A link is a line of its own in the shared facts grid: two columns wrapped
    // it at a third of a wide card.
    expect(within(wans).getByText('Fiber').parentElement).toHaveAttribute('data-wide', 'row');
    expect(screen.getByText('10.0.0.0/24')).toBeInTheDocument();
  });

  it('shows the lifecycle in the facts, a status chip only when not installed, and the PoE draw', async () => {
    const spare = {
      ...switchItem,
      status: 'spare' as const,
      purchasedOn: '2026-08-15',
      warrantyEnds: '2029-08-15',
      supplier: 'Ingram',
      orderRef: 'PO-4471',
      details: {
        ...switchItem.details,
        poeBudgetWatts: 370,
        ports: [
          {
            number: 1,
            label: 'AP Lobby',
            vlan: '10',
            connectedTo: 'AP-1',
            poe: true,
            poeWatts: 15.4,
          },
          { number: 2, label: 'Cam', vlan: '', connectedTo: '', poe: true, poeWatts: 30 },
        ],
      },
    };
    fakeApi({
      ...itemRoutes(),
      [`GET /api/items/${IDS.switchItem}`]: {
        status: HTTP_STATUS.OK,
        body: { item: spare, path: itemPath },
      },
    });
    render(<App initialPath={`/items/${IDS.switchItem}`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Core switch' }),
    ).toBeInTheDocument();
    // The chip stands beside the name, outside the heading's own words.
    expect(screen.getByText('Spare')).toBeInTheDocument();
    expect(screen.getByText('Purchased').nextElementSibling).toHaveTextContent(
      formatDay('2026-08-15'),
    );
    expect(screen.getByText('Warranty ends').nextElementSibling).toHaveTextContent(
      formatDay('2029-08-15'),
    );
    expect(screen.getByText('Supplier').nextElementSibling).toHaveTextContent('Ingram');
    // A vendor's name is often longer than one column of facts.
    expect(screen.getByText('Supplier').parentElement).toHaveAttribute('data-wide');
    expect(screen.getByText('Order reference').nextElementSibling).toHaveTextContent('PO-4471');
    expect(screen.queryByText('Installed on')).not.toBeInTheDocument();
    expect(screen.getByText('PoE budget (W)').nextElementSibling).toHaveTextContent('370');
    // What the ports draw, against the budget, beside the port summary on Connections.
    openPart('Connections');
    expect(await screen.findByText(/PoE: 45\.4 of 370 W/u)).toBeInTheDocument();
    // The faceplate speaks each port's draw; the port sheet lists it.
    fireEvent.click(screen.getByRole('button', { name: 'Port 2: free, PoE 30 W' }));
    const sheet = screen.getByRole('dialog', { name: 'Port 2' });
    expect(within(sheet).getByText('PoE W').nextElementSibling).toHaveTextContent('30');
  });

  it('goes by its model’s support end when it has none, and shows the model’s end of sale', async () => {
    const model = {
      ...savedPreset,
      model: 'USW-24',
      pictureUpdatedAt: null,
      saleEnds: '2023-06-30',
      supportEnds: '2024-06-30',
    };
    const routes = (supportEnds: string | null) => ({
      ...itemRoutes(),
      [`GET /api/items/${IDS.switchItem}`]: {
        status: HTTP_STATUS.OK,
        // The same model typed in another case: matched like its picture.
        body: { item: { ...switchItem, model: 'usw-24', supportEnds }, path: itemPath },
      },
      'GET /api/presets': { status: HTTP_STATUS.OK, body: { presets: [model] } },
    });
    fakeApi(routes(null));
    const { unmount } = render(<App initialPath={`/items/${IDS.switchItem}`} />);
    expect(await screen.findByText('Model end of sale')).toBeInTheDocument();
    expect(screen.getByText('Model end of sale').nextElementSibling).toHaveTextContent(
      formatDay('2023-06-30'),
    );
    expect(screen.getByText('Support ends').nextElementSibling).toHaveTextContent(
      `${formatDay('2024-06-30')} (model)`,
    );
    // With no date of its own, the model's is not repeated on a line of its own.
    expect(screen.queryByText('Model support ends')).not.toBeInTheDocument();
    unmount();

    // A contract of its own outranks the model, and the model's date shows beside it.
    fakeApi(routes('2030-01-31'));
    render(<App initialPath={`/items/${IDS.switchItem}`} />);
    expect(await screen.findByText('Model support ends')).toBeInTheDocument();
    expect(screen.getByText('Support ends').nextElementSibling).toHaveTextContent(
      formatDay('2030-01-31'),
    );
    expect(screen.getByText('Support ends').nextElementSibling).not.toHaveTextContent('(model)');
    expect(screen.getByText('Model support ends').nextElementSibling).toHaveTextContent(
      formatDay('2024-06-30'),
    );
  });

  it('stays quiet about an installed item and a switch with no PoE figures', async () => {
    fakeApi(itemRoutes());
    render(<App initialPath={`/items/${IDS.switchItem}`} />);
    expect(await screen.findByText('Port count')).toBeInTheDocument();
    expect(screen.queryByText('Installed')).not.toBeInTheDocument();
    expect(screen.queryByText('Purchased')).not.toBeInTheDocument();
    // With nothing bought or dated, there is no heading over nothing either.
    expect(
      screen.queryByRole('region', { name: 'Purchase and lifecycle' }),
    ).not.toBeInTheDocument();
    openPart('Connections');
    expect(await screen.findByText('1 of 24 ports in use')).toBeInTheDocument();
    expect(screen.queryByText(/PoE:/u)).not.toBeInTheDocument();
  });

  it('lists an access point’s radios, one line each', async () => {
    const triBand = {
      ...ap,
      details: {
        ssids: [wlan.id],
        radios: [
          { band: '2.4 GHz', channel: '6', width: '20', txPower: '' },
          { band: '5 GHz', channel: '36', width: '80', txPower: '20 dBm' },
          { band: '', channel: '', width: '', txPower: '' },
        ],
      },
    };
    let answer: (() => void) | null = null;
    fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      [`GET /api/clients/${IDS.client}/wlans`]: async () => {
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
        return { status: HTTP_STATUS.OK, body: { wlans: [wlan] } };
      },
      [`GET /api/items/${IDS.ap}`]: {
        status: HTTP_STATUS.OK,
        body: {
          item: triBand,
          path: [...subRoomPath, { type: 'item', id: IDS.ap, name: ap.name }],
        },
      },
    });
    render(<App initialPath={`/items/${IDS.ap}`} />);
    const radios = await screen.findByRole('region', { name: 'Radios' });
    expect(within(radios).getByText('Radio 1').nextElementSibling).toHaveTextContent(
      '2.4 GHz · channel 6 · 20 MHz',
    );
    expect(within(radios).getByText('Radio 2').nextElementSibling).toHaveTextContent(
      '5 GHz · channel 36 · 80 MHz · 20 dBm',
    );
    expect(within(radios).getByText('Radio 3').nextElementSibling).toHaveTextContent(
      'Nothing recorded',
    );
    // The broadcast list is ids; the page reads them as the network's own name,
    // once the client's table of them has loaded, and never as a missing one before.
    expect(screen.getByText('WLANs broadcast').nextElementSibling).toHaveTextContent('Loading…');
    await waitFor(() => {
      expect(answer).not.toBeNull();
    });
    (answer as (() => void) | null)?.();
    await waitFor(() => {
      expect(screen.getByText('WLANs broadcast').nextElementSibling).toHaveTextContent('Acme');
    });
    // The list is not repeated among the plain facts.
    expect(screen.queryByText('Radios', { selector: 'dt' })).not.toBeInTheDocument();
  });

  it.each([
    ['links', `GET /api/clients/${IDS.client}/connections`, { connections: [connection] }],
    ['feeds', `GET /api/clients/${IDS.client}/power`, { feeds: [] }],
  ])('never reads as unplugged while its %s are on their way', async (_, route, body) => {
    const held = heldAnswer(body);
    fakeApi({ ...itemRoutes(), [route]: held.handler });
    render(<App initialPath={`/items/${IDS.switchItem}/connections`} />);
    const waiting = await screen.findByText('Loading links and power…');
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 50);
      });
    });
    expect(waiting).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /^Ports/u })).not.toBeInTheDocument();
    held.release();
    expect(await screen.findByRole('region', { name: /^Ports/u })).toBeInTheDocument();
  });

  it('states where a racked device sits in the rack', async () => {
    let answer: (() => void) | null = null;
    const routes = itemRoutes();
    fakeApi({
      ...routes,
      [`GET /api/clients/${IDS.client}/tree`]: async () => {
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
        return { status: HTTP_STATUS.OK, body: { ...tree } };
      },
    });
    render(<App initialPath={`/items/${IDS.switchItem}`} />);
    // The line holds its place until the rack it is read from arrives.
    const fact = await screen.findByText('Rack position');
    expect(fact.nextElementSibling).toHaveTextContent('…');
    (answer as (() => void) | null)?.();
    // The fixture rack has no height, so its two 1U parts are U2 (the switch) then U1.
    await waitFor(() => {
      expect(fact.nextElementSibling).toHaveTextContent('U2');
    });
  });

  it('says on the overview how many of its ports are taken, and nothing of ports without any', async () => {
    fakeApi(itemRoutes());
    const { unmount } = render(<App initialPath={`/items/${IDS.switchItem}`} />);
    const fact = await screen.findByText('Ports in use');
    await waitFor(() => {
      expect(fact.nextElementSibling).toHaveTextContent('1 of 24');
    });
    unmount();
    fakeApi(apRoutes());
    render(<App initialPath={`/items/${IDS.ap}`} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'AP Lobby' })).toBeInTheDocument();
    expect(screen.queryByText('Ports in use')).not.toBeInTheDocument();
  });

  it('does not count its ports as free when the links could not be read', async () => {
    fakeApi({
      ...itemRoutes(),
      [`GET /api/clients/${IDS.client}/connections`]: {
        status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
        body: { error: 'Internal Server Error' },
      },
    });
    render(<App initialPath={`/items/${IDS.switchItem}`} />);
    expect(await screen.findByText('Ports in use')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText('Ports in use')).not.toBeInTheDocument();
    });
    expect(screen.queryByText('0 of 24')).not.toBeInTheDocument();
  });

  it('gives no rack position to a device that hangs in a room', async () => {
    fakeApi(apRoutes());
    render(<App initialPath={`/items/${IDS.ap}`} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'AP Lobby' })).toBeInTheDocument();
    expect(screen.queryByText('Rack position')).not.toBeInTheDocument();
  });

  it('asks for the client’s contacts once its path names the client, never with an empty id', async () => {
    const { calls } = fakeApi({
      ...itemRoutes(),
      [`GET /api/clients/${IDS.client}/contacts`]: {
        status: HTTP_STATUS.OK,
        body: { contacts: [] },
      },
    });
    render(<App initialPath={`/items/${IDS.switchItem}`} />);
    await screen.findByRole('heading', { level: 1, name: 'Core switch' });
    const paths = (): string[] => calls.map((call) => call.path);
    await waitFor(() => {
      expect(paths()).toContain(`/api/clients/${IDS.client}/contacts`);
    });
    // Before the path loaded the client was unknown: nothing was asked with
    // its id empty (GET /api/clients//contacts, a 404 on every device page).
    expect(paths().filter((path) => path.includes('//'))).toEqual([]);
  });

  it('reads the purchase block: the dates, the cost, the vendor contact, the invoice', async () => {
    const vendorId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    const bought = {
      ...switchItem,
      supplier: 'Ingram',
      supplierContactId: vendorId,
      operationStart: '2026-02-01',
      decommissionedOn: '2031-02-01',
      costCents: 129_900,
      poNumber: 'PO-4471',
    };
    fakeApi({
      ...itemRoutes(),
      [`GET /api/items/${IDS.switchItem}`]: {
        status: HTTP_STATUS.OK,
        body: { item: bought, path: itemPath },
      },
      [`GET /api/clients/${IDS.client}/contacts`]: {
        status: HTTP_STATUS.OK,
        body: {
          contacts: [
            {
              id: vendorId,
              nodeType: 'client',
              nodeId: IDS.client,
              name: 'Ingram Micro',
              role: 'Vendor',
              phone: '',
              email: '',
              preferred: false,
              sortOrder: 0,
              createdAt: switchItem.createdAt,
              updatedAt: switchItem.updatedAt,
            },
          ],
        },
      },
      [`GET /api/items/${IDS.switchItem}/attachments`]: {
        status: HTTP_STATUS.OK,
        body: {
          attachments: [
            {
              id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
              nodeType: 'item',
              nodeId: IDS.switchItem,
              kind: 'invoice',
              title: '',
              filename: 'inv-4471.pdf',
              contentType: 'application/pdf',
              sizeBytes: 1024,
              durationSeconds: null,
              userId: null,
              username: 'randy',
              displayName: '',
              createdAt: switchItem.createdAt,
              archivedAt: null,
              archivedBy: null,
              archivedByUsername: '',
              archiveReason: '',
              nodeName: '',
              path: [],
            },
          ],
        },
      },
    });
    render(<App initialPath={`/items/${IDS.switchItem}`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Core switch' }),
    ).toBeInTheDocument();
    expect(screen.getByText('In service from').nextElementSibling).toHaveTextContent(
      formatDay('2026-02-01'),
    );
    expect(screen.getByText('Decommissioned').nextElementSibling).toHaveTextContent(
      formatDay('2031-02-01'),
    );
    expect(screen.getByText('PO number').nextElementSibling).toHaveTextContent('PO-4471');
    expect(screen.getByText('Cost').nextElementSibling).toHaveTextContent('$1,299.00');
    // The vendor reads as the contact's own name, with the free text beside it.
    await waitFor(() => {
      expect(screen.getByText('Supplier').nextElementSibling).toHaveTextContent(
        'Ingram Micro (Ingram)',
      );
    });
    // The invoice is named here; the file itself is on Photos & files.
    const invoice = await screen.findByText('Invoice');
    expect(invoice.nextElementSibling).toHaveTextContent('inv-4471.pdf');
    // What it cost is a section of its own, apart from what the device is.
    expect(screen.getByRole('region', { name: 'Purchase and lifecycle' })).toContainElement(
      invoice,
    );
  });

  it('names the stock place a device is waiting in, and moves it to another', async () => {
    const at = switchItem.createdAt;
    const warehouse = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      name: 'Main warehouse',
      kind: 'warehouse' as const,
      notes: 'Bay 3',
      sortOrder: 0,
      createdAt: at,
      updatedAt: at,
    };
    const van = {
      ...warehouse,
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      name: 'Van 2',
      kind: 'van' as const,
      notes: '',
      sortOrder: 1,
    };
    const stocked = { ...switchItem, stockPlaceId: warehouse.id };
    const api = fakeApi({
      ...itemRoutes(),
      [`GET /api/items/${IDS.switchItem}`]: {
        status: HTTP_STATUS.OK,
        body: { item: stocked, path: itemPath },
      },
      'GET /api/stock-places': {
        status: HTTP_STATUS.OK,
        body: { places: [warehouse, van], items: [] },
      },
      [`POST /api/items/${IDS.switchItem}/stock`]: {
        status: HTTP_STATUS.OK,
        body: { item: { ...stocked, stockPlaceId: van.id } },
      },
    });
    render(<App initialPath={`/items/${IDS.switchItem}`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Core switch' }),
    ).toBeInTheDocument();
    // The fact names the place, not its id.
    await waitFor(() => {
      // The header's fact, not the sidebar's Stock view of the same name.
      expect(
        within(screen.getByRole('main')).getByText('Stock', { selector: 'dt' }).nextElementSibling,
      ).toHaveTextContent('Main warehouse');
    });

    await openMoreActions();
    fireEvent.click(screen.getByRole('button', { name: 'Move to stock' }));
    const form = screen.getByRole('form', { name: 'Move to stock' });
    // The picker opens on where it is now.
    expect(within(form).getByLabelText('In stock at')).toHaveValue(warehouse.id);
    fireEvent.change(within(form).getByLabelText('In stock at'), { target: { value: van.id } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')).toMatchObject({
        path: `/api/items/${IDS.switchItem}/stock`,
        body: { stockPlaceId: van.id },
      });
    });
  });

  it('leaves the stock fact off a device that is not in stock', async () => {
    fakeApi(itemRoutes());
    render(<App initialPath={`/items/${IDS.switchItem}`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Core switch' }),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('main')).queryByText('Stock', { selector: 'dt' }),
    ).not.toBeInTheDocument();
  });

  it('reads an access point’s mounting as one line rather than a fact per key', async () => {
    const mounted = {
      ...ap,
      details: {
        ...ap.details,
        mountLocation: 'Above reception',
        mountHeight: 3,
        mountHeightUnit: 'm',
        antennaType: 'Omni',
        antennaOrientation: 'Down (ceiling)',
      },
    };
    fakeApi({
      ...apRoutes(),
      [`GET /api/items/${IDS.ap}`]: {
        status: HTTP_STATUS.OK,
        body: {
          item: mounted,
          path: [...subRoomPath, { type: 'item', id: IDS.ap, name: ap.name }],
        },
      },
    });
    render(<App initialPath={`/items/${IDS.ap}`} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'AP Lobby' })).toBeInTheDocument();
    expect(screen.getByText('Mounting').nextElementSibling).toHaveTextContent(
      'Above reception · 3 m · Omni · Down (ceiling)',
    );
    // The keys the line is made of are not repeated beside it.
    expect(screen.queryByText('Mount location')).not.toBeInTheDocument();
    expect(screen.queryByText('Height unit')).not.toBeInTheDocument();
    expect(screen.queryByText('Antenna')).not.toBeInTheDocument();
  });

  it('gives no mounting line to an access point with nothing mounted recorded', async () => {
    fakeApi(apRoutes());
    render(<App initialPath={`/items/${IDS.ap}`} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'AP Lobby' })).toBeInTheDocument();
    expect(screen.queryByText('Mounting')).not.toBeInTheDocument();
  });

  it('saves the device as a preset, naming it after the model, and says what stays behind', async () => {
    const api = fakeApi({
      ...itemRoutes(),
      [`POST /api/items/${IDS.switchItem}/preset`]: {
        status: HTTP_STATUS.CREATED,
        body: { preset: savedPreset },
      },
    });
    render(<App initialPath={`/items/${IDS.switchItem}`} />);
    await openMoreActions();
    fireEvent.click(await screen.findByRole('button', { name: 'Save as preset' }));
    const sheet = screen.getByRole('dialog', { name: 'Save as preset' });
    expect(sheet).toHaveTextContent('serial number');
    // The make and model are the obvious name for the model.
    expect(within(sheet).getByLabelText('Preset name')).toHaveValue('Ubiquiti');
    fireEvent.change(within(sheet).getByLabelText('Preset name'), {
      target: { value: 'UniFi USW-24' },
    });
    fireEvent.submit(within(sheet).getByRole('form', { name: 'Save preset' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')).toMatchObject({
        path: `/api/items/${IDS.switchItem}/preset`,
        body: { name: 'UniFi USW-24' },
      });
    });
  });

  it('has no port summary for a device without numbered ports', async () => {
    fakeApi(apRoutes());
    render(<App initialPath={`/items/${IDS.ap}/connections`} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'AP Lobby' })).toBeInTheDocument();
    expect(await screen.findByText(/No links yet/u)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Manage ports' })).not.toBeInTheDocument();
  });

  it('edits the item with the form prefilled and re-keys details when the type changes', async () => {
    const api = fakeApi({
      ...itemRoutes(),
      [`PATCH /api/items/${IDS.switchItem}`]: {
        status: HTTP_STATUS.OK,
        body: { item: switchItem, brokenLinks: 0 },
      },
    });
    render(<App initialPath={`/items/${IDS.switchItem}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit switch' }));
    // The wide sheet adding a device opens, so its short fields pair up two to
    // a row.
    expect(screen.getByRole('dialog', { name: 'Edit switch' }).className).toContain('wide');
    expect(screen.getByLabelText('Make').closest('[class*="pairs"]')).not.toBeNull();
    expect(screen.getByLabelText('Name')).toHaveValue('Core switch');
    expect(screen.getByLabelText('Port count')).toHaveValue('24');
    expect(screen.queryByLabelText('Port 1 label')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'ups' } });
    expect(screen.queryByLabelText('Port count')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('VA rating'), { target: { value: '1500' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Save device' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toMatchObject({
        type: 'ups',
        name: 'Core switch',
        details: { va: 1500 },
        extras: [{ key: 'Warranty', value: '2028' }],
      });
    });
  });

  it('swaps the device for other hardware, keeping its name and place', async () => {
    const api = fakeApi({
      ...itemRoutes(),
      [`PATCH /api/items/${IDS.switchItem}`]: {
        status: HTTP_STATUS.OK,
        body: { item: switchItem, brokenLinks: 1 },
      },
    });
    render(<App initialPath={`/items/${IDS.switchItem}`} />);
    await openMoreActions();
    fireEvent.click(await screen.findByRole('button', { name: 'Swap device' }));
    const form = screen.getByRole('form', { name: 'Swap device' });
    expect(
      screen.getByText(/Links on ports the new device does not have are removed/u),
    ).toBeInTheDocument();
    expect(within(form).getByLabelText('Name')).toHaveValue('Core switch');
    expect(within(form).getByLabelText('Make')).toHaveValue('');
    expect(within(form).getByLabelText('Serial number')).toHaveValue('');
    fireEvent.change(within(form).getByLabelText('Make'), { target: { value: 'UniFi' } });
    fireEvent.change(within(form).getByLabelText('Port count'), { target: { value: '8' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toMatchObject({
        name: 'Core switch',
        make: 'UniFi',
        details: { portCount: 8 },
      });
    });
    expect(screen.queryByRole('form', { name: 'Swap device' })).not.toBeInTheDocument();
  });

  it('moves the item to another container in the property', async () => {
    const api = fakeApi({
      ...itemRoutes(),
      [`POST /api/items/${IDS.switchItem}/move`]: {
        status: HTTP_STATUS.OK,
        body: { item: switchItem, brokenLinks: 0 },
      },
    });
    render(<App initialPath={`/items/${IDS.switchItem}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Move device' }));
    const select = await screen.findByLabelText('Move to');
    const labels = within(select)
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(labels).toContain('Room: Server closet');
    expect(labels).not.toContain('Rack: Rack 1 (Server closet)');
    fireEvent.change(select, { target: { value: `room:${IDS.subRoom}` } });
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.path.endsWith('/move'))?.body).toEqual({
        roomId: IDS.subRoom,
        resetPorts: false,
      });
    });
  });

  it('duplicates the item and opens the copy', async () => {
    const copyId = 'abcdefab-cdef-4abc-8def-abcdefabcdef';
    const api = fakeApi({
      ...itemRoutes(),
      [`POST /api/items/${IDS.switchItem}/duplicate`]: {
        status: HTTP_STATUS.CREATED,
        body: { item: { ...switchItem, id: copyId, name: 'Core switch (copy)' } },
      },
      [`GET /api/items/${copyId}`]: {
        status: HTTP_STATUS.OK,
        body: {
          item: { ...switchItem, id: copyId, name: 'Core switch (copy)' },
          path: [...rackPath, { type: 'item', id: copyId, name: 'Core switch (copy)' }],
        },
      },
    });
    render(<App initialPath={`/items/${IDS.switchItem}`} />);
    await openMoreActions();
    fireEvent.click(await screen.findByRole('button', { name: 'Duplicate Core switch' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Core switch (copy)' }),
    ).toBeInTheDocument();
    expect(api.calls.some((call) => call.path.endsWith('/duplicate'))).toBe(true);
    expect(screen.getByText('Copied')).toBeInTheDocument();
  });

  it('toasts a refused duplicate, since the button has nowhere else to say so', async () => {
    fakeApi({
      ...itemRoutes(),
      [`POST /api/items/${IDS.switchItem}/duplicate`]: {
        status: HTTP_STATUS.CONFLICT,
        body: { error: API_ERROR.CONFLICT, message: 'The rack is full' },
      },
    });
    render(<App initialPath={`/items/${IDS.switchItem}`} />);
    await openMoreActions();
    fireEvent.click(await screen.findByRole('button', { name: 'Duplicate Core switch' }));
    expect(await screen.findByText('The rack is full')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Core switch' })).toBeInTheDocument();
  });

  it('warns which links a move would break, and offers shelves as destinations', async () => {
    // The desk becomes a room of its own: a move there leaves the rack link out of reach.
    const { property, closet, desk } = fixtureRooms();
    fakeApi({
      ...itemRoutes(),
      [`GET /api/clients/${IDS.client}/tree`]: {
        status: HTTP_STATUS.OK,
        body: {
          ...tree,
          properties: [
            {
              ...property,
              rooms: [
                { ...closet, rooms: [] },
                { ...desk, room: { ...desk.room, parentRoomId: null, name: 'Reception' } },
              ],
            },
          ],
        },
      },
    });
    render(<App initialPath={`/items/${IDS.switchItem}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Move device' }));
    const select = await screen.findByLabelText('Move to');
    // The destinations fill in once the tree has loaded.
    await screen.findByRole('option', { name: 'Room: Reception' });
    // The fixture link joins the switch to the panel in the same rack; a
    // move out of the closet would break it.
    fireEvent.change(select, { target: { value: `room:${IDS.subRoom}` } });
    // The sidebar tree's drag announcer is a status region too: look inside the form.
    const form = screen.getByRole('form', { name: 'Move device' });
    expect(await within(form).findByRole('status')).toHaveTextContent('This move breaks 1 link');
    expect(within(form).getByRole('status')).toHaveTextContent('Port 1 → Panel A port 12');
    fireEvent.change(select, { target: { value: `room:${IDS.room}` } });
    await waitFor(() => {
      expect(within(form).queryByRole('status')).not.toBeInTheDocument();
    });
  });

  it('shows what a shelf holds and adds to it', async () => {
    const shelfId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const shelf = {
      ...switchItem,
      id: shelfId,
      type: 'shelf' as const,
      name: 'Shelf 1',
      details: {},
    };
    const api = fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      [`GET /api/items/${shelfId}`]: {
        status: HTTP_STATUS.OK,
        body: { item: shelf, path: [...rackPath, { type: 'item', id: shelfId, name: 'Shelf 1' }] },
      },
      [`POST /api/racks/${IDS.rack}/items`]: {
        status: HTTP_STATUS.CREATED,
        body: { item: { ...shelf, id: IDS.ap, type: 'nvr', name: 'NVR', parentItemId: shelfId } },
      },
    });
    render(<App initialPath={`/items/${shelfId}`} />);
    expect(await screen.findByText(/Nothing in it yet/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add device' }));
    const form = screen.getByRole('form', { name: 'Add device' });
    expect(within(form).queryByLabelText('Height (U)')).not.toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText('Type'), { target: { value: 'nvr' } });
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'NVR' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toMatchObject({
        type: 'nvr',
        name: 'NVR',
        parentItemId: shelfId,
        units: null,
      });
    });
  });

  it('traces a link from the links list', async () => {
    fakeApi(itemRoutes());
    render(<App initialPath={`/items/${IDS.switchItem}/connections`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Trace Panel A' }));
    const trace = await screen.findByRole('list', { name: 'Cable trace' });
    expect(
      within(trace)
        .getAllByRole('listitem')
        .map((hop) => hop.textContent),
    ).toEqual(['Core switch port 1', 'Panel A port 12 (A side)']);
  });

  it('traces from the far end when this device has no ports, and lists a mesh link plainly', async () => {
    const mesh = {
      ...connection,
      id: 'cccccccc-dddd-4ddd-8ddd-cccccccccccc',
      a: { itemId: IDS.ap, port: null },
      b: { itemId: IDS.switchItem, port: null },
      medium: 'mesh',
      termination: null,
    };
    const wired = {
      ...connection,
      id: 'cccccccc-eeee-4eee-8eee-cccccccccccc',
      a: { itemId: IDS.ap, port: null },
      b: { itemId: IDS.panel, port: 3 },
    };
    fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      [`GET /api/clients/${IDS.client}/connections`]: {
        status: HTTP_STATUS.OK,
        body: { connections: [mesh, wired] },
      },
      [`GET /api/items/${IDS.ap}`]: {
        status: HTTP_STATUS.OK,
        body: { item: ap, path: [...subRoomPath, { type: 'item', id: IDS.ap, name: ap.name }] },
      },
    });
    render(<App initialPath={`/items/${IDS.ap}/connections`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Trace Core switch' }));
    let trace = await screen.findByRole('list', { name: 'Cable trace' });
    expect(
      within(trace)
        .getAllByRole('listitem')
        .map((hop) => hop.textContent),
    ).toEqual(['AP Lobby', 'Core switch']);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Trace Panel A' }));
    trace = await screen.findByRole('list', { name: 'Cable trace' });
    expect(
      within(trace)
        .getAllByRole('listitem')
        .map((hop) => hop.textContent),
    ).toEqual(['AP Lobby', 'Panel A port 3']);
  });
});

/** The switch with a purchase on record, so every section its page can draw is drawn. */
function partRoutes() {
  return {
    ...itemRoutes(),
    ...emptyAttachmentRoutes(),
    ...emptyPhotoRoutes(),
    [`GET /api/items/${IDS.switchItem}`]: {
      status: HTTP_STATUS.OK,
      body: { item: { ...switchItem, purchasedOn: '2026-08-15' }, path: itemPath },
    },
  };
}

/** The names of the sections on the page, in reading order, without their counts. */
function sectionNames(): (string | null | undefined)[] {
  return within(screen.getByRole('main'))
    .getAllByRole('region')
    .map((region) => within(region).getAllByRole('heading')[0]?.firstChild?.textContent);
}

describe('ItemPage parts', () => {
  it.each([
    [
      'Overview',
      '',
      'Core switch',
      [
        'Details',
        'Credentials',
        'Purchase and lifecycle',
        'About',
        'Responsible person',
        'Tags',
        'Relationships',
        'Notes',
      ],
    ],
    [
      'Connections',
      '/connections',
      'Connections · Core switch',
      ['Ports', 'Links', 'Link groups', 'Stack', 'Hangs off a port', 'Power'],
    ],
    [
      'Photos & files',
      '/files',
      'Photos & files · Core switch',
      ['Photos', 'Files', 'Config history'],
    ],
    ['History', '/history', 'History · Core switch', ['Service history', 'History']],
  ])('shows on %s its own sections and no other’s', async (part, address, title, sections) => {
    fakeApi(partRoutes());
    render(<App initialPath={`/items/${IDS.switchItem}${address}`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Core switch' }),
    ).toBeInTheDocument();
    // Connections is drawn once the client's tree has loaded.
    await waitFor(() => {
      expect(sectionNames()).toEqual(sections);
    });
    const parts = screen.getByRole('navigation', { name: 'Parts of this page' });
    expect(within(parts).getByRole('link', { current: 'page' })).toHaveTextContent(part);
    expect(document.title.startsWith(title)).toBe(true);
    // What the device is stands under its name on the overview alone.
    expect(screen.queryAllByText('10.0.0.2')).toHaveLength(part === 'Overview' ? 1 : 0);
  });

  it('opens each part from the links under the name, and keeps the header as it stands', async () => {
    fakeApi(partRoutes());
    render(<App initialPath={`/items/${IDS.switchItem}`} />);
    const heading = await screen.findByRole('heading', { level: 1, name: 'Core switch' });
    openPart('Photos & files');
    expect(await screen.findByRole('region', { name: 'Photos' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Details' })).not.toBeInTheDocument();
    openPart('History');
    expect(await screen.findByRole('region', { name: 'Service history' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Photos' })).not.toBeInTheDocument();
    openPart('Overview');
    expect(await screen.findByRole('region', { name: 'Details' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Core switch' })).toBe(heading);
  });

  it('says there is no such page for a part a device does not have, and asks for no device', async () => {
    const api = fakeApi(partRoutes());
    // A room has a floor plan; a device does not.
    render(<App initialPath={`/items/${IDS.switchItem}/plan`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Page not found' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the home page' })).toHaveAttribute(
      'href',
      '/',
    );
    expect(api.calls.some((call) => call.path === `/api/items/${IDS.switchItem}`)).toBe(false);
  });
});

describe('ItemPage for a field seat', () => {
  /** The core switch's overview as `session` sees it. */
  async function openAs(
    session: Record<string, unknown>,
    more: Parameters<typeof fakeApi>[0] = {},
  ) {
    fakeApi({
      ...itemRoutes(),
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: session },
      ...more,
    });
    render(<App initialPath={`/items/${IDS.switchItem}`} />);
    await screen.findByRole('heading', { level: 1, name: 'Core switch' });
  }

  it('offers a field seat the device’s facts to edit, and no link, move, or copy', async () => {
    await openAs(fieldSession);
    expect(await screen.findByText('No notes yet.')).toBeInTheDocument();
    expectOffered(['Edit switch']);
    expectNotOffered(['Move device', 'Write a note']);
    await openMoreActions();
    expectOffered(['Swap device']);
    expectNotOffered([
      'Move to stock',
      'Save as preset',
      'Duplicate Core switch',
      'Delete Core switch',
    ]);
    openPart('Connections');
    expect(await screen.findByRole('button', { name: 'Trace Panel A' })).toBeInTheDocument();
    expectOffered(['Hang off a port']);
    expectNotOffered([
      'Add link',
      'Edit link to Panel A',
      'Unlink Panel A',
      'Add group',
      'Make a stack',
      'Connect power',
    ]);
  });

  it.each([
    ['prints the replacement label and exports none for a field seat', fieldSession, false],
    ['prints and exports the replacement label for an owner', signedInSession, true],
  ])('%s after a swap', async (_title, session, exported) => {
    await openAs(session, {
      [`PATCH /api/items/${IDS.switchItem}`]: {
        status: HTTP_STATUS.OK,
        body: { item: switchItem, brokenLinks: 0, brokenFeeds: 0 },
      },
    });
    await openMoreActions();
    fireEvent.click(await screen.findByRole('button', { name: 'Swap device' }));
    fireEvent.submit(screen.getByRole('form', { name: 'Swap device' }));
    const receipt = within(await screen.findByRole('dialog', { name: 'Replacement saved' }));
    expect(receipt.getByRole('link', { name: 'Print label' })).toBeInTheDocument();
    expect(receipt.queryByRole('button', { name: 'Download CSV' }) !== null).toBe(exported);
  });

  it('still offers an owner every one of them', async () => {
    await openAs(signedInSession);
    expect(await screen.findByText('No notes yet.')).toBeInTheDocument();
    expectOffered(['Edit switch', 'Move device', 'Write a note']);
    await openMoreActions();
    expectOffered([
      'Move to stock',
      'Save as preset',
      'Duplicate Core switch',
      'Delete Core switch',
    ]);
    openPart('Connections');
    expect(await screen.findByRole('button', { name: 'Trace Panel A' })).toBeInTheDocument();
    expectOffered([
      'Add link',
      'Edit link to Panel A',
      'Unlink Panel A',
      'Add group',
      'Make a stack',
      'Hang off a port',
      'Connect power',
    ]);
  });
});
