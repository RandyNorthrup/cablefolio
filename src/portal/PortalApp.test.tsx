// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { CHECKLIST_IDS, commissioning, commissioningSteps } from '../test-utils/checklists.ts';
import { type FakeHandler, fakeApi } from '../test-utils/fake-api.ts';
import {
  ap,
  client,
  clientPath,
  fixtureRooms,
  IDS,
  ownerUser,
  photo,
  property,
  propertyPath,
  signedInSession,
  switchItem,
  tree,
} from '../test-utils/fixtures.ts';
import type { RoomTree } from '../../shared/schemas/responses.ts';
import type { ServiceRequest } from '../../shared/schemas/service-request.ts';

// The client portal: a client account lands on its own record — properties, the
// team's answers to its requests, the report — with nothing of the staff app
// around it, raises a request from there, and opens a property to see what is
// installed.

const AT = '2026-09-15T09:00:00.000Z';
const REQUEST_ID = 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0';
const portalSession = { ...signedInSession, role: 'client' as const, clientScope: IDS.client };

const answered: ServiceRequest = {
  id: REQUEST_ID,
  clientId: IDS.client,
  propertyId: IDS.property,
  propertyName: property.name,
  title: 'Wi-Fi drops in the lobby',
  body: 'Since Monday',
  state: 'closed',
  response: 'Access point replaced Tuesday',
  userId: IDS.owner,
  username: 'randy',
  displayName: '',
  closedAt: AT,
  createdAt: AT,
  updatedAt: AT,
};

function portalApi(extra: Record<string, FakeHandler> = {}): { posted: unknown[] } {
  const posted: unknown[] = [];
  const empty = (key: string, body: Record<string, unknown>) => ({
    [key]: { status: HTTP_STATUS.OK, body },
  });
  fakeApi({
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: portalSession },
    [`GET /api/clients/${IDS.client}`]: {
      status: HTTP_STATUS.OK,
      body: { client, properties: [property], path: clientPath },
    },
    [`GET /api/clients/${IDS.client}/tree`]: { status: HTTP_STATUS.OK, body: tree },
    [`GET /api/clients/${IDS.client}/service-requests`]: {
      status: HTTP_STATUS.OK,
      body: { serviceRequests: [answered] },
    },
    [`POST /api/clients/${IDS.client}/service-requests`]: (body: unknown) => {
      posted.push(body);
      return {
        status: HTTP_STATUS.CREATED,
        body: {
          serviceRequest: {
            ...answered,
            id: IDS.owner,
            title: 'Printer offline',
            state: 'open',
            response: '',
            closedAt: null,
          },
        },
      };
    },
    [`GET /api/properties/${IDS.property}`]: {
      status: HTTP_STATUS.OK,
      body: { property, rooms: [], path: propertyPath },
    },
    ...empty(`GET /api/clients/${IDS.client}/contacts`, { contacts: [] }),
    ...empty(`GET /api/clients/${IDS.client}/photos`, { photos: [] }),
    ...empty(`GET /api/properties/${IDS.property}/contacts`, { contacts: [] }),
    ...empty(`GET /api/properties/${IDS.property}/photo-timeline`, { entries: [], omitted: 0 }),
    ...empty(`GET /api/properties/${IDS.property}/checklists`, { checklists: [] }),
    ...empty(`GET /api/properties/${IDS.property}/snapshots`, { snapshots: [] }),
    ...extra,
  });
  return { posted };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The portal opened on the commissioning checklist, its three steps as the fixture has them. */
function openCommissioning(): void {
  portalApi({
    [`GET /api/checklists/${CHECKLIST_IDS.commissioning}`]: {
      status: HTTP_STATUS.OK,
      body: { checklist: commissioning, items: commissioningSteps, path: propertyPath },
    },
  });
  render(<App initialPath={`/checklists/${CHECKLIST_IDS.commissioning}`} />);
}

