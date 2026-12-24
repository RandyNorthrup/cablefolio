// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { expectNotOffered, expectOffered, fieldSession } from '../test-utils/field-seat.tsx';
import {
  ap,
  baseRoutes,
  drop,
  fixtureRooms,
  IDS,
  rack,
  room,
  roomPath,
  subRoom,
  tree,
  signedInSession,
} from '../test-utils/fixtures.ts';
import { openMoreActions } from '../test-utils/more-actions.ts';
import { emptyNotesRoutes, emptyAttachmentRoutes, emptyPhotoRoutes } from '../test-utils/notes.ts';
import { roomRoutes } from '../test-utils/page-routes.ts';
import { PLAN_IDS, planAttachment, planPin, planRoutes } from '../test-utils/plans.ts';
import { stubWideViewport } from '../test-utils/viewport.ts';
import type { Floor } from '../../shared/schemas/plan-floor.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const MEZZANINE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccc04';
const GONE_FLOOR_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccc05';

/** A room with no device of its own, and a 12U rack with two 2U devices in it. */
function rackedRoomRoutes() {
  const { property, closet } = fixtureRooms();
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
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
                racks: closet.racks.map((entry) => ({
                  ...entry,
                  rack: { ...entry.rack, units: 12 },
                  items: entry.items.map((item) => ({ ...item, units: 2 })),
                })),
              },
            ],
          },
        ],
      },
    },
    [`GET /api/rooms/${IDS.room}`]: {
      status: HTTP_STATUS.OK,
      body: {
        room,
        rooms: [subRoom],
        racks: [{ ...rack, units: 12 }],
        items: [],
        drops: [],
        path: roomPath,
      },
    },
  };
}

