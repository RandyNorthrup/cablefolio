// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS, RECYCLE_BIN_RETENTION_DAYS } from '../../shared/constants.ts';
import { presetPicturePath } from '../api/item-presets.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { expectNotOffered, expectOffered, fieldSession } from '../test-utils/field-seat.tsx';
import {
  baseRoutes,
  IDS,
  panel,
  rack,
  rackPath,
  switchItem,
  signedInSession,
  vlans,
} from '../test-utils/fixtures.ts';
import { openMoreActions } from '../test-utils/more-actions.ts';
import { emptyNotesRoutes } from '../test-utils/notes.ts';
import { stubWideViewport } from '../test-utils/viewport.ts';
import { moved } from './RackPage.tsx';
import type { Item } from '../../shared/schemas/item.ts';
import type { Rack } from '../../shared/schemas/rack.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A 12U rack with a 2U switch over a 1U panel, and an order route that swaps them. */
function reorderableRoutes() {
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    [`GET /api/racks/${IDS.rack}`]: {
      status: HTTP_STATUS.OK,
      body: {
        rack: { ...rack, units: 12 },
        items: [
          { ...switchItem, units: 2 },
          { ...panel, units: 1 },
        ],
        path: rackPath,
      },
    },
    [`PUT /api/racks/${IDS.rack}/order`]: {
      status: HTTP_STATUS.OK,
      body: { items: [panel, switchItem] },
    },
  };
}

const RES_ID = '9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a';
const AT = '2026-09-07T00:00:00.000Z';

/** A reservation of U7–5 held for Ana on the rack. */
function reservation() {
  return {
    id: RES_ID,
    rackId: IDS.rack,
    startUnit: 5,
    endUnit: 7,
    label: 'Future switch',
    owner: 'Ana',
    sortOrder: 0,
    createdAt: AT,
    updatedAt: AT,
  };
}

/** The rack with a 24-port switch mounted, its height set, and one reservation; its Short ID if given. */
function reservedRoutes(identifier = rack.identifier) {
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    [`GET /api/racks/${IDS.rack}`]: {
      status: HTTP_STATUS.OK,
      body: {
        rack: { ...rack, units: 12, identifier },
        items: [{ ...switchItem, units: 2 }],
        reservations: [reservation()],
        path: rackPath,
      },
    },
  };
}

/** The reserved rack plus the duplicate and delete routes the copy/paste/delete tests need. */
function copyDeleteRoutes() {
  return {
    ...reservedRoutes(),
    [`POST /api/items/${IDS.switchItem}/duplicate`]: {
      status: HTTP_STATUS.CREATED,
      body: { item: { id: IDS.panel } },
    },
    [`DELETE /api/items/${IDS.switchItem}`]: { status: HTTP_STATUS.NO_CONTENT },
  };
}

/** Confirm the delete dialog and assert the switch was deleted on the server. */
async function confirmDeleteSwitch(api: ReturnType<typeof fakeApi>) {
  const dialog = await screen.findByRole('dialog', { name: 'Delete Core switch?' });
  // A deleted device goes to the recycle bin, so the sheet says where, not "for good".
  expect(dialog.textContent).toContain(
    `It stays in the recycle bin for ${String(RECYCLE_BIN_RETENTION_DAYS)} days, where it can be restored.`,
  );
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
  await waitFor(() => {
    expect(
      api.calls.some(
        (call) => call.method === 'DELETE' && call.path === `/api/items/${IDS.switchItem}`,
      ),
    ).toBe(true);
  });
}

/**
 * An empty 12U rack with nothing reserved yet (`changes` laid over it), its
 * page open on the reserve form; the fake API, so a test can read the POST.
 */
