// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FILES_ZIP_MAX_BYTES, HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import {
  CHECKLIST_IDS,
  checklistTemplates,
  commissioning,
  commissioningSummary,
} from '../test-utils/checklists.ts';
import { emptyContactsRoutes } from '../test-utils/contacts.ts';
import { fakeApi } from '../test-utils/fake-api.ts';
import { expectNotOffered, expectOffered, fieldSession } from '../test-utils/field-seat.tsx';
import {
  baseRoutes,
  IDS,
  property,
  propertyPath,
  room,
  signedInSession,
  switchItem,
} from '../test-utils/fixtures.ts';
import { openMoreActions } from '../test-utils/more-actions.ts';
import { emptyNotesRoutes, emptyAttachmentRoutes, emptyPhotoRoutes } from '../test-utils/notes.ts';
import { openPart, openSettled, sectionNames } from '../test-utils/record-parts.ts';
import { stubWideViewport } from '../test-utils/viewport.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Everything the property page reads, with the fixture property's rooms. */
function propertyRoutes(rooms = [room]) {
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    ...emptyContactsRoutes(),
    [`GET /api/properties/${IDS.property}`]: {
      status: HTTP_STATUS.OK,
      body: { property, rooms, path: propertyPath },
    },
  };
}

const PAGE = `/properties/${IDS.property}`;

/** A device of the property that nobody has put in a room or a rack yet. */
function unplaced(id: string, name: string) {
  return {
    ...switchItem,
    id,
    name,
    type: 'access_point' as const,
    make: '',
    ipAddress: '',
    roomId: null,
    rackId: null,
    parentItemId: null,
    details: {},
  };
}

const SPARE_ID = '22222222-2222-4222-8222-222222222222';