describe('RoomPage', () => {
  it('lists items, racks, drops, and sub-rooms with their pages', async () => {
    fakeApi(roomRoutes());
    render(<App initialPath={`/rooms/${IDS.room}`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Server closet' }),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Devices' })).getByRole('link'),
    ).toHaveTextContent('AP Lobby');
    expect(within(screen.getByRole('list', { name: 'Racks' })).getByRole('link')).toHaveTextContent(
      '18 in · Wall',
    );
    expect(
      within(screen.getByRole('list', { name: 'Cable runs' })).getByRole('link'),
    ).toHaveTextContent('Cat6 · 75 ft');
    expect(
      within(screen.getByRole('list', { name: 'Sub-rooms' })).getByRole('link'),
    ).toHaveAttribute('href', `/rooms/${IDS.subRoom}`);
    // An installed item has no chip.
    expect(screen.getByRole('list', { name: 'Devices' })).not.toHaveTextContent('Installed');
  });

  it('leads the header path line with the room’s ancestors and ends it on its own ID', async () => {
    fakeApi({
      ...roomRoutes(),
      [`GET /api/rooms/${IDS.room}`]: {
        status: HTTP_STATUS.OK,
        body: {
          room: { ...room, identifier: 'RM01' },
          rooms: [],
          racks: [],
          items: [],
          drops: [],
          path: [
            { ...roomPath[0]!, identifier: 'CL329' },
            { ...roomPath[1]!, identifier: 'PR01' },
            { ...roomPath[2]!, identifier: 'RM01' },
          ],
        },
      },
    });
    render(<App initialPath={`/rooms/${IDS.room}`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Server closet' }),
    ).toBeInTheDocument();
    // The whole path is said once, in the header; its last segment is the room.
    expect(screen.getByLabelText('Short ID path')).toHaveTextContent('CL329/PR01/RM01');
    expect(screen.getByLabelText('Short ID')).toHaveTextContent('RM01');
    expect(screen.getAllByText('CL329/PR01/', { exact: false })).toHaveLength(1);
  });

  it('draws each row list as a table on a desktop, a fact to a column', async () => {
    stubWideViewport();
    // A column no row records is left out, so a second device records what the
    // access point does not, the rack a height, and the sub-room a floor.
    const camera = {
      ...ap,
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccc03',
      type: 'camera' as const,
      name: 'Door cam',
      model: 'G5 Bullet',
      ipAddress: '10.0.0.40',
      details: {},
    };
    fakeApi({
      ...roomRoutes(),
      [`GET /api/rooms/${IDS.room}`]: {
        status: HTTP_STATUS.OK,
        body: {
          room,
          rooms: [{ ...subRoom, floor: '2' }],
          racks: [{ ...rack, units: 12 }],
          items: [ap, camera],
          drops: [drop],
          path: roomPath,
        },
      },
    });
    render(<App initialPath={`/rooms/${IDS.room}`} />);
    const items = await screen.findByRole('table', { name: 'Devices' });
    expect(
      within(items)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Device', 'Type', 'Model', 'IP address']);
    const [, itemRow, cameraRow] = within(items).getAllByRole('row');
    expect(itemRow).toBeDefined();
    expect(
      within(itemRow!)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['AP Lobby', 'Access point', '—', '—']);
    expect(
      within(cameraRow!)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['Door cam', 'Camera', 'G5 Bullet', '10.0.0.40']);
    expect(within(itemRow!).getByRole('link', { name: /AP Lobby/u })).toHaveAttribute(
      'href',
      `/items/${IDS.ap}`,
    );
    // The table replaces the rows; the two are never drawn side by side.
    expect(screen.queryByRole('list', { name: 'Devices' })).not.toBeInTheDocument();
    // A rack's size and how full it is are columns of their own, and a run's
    // cable and length are too — the same facts the phone line joins.
    expect(
      within(await screen.findByRole('table', { name: 'Racks' }))
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Rack', 'Size', 'Units in use']);
    const drops = await screen.findByRole('table', { name: 'Cable runs' });
    const [, dropRow] = within(drops).getAllByRole('row');
    expect(
      within(dropRow!)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['D-01', 'Cat6', '75 ft']);
    expect(
      within(await screen.findByRole('table', { name: 'Sub-rooms' }))
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Sub-room', 'Floor']);
  });

  it('keeps the tappable rows on a phone, with the facts joined under the name', async () => {
    fakeApi(roomRoutes());
    render(<App initialPath={`/rooms/${IDS.room}`} />);
    const items = await screen.findByRole('list', { name: 'Devices' });
    expect(within(items).getByRole('link')).toHaveTextContent('AP LobbyAccess point');
    expect(screen.queryByRole('table', { name: 'Devices' })).not.toBeInTheDocument();
  });

  it('leaves out a column no row records, and the table with it when none is left', async () => {
    stubWideViewport();
    fakeApi(roomRoutes());
    render(<App initialPath={`/rooms/${IDS.room}`} />);
    const items = await screen.findByRole('table', { name: 'Devices' });
    // The access point records no model and no address.
    expect(
      within(items)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Device', 'Type']);
    // The sub-room is on no floor, which was all its table had to say.
    expect(screen.getByRole('list', { name: 'Sub-rooms' })).toHaveTextContent('Under the desk');
    expect(screen.queryByRole('table', { name: 'Sub-rooms' })).not.toBeInTheDocument();
  });

  it('shows the one shared card on a device row and a run row, and none on a rack row', async () => {
    fakeApi(roomRoutes());
    render(<App initialPath={`/rooms/${IDS.room}`} />);
    const device = within(await screen.findByRole('list', { name: 'Devices' })).getByRole('link');
    // The card needs the client's index, which arrives with the tree.
    const card = await waitFor(() => {
      fireEvent.mouseOver(device);
      return screen.getByRole('tooltip');
    });
    // The kind line, then where it sits: the order every surface shows.
    expect(card).toHaveTextContent('AP Lobby');
    expect(card).toHaveTextContent('Access point');
    expect(card).toHaveTextContent('Under the desk');
    fireEvent.mouseOut(device);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    const run = within(screen.getByRole('list', { name: 'Cable runs' })).getByRole('link');
    fireEvent.mouseOver(run);
    const runCard = screen.getByRole('tooltip');
    expect(runCard).toHaveTextContent('D-01');
    expect(runCard).toHaveTextContent('Cable run');
    expect(runCard).toHaveTextContent('Under the desk');
    fireEvent.mouseOut(run);

    // A rack is not a node the card describes, so its row says nothing new.
    fireEvent.mouseOver(within(screen.getByRole('list', { name: 'Racks' })).getByRole('link'));
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('chips an item row whose status is not the norm', async () => {
    fakeApi({
      ...roomRoutes(),
      [`GET /api/rooms/${IDS.room}`]: {
        status: HTTP_STATUS.OK,
        body: {
          room,
          rooms: [],
          racks: [],
          items: [{ ...ap, status: 'retired' }],
          drops: [],
          path: roomPath,
        },
      },
    });
    render(<App initialPath={`/rooms/${IDS.room}`} />);
    const row = within(await screen.findByRole('list', { name: 'Devices' })).getByRole('link');
    expect(row).toHaveTextContent('AP LobbyRetired');
  });

  it('adds an item; rack-only parts are not offered in a room', async () => {
    const api = fakeApi({
      ...roomRoutes(),
      [`POST /api/rooms/${IDS.room}/items`]: { status: HTTP_STATUS.CREATED, body: { item: ap } },
    });
    render(<App initialPath={`/rooms/${IDS.room}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add device' }));
    const type = screen.getByLabelText('Type');
    const options = within(type)
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(options).toContain('Access point');
    expect(options).not.toContain('Patch panel');

    fireEvent.change(type, { target: { value: 'camera' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Front door cam' } });
    fireEvent.change(screen.getByLabelText('Resolution'), { target: { value: '4K' } });
    fireEvent.click(screen.getByLabelText('PoE powered'));
    fireEvent.submit(screen.getByRole('form', { name: 'Add device' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toMatchObject({
        type: 'camera',
        name: 'Front door cam',
        details: { resolution: '4K', poe: true },
        extras: [],
      });
    });
  });

  it('adds a drop linked to a device in the property', async () => {
    const api = fakeApi({
      ...roomRoutes(),
      [`POST /api/rooms/${IDS.room}/drops`]: { status: HTTP_STATUS.CREATED, body: { drop } },
    });
    render(<App initialPath={`/rooms/${IDS.room}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add cable run' }));
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'D-02' } });
    fireEvent.change(screen.getByLabelText('Length'), { target: { value: '30' } });
    const origin = await screen.findByLabelText('Comes from');
    await waitFor(() => {
      expect(within(origin).getAllByRole('option').length).toBeGreaterThan(1);
    });
    fireEvent.change(origin, { target: { value: `item:${IDS.panel}` } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add cable run' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toMatchObject({
        label: 'D-02',
        lengthValue: 30,
        lengthUnit: 'ft',
        fromNode: { type: 'item', id: IDS.panel },
      });
    });
  });

  it('shows how much of each rack is in use when its height is known', async () => {
    fakeApi(rackedRoomRoutes());
    render(<App initialPath={`/rooms/${IDS.room}`} />);
    const racks = await screen.findByRole('list', { name: 'Racks' });
    await waitFor(() => {
      expect(racks).toHaveTextContent('18 in · Wall · 4 of 12U');
    });
  });

  it('says the devices are in a rack when it lists none of its own', async () => {
    fakeApi(rackedRoomRoutes());
    render(<App initialPath={`/rooms/${IDS.room}`} />);
    expect(await screen.findByText('Every device in this room is in a rack.')).toBeInTheDocument();
    expect(screen.queryByText('No devices in this room.')).toBeNull();
  });

  it('draws the room’s racks side by side at one scale with one face switch', async () => {
    const { property, closet } = fixtureRooms();
    const second = {
      ...rack,
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccc01',
      name: 'Rack 2',
      units: 24,
    };
    const rearPanel = {
      ...ap,
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccc02',
      type: 'patch_panel' as const,
      name: 'Rear panel',
      roomId: null,
      rackId: second.id,
      face: 'back' as const,
      units: 1,
      details: { portCount: 24 },
    };
    fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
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
                  racks: [
                    ...closet.racks.map((entry) => ({
                      ...entry,
                      rack: { ...entry.rack, units: 12 },
                    })),
                    { rack: second, items: [rearPanel] },
                  ],
                },
              ],
            },
          ],
        },
      },
      [`GET /api/rooms/${IDS.room}`]: {
        status: HTTP_STATUS.OK,
        body: {
          room,
          rooms: [],
          racks: [{ ...rack, units: 12 }, second],
          items: [],
          drops: [],
          path: roomPath,
        },
      },
    });
    render(<App initialPath={`/rooms/${IDS.room}`} />);
    // The list is the default; the row is one press away.
    expect(await screen.findByRole('list', { name: 'Racks' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Racks side by side' })).not.toBeInTheDocument();
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Show racks as' })).getByRole('button', {
        name: 'Side by side',
      }),
    );
    const row = await screen.findByRole('list', { name: 'Racks side by side' });
    // Each rack is titled, links to its page, and draws its own elevation.
    expect(within(row).getByRole('link', { name: 'Rack 1' })).toHaveAttribute(
      'href',
      `/racks/${IDS.rack}`,
    );
    expect(within(row).getByRole('link', { name: 'Rack 2' })).toHaveAttribute(
      'href',
      `/racks/${second.id}`,
    );
    expect(within(row).getAllByRole('list', { name: 'Rack elevation' })).toHaveLength(2);
    // Each draws its own height on the one U scale: 12 rows beside 24.
    expect(within(row).getByText(/of 12U in use/u)).toBeInTheDocument();
    expect(within(row).getByText(/of 24U in use/u)).toBeInTheDocument();
    // Read-only: nothing to place or select.
    expect(within(row).queryByRole('button', { name: /Settings for/u })).not.toBeInTheDocument();
    expect(
      within(row).queryByRole('button', { name: /Add a device here/u }),
    ).not.toBeInTheDocument();
    // One switch turns every rack; no rack carries a switch of its own.
    expect(screen.getAllByRole('group', { name: /Rack face/u })).toHaveLength(1);
    expect(within(row).getByRole('img', { name: 'Core switch ports' })).toBeInTheDocument();
    expect(within(row).queryByRole('img', { name: 'Rear panel ports' })).not.toBeInTheDocument();
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Rack face for every rack' })).getByRole('button', {
        name: 'Back',
      }),
    );
    expect(within(row).getByRole('img', { name: 'Rear panel ports' })).toBeInTheDocument();
    expect(within(row).queryByRole('img', { name: 'Core switch ports' })).not.toBeInTheDocument();
  });

  it.each([
    ['the floor drawn for it', MEZZANINE_ID, 'Mezzanine'],
    ['its own label while it is on no drawn floor', null, 'Upstairs'],
    ['its own label when the floor it names is gone', GONE_FLOOR_ID, 'Upstairs'],
  ])('places a sub-room on %s', async (_title, floorId, shown) => {
    const mezzanine: Floor = {
      id: MEZZANINE_ID,
      propertyId: IDS.property,
      name: 'Mezzanine',
      kind: 'floor',
      level: 1,
      sortOrder: 0,
      underlayAttachmentId: null,
      width: 1000,
      height: 750,
      scale: null,
      alignment: null,
      createdAt: room.createdAt,
      updatedAt: room.updatedAt,
    };
    const { property } = fixtureRooms();
    fakeApi({
      ...roomRoutes(),
      [`GET /api/clients/${IDS.client}/tree`]: {
        status: HTTP_STATUS.OK,
        body: { ...tree, properties: [{ ...property, floors: [mezzanine] }] },
      },
      [`GET /api/rooms/${IDS.room}`]: {
        status: HTTP_STATUS.OK,
        body: {
          room,
          rooms: [{ ...subRoom, floorId, floor: 'Upstairs' }],
          racks: [],
          items: [],
          drops: [],
          path: roomPath,
        },
      },
    });
    render(<App initialPath={`/rooms/${IDS.room}`} />);
    // The drawn floors come with the client's tree, as the cable used does.
    expect(await screen.findByText('75 ft')).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Sub-rooms' })).getByRole('link'),
    ).toHaveTextContent(`Under the deskFloor: ${shown}`);
  });

  it('shows the room’s floor plan with its pins on a part of its own', async () => {
    fakeApi({
      ...roomRoutes(),
      ...planRoutes('rooms', IDS.room, [planAttachment()], [planPin()]),
    });
    render(<App initialPath={`/rooms/${IDS.room}/plan`} />);
    const section = await screen.findByRole('region', { name: 'Floor plan' });
    // The plan is its own request, which settles after the section is drawn.
    expect(await within(section).findByAltText('Floor plan: Ground floor')).toHaveAttribute(
      'src',
      `/api/attachments/${PLAN_IDS.ground}/file`,
    );
    expect(await within(section).findByRole('link', { name: 'Open Core switch' })).toHaveAttribute(
      'href',
      `/items/${IDS.switchItem}`,
    );
    expect(within(section).queryByText(/No floor plan yet/u)).not.toBeInTheDocument();
  });

  it('offers a plan to add when the room has none', async () => {
    fakeApi({ ...roomRoutes(), ...planRoutes('rooms', IDS.room, []) });
    render(<App initialPath={`/rooms/${IDS.room}/plan`} />);
    const section = await screen.findByRole('region', { name: 'Floor plan' });
    expect(await within(section).findByText(/No floor plan yet/u)).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Add a plan' })).toBeInTheDocument();
    expect(within(section).queryByAltText(/^Floor plan:/u)).not.toBeInTheDocument();
  });
});