describe('the client portal', () => {
  it('shows the client’s record read-only with the team’s answers, and raises a request', async () => {
    const { posted } = portalApi();
    render(<App initialPath="/" />);
    expect(await screen.findByRole('heading', { level: 1, name: client.name })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: new RegExp(property.name, 'u') })).toBeInTheDocument();
    expect(await screen.findByText('Access point replaced Tuesday')).toBeInTheDocument();
    // Nothing of the staff app: no search, no adding a property, no answering.
    expect(screen.queryByRole('search')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add property' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reopen' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Raise a request' }));
    const form = screen.getByRole('form', { name: 'Raise a request' });
    fireEvent.change(within(form).getByLabelText('What do you need?'), {
      target: { value: 'Printer offline' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Raise a request' }));
    await waitFor(() => {
      expect(posted).toEqual([{ title: 'Printer offline', body: '', propertyId: null }]);
    });
  });

  it('keeps the account in the staff bar’s avatar menu and the theme at the foot', async () => {
    portalApi();
    render(<App initialPath="/" />);
    const banner = await screen.findByRole('banner');
    // The bar holds the mark, the client's name, and the avatar's menu: no
    // theme box and no Sign out button of its own to overflow a phone.
    expect(await within(banner).findByText(client.name)).toBeInTheDocument();
    expect(within(banner).queryByRole('combobox')).toBeNull();
    expect(within(banner).queryByRole('button', { name: 'Sign out' })).toBeNull();
    // Named by the words it shows beside the picture (WCAG 2.5.3), as on the staff bar.
    const account = within(banner).getByRole('button', {
      name: new RegExp(String.raw`^Account:\s*${signedInSession.username}$`, 'u'),
    });
    expect(account).not.toHaveAttribute('aria-label');
    fireEvent.click(account);
    const menu = screen.getByRole('group', { name: 'Account' });
    expect(within(menu).getByRole('link', { name: 'Profile' })).toHaveAttribute('href', '/profile');
    expect(within(menu).getByRole('button', { name: 'Sign out' })).toBeEnabled();
    // The portal has no Settings page: the theme sits with the pages about the app.
    const foot = screen.getByRole('contentinfo');
    expect(within(foot).getByRole('combobox', { name: 'Theme' })).toHaveValue('system');
    expect(within(foot).getByRole('link', { name: 'User guide' })).toHaveAttribute('href', '/help');
  });

  it('signs out from the avatar’s menu and lands on the sign-in page', async () => {
    let authenticated = true;
    portalApi({
      'GET /api/auth/session': () => ({
        status: HTTP_STATUS.OK,
        body: authenticated ? portalSession : { authenticated: false, mail: false },
      }),
      'POST /api/auth/logout': () => {
        authenticated = false;
        return { status: HTTP_STATUS.NO_CONTENT };
      },
    });
    render(<App initialPath="/" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Account: /u }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Account' })).getByRole('button', {
        name: 'Sign out',
      }),
    );
    expect(await screen.findByLabelText('Email or username')).toBeInTheDocument();
  });

  it('shows a portal account its profile without the staff-only expiry digest', async () => {
    portalApi({
      'GET /api/users/me': {
        status: HTTP_STATUS.OK,
        body: { user: { ...ownerUser, role: 'client', clientScope: IDS.client } },
      },
    });
    render(<App initialPath="/profile" />);
    expect(await screen.findByRole('region', { name: 'About you' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Expiry digest' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Could not load the digest setting/u)).not.toBeInTheDocument();
  });

  it('opens a property with what is installed and the report', async () => {
    portalApi();
    render(<App initialPath={`/properties/${IDS.property}`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: property.name }),
    ).toBeInTheDocument();
    expect(await screen.findByText(switchItem.name)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View report' })).toHaveAttribute(
      'href',
      `/api/properties/${IDS.property}/report`,
    );
    expect(screen.queryByRole('button', { name: /add/iu })).toBeNull();
  });

  it('shows every photo under the property — its rooms’ and devices’ too — saying where each hangs', async () => {
    const onDevice = { ...photo, id: IDS.archivedPhoto, nodeType: 'item' as const, caption: '' };
    portalApi({
      [`GET /api/properties/${IDS.property}/photo-timeline`]: {
        status: HTTP_STATUS.OK,
        body: {
          entries: [
            {
              photo,
              placeName: 'Server closet',
              roomId: IDS.room,
              roomName: 'Server closet',
              at: AT,
            },
            {
              photo: onDevice,
              placeName: 'Core switch',
              roomId: IDS.room,
              roomName: 'Server closet',
              at: AT,
            },
          ],
          omitted: 2,
        },
      },
    });
    render(<App initialPath={`/properties/${IDS.property}`} />);
    const photos = await screen.findByRole('list', { name: 'Photos' });
    const tiles = within(photos).getAllByRole('listitem');
    expect(tiles.map((tile) => tile.textContent)).toEqual([
      'Front of rackServer closet',
      'Core switch · Server closet',
    ]);
    // A photo with no caption is named by where it hangs, and opens the full picture.
    expect(
      within(photos).getByRole('img', { name: 'Photo: Core switch · Server closet' }),
    ).toHaveAttribute('src', `/api/photos/${IDS.archivedPhoto}/thumb`);
    expect(within(photos).getAllByRole('link')[0]).toHaveAttribute(
      'href',
      `/api/photos/${IDS.photo}/file`,
    );
    expect(screen.getByText('2 more photos are not shown.')).toBeInTheDocument();
    expect(screen.queryByText('No photos yet.')).toBeNull();
  });

  it('tables what is installed in titled boxes, with a Status column only when a device has one', async () => {
    const [closet] = tree.properties[0]?.rooms ?? [];
    const [desk] = closet?.rooms ?? [];
    const [mounted] = closet?.racks ?? [];
    if (closet === undefined) {
      throw new Error('the fixture tree has a closet');
    }
    if (desk === undefined || mounted === undefined) {
      throw new Error('the fixture closet has a desk inside it and a rack');
    }
    /** Every table of devices on the page: a room's, and a rack's titled by its rack. */
    const deviceTables = async (): Promise<HTMLElement[]> => [
      ...(await screen.findAllByRole('table', { name: 'Devices' })),
      screen.getByRole('table', { name: `Rack: ${mounted.rack.name}` }),
    ];
    portalApi();
    const { unmount } = render(<App initialPath={`/properties/${IDS.property}`} />);
    // Every devices table on the page has the same columns, and none is a
    // column of blanks: no device here has a status.
    for (const table of await deviceTables()) {
      expect(
        within(table)
          .getAllByRole('columnheader')
          .map((cell) => cell.textContent),
      ).toEqual(['Device', 'Type', 'Make and model']);
    }
    expect(screen.getByRole('table', { name: 'Cable runs' })).toBeInTheDocument();
    // A room inside another is named after it rather than indented under it.
    // (A browser keeps the space after the separator; jsdom trims each span's.)
    expect(
      screen.getByRole('heading', {
        level: 3,
        name: new RegExp(String.raw`^${closet.room.name} ›\s*${desk.room.name}$`, 'u'),
      }),
    ).toBeInTheDocument();
    unmount();
    // One planned device anywhere on the property puts the column on every table.
    const planned = { ...switchItem, status: 'planned' as const };
    portalApi({
      [`GET /api/clients/${IDS.client}/tree`]: {
        status: HTTP_STATUS.OK,
        body: {
          ...tree,
          properties: [
            {
              property,
              rooms: [
                {
                  ...closet,
                  racks: closet.racks.map((entry) => ({
                    ...entry,
                    items: entry.items.map((one) => (one.id === switchItem.id ? planned : one)),
                  })),
                },
              ],
            },
          ],
        },
      },
    });
    render(<App initialPath={`/properties/${IDS.property}`} />);
    const withStatus = await deviceTables();
    expect(withStatus.length).toBeGreaterThan(1);
    for (const table of withStatus) {
      expect(within(table).getAllByRole('columnheader').at(-1)).toHaveTextContent('Status');
    }
    expect(await screen.findByRole('cell', { name: 'Planned' })).toBeInTheDocument();
  });

  it('says a property with no photos under it has none yet', async () => {
    portalApi();
    render(<App initialPath={`/properties/${IDS.property}`} />);
    expect(await screen.findByText('No photos yet.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Photos' })).toBeNull();
  });

  it('reads a checklist step by step, with what is done, checking nothing and showing no step note', async () => {
    openCommissioning();
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Commissioning' }),
    ).toBeInTheDocument();
    expect(screen.getByText('1 of 3 done')).toBeInTheDocument();
    const steps = within(screen.getByRole('list', { name: 'Steps' })).getAllByRole('listitem');
    // The third step carries a technician's note; the Worker leaves it out of
    // a portal copy, and the page draws none even when one arrives.
    expect(steps.map((step) => step.textContent)).toEqual([
      '✓Done: Label every run at both ends',
      'To do: Test every run and record the result',
      'To do: Photograph the rack front and rear',
    ]);
    // A done step is marked by its check, not struck through as if withdrawn.
    const marks = steps.map(
      (step) => step.querySelector<HTMLElement>('[data-state]')?.dataset['state'],
    );
    expect(marks).toEqual(['done', 'open', 'open']);
    expect(steps[0]?.className).toBe(steps[1]?.className);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to the property' })).toHaveAttribute(
      'href',
      `/properties/${IDS.property}`,
    );
  });

  it('shows a step set aside as N/A, the answer a step recorded, and its photo', async () => {
    const [done, open, noted] = commissioningSteps;
    if (!done || !open || !noted) {
      throw new Error('the fixture has three steps');
    }
    const photoId = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1';
    portalApi({
      [`GET /api/checklists/${CHECKLIST_IDS.commissioning}`]: {
        status: HTTP_STATUS.OK,
        body: {
          checklist: commissioning,
          items: [
            { ...done, answerKind: 'number', unit: 'min', answer: '42' },
            { ...open, done: true, na: true, allowNa: true },
            { ...noted, requiresPhoto: true, photoId },
          ],
          path: propertyPath,
        },
      },
    });
    render(<App initialPath={`/checklists/${CHECKLIST_IDS.commissioning}`} />);
    const list = await screen.findByRole('list', { name: 'Steps' });
    const steps = within(list).getAllByRole('listitem');
    expect(steps.map((step) => step.textContent)).toEqual([
      '✓Done: Label every run at both ends — 42 min',
      '–Not applicable: Test every run and record the result — not applicable',
      'To do: Photograph the rack front and rear',
    ]);
    // The N/A step drops out of the figure rather than counting as done.
    expect(screen.getByText('1 of 2 done · 1 N/A')).toBeInTheDocument();
    const photo = within(list).getByRole('img', {
      name: 'Taken for: Photograph the rack front and rear',
    });
    expect(photo).toHaveAttribute('src', `/api/photos/${photoId}/thumb`);
    expect(photo.closest('a')).toHaveAttribute('href', `/api/photos/${photoId}/file`);
    // Only the step with a photo carries one.
    expect(within(list).getAllByRole('img')).toHaveLength(1);
  });

  it('shows the customer their own sign-off with its signature, and nothing to sign', async () => {
    const signoffId = 'c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3';
    portalApi({
      [`GET /api/checklists/${CHECKLIST_IDS.commissioning}`]: {
        status: HTTP_STATUS.OK,
        body: {
          checklist: commissioning,
          items: commissioningSteps,
          signoffs: [
            {
              id: signoffId,
              checklistId: CHECKLIST_IDS.commissioning,
              workOrderId: null,
              signerName: 'Ana Ruiz',
              signerRole: 'Site manager',
              method: 'drawn',
              contentType: 'image/png',
              width: 900,
              height: 300,
              signedAt: AT,
              userId: null,
              username: 'randy',
              displayName: '',
              reopenedAt: null,
              reopenedBy: null,
              reopenedByUsername: '',
              reopenReason: '',
            },
          ],
          path: propertyPath,
        },
      },
    });
    render(<App initialPath={`/checklists/${CHECKLIST_IDS.commissioning}`} />);
    const signed = await screen.findByRole('region', { name: 'Signed off' });
    expect(within(signed).getByRole('img', { name: 'Signature of Ana Ruiz' })).toHaveAttribute(
      'src',
      `/api/signoffs/${signoffId}/image`,
    );
    expect(signed).toHaveTextContent('Ana Ruiz, Site manager');
    expect(screen.queryByRole('button', { name: 'Sign off' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Re-open' })).toBeNull();
  });

  it('shows no sign-off on a checklist nobody has signed', async () => {
    openCommissioning();
    await screen.findByRole('list', { name: 'Steps' });
    expect(screen.queryByRole('region', { name: 'Signed off' })).toBeNull();
  });

  it('says when a finished checklist has no steps written', async () => {
    portalApi({
      [`GET /api/checklists/${CHECKLIST_IDS.handover}`]: {
        status: HTTP_STATUS.OK,
        body: {
          checklist: {
            ...commissioning,
            id: CHECKLIST_IDS.handover,
            name: 'Handover',
            completedAt: AT,
          },
          items: [],
          path: propertyPath,
        },
      },
    });
    render(<App initialPath={`/checklists/${CHECKLIST_IDS.handover}`} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Handover' })).toBeInTheDocument();
    expect(screen.getByText('No steps yet · Complete')).toBeInTheDocument();
    expect(screen.getByText('No steps written yet.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Steps' })).toBeNull();
  });

  it('tells a client with no requests to raise one', async () => {
    portalApi({
      [`GET /api/clients/${IDS.client}/service-requests`]: {
        status: HTTP_STATUS.OK,
        body: { serviceRequests: [] },
      },
    });
    render(<App initialPath="/" />);
    expect(await screen.findByText(/No requests yet\. Raise one/u)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close request' })).toBeNull();
  });
});

/** The fold of the room called `name`; a nested room's name follows the room it is in. */
function fold(list: HTMLElement, name: string): HTMLDetailsElement {
  const found = within(list)
    .getByRole('heading', { level: 3, name: new RegExp(`${name}$`, 'u') })
    .closest('details');
  if (found === null) {
    throw new Error(`"${name}" does not open`);
  }
  return found;
}

function press(room: HTMLElement): void {
  const line = room.querySelector('summary');
  if (line === null) {
    throw new Error('the room has no line to press');
  }
  fireEvent.click(line);
}

describe('the rooms of a property on the portal', () => {
  const { closet, desk } = fixtureRooms();
  const lobby: RoomTree = {
    room: { ...closet.room, id: IDS.owner, name: 'Lobby' },
    rooms: [],
    racks: [],
    items: [{ ...ap, id: IDS.ups, name: 'Lobby AP' }],
    drops: [],
  };
  const pantry: RoomTree = {
    room: { ...closet.room, id: IDS.photo, name: 'Pantry' },
    rooms: [],
    racks: [],
    items: [],
    drops: [],
  };

  /** The rooms' own list, on the property's page with these rooms in it. */
  async function installed(rooms: readonly RoomTree[]): Promise<HTMLElement> {
    portalApi({
      [`GET /api/clients/${IDS.client}/tree`]: {
        status: HTTP_STATUS.OK,
        body: { ...tree, properties: [{ property, rooms }] },
      },
    });
    render(<App initialPath={`/properties/${IDS.property}`} />);
    return await screen.findByRole('list', { name: 'What is installed' });
  }

  it('shows two rooms or fewer opened, with no button to open every one', async () => {
    const list = await installed([closet]);
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(fold(list, closet.room.name).open).toBe(true);
    expect(fold(list, desk.room.name).open).toBe(true);
    expect(within(list).getByRole('cell', { name: switchItem.name })).toBeVisible();
    expect(screen.queryByRole('button', { name: /every room$/u })).toBeNull();
  });

  it('folds more than two rooms to a line saying how much is in each, and opens one in place', async () => {
    const list = await installed([closet, lobby, pantry]);
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
    expect([...list.querySelectorAll('summary')].map((line) => line.textContent)).toEqual([
      'Server closet1 rack · 2 devices',
      'Server closet › Under the desk1 device · 1 cable run',
      'Lobby1 device',
    ]);
    // A room with nothing in it says so, and has nothing to open.
    const bare = within(list).getByRole('heading', { level: 3, name: 'Pantry' });
    expect(bare.closest('details')).toBeNull();
    expect(bare.closest('li')).toHaveTextContent('Nothing recorded in this room.');

    const room = fold(list, 'Server closet');
    expect(room.open).toBe(false);
    expect(within(room).getByText(switchItem.name)).not.toBeVisible();
    press(room);
    await waitFor(() => {
      expect(room.open).toBe(true);
    });
    // Its rack's devices are read there; the rooms beside it stay folded.
    expect(
      within(within(room).getByRole('table', { name: 'Rack: Rack 1' })).getByRole('cell', {
        name: switchItem.name,
      }),
    ).toBeVisible();
    expect(fold(list, 'Under the desk').open).toBe(false);
    expect(fold(list, 'Lobby').open).toBe(false);
  });

  it('opens every room from one button, which then closes them all', async () => {
    const list = await installed([closet, lobby]);
    const rooms = ['Server closet', 'Under the desk', 'Lobby'].map((name) => fold(list, name));
    expect(rooms.map((room) => room.open)).toEqual([false, false, false]);
    fireEvent.click(screen.getByRole('button', { name: 'Open every room' }));
    expect(rooms.map((room) => room.open)).toEqual([true, true, true]);
    expect(within(list).getByRole('table', { name: 'Cable runs' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Close every room' }));
    expect(rooms.map((room) => room.open)).toEqual([false, false, false]);
    // With one closed by hand the button opens every room again.
    fireEvent.click(screen.getByRole('button', { name: 'Open every room' }));
    press(rooms[0]!);
    expect(await screen.findByRole('button', { name: 'Open every room' })).toBeInTheDocument();
    expect(rooms.map((room) => room.open)).toEqual([false, true, true]);
  });

  it('says when no rooms are recorded', async () => {
    portalApi({
      [`GET /api/clients/${IDS.client}/tree`]: {
        status: HTTP_STATUS.OK,
        body: { ...tree, properties: [{ property, rooms: [] }] },
      },
    });
    render(<App initialPath={`/properties/${IDS.property}`} />);
    expect(await screen.findByText('No rooms recorded yet.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'What is installed' })).toBeNull();
  });
});

describe('logins the team asked for', () => {
  const asked = {
    id: REQUEST_ID,
    clientId: IDS.client,
    label: 'ISP admin login',
    category: 'isp' as const,
    message: 'The login you use at comcast.com',
    state: 'open' as const,
    vaultEntryId: null,
    requestedByUsername: 'randy',
    requestedAt: AT,
    submittedByUsername: '',
    submittedAt: null,
    decidedByUsername: '',
    decidedAt: null,
  };

  it('shows nothing until the team asks for a login', async () => {
    portalApi({
      [`GET /api/clients/${IDS.client}/credential-requests`]: {
        status: HTTP_STATUS.OK,
        body: { requests: [] },
      },
    });
    render(<App initialPath="/" />);
    expect(await screen.findByText('Access point replaced Tuesday')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /Logins the team asked for/u })).toBeNull();
  });

  it('names who asked by display name, else by username', async () => {
    portalApi({
      [`GET /api/clients/${IDS.client}/credential-requests`]: {
        status: HTTP_STATUS.OK,
        body: {
          requests: [
            { ...asked, requestedByDisplayName: 'Alex Admin' },
            { ...asked, id: IDS.owner, label: 'Old router' },
          ],
        },
      },
    });
    render(<App initialPath="/" />);
    const section = await screen.findByRole('region', { name: /Logins the team asked for/u });
    const rows = within(section).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Asked by Alex Admin on');
    expect(rows[0]).not.toHaveTextContent('randy');
    expect(rows[1]).toHaveTextContent('Asked by randy on');
  });

  it('answers an open request through a password field, and never shows it again', async () => {
    const sent: unknown[] = [];
    portalApi({
      [`GET /api/clients/${IDS.client}/credential-requests`]: {
        status: HTTP_STATUS.OK,
        body: {
          requests: [
            asked,
            {
              ...asked,
              id: IDS.owner,
              label: 'Old router',
              message: '',
              state: 'submitted',
              submittedAt: AT,
            },
          ],
        },
      },
      [`POST /api/credential-requests/${REQUEST_ID}/submit`]: (body: unknown) => {
        sent.push(body);
        return {
          status: HTTP_STATUS.OK,
          body: { request: { ...asked, state: 'submitted', submittedAt: AT } },
        };
      },
    });
    render(<App initialPath="/" />);
    const section = await screen.findByRole('region', { name: /Logins the team asked for/u });
    expect(within(section).getByText('The login you use at comcast.com')).toBeInTheDocument();
    expect(within(section).getByText('Waiting for you')).toBeInTheDocument();
    expect(within(section).getByText('Sent — the team will check it')).toBeInTheDocument();
    // Only the open one can be answered.
    expect(within(section).getAllByRole('button', { name: /^Send:/u })).toHaveLength(1);
    fireEvent.click(within(section).getByRole('button', { name: 'Send: ISP admin login' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send: ISP admin login' });
    const password = within(dialog).getByLabelText(/^Password/u);
    expect(password).toHaveAttribute('type', 'password');
    fireEvent.change(within(dialog).getByLabelText('Username'), { target: { value: 'admin' } });
    fireEvent.change(password, { target: { value: 'Pa55-from-client' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send to the team' }));
    await waitFor(() => {
      expect(sent).toEqual([{ username: 'admin', password: 'Pa55-from-client', notes: '' }]);
    });
    expect(screen.queryByText('Pa55-from-client')).toBeNull();
  });
});