describe('PropertyPage', () => {
  it('asks for the sections that need only the property id while it waits', async () => {
    // The property's own answer never arrives, so anything asked for is asked
    // for beside it rather than after it.
    const api = fakeApi({
      ...propertyRoutes(),
      [`GET /api/properties/${IDS.property}`]: async () =>
        await new Promise(() => {
          /* never settles: the page must not wait on this to start its reads */
        }),
    });
    render(<App initialPath={`/properties/${IDS.property}`} />);
    const asked = (path: string) => api.calls.some((call) => call.path === path);
    await waitFor(() => {
      expect(asked(`/api/properties/${IDS.property}/notes`)).toBe(true);
    });
    for (const path of [
      `/api/annotations/property/${IDS.property}/tags`,
      `/api/annotations/property/${IDS.property}/responsible`,
      `/api/annotations/property/${IDS.property}/relationships`,
    ]) {
      expect({ path, asked: asked(path) }).toEqual({ path, asked: true });
    }
    // Only the open part of the page asks: these are the documents' and the reports'.
    for (const path of [
      `/api/properties/${IDS.property}/articles`,
      `/api/properties/${IDS.property}/shares`,
    ]) {
      expect({ path, asked: asked(path) }).toEqual({ path, asked: false });
    }
  });

  it('lists the rooms on its overview, a sub-room after its room, with what each holds', async () => {
    fakeApi(propertyRoutes());
    render(<App initialPath={PAGE} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Clinic' })).toBeInTheDocument();
    expect(screen.getAllByText('1 Main St, Springfield, OR, 97477').length).toBeGreaterThan(0);
    const list = within(await screen.findByRole('region', { name: 'Rooms' })).getByRole('list', {
      name: 'Rooms',
    });
    // What each holds is read off the client's tree, which comes after the page.
    await waitFor(() => {
      expect(
        within(list)
          .getAllByRole('link')
          .map((link) => [link.textContent, link.getAttribute('href')]),
      ).toEqual([
        ['Server closet1 rack · 2 devices', `/rooms/${IDS.room}`],
        ['Under the deskServer closet · 0 racks · 1 device', `/rooms/${IDS.subRoom}`],
      ]);
    });
  });

  it('maps every room, rack, device, and cable run as a link, by room', async () => {
    fakeApi({
      ...propertyRoutes(),
      [`GET /api/properties/${IDS.property}/inventory`]: {
        status: HTTP_STATUS.OK,
        body: { items: [switchItem] },
      },
    });
    render(<App initialPath={`${PAGE}/devices`} />);
    const views = await screen.findByRole('group', { name: 'How the devices are listed' });
    // The list is what the part opens on, and it names no run.
    expect(within(views).getByRole('button', { name: 'List' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const main = within(screen.getByRole('main'));
    expect(main.queryByRole('link', { name: 'Run D-01' })).toBeNull();
    fireEvent.click(within(views).getByRole('button', { name: 'By room' }));
    expect(
      within(screen.getByRole('group', { name: 'How the devices are listed' })).getByRole(
        'button',
        { name: 'By room' },
      ),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(main.queryByRole('list', { name: 'Devices' })).toBeNull();
    expect(main.getByRole('link', { name: 'Server closet' })).toHaveAttribute(
      'href',
      `/rooms/${IDS.room}`,
    );
    expect(main.getByRole('link', { name: /Rack 1/u })).toHaveAttribute(
      'href',
      `/racks/${IDS.rack}`,
    );
    expect(main.getByRole('link', { name: /Core switch/u })).toHaveAttribute(
      'href',
      `/items/${IDS.switchItem}`,
    );
    expect(main.getByRole('link', { name: /AP Lobby/u })).toHaveAttribute(
      'href',
      `/items/${IDS.ap}`,
    );
    expect(main.getByRole('link', { name: 'Run D-01' })).toHaveAttribute(
      'href',
      `/drops/${IDS.drop}`,
    );
    expect(main.getByRole('link', { name: 'Under the desk' })).toBeInTheDocument();
    // The one box narrows whichever view is open, down to the rooms that hold a match.
    fireEvent.change(main.getByRole('searchbox', { name: 'Filter by name, tag, or person' }), {
      target: { value: 'lobby' },
    });
    expect(main.getByRole('link', { name: /AP Lobby/u })).toBeInTheDocument();
    expect(main.queryByRole('link', { name: /Core switch/u })).toBeNull();
    // And back to the list, by the same picker.
    fireEvent.click(main.getByRole('button', { name: 'List' }));
    expect(await main.findByRole('list', { name: 'Devices' })).toBeInTheDocument();
  });

  it('puts a device’s tags after its name and type, not inside its link', async () => {
    const AT = '2026-09-02T00:00:00.000Z';
    fakeApi({
      ...propertyRoutes(),
      [`GET /api/properties/${IDS.property}/inventory`]: {
        status: HTTP_STATUS.OK,
        body: { items: [switchItem] },
      },
      'GET /api/annotations': {
        status: HTTP_STATUS.OK,
        body: {
          nodes: [
            {
              type: 'item',
              id: IDS.switchItem,
              tags: [
                {
                  id: '33333333-3333-4333-8333-333333333333',
                  name: 'Warranty soon',
                  color: 'amber',
                  createdAt: AT,
                  updatedAt: AT,
                },
              ],
              responsible: null,
            },
          ],
        },
      },
    });
    render(<App initialPath={`${PAGE}/devices`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'By room' }));
    const rooms = screen.getByRole('region', { name: /^Devices/u });
    const chip = await within(rooms).findByText('Warranty soon');
    // The link is the device's name alone: the chip no longer breaks its line…
    const link = within(rooms).getByRole('link', { name: 'Core switch' });
    expect(link).not.toContainElement(chip);
    // …and the chip follows the type on the same row.
    const row = link.closest('li');
    if (row === null) {
      throw new Error('the device link is not in a row');
    }
    expect(row).toContainElement(chip);
    const type = within(row).getByText('Switch');
    expect(type.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('lists the inventory with what needs a place first, then by name as people sort', async () => {
    fakeApi({
      ...propertyRoutes(),
      [`GET /api/properties/${IDS.property}/inventory`]: {
        status: HTTP_STATUS.OK,
        body: {
          // In the order they were added, which is not the order to read them in.
          items: [
            switchItem,
            unplaced(SPARE_ID, 'Spare 10'),
            unplaced('33333333-3333-4333-8333-333333333333', 'Spare 2'),
          ],
        },
      },
    });
    render(<App initialPath={`${PAGE}/devices`} />);
    const list = await screen.findByRole('list', { name: 'Devices' });
    const names = () =>
      within(list)
        .getAllByRole('link')
        .map((link) => link.textContent);
    // The two waiting for a place lead, "2" before "10"; the placed switch follows.
    expect(names()).toEqual([
      expect.stringContaining('Spare 2'),
      expect.stringContaining('Spare 10'),
      expect.stringContaining('Core switch'),
    ]);
  });

  it('groups what has no place yet above the rooms, and narrows that group with the rest', async () => {
    fakeApi({
      ...propertyRoutes(),
      [`GET /api/properties/${IDS.property}/inventory`]: {
        status: HTTP_STATUS.OK,
        body: { items: [switchItem, unplaced(SPARE_ID, 'Spare 10')] },
      },
    });
    render(<App initialPath={`${PAGE}/devices`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'By room' }));
    const waiting = await screen.findByRole('region', { name: 'Not placed yet' });
    expect(within(waiting).getByRole('link', { name: 'Spare 10' })).toHaveAttribute(
      'href',
      `/items/${SPARE_ID}`,
    );
    // The switch is in its rack, so it is not said to be waiting too.
    expect(within(waiting).queryByRole('link', { name: 'Core switch' })).toBeNull();
    const closet = screen.getByRole('region', { name: 'Server closet' });
    expect(waiting.compareDocumentPosition(closet)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter by name, tag, or person' }), {
      target: { value: 'core' },
    });
    expect(screen.queryByRole('region', { name: 'Not placed yet' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Core switch' })).toBeInTheDocument();
  });

  it('lists the devices, flags one with no place yet, and adds one', async () => {
    const spare = unplaced(SPARE_ID, 'Spare AP');
    const api = fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      ...emptyContactsRoutes(),
      [`GET /api/properties/${IDS.property}`]: {
        status: HTTP_STATUS.OK,
        body: { property, rooms: [room], path: propertyPath },
      },
      [`GET /api/properties/${IDS.property}/inventory`]: {
        status: HTTP_STATUS.OK,
        body: { items: [switchItem, spare] },
      },
      [`POST /api/properties/${IDS.property}/items`]: {
        status: HTTP_STATUS.CREATED,
        body: { item: spare },
      },
    });
    render(<App initialPath={`${PAGE}/devices`} />);
    const list = await screen.findByRole('list', { name: 'Devices' });
    // The placed switch shows its room and rack; the spare is called out and
    // is the one that can be assigned.
    const [first, second] = within(list).getAllByRole('listitem');
    expect(first).toHaveTextContent('Spare APAccess point · Not placed yet');
    expect(second).toHaveTextContent('Core switchSwitch · Server closet › Rack 1');
    expect(within(second!).queryByRole('button')).toBeNull();
    fireEvent.click(within(first!).getByRole('button', { name: 'Assign Spare AP' }));
    expect(screen.getByRole('dialog', { name: 'Assign Spare AP' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    // Adding one here posts to the property, not a room.
    fireEvent.click(screen.getByRole('button', { name: 'Add device' }));
    fireEvent.submit(screen.getByRole('form', { name: 'Add device' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'POST' && call.path.endsWith('/items'))).toBe(
        true,
      );
    });
  });

  it('says the devices are loading, then why they could not be read, and tries again', async () => {
    let answer: (() => void) | null = null;
    let broken = true;
    const api = fakeApi({
      ...propertyRoutes(),
      [`GET /api/properties/${IDS.property}/inventory`]: async () => {
        if (!broken) {
          return { status: HTTP_STATUS.OK, body: { items: [switchItem] } };
        }
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
        return {
          status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
          body: { error: 'internal', message: 'The devices are being moved' },
        };
      },
    });
    render(<App initialPath={`${PAGE}/devices`} />);
    // Not "No devices yet", which would be a guess until the answer is in.
    expect(await screen.findByText('Loading devices…')).toBeInTheDocument();
    const section = within(screen.getByRole('region', { name: 'Devices' }));
    expect(section.queryByText(/^No devices yet/u)).toBeNull();
    await waitFor(() => {
      expect(answer).not.toBeNull();
    });
    (answer as (() => void) | null)?.();
    expect(await section.findByRole('alert')).toHaveTextContent(
      'Could not load the devices. The devices are being moved',
    );
    expect(section.queryByText(/^No devices yet/u)).toBeNull();
    broken = false;
    fireEvent.click(section.getByRole('button', { name: 'Try again' }));
    expect(await section.findByRole('link', { name: /Core switch/u })).toBeInTheDocument();
    expect(section.queryByRole('alert')).toBeNull();
    expect(api.calls.filter((call) => call.path.endsWith('/inventory'))).toHaveLength(2);
  });

  it('holds the devices’ place until the client’s map is in, and says when it could not be read', async () => {
    let answer: (() => void) | null = null;
    fakeApi({
      ...propertyRoutes(),
      [`GET /api/clients/${IDS.client}/tree`]: async () => {
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
        return {
          status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
          body: { error: 'internal', message: 'The map is not there' },
        };
      },
    });
    render(<App initialPath={`${PAGE}/devices`} />);
    const section = within(await screen.findByRole('region', { name: 'Devices' }));
    expect(section.getByText('Loading property map…')).toBeInTheDocument();
    await waitFor(() => {
      expect(answer).not.toBeNull();
    });
    (answer as (() => void) | null)?.();
    expect(await section.findByRole('alert')).toHaveTextContent('Could not load the property map.');
  });

  it('tables the devices on a wide screen, each with its model, its address, and its place', async () => {
    stubWideViewport();
    fakeApi({
      ...propertyRoutes(),
      [`GET /api/properties/${IDS.property}/inventory`]: {
        status: HTTP_STATUS.OK,
        body: { items: [switchItem, unplaced(SPARE_ID, 'Spare AP')] },
      },
    });
    render(<App initialPath={`${PAGE}/devices`} />);
    const table = await screen.findByRole('table', { name: 'Devices' });
    expect(
      within(table)
        .getAllByRole('row')
        .map((row) => [...row.children].map((cell) => cell.textContent)),
    ).toEqual([
      ['Device', 'Type', 'Model', 'IP address', 'Place', 'Actions'],
      ['Spare AP', 'Access point', '—', '—', 'Not placed yet', 'Assign'],
      ['Core switch', 'Switch', 'Ubiquiti', '10.0.0.2', 'Server closet › Rack 1', ''],
    ]);
  });

  it('says there are no devices yet, and where one can be added', async () => {
    fakeApi({
      ...propertyRoutes(),
      [`GET /api/properties/${IDS.property}/inventory`]: {
        status: HTTP_STATUS.OK,
        body: { items: [] },
      },
    });
    render(<App initialPath={`${PAGE}/devices`} />);
    expect(
      await screen.findByText(
        'No devices yet. Add one here before it has a place, or add it in the room or rack it sits in.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add device' })).toBeInTheDocument();
  });

  it('adds a checklist from one of the account’s templates and lists it with its progress', async () => {
    let stored: (typeof commissioningSummary)[] = [];
    const api = fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      [`GET /api/properties/${IDS.property}`]: {
        status: HTTP_STATUS.OK,
        body: { property, rooms: [], path: propertyPath },
      },
      [`GET /api/properties/${IDS.property}/checklists`]: () => ({
        status: HTTP_STATUS.OK,
        body: { checklists: stored },
      }),
      [`POST /api/properties/${IDS.property}/checklists`]: () => {
        stored = [{ ...commissioningSummary, done: 0, total: 10 }];
        return { status: HTTP_STATUS.CREATED, body: { checklist: commissioning } };
      },
      // The add sheet reads the account's templates when it opens.
      'GET /api/checklist-templates': {
        status: HTTP_STATUS.OK,
        body: { templates: checklistTemplates },
      },
    });
    render(<App initialPath={`${PAGE}/work`} />);
    expect(await screen.findByText(/No checklists yet/u)).toBeInTheDocument();
    // The templates are not asked for until the sheet is opened.
    expect(api.calls.some((call) => call.path === '/api/checklist-templates')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Add checklist' }));
    const form = await screen.findByRole('form', { name: 'Add checklist' });
    expect(within(form).getByRole('list', { name: 'Steps in Commissioning' })).toBeInTheDocument();
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
        name: 'Commissioning',
        template: CHECKLIST_IDS.templateCommissioning,
        dueOn: null,
      });
    });
    const list = await screen.findByRole('list', { name: 'Checklists' });
    const row = within(list).getByRole('link', { name: /Commissioning/u });
    expect(row).toHaveAttribute('href', `/checklists/${CHECKLIST_IDS.commissioning}`);
    expect(row).toHaveTextContent('0 of 10 done');
  });

  it('scores how documented the property is in its aside, and links each gap', async () => {
    fakeApi({
      ...propertyRoutes([]),
      [`GET /api/properties/${IDS.property}/completeness`]: {
        status: HTTP_STATUS.OK,
        body: {
          completeness: {
            percent: 60,
            checks: [
              { key: 'address', done: 1, total: 1, missing: [] },
              {
                key: 'deviceSerial',
                done: 9,
                total: 12,
                missing: [{ type: 'item', id: IDS.switchItem, name: 'Core switch' }],
              },
            ],
          },
        },
      },
    });
    render(<App initialPath={`/properties/${IDS.property}`} />);
    const section = await screen.findByRole('region', { name: 'Documentation' });
    expect(await within(section).findByText('60% documented')).toBeInTheDocument();
    expect(section).toHaveTextContent('Gaps to fill');
    fireEvent.click(within(section).getByText(/^What is missing ·/u));
    const gaps = within(section).getByRole('list', { name: 'What is missing' });
    // Only the checks with something missing are listed: the address is there.
    expect(within(gaps).getAllByRole('listitem')).toHaveLength(1);
    expect(gaps).toHaveTextContent('Devices without a serial · 3 of 12');
    expect(gaps).toHaveTextContent('and 2 more');
    expect(gaps).not.toHaveTextContent('No street address');
    expect(within(gaps).getByRole('link', { name: 'Core switch' })).toHaveAttribute(
      'href',
      `/items/${IDS.switchItem}`,
    );
  });

  it('says so when nothing is missing', async () => {
    fakeApi({
      ...propertyRoutes(),
      [`GET /api/properties/${IDS.property}/completeness`]: {
        status: HTTP_STATUS.OK,
        body: {
          completeness: {
            percent: 100,
            checks: [{ key: 'address', done: 1, total: 1, missing: [] }],
          },
        },
      },
    });
    render(<App initialPath={`/properties/${IDS.property}`} />);
    const section = await screen.findByRole('region', { name: 'Documentation' });
    expect(await within(section).findByText('100% documented')).toBeInTheDocument();
    expect(section).toHaveTextContent('Complete');
    expect(section).toHaveTextContent('Nothing missing');
    expect(within(section).queryByRole('list')).toBeNull();
  });

  it('offers the Share section to a manager', async () => {
    fakeApi(propertyRoutes());
    render(<App initialPath={`${PAGE}/reports`} />);
    expect(await screen.findByRole('button', { name: 'New share link' })).toBeInTheDocument();
    // The list is its own request, which settles after the section is drawn.
    expect(await screen.findByText('No live share links.')).toBeInTheDocument();
  });

  it('hides the Share section from a user account, which cannot make one anyway', async () => {
    const api = fakeApi({
      ...propertyRoutes(),
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { ...signedInSession, role: 'user' },
      },
    });
    render(<App initialPath={`${PAGE}/reports`} />);
    // The rest of the part is there: the reports, and the snapshots to audit from.
    expect(await screen.findByRole('region', { name: 'Report' })).toBeInTheDocument();
    expect(await screen.findByText('No sealed snapshots yet.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Share' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Guest contributors' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New share link' })).not.toBeInTheDocument();
    expect(api.calls.some((call) => call.path.endsWith('/shares'))).toBe(false);
  });

  it('adds a room under the property', async () => {
    const api = fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      ...emptyContactsRoutes(),
      [`GET /api/properties/${IDS.property}`]: {
        status: HTTP_STATUS.OK,
        body: { property, rooms: [], path: propertyPath },
      },
      [`POST /api/properties/${IDS.property}/rooms`]: {
        status: HTTP_STATUS.CREATED,
        body: { room },
      },
      // The property's floors, so the room form can sit the new room on one;
      // the id is the fixture's, which is a real UUID.
      [`GET /api/properties/${IDS.property}/floors`]: {
        status: HTTP_STATUS.OK,
        body: {
          floors: [
            {
              id: IDS.room,
              propertyId: IDS.property,
              name: 'Ground',
              kind: 'floor',
              level: 0,
              sortOrder: 0,
              underlayAttachmentId: null,
              width: 1600,
              height: 1200,
              scale: null,
              alignment: null,
              createdAt: room.createdAt,
              updatedAt: room.updatedAt,
            },
          ],
        },
      },
    });
    render(<App initialPath={`/properties/${IDS.property}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add room' }));
    fireEvent.change(screen.getByLabelText('Room name'), { target: { value: 'Garage' } });
    await screen.findByRole('option', { name: 'Ground' });
    fireEvent.change(screen.getByLabelText('Floor'), { target: { value: IDS.room } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add room' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
        id: expect.any(String),
        name: 'Garage',
        identifier: '',
        spaceType: 'interior',
        // The room sits on the floor that was chosen; the free-text story
        // label is left behind, because a new room has no need of one.
        floorId: IDS.room,
        floor: '',
      });
    });
  });

  it('shows the access facts that are set beside the address, and edits them in the property form', async () => {
    const withAccess = { ...property, parking: 'Lot behind the lab', hours: 'Weekdays 8–5' };
    const api = fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      ...emptyContactsRoutes(),
      [`GET /api/properties/${IDS.property}`]: {
        status: HTTP_STATUS.OK,
        body: { property: withAccess, rooms: [], path: propertyPath },
      },
      [`PATCH /api/properties/${IDS.property}`]: {
        status: HTTP_STATUS.OK,
        body: { property: withAccess },
      },
    });
    render(<App initialPath={`/properties/${IDS.property}`} />);
    const name = await screen.findByRole('heading', { level: 1, name: 'Clinic' });
    // The header's card holds where the site is and how to get in, together:
    // the type and the address, then the access facts that are set.
    const header = name.closest('header');
    expect(header).not.toBeNull();
    const facts = within(header ?? document.body);
    expect(facts.getByText('Type')).toBeInTheDocument();
    expect(facts.getByText('Parking')).toBeInTheDocument();
    expect(facts.getByText('Lot behind the lab')).toBeInTheDocument();
    expect(facts.getByText('Hours')).toBeInTheDocument();
    // A blank fact is left out rather than shown empty.
    expect(facts.queryByText('How to get in')).not.toBeInTheDocument();
    // There is no second Access section repeating them further down.
    expect(screen.queryByRole('region', { name: 'Access' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Edit property' }));
    const form = screen.getByRole('form', { name: 'Save property' });
    const group = within(form).getByRole('group', { name: 'Access' });
    expect(within(group).getByLabelText('Parking')).toHaveValue('Lot behind the lab');
    fireEvent.change(within(group).getByLabelText('How to get in'), {
      target: { value: 'Side door, ring twice' },
    });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toMatchObject({
        name: 'Clinic',
        parking: 'Lot behind the lab',
        entry: 'Side door, ring twice',
        hours: 'Weekdays 8–5',
      });
    });
  });

  it('shows no access facts when nothing about access is recorded', async () => {
    fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      ...emptyContactsRoutes(),
      [`GET /api/properties/${IDS.property}`]: {
        status: HTTP_STATUS.OK,
        body: { property, rooms: [], path: propertyPath },
      },
    });
    render(<App initialPath={`/properties/${IDS.property}`} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Clinic' })).toBeInTheDocument();
    expect(screen.queryByText('Parking')).not.toBeInTheDocument();
    expect(screen.queryByText('Hours')).not.toBeInTheDocument();
    // The sealed codes have their own section whatever the plain facts say.
    expect(screen.getByRole('region', { name: 'Access codes' })).toBeInTheDocument();
  });

  it('draws the property’s floors, with the palette and a device pinned on one', async () => {
    const floorId = 'ffff0000-ffff-4fff-8fff-ffffffff0000';
    const at = '2026-09-07T00:00:00.000Z';
    const floor = {
      id: floorId,
      propertyId: IDS.property,
      name: 'Ground',
      level: 0,
      sortOrder: 0,
      underlayAttachmentId: null,
      width: 1600,
      height: 1200,
      scale: null,
      createdAt: at,
      updatedAt: at,
    };
    const marker = {
      id: '99999999-9999-4999-8999-999999999999',
      floorId,
      kind: 'marker',
      points: [{ x: 800, y: 600 }],
      nodeType: 'item',
      nodeId: IDS.ap,
      markerKind: 'device',
      label: '',
      z: 0,
      nodeName: 'AP Lobby',
      createdAt: at,
      updatedAt: at,
    };
    fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      ...emptyContactsRoutes(),
      [`GET /api/properties/${IDS.property}`]: {
        status: HTTP_STATUS.OK,
        body: { property, rooms: [room], path: propertyPath },
      },
      [`GET /api/properties/${IDS.property}/floors`]: {
        status: HTTP_STATUS.OK,
        body: { floors: [floor] },
      },
      [`GET /api/properties/${IDS.property}/attachments`]: {
        status: HTTP_STATUS.OK,
        body: { attachments: [] },
      },
      [`GET /api/floors/${floorId}/shapes`]: { status: HTTP_STATUS.OK, body: { shapes: [marker] } },
    });
    render(<App initialPath={`${PAGE}/plan`} />);
    const section = await screen.findByRole('region', { name: 'Floor plan' });
    // The drawing is a landmark inside the section's own, so the two are
    // named apart: two landmarks that share a name cannot be told apart by
    // anyone moving between them (axe: landmark-unique).
    expect(
      await within(section).findByRole('region', { name: 'Floor plan drawing' }),
    ).toBeInTheDocument();
    // The floor is its own drawing canvas, with the palette above it.
    expect(await within(section).findByLabelText('Floor plan: Ground')).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Room' })).toBeInTheDocument();
    // A device pinned on the floor is drawn with its current name.
    expect(await within(section).findByText('AP Lobby')).toBeInTheDocument();
  });

  it('offers every photo and file as one zip with its size, says when it is too large, and hides it when empty', async () => {
    let summary = { photos: 3, files: 2, bytes: 2_621_440 };
    const api = fakeApi({
      ...propertyRoutes(),
      [`GET /api/properties/${IDS.property}/files`]: () => ({
        status: HTTP_STATUS.OK,
        body: summary,
      }),
    });
    const { unmount } = render(<App initialPath={`${PAGE}/files`} />);
    await screen.findByRole('heading', { level: 1, name: 'Clinic' });
    // Once, in the heading of the files: the photos' heading leads to their timeline.
    const files = within(screen.getByRole('region', { name: 'Files' }));
    const link = await files.findByRole('link', {
      name: 'Download all photos and files: 5 files, 2.5 MB',
    });
    expect(link).toHaveAttribute('href', `/api/properties/${IDS.property}/files.zip`);
    expect(link).toHaveAttribute('download');
    expect(link).toHaveTextContent('Download all');
    expect(screen.getAllByRole('link', { name: /^Download all/u })).toEqual([link]);
    expect(
      within(screen.getByRole('region', { name: 'Photos' })).getByRole('link', {
        name: 'Photo timeline',
      }),
    ).toHaveAttribute('href', `${PAGE}/photos`);
    unmount();

    summary = { photos: 1, files: 0, bytes: FILES_ZIP_MAX_BYTES + 1 };
    const tooLarge = render(<App initialPath={`${PAGE}/files`} />);
    await screen.findByRole('heading', { level: 1, name: 'Clinic' });
    const notes = await screen.findAllByText(/^Too large for one zip \(1 file, 2\.0 GB/u);
    expect(notes).toHaveLength(1);
    expect(screen.queryByRole('link', { name: /^Download all/u })).toBeNull();
    tooLarge.unmount();

    summary = { photos: 0, files: 0, bytes: 0 };
    const asked = api.calls.length;
    render(<App initialPath={`${PAGE}/files`} />);
    await screen.findByRole('heading', { level: 1, name: 'Clinic' });
    await waitFor(() => {
      expect(
        api.calls
          .slice(asked)
          .some((call) => call.path === `/api/properties/${IDS.property}/files`),
      ).toBe(true);
    });
    await waitFor(() => {
      expect(screen.queryByText(/Too large for one zip/u)).toBeNull();
    });
    expect(screen.queryByRole('link', { name: /^Download all/u })).toBeNull();
  });

  it('plans a job from a work-order template in a room of the property', async () => {
    const api = fakeApi({
      ...propertyRoutes(),
      [`POST /api/properties/${IDS.property}/work-orders/from-template`]: {
        status: HTTP_STATUS.CREATED,
        body: {
          workOrder: {
            id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd9',
            propertyId: IDS.property,
            title: 'Install the home network',
            state: 'planned',
            scheduledOn: null,
            assignee: '',
            notes: '',
            userId: null,
            username: 'randy',
            displayName: '',
            createdAt: '2026-11-14T00:00:00.000Z',
            updatedAt: '2026-11-14T00:00:00.000Z',
            completedAt: null,
            closeReason: '',
          },
        },
      },
    });
    render(<App initialPath={`${PAGE}/work`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New from template' }));
    const form = await screen.findByRole('form', { name: 'Plan the work order' });
    expect(form).toHaveTextContent('Rack build checklist');
    fireEvent.click(within(form).getByRole('button', { name: 'Home network install' }));
    expect(form).toHaveTextContent('Network cabinet (6U)');
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
        template: 'home-network-install',
        roomId: IDS.room,
      });
    });
  });
});

describe('PropertyPage, part by part', () => {
  it.each([
    [
      'Overview',
      '',
      'Clinic',
      [
        'At a glance',
        'Rooms',
        'Contacts',
        'Access codes',
        'Documentation',
        'About',
        'Responsible person',
        'Tags',
        'Relationships',
        'Notes',
      ],
    ],
    ['Devices', '/devices', 'Devices · Clinic', ['Devices']],
    ['Floor plan', '/plan', 'Floor plan · Clinic', ['Floor plan']],
    ['Network', '/network', 'Network · Clinic', ['VLANs and subnets', 'Dante audio routing']],
    ['Work', '/work', 'Work · Clinic', ['Work orders', 'Checklists']],
    ['Documents', '/files', 'Documents · Clinic', ['Articles', 'Records', 'Photos', 'Files']],
    [
      'Reports',
      '/reports',
      'Reports · Clinic',
      ['Report', 'Spreadsheets', 'Audit snapshots', 'Share', 'Guest contributors'],
    ],
    ['History', '/history', 'History · Clinic', ['History']],
  ])('shows on %s its own sections and no other’s', async (part, address, title, sections) => {
    fakeApi(partRoutes());
    render(<App initialPath={`${PAGE}${address}`} />);
    await screen.findByRole('heading', { level: 1, name: 'Clinic' });
    // What is read off the client's tree is drawn once that has loaded.
    await waitFor(() => {
      expect(sectionNames()).toEqual(sections);
    });
    const parts = screen.getByRole('navigation', { name: 'Parts of this page' });
    expect(within(parts).getByRole('link', { current: 'page' })).toHaveTextContent(part);
    expect(document.title.startsWith(title)).toBe(true);
    // Where the property is stands under its name on the overview alone.
    const header = screen.getByRole('heading', { level: 1, name: 'Clinic' }).closest('header')!;
    expect(within(header).queryAllByText('Address')).toHaveLength(part === 'Overview' ? 1 : 0);
  });
});

/**
 * What changes a property, by the part of its page it is on: what only the
 * firm's own accounts are offered, and what a field seat captures as well.
 * `settled` is what the part's lists say once each has answered: a control
 * missing by then is one that is not offered, rather than one not drawn yet.
 */
const CHANGES = [
  {
    part: 'Overview',
    settled: [/^No contacts yet/u, /^No notes yet/u, /^No tags yet/u, /^No relationships yet/u],
    office: [
      'Edit property',
      'Add room',
      'Add contact',
      'Write a note',
      'Add tag',
      'Assign responsibility',
      'Add relationship',
    ],
    captures: [],
  },
  {
    part: 'Devices',
    settled: [/^Spare AP$/u],
    office: ['Assign Spare AP'],
    captures: ['Add device'],
  },
  {
    part: 'Floor plan',
    settled: [/^No floors /u],
    office: ['Add floor', 'Add site'],
    captures: [],
  },
  {
    part: 'Network',
    settled: [/^No VLANs yet/u, /^No Dante routes yet/u],
    office: ['Add VLAN', 'Add route', 'Import XML / CSV'],
    captures: [],
  },
  {
    part: 'Work',
    settled: [/^No work orders yet/u, /^No checklists yet/u],
    office: ['Add work order', 'New from template'],
    captures: ['Add checklist'],
  },
  {
    part: 'Reports',
    settled: [/^No sealed snapshots yet/u],
    office: ['New share link', 'New guest pass'],
    captures: [],
  },
  {
    part: 'Documents',
    settled: [/^No articles yet/u, /^No records yet/u, /^No files yet/u, /^No photos yet/u],
    office: ['Add record', 'New article', 'Add file'],
    captures: ['Add photo'],
  },
] as const;

/** Every list behind the parts of the page: one device waiting for a place, and nothing else. */
function partRoutes() {
  const nothing = (path: string, key: string) => ({
    [`GET /api/properties/${IDS.property}/${path}`]: {
      status: HTTP_STATUS.OK,
      body: { [key]: [] },
    },
  });
  return {
    ...propertyRoutes(),
    ...emptyAttachmentRoutes(),
    ...emptyPhotoRoutes(),
    ...nothing('articles', 'articles'),
    ...nothing('floors', 'floors'),
    [`GET /api/properties/${IDS.property}/inventory`]: {
      status: HTTP_STATUS.OK,
      body: { items: [unplaced(SPARE_ID, 'Spare AP')] },
    },
  };
}

describe('PropertyPage for a field seat', () => {
  /** The property page as `session` sees it. */
  async function openAs(session: Record<string, unknown>) {
    fakeApi({
      ...partRoutes(),
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: session },
    });
    render(<App initialPath={PAGE} />);
    await screen.findByRole('heading', { level: 1, name: 'Clinic' });
  }

  it('offers a field seat its captures — a checklist, a device, the walk — and nothing else', async () => {
    await openAs(fieldSession);
    for (const { part, settled, office, captures } of CHANGES) {
      await openSettled(part, settled);
      expectOffered(captures);
      expectNotOffered(office);
    }
    // The part left open is the one with the photos.
    expect(screen.getByRole('button', { name: 'Add photo' })).toBeInTheDocument();
    openPart('Overview');
    await openMoreActions();
    expectOffered(['Audit walk', 'Photo timeline']);
    expectNotOffered(['Import', 'Move Clinic', 'Archive property', 'Delete Clinic']);
  });

  it('still offers an owner the property’s edit actions', async () => {
    await openAs(signedInSession);
    for (const { part, settled, office, captures } of CHANGES) {
      await openSettled(part, settled);
      expectOffered([...office, ...captures]);
    }
    expect(screen.getByRole('button', { name: 'Add photo' })).toBeInTheDocument();
    openPart('Overview');
    await openMoreActions();
    expectOffered(['Import', 'Move Clinic', 'Archive property', 'Delete Clinic']);
  });
});
