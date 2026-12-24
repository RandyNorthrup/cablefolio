// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { BLANK_LINK_DETAILS } from '../../shared/schemas/connection.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { fieldSession } from '../test-utils/field-seat.tsx';
import {
  baseRoutes,
  connection,
  drop,
  fixtureRooms,
  IDS,
  panel,
  rackPath,
  signedInSession,
  switchItem,
  tree,
  treeWithRackItems,
  vlans,
} from '../test-utils/fixtures.ts';
import { expectCardPerRowOnPhone } from '../test-utils/stacked-table.ts';
import { stubWideViewport } from '../test-utils/viewport.ts';
import type { ClientTree } from '../../shared/schemas/responses.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  // Whether the side panels are shown is remembered on the device.
  localStorage.clear();
});

const HEADER_ROWS = 1;
const itemPath = [
  ...rackPath,
  { type: 'item' as const, id: IDS.switchItem, name: switchItem.name },
];

function routes() {
  return {
    ...baseRoutes(),
    [`GET /api/items/${IDS.switchItem}`]: {
      status: HTTP_STATUS.OK,
      body: { item: switchItem, path: itemPath },
    },
  };
}

/** The route that accepts a port-map save. */
function savePortsRoute() {
  return {
    [`PATCH /api/items/${IDS.switchItem}`]: {
      status: HTTP_STATUS.OK,
      body: { item: switchItem, brokenLinks: 0 },
    },
  };
}