async function openReserveForm(changes: Partial<Rack> = {}) {
  const api = fakeApi({
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    [`GET /api/racks/${IDS.rack}`]: {
      status: HTTP_STATUS.OK,
      body: {
        rack: { ...rack, units: 12, ...changes },
        items: [],
        reservations: [],
        path: rackPath,
      },
    },
    [`POST /api/racks/${IDS.rack}/reservations`]: {
      status: HTTP_STATUS.CREATED,
      body: { reservation: reservation() },
    },
  });
  render(<App initialPath={`/racks/${IDS.rack}`} />);
  expect(await screen.findByText(/No units reserved/u)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Reserve units' }));
  return api;
}

describe('moved', () => {
  it('moves an id to a new position', () => {
    expect(moved(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moved(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moved(['a'], 5, 0)).toEqual(['a']);
  });
});

describe('RackPage', () => {
  it('shows the rack contents in order and reorders with the arrows', async () => {
    const api = fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      [`GET /api/racks/${IDS.rack}`]: {
        status: HTTP_STATUS.OK,
        body: { rack, items: [switchItem, panel], path: rackPath },
      },
      [`PUT /api/racks/${IDS.rack}/order`]: {
        status: HTTP_STATUS.OK,
        body: { items: [panel, switchItem] },
      },
    });
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    const list = await screen.findByRole('list', { name: 'Mounted devices' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Core switch');
    expect(rows[1]).toHaveTextContent('Panel A');
    expect(screen.getByRole('button', { name: 'Move Core switch up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Panel A down' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Move Core switch down' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PUT')?.body).toEqual({
        itemIds: [IDS.panel, IDS.switchItem],
      });
    });
  });

  it('offers rack-only parts when adding to a rack', async () => {
    fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      [`GET /api/racks/${IDS.rack}`]: {
        status: HTTP_STATUS.OK,
        body: { rack, items: [], path: rackPath },
      },
    });
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    expect(await screen.findByText(/Nothing mounted yet/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add device' }));
    // The same wide sheet a room's Add device opens, its short fields paired.
    expect(screen.getByRole('dialog', { name: 'Add device' }).className).toContain('wide');
    const options = within(screen.getByLabelText('Type'))
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toContain('Patch panel');
    expect(options).toContain('Shelf');
  });

  it('undoes and redoes a reorder in the rack editor', async () => {
    const api = fakeApi(reorderableRoutes());
    const lastOrder = () =>
      api.calls.findLast((call) => call.method === 'PUT')?.body as { itemIds: string[] };
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    await screen.findByRole('list', { name: 'Rack elevation' });
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Move Core switch down' }));
    await waitFor(() => {
      expect(lastOrder()).toEqual({ itemIds: [IDS.panel, IDS.switchItem] });
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => {
      expect(lastOrder()).toEqual({ itemIds: [IDS.switchItem, IDS.panel] });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    await waitFor(() => {
      expect(lastOrder()).toEqual({ itemIds: [IDS.panel, IDS.switchItem] });
    });
  });

  it('draws the elevation above the list and reorders from it', async () => {
    const api = fakeApi(reorderableRoutes());
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    expect(await screen.findByRole('list', { name: 'Rack elevation' })).toBeInTheDocument();
    // The note on the list sits beside its heading, not among the section's
    // controls with Add device, nor on a line of its own above the rack.
    const contents = screen.getByRole('region', { name: /^Rack contents/u });
    const heading = within(contents).getByRole('heading', { level: 2, name: /^Rack contents/u });
    const help = within(contents).getByRole('button', { name: 'Help: the rack list' });
    expect(heading.nextElementSibling).toContainElement(help);
    expect(
      within(contents).getByRole('button', { name: 'Add device' }).parentElement,
    ).not.toContainElement(help);
    expect(screen.getByText('Height').nextElementSibling).toHaveTextContent('12U');
    expect(screen.getByLabelText('Core switch, 2U, U12–11')).toBeInTheDocument();
    expect(screen.getByText(/3 of 12U in use/u)).toHaveTextContent('9U free at the bottom');
    fireEvent.click(screen.getByRole('button', { name: 'Move Panel A up' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PUT')?.body).toEqual({
        itemIds: [IDS.panel, IDS.switchItem],
      });
    });
  });

  it('adds a device from the palette and places it in the rack', async () => {
    const NEW_ID = '7a7a7a7a-7a7a-4a7a-8a7a-7a7a7a7a7a7a';
    const api = fakeApi({
      ...reorderableRoutes(),
      [`POST /api/racks/${IDS.rack}/items`]: {
        status: HTTP_STATUS.CREATED,
        body: { item: { ...panel, id: NEW_ID, type: 'ups', name: 'UPS 1' } },
      },
    });
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    await screen.findByRole('list', { name: 'Rack elevation' });
    const palette = screen.getByRole('toolbar', { name: 'Device palette' });
    fireEvent.click(within(palette).getByRole('button', { name: 'Add UPS' }));
    // The drop reuses the create path, naming the device for its type.
    await waitFor(() => {
      const post = api.calls.find(
        (call) => call.method === 'POST' && call.path === `/api/racks/${IDS.rack}/items`,
      );
      expect(post?.body).toMatchObject({ type: 'ups', name: 'UPS 1' });
    });
    // Then it is ordered into the rack — a click adds it at the bottom.
    await waitFor(() => {
      expect(api.calls.findLast((call) => call.method === 'PUT')?.body).toEqual({
        itemIds: [IDS.switchItem, IDS.panel, NEW_ID],
      });
    });
  });

  it('offers the same Place-anyway override when a device is dragged onto a reserved span', async () => {
    const NEW_ID = '7b7b7b7b-7b7b-4b7b-8b7b-7b7b7b7b7b7b';
    const api = fakeApi({
      ...reservedRoutes(),
      [`POST /api/racks/${IDS.rack}/items`]: {
        status: HTTP_STATUS.CONFLICT,
        body: {
          error: 'conflict',
          message: 'U7–5 is reserved for Future switch. Place it anyway to override.',
        },
      },
      [`POST /api/racks/${IDS.rack}/items?allowReserved=true`]: {
        status: HTTP_STATUS.CREATED,
        body: { item: { ...panel, id: NEW_ID, type: 'ups', name: 'UPS 1' } },
      },
      [`PUT /api/racks/${IDS.rack}/order`]: {
        status: HTTP_STATUS.OK,
        body: { items: [switchItem] },
      },
    });
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    await screen.findByRole('list', { name: 'Rack elevation' });
    fireEvent.click(
      within(screen.getByRole('toolbar', { name: 'Device palette' })).getByRole('button', {
        name: 'Add UPS',
      }),
    );
    // The clash is offered as the same override the add form uses, then placed.
    const dialog = await screen.findByRole('dialog', { name: 'Place on reserved units?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Place anyway' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.path.includes('allowReserved=true'))).toBe(true);
    });
    // Once placed, it is ordered into the rack after the existing device.
    await waitFor(() => {
      expect(api.calls.findLast((call) => call.method === 'PUT')?.body).toEqual({
        itemIds: [IDS.switchItem, NEW_ID],
      });
    });
  });

  it('shows the rack type and role in the header', async () => {
    fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      [`GET /api/racks/${IDS.rack}`]: {
        status: HTTP_STATUS.OK,
        body: {
          rack: { ...rack, kind: 'cabinet', role: 'MDF' },
          items: [],
          reservations: [],
          path: rackPath,
        },
      },
    });
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    expect(await screen.findByText('Type')).toBeInTheDocument();
    expect(screen.getByText('Type').nextElementSibling).toHaveTextContent('Cabinet');
    expect(screen.getByText('Role').nextElementSibling).toHaveTextContent('MDF');
  });

  it('lists a reservation, draws it on the elevation, and releases it', async () => {
    const api = fakeApi({
      ...reservedRoutes(),
      [`DELETE /api/reservations/${RES_ID}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    const reserved = await screen.findByRole('list', { name: 'Reserved units' });
    expect(within(reserved).getByText('Future switch')).toBeInTheDocument();
    expect(within(reserved).getByText('Held for Ana')).toBeInTheDocument();
    // The band is drawn on the elevation, distinct from a real device.
    expect(screen.getByLabelText('Reserved U7–5: Future switch for Ana')).toBeInTheDocument();

    fireEvent.click(within(reserved).getByRole('button', { name: 'Release U7–5' }));
    const dialog = await screen.findByRole('dialog', { name: 'Release U7–5?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Release' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    });
  });

  it('draws the rack as the page canvas, with nothing mounted yet', async () => {
    stubWideViewport();
    fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      [`GET /api/racks/${IDS.rack}`]: {
        status: HTTP_STATUS.OK,
        body: { rack: { ...rack, units: 12 }, items: [], reservations: [], path: rackPath },
      },
    });
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    // The drawing is the canvas, not something below the list: an empty rack
    // still shows its frame and its free units, so a device can be placed.
    const canvas = await screen.findByRole('region', { name: 'Rack drawing' });
    expect(within(canvas).getByRole('list', { name: 'Rack elevation' })).toBeInTheDocument();
    // The list of what is mounted is the panel beneath it, not the main view.
    const panel = screen.getByRole('region', { name: 'Mounted devices' });
    expect(within(panel).getByText(/Nothing mounted yet/u)).toBeInTheDocument();
    expect(within(canvas).queryByText(/Nothing mounted yet/u)).not.toBeInTheDocument();
  });

  it('wears the model’s product picture in the mounted list, not the type icon', async () => {
    const PRESET_ID = 'eeee1111-eeee-4eee-8eee-eeeeeeee1111';
    const modelled = { ...switchItem, model: 'USW-24-PoE' };
    const preset = {
      id: PRESET_ID,
      name: 'UniFi USW-24-PoE',
      type: 'switch' as const,
      make: 'Ubiquiti',
      model: 'USW-24-PoE',
      units: 1,
      details: {},
      extras: [],
      pictureUpdatedAt: AT,
      createdBy: IDS.owner,
      username: 'randy',
      createdAt: AT,
      updatedAt: AT,
    };
    fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      'GET /api/presets': { status: HTTP_STATUS.OK, body: { presets: [preset] } },
      [`GET ${presetPicturePath(preset)}`]: {
        status: HTTP_STATUS.OK,
        text: 'png-bytes',
        contentType: 'image/png',
      },
      [`GET /api/racks/${IDS.rack}`]: {
        status: HTTP_STATUS.OK,
        body: { rack, items: [modelled, panel], path: rackPath },
      },
    });
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    const list = await screen.findByRole('list', { name: 'Mounted devices' });
    const rows = within(list).getAllByRole('listitem');
    await waitFor(() => {
      expect(rows[0]?.querySelector('img[data-device="picture"]')).toHaveAttribute(
        'src',
        `data:image/png;base64,${btoa('png-bytes')}`,
      );
    });
    // The panel's model has no picture, so it keeps its line icon.
    expect(rows[1]?.querySelector('img[data-device="picture"]')).toBeNull();
    expect(rows[1]?.querySelector('svg[data-icon="panel"]')).not.toBeNull();
  });

  it('lights the ports of the VLAN chosen beside the drawing, until none is', async () => {
    fakeApi({
      ...reorderableRoutes(),
      [`GET /api/properties/${IDS.property}/vlans`]: { status: HTTP_STATUS.OK, body: { vlans } },
    });
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    const choice = await screen.findByRole('combobox', { name: 'Highlight VLAN' });
    const staff = await within(choice).findByRole('option', { name: '10 · Staff (1 port)' });
    const port = () =>
      screen
        .getByRole('img', { name: 'Core switch ports' })
        .querySelector('[data-port="1"]')
        ?.getAttribute('class');
    expect(port()).not.toContain('lit');
    fireEvent.change(choice, { target: { value: staff.getAttribute('value') } });
    expect(port()).toContain('lit');
    fireEvent.change(choice, { target: { value: '' } });
    expect(port()).not.toContain('lit');
  });

  it('offers no VLAN to light when no port of the rack carries one', async () => {
    fakeApi({
      ...reorderableRoutes(),
      [`GET /api/racks/${IDS.rack}`]: {
        status: HTTP_STATUS.OK,
        body: { rack, items: [panel], path: rackPath },
      },
    });
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    expect(await screen.findByRole('list', { name: 'Mounted devices' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Highlight VLAN' })).not.toBeInTheDocument();
  });

  it('finds a mounted device by a tag, its own or that of what it holds', async () => {
    const shelf: Item = { ...panel, id: IDS.ups, name: 'Shelf 1', type: 'shelf', details: {} };
    const held: Item = {
      ...panel,
      id: IDS.ap,
      name: 'Modem',
      type: 'modem_ont',
      parentItemId: IDS.ups,
    };
    const tagged = (id: string) => ({
      type: 'item',
      id,
      responsible: null,
      tags: [
        {
          id: IDS.drop,
          name: 'Leased',
          color: 'blue',
          createdAt: rack.createdAt,
          updatedAt: rack.updatedAt,
        },
      ],
    });
    fakeApi({
      ...reorderableRoutes(),
      'GET /api/annotations': {
        status: HTTP_STATUS.OK,
        body: { nodes: [tagged(IDS.switchItem), tagged(IDS.ap)] },
      },
      [`GET /api/racks/${IDS.rack}`]: {
        status: HTTP_STATUS.OK,
        body: { rack, items: [switchItem, panel, shelf, held], path: rackPath },
      },
    });
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    const list = await screen.findByRole('list', { name: 'Mounted devices' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(await within(list).findByText('Leased')).toBeInTheDocument();
    const find = screen.getByRole('searchbox', { name: 'Filter by name, tag, or person' });
    fireEvent.change(find, { target: { value: 'leased' } });
    const left = within(screen.getByRole('list', { name: 'Mounted devices' }));
    expect(left.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      `/items/${IDS.switchItem}`,
      `/items/${IDS.ups}`,
    ]);
    // Up and down count every device, so they wait until all are listed again.
    expect(screen.queryByRole('button', { name: /^Move /u })).not.toBeInTheDocument();
    fireEvent.change(find, { target: { value: 'nothing like it' } });
    expect(screen.getByText('No devices match these filters.')).toBeInTheDocument();
    fireEvent.change(find, { target: { value: '' } });
    expect(screen.getByRole('button', { name: 'Move Panel A up' })).toBeEnabled();
  });

  it('peeks at a device on the rack with the card the map uses', async () => {
    fakeApi(reorderableRoutes());
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    const elevation = await screen.findByRole('list', { name: 'Rack elevation' });
    const block = within(elevation).getByLabelText(/^Core switch, 2U/u);
    // The card needs the client index and the links, each its own request; a
    // hover before they land is ignored by design, so it is retried until then.
    const card = await waitFor(() => {
      fireEvent.mouseOver(block);
      return screen.getByRole('tooltip');
    });
    // The same facts, in the same order, that the map shows for this device:
    // the kind line, then where it sits.
    expect(card).toHaveTextContent('Core switch');
    expect(card).toHaveTextContent('Switch');
    expect(card).toHaveTextContent('Rack 1');
    expect(card).toHaveTextContent('10.0.0.2');
    fireEvent.mouseOut(block);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('reserves a range of units from the form', async () => {
    const api = await openReserveForm();
    fireEvent.change(screen.getByLabelText('Reserved for'), { target: { value: 'Future switch' } });
    fireEvent.change(screen.getByLabelText('Lowest unit'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('Highest unit'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reserve units' }));
    await waitFor(() => {
      const post = api.calls.find((call) => call.path.endsWith('/reservations'));
      expect(post?.body).toMatchObject({ startUnit: 5, endUnit: 7, label: 'Future switch' });
    });
  });

  it('takes a reservation in the numbers of a rack counted from the top and stores it from the bottom', async () => {
    const api = await openReserveForm({ numbering: 'top' });
    // The fields name the rack's own ends; the bottom-up words are not offered.
    expect(screen.queryByLabelText('Lowest unit')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Reserved for'), { target: { value: 'Future switch' } });
    fireEvent.change(screen.getByLabelText('Top unit'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Bottom unit'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reserve units' }));
    // U1–3 from the top of a 12U rack is stored as units 10..12 from the bottom.
    await waitFor(() => {
      const post = api.calls.find((call) => call.path.endsWith('/reservations'));
      expect(post?.body).toMatchObject({ startUnit: 10, endUnit: 12, label: 'Future switch' });
    });
  });

  it('opens the desktop inspector and copies, pastes, and deletes a device', async () => {
    stubWideViewport();
    const api = fakeApi(copyDeleteRoutes());
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    const inspector = await screen.findByRole('complementary', { name: 'Rack inspector' });
    // Nothing is chosen yet, so there is nothing to copy or delete.
    expect(screen.getByRole('button', { name: 'Copy device' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete device' })).toBeDisabled();

    // Selecting a device shows its settings and enables copy/paste/delete.
    fireEvent.click(screen.getByRole('button', { name: 'Settings for Core switch' }));
    expect(within(inspector).getByRole('heading', { name: 'Core switch' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Copy device' }));
    fireEvent.click(screen.getByRole('button', { name: 'Paste device' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.path.endsWith('/duplicate'))).toBe(true);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Delete device' }));
    await confirmDeleteSwitch(api);
  });

  it('copies, pastes, and deletes the selected device by keyboard', async () => {
    stubWideViewport();
    const api = fakeApi(copyDeleteRoutes());
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    await screen.findByRole('list', { name: 'Rack elevation' });
    fireEvent.click(screen.getByRole('button', { name: 'Settings for Core switch' }));
    // Ctrl+C then Ctrl+V duplicates the selected device.
    fireEvent.keyDown(document.body, { key: 'c', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: 'v', ctrlKey: true });
    await waitFor(() => {
      expect(api.calls.some((call) => call.path.endsWith('/duplicate'))).toBe(true);
    });
    // Delete asks first, then removes it.
    fireEvent.keyDown(document.body, { key: 'Delete' });
    await confirmDeleteSwitch(api);
  });

  it('keeps its shortcuts to the part that shows the drawing', async () => {
    stubWideViewport();
    const api = fakeApi(copyDeleteRoutes());
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    await screen.findByRole('list', { name: 'Rack elevation' });
    fireEvent.click(screen.getByRole('button', { name: 'Settings for Core switch' }));
    // The device stays chosen while another part of the rack is open.
    fireEvent.click(screen.getByRole('link', { name: 'History' }));
    await waitFor(() => {
      expect(screen.queryByRole('list', { name: 'Rack elevation' })).not.toBeInTheDocument();
    });
    fireEvent.keyDown(document.body, { key: 'Delete' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // Ctrl+C there copies the words chosen on the page, not the device.
    expect(fireEvent.keyDown(document.body, { key: 'c', ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(document.body, { key: 'd', ctrlKey: true })).toBe(true);
    expect(api.calls.some((call) => call.path.endsWith('/duplicate'))).toBe(false);
  });

  it('opens a device’s settings beside the drawing on a wide screen, and Close puts them away', async () => {
    stubWideViewport();
    fakeApi(reorderableRoutes());
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    const inspector = await screen.findByRole('complementary', { name: 'Rack inspector' });
    const choose = screen.getByRole('button', { name: 'Settings for Core switch' });
    // No form stands open until a device is chosen.
    expect(within(inspector).queryByRole('form')).not.toBeInTheDocument();
    expect(choose).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(choose);
    const settings = within(inspector).getByRole('region', { name: 'Core switch' });
    expect(within(settings).getByLabelText('Name')).toHaveValue('Core switch');
    expect(choose).toHaveAttribute('aria-pressed', 'true');
    // Beside the drawing, not a sheet over it.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Rack elevation' })).toBeInTheDocument();

    // Another device's settings take their place, filled in from that device.
    fireEvent.click(screen.getByRole('button', { name: 'Settings for Panel A' }));
    expect(
      within(inspector).queryByRole('region', { name: 'Core switch' }),
    ).not.toBeInTheDocument();
    const next = within(inspector).getByRole('region', { name: 'Panel A' });
    expect(within(next).getByLabelText('Name')).toHaveValue('Panel A');

    fireEvent.click(within(next).getByRole('button', { name: 'Close settings' }));
    expect(within(inspector).queryByRole('form')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Settings for Panel A' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    // What is mounted stays listed beneath, chosen or not.
    expect(within(inspector).getByRole('list', { name: 'Mounted devices' })).toBeInTheDocument();
  });

  it('saves a device from the settings beside the drawing, then puts them away', async () => {
    stubWideViewport();
    const api = fakeApi({
      ...reorderableRoutes(),
      [`PATCH /api/items/${IDS.switchItem}`]: {
        status: HTTP_STATUS.OK,
        body: { item: { ...switchItem, name: 'Main switch' }, brokenLinks: 0 },
      },
    });
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    const inspector = await screen.findByRole('complementary', { name: 'Rack inspector' });
    fireEvent.click(screen.getByRole('button', { name: 'Settings for Core switch' }));
    fireEvent.change(within(inspector).getByLabelText('Name'), {
      target: { value: 'Main switch' },
    });
    fireEvent.submit(within(inspector).getByRole('form', { name: 'Save device' }));
    await waitFor(() => {
      expect(
        api.calls.find(
          (call) => call.method === 'PATCH' && call.path === `/api/items/${IDS.switchItem}`,
        )?.body,
      ).toMatchObject({ name: 'Main switch' });
    });
    await waitFor(() => {
      expect(within(inspector).queryByRole('form')).not.toBeInTheDocument();
    });
  });

  it('offers no settings beside the drawing on a phone, where a device opens its own page', async () => {
    fakeApi(reorderableRoutes());
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    const list = await screen.findByRole('list', { name: 'Mounted devices' });
    expect(screen.queryByRole('button', { name: /^Settings for/u })).not.toBeInTheDocument();
    expect(within(list).getByRole('link', { name: /Core switch/u })).toHaveAttribute(
      'href',
      `/items/${IDS.switchItem}`,
    );
  });

  it('lists each mounted device with the units it sits in, and says which are at the back', async () => {
    const heldId = '7c7c7c7c-7c7c-4c7c-8c7c-7c7c7c7c7c7c';
    fakeApi({
      ...reorderableRoutes(),
      [`GET /api/racks/${IDS.rack}`]: {
        status: HTTP_STATUS.OK,
        body: {
          rack: { ...rack, units: 12 },
          items: [
            { ...switchItem, units: 2 },
            { ...panel, units: 1, locationNote: 'Behind the door' },
            { ...panel, id: IDS.ups, type: 'shelf', name: 'Shelf', details: {}, face: 'back' },
            { ...switchItem, id: heldId, name: 'Mini switch', parentItemId: IDS.ups },
          ],
          path: rackPath,
        },
      },
    });
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    const list = await screen.findByRole('list', { name: 'Mounted devices' });
    const rows = within(list).getAllByRole('listitem');
    // What a shelf holds is not mounted itself, so it has no row of its own.
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('U12–11');
    expect(rows[1]).toHaveTextContent('U10');
    expect(rows[1]).toHaveTextContent('Patch panel · Behind the door');
    // The back is filled from the top on its own; only the back is said.
    expect(rows[2]).toHaveTextContent('U12');
    expect(rows[2]).toHaveTextContent('Back · Shelf');
    expect(rows[0]).not.toHaveTextContent('Back');
  });

  it('edits the rack from its header, keeping its Short ID', async () => {
    stubWideViewport();
    const api = fakeApi({
      // The rack has its own Short ID, which a save of another field must keep.
      ...reservedRoutes('RK02'),
      [`PATCH /api/racks/${IDS.rack}`]: {
        status: HTTP_STATUS.OK,
        body: { rack: { ...rack, units: 12 } },
      },
    });
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit rack' }));
    const sheet = screen.getByRole('dialog', { name: 'Edit rack' });
    fireEvent.change(within(sheet).getByLabelText('Role'), { target: { value: 'IDF' } });
    fireEvent.submit(within(sheet).getByRole('form', { name: 'Save rack' }));
    await waitFor(() => {
      expect(
        api.calls.find((call) => call.method === 'PATCH' && call.path === `/api/racks/${IDS.rack}`)
          ?.body,
      ).toMatchObject({ role: 'IDF', identifier: 'RK02' });
    });
  });

  it('edits a reservation from its row', async () => {
    const api = fakeApi({
      ...reservedRoutes(),
      [`PATCH /api/reservations/${RES_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { reservation: { ...reservation(), label: 'Spare gear' } },
      },
    });
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    const reserved = await screen.findByRole('list', { name: 'Reserved units' });
    fireEvent.click(within(reserved).getByRole('button', { name: 'Edit U7–5' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit reservation U7–5' });
    fireEvent.change(within(dialog).getByLabelText('Reserved for'), {
      target: { value: 'Spare gear' },
    });
    fireEvent.submit(within(dialog).getByRole('form', { name: 'Save reservation' }));
    await waitFor(() => {
      expect(
        api.calls.find(
          (call) => call.method === 'PATCH' && call.path === `/api/reservations/${RES_ID}`,
        )?.body,
      ).toMatchObject({ label: 'Spare gear' });
    });
  });

  it('offers a clear override when a device lands on a reserved span', async () => {
    const api = fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      [`GET /api/racks/${IDS.rack}`]: {
        status: HTTP_STATUS.OK,
        body: {
          rack: { ...rack, units: 12 },
          items: [],
          reservations: [reservation()],
          path: rackPath,
        },
      },
      [`POST /api/racks/${IDS.rack}/items`]: {
        status: HTTP_STATUS.CONFLICT,
        body: {
          error: 'conflict',
          message: 'U7–5 is reserved for Future switch. Place it anyway to override.',
        },
      },
      [`POST /api/racks/${IDS.rack}/items?allowReserved=true`]: {
        status: HTTP_STATUS.CREATED,
        body: { item: switchItem },
      },
    });
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add device' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'New device' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add device', hidden: false }));
    // The clash is offered as an override, not a field error.
    const dialog = await screen.findByRole('dialog', { name: 'Place on reserved units?' });
    expect(within(dialog).getByText(/reserved for Future switch/u)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Place anyway' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.path.includes('allowReserved=true'))).toBe(true);
    });
  });
});