describe('RoomPage for a field seat', () => {
  /** One part of the room as `session` sees it. */
  function openAs(session: Record<string, unknown>, part = '') {
    fakeApi({
      ...roomRoutes(),
      ...emptyAttachmentRoutes(),
      ...emptyPhotoRoutes(),
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: session },
    });
    return render(<App initialPath={`/rooms/${IDS.room}${part}`} />);
  }

  it('offers a field seat devices and runs to add, and nothing that reshapes the room', async () => {
    const overview = openAs(fieldSession);
    expect(await screen.findByText('No notes yet.')).toBeInTheDocument();
    expectOffered(['Add device', 'Add cable run', 'Add runs from a pattern']);
    expectNotOffered(['Edit room', 'Add rack', 'Add sub-room', 'Import devices', 'Write a note']);
    await openMoreActions();
    expectNotOffered(['Duplicate Server closet', 'Move Server closet', 'Delete Server closet']);
    overview.unmount();

    const plan = openAs(fieldSession, '/plan');
    expect(await screen.findByText('No floor plan yet.')).toBeInTheDocument();
    expectNotOffered(['Add a plan']);
    plan.unmount();

    openAs(fieldSession, '/files');
    expect(await screen.findByRole('button', { name: 'Add photo' })).toBeInTheDocument();
    expect(await screen.findByText('No files yet.')).toBeInTheDocument();
    expectNotOffered(['Add file']);
  });

  it('still offers an owner the room’s edit actions', async () => {
    const overview = openAs(signedInSession);
    expect(await screen.findByText('No notes yet.')).toBeInTheDocument();
    expectOffered(['Edit room', 'Add rack', 'Add sub-room', 'Import devices', 'Write a note']);
    await openMoreActions();
    expectOffered(['Duplicate Server closet', 'Move Server closet', 'Delete Server closet']);
    overview.unmount();

    const plan = openAs(signedInSession, '/plan');
    expect(await screen.findByText('No floor plan yet.', { exact: false })).toBeInTheDocument();
    expectOffered(['Add a plan']);
    plan.unmount();

    openAs(signedInSession, '/files');
    expect(await screen.findByText('No files yet.')).toBeInTheDocument();
    expectOffered(['Add photo', 'Add file']);
  });
});