/** Open the switch's ports page and switch on the Edit mode so the table shows. */
async function openSwitchEditor() {
  render(<App initialPath={`/items/${IDS.switchItem}/ports`} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit ports' }));
}

/** The fixture tree with its drop landing on `port` of the item `id`. */
function treeWithDropOn(id: string, port: number): ClientTree {
  const { property, closet, desk } = fixtureRooms();
  const landed = { ...drop, fromNode: { type: 'item' as const, id, port } };
  return {
    ...tree,
    properties: [{ ...property, rooms: [{ ...closet, rooms: [{ ...desk, drops: [landed] }] }] }],
  };
}

/** The panel's ports page: the switch on the front of port 12, a run on its rear. */
function panelRoutes() {
  return {
    ...baseRoutes(),
    [`GET /api/items/${IDS.panel}`]: {
      status: HTTP_STATUS.OK,
      body: {
        item: panel,
        path: [...rackPath, { type: 'item', id: IDS.panel, name: panel.name }],
      },
    },
    [`GET /api/clients/${IDS.client}/tree`]: {
      status: HTTP_STATUS.OK,
      body: treeWithDropOn(IDS.panel, 12),
    },
  };
}

describe('PortsPage', () => {
  it('draws the faceplate as the page canvas, the switch in the header, the table under it', async () => {
    fakeApi(routes());
    render(<App initialPath={`/items/${IDS.switchItem}/ports`} />);
    const canvas = await screen.findByRole('region', { name: 'Port faceplate' });
    expect(
      within(canvas).getByRole('group', { name: 'Core switch faceplate' }),
    ).toBeInTheDocument();
    // The switch into editing is the page's own action, not part of the editor…
    const editor = screen.getByRole('group', { name: 'Ports editor' });
    const edit = screen.getByRole('button', { name: 'Edit ports' });
    expect(edit).toHaveAttribute('aria-pressed', 'false');
    expect(editor).not.toContainElement(edit);
    // …the list to read stands under the faceplate, in its column…
    expect(canvas).toContainElement(screen.getByRole('region', { name: /^Port table/u }));
    expect(within(canvas).getByRole('table', { name: 'Port map' })).toBeInTheDocument();
    // …and the table to type in has the whole width below the editor.
    fireEvent.click(edit);
    const panel = screen.getByRole('region', { name: /^Port table/u });
    expect(within(panel).getByRole('table', { name: 'Port map' })).toBeInTheDocument();
    expect(within(panel).getByLabelText('Port 1 label')).toBeInTheDocument();
    expect(editor).not.toContainElement(panel);
    const done = screen.getByRole('button', { name: 'Done editing' });
    expect(done).toHaveAttribute('aria-pressed', 'true');
    // Done editing puts the list back.
    fireEvent.click(done);
    expect(screen.queryByLabelText('Port 1 label')).not.toBeInTheDocument();
    expect(within(canvas).getByRole('table', { name: 'Port map' })).toBeInTheDocument();
  });

  it('shows a drop holding a port, an empty filter result, and discards edits', async () => {
    fakeApi({
      ...routes(),
      [`GET /api/clients/${IDS.client}/tree`]: {
        status: HTTP_STATUS.OK,
        body: treeWithDropOn(IDS.switchItem, 2),
      },
    });
    render(<App initialPath={`/items/${IDS.switchItem}/ports`} />);
    // The table to type in is the Edit mode; until then the ports are a list to read.
    fireEvent.click(await screen.findByRole('button', { name: 'Edit ports' }));
    const table = await screen.findByRole('table', { name: 'Port map' });
    expect(await within(table).findByText('Run D-01 to Under the desk')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Link port 2' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unlink port 2' })).not.toBeInTheDocument();
    expect(
      await screen.findByText('2 of 24 ports in use · 22 free · 1 with a run landed, not linked'),
    ).toBeInTheDocument();
    // How many the table shows is the count beside its heading.
    expect(screen.getByRole('heading', { level: 2, name: /^Port table/u })).toHaveTextContent('24');

    fireEvent.change(screen.getByLabelText('Port 3 label'), { target: { value: 'Printer' } });
    expect(screen.getByLabelText('Port 3 label')).toHaveValue('Printer');
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(screen.getByLabelText('Port 3 label')).toHaveValue('');

    fireEvent.change(screen.getByLabelText('Filter ports'), { target: { value: 'zzz' } });
    expect(screen.getByText('No ports match the filter.')).toBeInTheDocument();
  });

  it('says that edits are not saved once the table is closed, and lists what is recorded', async () => {
    const api = fakeApi({ ...routes(), ...savePortsRoute() });
    await openSwitchEditor();
    fireEvent.change(await screen.findByLabelText('Port 3 label'), {
      target: { value: 'Printer' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Done editing' }));
    // The list is what is recorded, so the word typed is not in it yet…
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.queryByText('Printer')).not.toBeInTheDocument();
    // …and what was typed is neither lost nor left unsaid.
    expect(screen.getByText(/^Your port edits are not saved yet\./u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save ports' }));
    await waitFor(() => {
      expect(screen.queryByText(/^Your port edits are not saved yet\./u)).not.toBeInTheDocument();
    });
    expect(JSON.stringify(api.calls.find((call) => call.method === 'PATCH')?.body)).toContain(
      'Printer',
    );
  });

  it('shows every port with its label and what holds it, narrowing only on request', async () => {
    fakeApi(routes());
    render(<App initialPath={`/items/${IDS.switchItem}/ports`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Core switch ports' }),
    ).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit ports' }));
    const table = await screen.findByRole('table', { name: 'Port map' });
    expect(within(table).getAllByRole('row')).toHaveLength(24 + HEADER_ROWS);
    expect(await within(table).findByText('Panel A port 12')).toBeInTheDocument();
    expect(screen.getByLabelText('Port 1 label')).toHaveValue('AP Lobby');
    // A port's selects are field boxes like its label, not bare chevrons.
    expect(screen.getByLabelText('Port 1 connector').className).toContain('input');
    expect(screen.getByRole('button', { name: 'Unlink port 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Link port 2' })).toBeInTheDocument();
    expect(screen.getByText('1 of 24 ports in use · 23 free')).toBeInTheDocument();
    // How many the table shows is the count beside its heading.
    const heading = screen.getByRole('heading', { level: 2, name: /^Port table/u });
    expect(heading).toHaveTextContent('Port table24');

    fireEvent.click(screen.getByRole('button', { name: 'In use' }));
    expect(within(table).getAllByRole('row')).toHaveLength(1 + HEADER_ROWS);
    expect(heading).toHaveTextContent('Port table1');
    fireEvent.click(screen.getByRole('button', { name: 'Free' }));
    expect(within(table).getAllByRole('row')).toHaveLength(23 + HEADER_ROWS);
    expect(heading).toHaveTextContent('Port table23');
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    fireEvent.change(screen.getByLabelText('Filter ports'), { target: { value: 'lobby' } });
    expect(within(table).getAllByRole('row')).toHaveLength(1 + HEADER_ROWS);
  });

  it('saves edited labels and PoE as the item ports', async () => {
    const api = fakeApi({ ...routes(), ...savePortsRoute() });
    await openSwitchEditor();
    expect(await screen.findByRole('button', { name: 'Save ports' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Port 3 label'), { target: { value: 'Printer' } });
    // PoE is a mode now: choosing one turns the backward-compatible flag on.
    fireEvent.change(screen.getByLabelText('Port 3 PoE mode'), { target: { value: 'auto' } });
    // Duplex rides beside the speed; a blank one sends nothing.
    fireEvent.change(screen.getByLabelText('Port 3 duplex'), { target: { value: 'full' } });
    // Watts are a column of their own; a blank one sends nothing, a figure sends a number.
    expect(
      within(screen.getByRole('table', { name: 'Port map' })).getByRole('columnheader', {
        name: 'PoE W',
      }),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Port 3 PoE W'), { target: { value: '15.4' } });
    fireEvent.change(screen.getByLabelText('Port 4 PoE W'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save ports' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toMatchObject({
        type: 'switch',
        details: {
          portCount: 24,
          ports: [
            { number: 1, label: 'AP Lobby', vlan: '10', connectedTo: 'AP-1', poe: true },
            {
              number: 3,
              label: 'Printer',
              vlan: '',
              connectedTo: '',
              poe: true,
              poeWatts: 15.4,
              duplex: 'full',
            },
            { number: 4, label: '', vlan: '', connectedTo: '', poe: false, poeWatts: 7 },
          ],
        },
      });
    });
    const sent = api.calls.find((call) => call.method === 'PATCH')?.body as {
      details: { ports: Record<string, unknown>[] };
    };
    expect(sent.details.ports[0]).not.toHaveProperty('poeWatts');
  });

  it('records the module in an SFP cage and saves it with the port', async () => {
    const api = fakeApi({ ...routes(), ...savePortsRoute() });
    await openSwitchEditor();
    await screen.findByRole('button', { name: 'Save ports' });
    // A copper jack takes no module; a cage does.
    expect(screen.queryByRole('button', { name: /module in port 24$/u })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Port 24 connector'), { target: { value: 'SFP+' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add module in port 24' }));
    const sheet = await screen.findByRole('dialog', { name: 'Module in port 24' });
    fireEvent.change(within(sheet).getByLabelText('Standard'), { target: { value: '10GBASE-LR' } });
    fireEvent.change(within(sheet).getByLabelText('Wavelength'), { target: { value: '1310 nm' } });
    fireEvent.change(within(sheet).getByLabelText('Part number'), {
      target: { value: 'SFP-10GLR-31' },
    });
    fireEvent.change(within(sheet).getByLabelText('Serial'), { target: { value: ' F2210 ' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Keep module' }));
    // The cell names the standard once the row holds it.
    expect(
      await screen.findByRole('button', { name: '10GBASE-LR module in port 24' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save ports' }));
    await waitFor(() => {
      const sent = api.calls.find((call) => call.method === 'PATCH')?.body as {
        details: { ports: { number: number; module?: unknown }[] };
      };
      expect(sent.details.ports.find((port) => port.number === 24)?.module).toEqual({
        standard: '10GBASE-LR',
        partNumber: 'SFP-10GLR-31',
        serial: 'F2210',
        wavelength: '1310 nm',
        vendor: '',
      });
      // A port without one sends none.
      expect(sent.details.ports.find((port) => port.number === 1)).not.toHaveProperty('module');
    });
  });

  it('links a free port to a device within reach and unlinks a held one', async () => {
    const api = fakeApi({
      ...routes(),
      [`POST /api/clients/${IDS.client}/connections`]: {
        status: HTTP_STATUS.CREATED,
        body: { connection },
      },
      [`DELETE /api/connections/${connection.id}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    render(<App initialPath={`/items/${IDS.switchItem}/ports`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit ports' }));
    await screen.findByRole('button', { name: 'Unlink port 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Link port 2' }));
    const select = await screen.findByLabelText('Link to');
    const labels = within(select)
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(labels).toContain('Panel A · Server closet · Rack 1 · Ethernet cable');
    fireEvent.change(select, { target: { value: `cable:${IDS.panel}` } });
    const otherPort = screen.getByLabelText('Port on Panel A');
    const ports = within(otherPort)
      .getAllByRole('option')
      .map((option) => option.textContent);
    // A patch cable from a device takes the panel's A side; a held port is not offered.
    expect(ports).toContain('Port 1 (A side)');
    expect(ports.some((label) => label.startsWith('Port 12'))).toBe(false);
    fireEvent.change(otherPort, { target: { value: '1' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Link' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
        a: { itemId: IDS.switchItem, port: 2, position: null },
        b: { itemId: IDS.panel, port: 1, position: null },
        medium: 'cable',
        fiberMode: null,
        termination: 'rj45',
        dropId: null,
        ...BLANK_LINK_DETAILS,
        notes: '',
      });
    });

    // Unlinking asks first, naming the port and what it is joined to.
    fireEvent.click(screen.getByRole('button', { name: 'Unlink port 1' }));
    const confirm = screen.getByRole('dialog', { name: 'Unlink port 1?' });
    expect(confirm).toHaveTextContent('This removes the link on port 1: Panel A port 12');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Unlink port 1' }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Unlink port 1?' })).getByRole('button', {
        name: 'Unlink',
      }),
    );
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    });
  });

  it('offers reachable devices as drop targets for dragging a port onto', async () => {
    fakeApi(routes());
    render(<App initialPath={`/items/${IDS.switchItem}/ports`} />);
    // The device's own faceplate is drawn, plus the reachable panel as a target.
    const plate = await screen.findByRole('group', { name: 'Core switch faceplate' });
    const targets = await screen.findByRole('list', { name: 'Patch to a device within reach' });
    expect(within(targets).getByText('Panel A')).toBeInTheDocument();
    expect(within(targets).getByRole('group', { name: 'Panel A faceplate' })).toBeInTheDocument();
    // The device's own faceplate comes first in the page, so the phone's one
    // column leads with it rather than with what it can be patched to.
    expect(plate.compareDocumentPosition(targets) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // A free port is a real, labeled drag handle (a11y), not a bare square; the
    // per-port Link sheet stays for the keyboard and precision path.
    const port = within(plate).getByRole('button', { name: /^Port 2: free/u });
    expect(port).toHaveAttribute('aria-roledescription', 'draggable');
  });

  it('traces a port through the panel it is patched to', async () => {
    fakeApi(routes());
    render(<App initialPath={`/items/${IDS.switchItem}/ports`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit ports' }));
    await screen.findByRole('button', { name: 'Unlink port 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Trace port 1' }));
    const trace = await screen.findByRole('list', { name: 'Cable trace' });
    const hops = within(trace).getAllByRole('listitem');
    expect(hops).toHaveLength(2);
    expect(hops[0]).toHaveTextContent('Core switch port 1');
    expect(hops[1]).toHaveTextContent('Panel A port 12 (A side)');
    expect(within(trace).getByRole('link', { name: 'Panel A' })).toHaveAttribute(
      'href',
      `/items/${IDS.panel}`,
    );
  });

  it("shows a panel port's front patch and rear run, and unlinks either side", async () => {
    const api = fakeApi({
      ...panelRoutes(),
      [`DELETE /api/connections/${connection.id}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    render(<App initialPath={`/items/${IDS.panel}/ports`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit ports' }));
    const table = await screen.findByRole('table', { name: 'Port map' });
    const row = within(table).getAllByRole('row')[12]!;
    await waitFor(() => {
      expect(row).toHaveTextContent('Front: Core switch port 1 · Rear: Run D-01 to Under the desk');
    });
    expect(within(row).queryByRole('button', { name: 'Link port 12' })).not.toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { name: 'Trace port 12' }));
    const trace = await screen.findByRole('list', { name: 'Cable trace' });
    expect(
      within(trace)
        .getAllByRole('listitem')
        .map((hop) => hop.textContent),
    ).toEqual([
      'via D-01D-01 to Under the desk, not patched at the far end',
      'Panel A port 12',
      'Core switch port 1',
    ]);
    fireEvent.click(within(row).getByRole('button', { name: 'Unlink front of port 12' }));
    const confirm = screen.getByRole('dialog', { name: 'Unlink port 12?' });
    expect(confirm).toHaveTextContent('This removes the link on port 12 (A side):');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Unlink' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    });
  });

  it('sets VLAN and label across a Shift-selected range of ports in one action', async () => {
    const api = fakeApi({ ...routes(), ...savePortsRoute() });
    await openSwitchEditor();
    // Pick ports 13–15 by Shift-clicking the two ends on the faceplate.
    const plate = screen.getByRole('group', { name: 'Core switch faceplate' });
    fireEvent.click(within(plate).getByRole('button', { name: /^Port 13:/u }), { shiftKey: true });
    fireEvent.click(within(plate).getByRole('button', { name: /^Port 15:/u }), { shiftKey: true });
    expect(screen.getByText('Editing ports 13–15 (3 ports).')).toBeInTheDocument();
    // No link sheet opened from a Shift-click; the ports read as selected.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within(plate).getByRole('button', { name: /^Port 14: free, selected$/u })).toBeVisible();

    // Set a VLAN and a label across them, then apply.
    fireEvent.click(screen.getByLabelText('Set VLAN'));
    fireEvent.change(screen.getByLabelText('VLAN'), { target: { value: '30' } });
    fireEvent.click(screen.getByLabelText('Set label'));
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Cam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply to ports 13–15' }));

    // The per-port rows now carry the applied values, and a port outside the
    // range is untouched.
    expect(screen.getByLabelText('Port 13 VLAN')).toHaveValue('30');
    expect(screen.getByLabelText('Port 15 label')).toHaveValue('Cam');
    expect(screen.getByLabelText('Port 16 VLAN')).toHaveValue('');

    fireEvent.click(screen.getByRole('button', { name: 'Save ports' }));
    await waitFor(() => {
      const sent = api.calls.find((call) => call.method === 'PATCH')?.body as {
        details: { ports: { number: number; vlan: string; label: string }[] };
      };
      const ranged = sent.details.ports
        .filter((port) => port.number >= 13 && port.number <= 15)
        .map((port) => [port.number, port.vlan, port.label]);
      expect(ranged).toEqual([
        [13, '30', 'Cam'],
        [14, '30', 'Cam'],
        [15, '30', 'Cam'],
      ]);
    });
  });

  it('suggests the property’s VLAN tags, names the one it knows, and still saves a free tag', async () => {
    const api = fakeApi({
      ...routes(),
      [`GET /api/properties/${IDS.property}/vlans`]: { status: HTTP_STATUS.OK, body: { vlans } },
      ...savePortsRoute(),
    });
    await openSwitchEditor();
    const cell = await screen.findByLabelText('Port 1 VLAN');
    // Every tag of the property is offered, each shown with its name.
    const suggestions = document.querySelector('datalist');
    expect(cell).toHaveAttribute('list', suggestions?.id);
    expect(
      [...(suggestions?.querySelectorAll('option') ?? [])].map(
        (option) => `${option.value}=${option.label}`,
      ),
    ).toEqual(['10=10 · Staff', '20=20 · Cameras']);
    // Port 1 carries VLAN 10, so the table's name for it is shown beside the cell.
    const table = screen.getByRole('table', { name: 'Port map' });
    const [, firstRow] = within(table).getAllByRole('row');
    expect(firstRow).toHaveTextContent('Staff');
    // The faceplate says it too.
    expect(
      within(screen.getByRole('group', { name: 'Core switch faceplate' })).getByLabelText(
        /^Port 1:/u,
      ),
    ).toHaveAccessibleName(expect.stringContaining('VLAN 10 · Staff'));

    // A tag the table has never heard of is still recorded: the map takes
    // what is really installed.
    fireEvent.change(screen.getByLabelText('Port 3 VLAN'), { target: { value: '999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save ports' }));
    await waitFor(() => {
      const sent = api.calls.find((call) => call.method === 'PATCH')?.body as {
        details: { ports: { number: number; vlan: string }[] };
      };
      expect(sent.details.ports.find((port) => port.number === 3)?.vlan).toBe('999');
    });
  });
});

/** The text of each cell of a table's body, a row at a time. */
function bodyCells(table: HTMLElement): (string | null)[][] {
  return within(table)
    .getAllByRole('row')
    .slice(HEADER_ROWS)
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    );
}

describe('PortsPage list of ports to read', () => {
  /** The switch with a trunk, a port that is switched off, and one that only names a far end. */
  const documented = {
    ...switchItem,
    details: {
      ...switchItem.details,
      ports: [
        {
          number: 1,
          label: 'AP Lobby',
          vlan: '10',
          connectedTo: 'AP-1',
          poe: true,
          poeMode: 'auto',
          poeWatts: 13.5,
          speed: '1G',
        },
        {
          number: 3,
          label: 'Uplink',
          vlan: '20',
          mode: 'trunk',
          taggedVlans: '10, 40',
          connectedTo: 'Carrier box',
          poe: false,
          speed: '10G',
        },
        {
          number: 4,
          label: 'Old camera',
          vlan: '999',
          connectedTo: '',
          poe: false,
          enabled: false,
        },
      ],
    },
  };

  function documentedRoutes() {
    return {
      ...routes(),
      [`GET /api/items/${IDS.switchItem}`]: {
        status: HTTP_STATUS.OK,
        body: { item: documented, path: itemPath },
      },
      [`GET /api/properties/${IDS.property}/vlans`]: { status: HTTP_STATUS.OK, body: { vlans } },
    };
  }

  it('reads the ports in use first, each with what is on it, and nothing to type in', async () => {
    fakeApi(documentedRoutes());
    render(<App initialPath={`/items/${IDS.switchItem}/ports`} />);
    const table = await screen.findByRole('table', { name: 'Port map' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Port', 'Label', 'Connected to', 'VLAN', 'Speed', 'PoE', 'Actions']);
    // The link and the VLAN's name arrive with the client's links and the property's table.
    await waitFor(() => {
      expect(bodyCells(table)).toEqual([
        ['1', 'AP Lobby', 'Panel A port 12', '10 Staff', '1G', 'Auto, 13.5 W', 'Trace'],
      ]);
    });
    expect(screen.getByRole('button', { name: 'In use' })).toHaveAttribute('aria-pressed', 'true');
    // The far end is a link to its own page.
    expect(within(table).getByRole('link', { name: 'Panel A' })).toHaveAttribute(
      'href',
      `/items/${IDS.panel}`,
    );
    expect(within(table).queryByRole('textbox')).not.toBeInTheDocument();
    expect(within(table).queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save ports' })).not.toBeInTheDocument();
    expectCardPerRowOnPhone(table);
  });

  it('says what a free port is set to: a trunk’s tags, a far end by name, a port switched off', async () => {
    fakeApi(documentedRoutes());
    render(<App initialPath={`/items/${IDS.switchItem}/ports`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'All' }));
    const table = screen.getByRole('table', { name: 'Port map' });
    await waitFor(() => {
      expect(bodyCells(table).slice(1, 4)).toEqual([
        ['2', '', '', '', '', '', 'Link'],
        ['3', 'Uplink', 'Carrier box', '20 Cameras, tagged 10, 40', '10G', '', 'Link'],
        // A tag the property's table does not know stands as it was typed.
        ['4', 'Old cameraDisabled', '', '999', '', '', 'Link'],
      ]);
    });
    expect(bodyCells(table)).toHaveLength(24);
    fireEvent.change(screen.getByLabelText('Filter ports'), { target: { value: 'uplink' } });
    expect(bodyCells(table)).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('Filter ports'), { target: { value: 'zzz' } });
    expect(screen.getByText('No ports match the filter.')).toBeInTheDocument();
  });

  it('links a free port and traces a held one without going into Edit ports', async () => {
    fakeApi(routes());
    render(<App initialPath={`/items/${IDS.switchItem}/ports`} />);
    const table = await screen.findByRole('table', { name: 'Port map' });
    fireEvent.click(await within(table).findByRole('button', { name: 'Trace port 1' }));
    const trace = await screen.findByRole('dialog', { name: 'Trace port 1' });
    expect(
      within(within(trace).getByRole('list', { name: 'Cable trace' }))
        .getAllByRole('listitem')
        .map((hop) => hop.textContent),
    ).toEqual(['Core switch port 1', 'Panel A port 12 (A side)']);
    fireEvent.click(within(trace).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // A port with nothing on it has nothing to trace, and a held one no room for a link.
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(within(table).queryByRole('button', { name: 'Trace port 2' })).not.toBeInTheDocument();
    expect(within(table).queryByRole('button', { name: 'Link port 1' })).not.toBeInTheDocument();
    fireEvent.click(within(table).getByRole('button', { name: 'Link port 2' }));
    expect(screen.getByRole('dialog', { name: 'Link port 2' })).toBeInTheDocument();
  });

  it('lists every port of a device with nothing connected yet, rather than an empty list', async () => {
    fakeApi({
      ...routes(),
      [`GET /api/clients/${IDS.client}/connections`]: {
        status: HTTP_STATUS.OK,
        body: { connections: [] },
      },
    });
    render(<App initialPath={`/items/${IDS.switchItem}/ports`} />);
    expect(await screen.findByText('0 of 24 ports in use · 24 free')).toBeInTheDocument();
    expect(bodyCells(screen.getByRole('table', { name: 'Port map' }))).toHaveLength(24);
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('reads a patch panel by its two sides, front and rear', async () => {
    fakeApi(panelRoutes());
    render(<App initialPath={`/items/${IDS.panel}/ports`} />);
    const table = await screen.findByRole('table', { name: 'Port map' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Port', 'Label', 'A side', 'B side', 'Actions']);
    await waitFor(() => {
      expect(bodyCells(table)).toEqual([
        ['12', '', 'Core switch port 1', 'Run D-01 to Under the desk', 'Trace'],
      ]);
    });
    expect(within(table).getByRole('link', { name: 'Core switch' })).toHaveAttribute(
      'href',
      `/items/${IDS.switchItem}`,
    );
  });

  it('shows what was typed for a panel port that nothing is linked to', async () => {
    fakeApi({
      ...baseRoutes(),
      [`GET /api/items/${IDS.panel}`]: {
        status: HTTP_STATUS.OK,
        body: {
          item: {
            ...panel,
            details: {
              ...panel.details,
              ports: [{ number: 5, label: '', vlan: '', connectedTo: 'Alarm panel', poe: false }],
            },
          },
          path: [...rackPath, { type: 'item', id: IDS.panel, name: panel.name }],
        },
      },
    });
    render(<App initialPath={`/items/${IDS.panel}/ports`} />);
    const table = await screen.findByRole('table', { name: 'Port map' });
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    const typed = within(table).getByRole('cell', { name: 'Alarm panel' });
    // The words name no side of the panel, so they stand across both.
    expect(typed).toHaveAttribute('colspan', '2');
  });

  it('lets a field seat trace from the list, and link nothing', async () => {
    fakeApi({
      ...routes(),
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: fieldSession },
    });
    render(<App initialPath={`/items/${IDS.switchItem}/ports`} />);
    const table = await screen.findByRole('table', { name: 'Port map' });
    expect(await within(table).findByRole('button', { name: 'Trace port 1' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(bodyCells(table)).toHaveLength(24);
    expect(within(table).queryByRole('button', { name: /^Link port/u })).not.toBeInTheDocument();
  });
});

describe('PortsPage side panel', () => {
  const PALETTE = { name: 'Devices in reach' };

  it('hides and shows the devices in reach from the header, and has no toggle while editing', async () => {
    stubWideViewport();
    fakeApi(routes());
    render(<App initialPath={`/items/${IDS.switchItem}/ports`} />);
    expect(await screen.findByRole('complementary', PALETTE)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hide panels' }));
    expect(screen.queryByRole('complementary', PALETTE)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show panels' }));
    expect(screen.getByRole('complementary', PALETTE)).toBeInTheDocument();
    // While editing, the table has the whole width: no palette, so nothing to hide.
    fireEvent.click(screen.getByRole('button', { name: 'Edit ports' }));
    expect(screen.queryByRole('complementary', PALETTE)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /panels$/u })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done editing' }));
    expect(screen.getByRole('button', { name: 'Hide panels' })).toBeInTheDocument();
  });

  it.each([
    ['no device is within reach', signedInSession, treeWithRackItems([switchItem])],
    ['the account may not link', fieldSession, tree],
  ])('offers no toggle on a desktop when %s', async (_title, session, body) => {
    stubWideViewport();
    fakeApi({
      ...routes(),
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: session },
      [`GET /api/clients/${IDS.client}/tree`]: { status: HTTP_STATUS.OK, body },
    });
    render(<App initialPath={`/items/${IDS.switchItem}/ports`} />);
    expect(await screen.findByRole('table', { name: 'Port map' })).toBeInTheDocument();
    expect(screen.queryByRole('complementary', PALETTE)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /panels$/u })).not.toBeInTheDocument();
  });

  it('leaves the panel shortcut alone for an account with no panel to hide', async () => {
    stubWideViewport();
    fakeApi({
      ...routes(),
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: fieldSession },
    });
    render(<App initialPath={`/items/${IDS.switchItem}/ports`} />);
    expect(await screen.findByRole('table', { name: 'Port map' })).toBeInTheDocument();
    const stored = JSON.stringify(localStorage);
    fireEvent.keyDown(document.body, { key: 'h', ctrlKey: true });
    expect(JSON.stringify(localStorage)).toBe(stored);
  });

  it('keeps the devices in reach in the phone’s one column, with no toggle', async () => {
    fakeApi(routes());
    render(<App initialPath={`/items/${IDS.switchItem}/ports`} />);
    expect(await screen.findByRole('complementary', PALETTE)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /panels$/u })).not.toBeInTheDocument();
  });
});

describe('PortsPage port menu and keyboard unlink', () => {
  it('opens Connect/Disconnect on a right-click, and Backspace asks to unlink a held port', async () => {
    fakeApi({
      ...routes(),
      [`DELETE /api/connections/${connection.id}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    render(<App initialPath={`/items/${IDS.switchItem}/ports`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit ports' }));
    await screen.findByRole('button', { name: 'Unlink port 1' });
    const plate = screen.getByRole('group', { name: 'Core switch faceplate' });
    const held = within(plate).getByRole('button', { name: /^Port 1:/u });
    // The held port's menu offers Disconnect, which asks first like the table's button.
    fireEvent.contextMenu(held, { clientX: 40, clientY: 50 });
    const menu = screen.getByRole('menu', { name: 'Port 1 actions' });
    expect(within(menu).queryByRole('menuitem', { name: 'Connect…' })).not.toBeInTheDocument();
    // The one link holding the port can be edited from here too.
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Edit link…' }));
    expect(screen.getByRole('dialog', { name: 'Edit link' })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    fireEvent.contextMenu(held, { clientX: 40, clientY: 50 });
    const heldMenu = screen.getByRole('menu', { name: 'Port 1 actions' });
    fireEvent.click(within(heldMenu).getByRole('menuitem', { name: 'Disconnect' }));
    expect(screen.getByRole('dialog', { name: 'Unlink port 1?' })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    // A free port's menu offers Connect, which opens the Link sheet for it.
    const free = within(plate).getByRole('button', { name: /^Port 2:/u });
    fireEvent.contextMenu(free, { clientX: 40, clientY: 50 });
    const freeMenu = screen.getByRole('menu', { name: 'Port 2 actions' });
    expect(
      within(freeMenu).queryByRole('menuitem', { name: 'Disconnect' }),
    ).not.toBeInTheDocument();
    fireEvent.click(within(freeMenu).getByRole('menuitem', { name: 'Connect…' }));
    expect(screen.getByRole('dialog', { name: 'Link port 2' })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    // Backspace on the held port asks; on the free port nothing happens.
    fireEvent.keyDown(free, { key: 'Backspace' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.keyDown(held, { key: 'Backspace' });
    expect(screen.getByRole('dialog', { name: 'Unlink port 1?' })).toBeInTheDocument();
    // The menu key opens the menu beside the port for a keyboard user.
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(held, { key: 'F10', shiftKey: true });
    expect(screen.getByRole('menu', { name: 'Port 1 actions' })).toBeInTheDocument();
  });
});

describe('PortsPage switch table for a field seat', () => {
  /** The proposals a pasted neighbor table makes for `session`, naming the AP on port 3. */
  async function pasteNeighbors(session: Record<string, unknown>) {
    fakeApi({
      ...routes(),
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: session },
    });
    render(<App initialPath={`/items/${IDS.switchItem}/ports`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Paste table' }));
    fireEvent.change(await screen.findByLabelText('CLI output'), {
      target: {
        value: [
          'Device ID           Local Intf     Hold-time  Capability  Port ID',
          'AP-Lobby            Gi1/0/3        120        T           eth0',
        ].join('\n'),
      },
    });
  }

  it('proposes the link to an owner', async () => {
    await pasteNeighbors(signedInSession);
    expect(screen.getByRole('checkbox', { name: /^Link port 3 to AP Lobby/u })).toBeInTheDocument();
  });

  it('lets a field seat paste the table for its labels and proposes no link', async () => {
    await pasteNeighbors(fieldSession);
    expect(screen.queryByRole('checkbox', { name: /^Link port/u })).not.toBeInTheDocument();
  });
});