describe('RackPage for a field seat', () => {
  /** The 12U rack as `session` sees it, once its contents are listed. */
  async function openAs(session: Record<string, unknown>) {
    fakeApi({
      ...reorderableRoutes(),
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: session },
    });
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    await screen.findByRole('heading', { level: 1, name: 'Rack 1' });
  }

  it('offers a field seat a device to add, and no arranging, copying, or rack edit', async () => {
    await openAs(fieldSession);
    expect(await screen.findByRole('list', { name: 'Mounted devices' })).toBeInTheDocument();
    expectOffered(['Add device']);
    expectNotOffered([
      'Edit rack',
      'Move Core switch down',
      'Move Panel A up',
      'Undo',
      'Redo',
      'Add a device set',
      'Reserve units',
    ]);
    await openMoreActions();
    expectNotOffered(['Duplicate Rack 1', 'Delete Rack 1']);
  });

  it('on a desktop, gives a field seat no copy, paste, or delete, and the rack form not at all', async () => {
    stubWideViewport();
    await openAs(fieldSession);
    expect(await screen.findByRole('list', { name: 'Mounted devices' })).toBeInTheDocument();
    expectNotOffered(['Copy device', 'Paste device', 'Delete device', 'Edit rack', 'Save rack']);
    // A device's facts are its to edit, so choosing one still opens its settings.
    fireEvent.click(screen.getByRole('button', { name: 'Settings for Core switch' }));
    const inspector = screen.getByRole('complementary', { name: 'Rack inspector' });
    expect(within(inspector).getByRole('button', { name: 'Save device' })).toBeInTheDocument();
  });

  it('still offers an owner the rack’s arranging and edit actions', async () => {
    stubWideViewport();
    await openAs(signedInSession);
    expect(await screen.findByRole('list', { name: 'Mounted devices' })).toBeInTheDocument();
    expectOffered(['Edit rack', 'Move Core switch down', 'Undo', 'Copy device', 'Delete device']);
    fireEvent.click(screen.getByRole('button', { name: 'Edit rack' }));
    expect(
      within(screen.getByRole('dialog', { name: 'Edit rack' })).getByRole('button', {
        name: 'Save rack',
      }),
    ).toBeInTheDocument();
  });
});
