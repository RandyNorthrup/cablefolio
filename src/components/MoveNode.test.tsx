// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { baseRoutes, client, IDS, property, room, roomPath } from '../test-utils/fixtures.ts';
import { openMoreActions } from '../test-utils/more-actions.ts';
import { emptyNotesRoutes } from '../test-utils/notes.ts';
import { roomRoutes } from '../test-utils/page-routes.ts';
import type { MoveSummary } from '../../shared/schemas/move.ts';

// The move sheet on a room and on a property: the destination chosen, the
// preview read and shown, the choices it offers made, and the move sent with
// them.

afterEach(() => {
  vi.unstubAllGlobals();
});

const CLINIC = 'aaaa1111-aaaa-4aaa-8aaa-aaaa1111aaaa';
const BRAND_CO = 'bbbb2222-bbbb-4bbb-8bbb-bbbb2222bbbb';

const NOTHING_CLEARED = {
  runEnds: 0,
  portParents: 0,
  planMarkers: 0,
  outlines: 0,
  pathwayRuns: 0,
  feeds: 0,
  relationships: 0,
  responsibilities: 0,
  reservations: 0,
  supplierContacts: 0,
};

const roomSummary: MoveSummary = {
  destination: 'Clinic (Brand Co)',
  crossClient: true,
  identifier: { current: 'RM01', taken: true, suggested: 'RM02' },
  cableIds: [{ dropId: IDS.drop, label: 'Run 1', from: 'CBL-0001', to: 'CBL-0003' }],
  cutLinks: [{ id: IDS.connection, description: 'AP Lobby — Core switch port 1' }],
  vlans: [{ tag: 20, name: 'Cameras' }],
  wlans: [{ ssid: 'Office', copied: true }],
  circuits: [],
  cleared: { ...NOTHING_CLEARED, runEnds: 1 },
};

const propertySummary: MoveSummary = {
  destination: 'Brand Co',
  crossClient: true,
  identifier: { current: 'PR01', taken: false, suggested: 'PR01' },
  cableIds: [],
  cutLinks: [],
  vlans: [],
  wlans: [],
  circuits: [],
  cleared: NOTHING_CLEARED,
};

/** The fixture room's page, plus the destinations and previews the move sheet reads. */
function moveRoutes() {
  return {
    ...roomRoutes(),
    'GET /api/map/properties': {
      status: HTTP_STATUS.OK,
      body: {
        properties: [
          { ...property, clientName: client.name },
          { ...property, id: CLINIC, clientId: BRAND_CO, name: 'Clinic', clientName: 'Brand Co' },
        ],
      },
    },
    [`GET /api/rooms/${IDS.room}/move?propertyId=${CLINIC}`]: {
      status: HTTP_STATUS.OK,
      body: { summary: roomSummary },
    },
    [`POST /api/rooms/${IDS.room}/move`]: {
      status: HTTP_STATUS.OK,
      body: { room: { ...room, propertyId: CLINIC, identifier: 'RM02' }, summary: roomSummary },
    },
  };
}

describe('MoveNodeButton on a room', () => {
  it('previews the chosen property, offers the free short ID and a choice per VLAN, and moves with them', async () => {
    const api = fakeApi(moveRoutes());
    render(<App initialPath={`/rooms/${IDS.room}`} />);
    await openMoreActions();
    fireEvent.click(await screen.findByRole('button', { name: 'Move Server closet' }));
    const form = await screen.findByRole('form', { name: 'Move room' });
    // Only the other property is offered, named with its client.
    const destination = within(form).getByLabelText('Move to');
    expect(within(destination).queryByText(/Head office/u)).not.toBeInTheDocument();
    fireEvent.change(destination, { target: { value: CLINIC } });
    expect(await within(form).findByText('1 link removed')).toBeInTheDocument();
    expect(within(form).getByText('short ID RM01 is used there')).toBeInTheDocument();
    expect(
      within(form).getByText('1 cable ID renumbered (CBL-0001 → CBL-0003)'),
    ).toBeInTheDocument();
    expect(within(form).getByText('1 run end forgotten')).toBeInTheDocument();
    expect(within(form).getByText('1 wireless network copied (Office)')).toBeInTheDocument();
    expect(
      within(within(form).getByRole('list', { name: 'Links removed' })).getByText(
        'AP Lobby — Core switch port 1',
      ),
    ).toBeInTheDocument();
    // The ID field starts on the free one; the VLAN choice starts on copying.
    const identifier = within(form).getByLabelText('Short ID at the destination');
    expect(identifier).toHaveValue('RM02');
    const vlan = within(form).getByLabelText('VLAN 20 (Cameras), which the destination lacks');
    expect(vlan).toHaveValue('copy');
    fireEvent.change(vlan, { target: { value: 'clear' } });
    fireEvent.change(identifier, { target: { value: 'RM09' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls).toContainEqual({
        method: 'POST',
        path: `/api/rooms/${IDS.room}/move`,
        body: { propertyId: CLINIC, identifier: 'RM09', vlans: { '20': 'clear' } },
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole('form', { name: 'Move room' })).not.toBeInTheDocument();
    });
  });

  it('sends nothing until a destination is chosen, and says so', async () => {
    const api = fakeApi(moveRoutes());
    render(<App initialPath={`/rooms/${IDS.room}`} />);
    await openMoreActions();
    fireEvent.click(await screen.findByRole('button', { name: 'Move Server closet' }));
    const form = await screen.findByRole('form', { name: 'Move room' });
    fireEvent.submit(form);
    expect(within(form).getByText('Choose where to move it')).toBeInTheDocument();
    expect(api.calls.filter((entry) => entry.method === 'POST')).toHaveLength(0);
  });
});

/** Open the property's move sheet with the other client chosen, whose preview is `summary`. */
async function openPropertyMove(summary: MoveSummary) {
  const api = fakeApi({
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    [`GET /api/properties/${IDS.property}`]: {
      status: HTTP_STATUS.OK,
      body: { property, rooms: [room], path: roomPath.slice(0, 2) },
    },
    'GET /api/clients': {
      status: HTTP_STATUS.OK,
      body: { clients: [client, { ...client, id: BRAND_CO, name: 'Brand Co' }] },
    },
    [`GET /api/properties/${IDS.property}/move?clientId=${BRAND_CO}`]: {
      status: HTTP_STATUS.OK,
      body: { summary },
    },
    [`POST /api/properties/${IDS.property}/move`]: {
      status: HTTP_STATUS.OK,
      body: { property: { ...property, clientId: BRAND_CO }, summary },
    },
  });
  render(<App initialPath={`/properties/${IDS.property}`} />);
  await openMoreActions();
  fireEvent.click(await screen.findByRole('button', { name: `Move ${property.name}` }));
  const form = await screen.findByRole('form', { name: 'Move property' });
  fireEvent.change(within(form).getByLabelText('Move to'), { target: { value: BRAND_CO } });
  return { api, form };
}

describe('MoveNodeButton on a property', () => {
  it('sends the choice made for a VLAN the other client lacks', async () => {
    const { api, form } = await openPropertyMove({
      ...propertySummary,
      vlans: [{ tag: 20, name: 'Cameras' }],
    });
    fireEvent.change(
      await within(form).findByLabelText('VLAN 20 (Cameras), which the destination lacks'),
      { target: { value: 'keep' } },
    );
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls).toContainEqual({
        method: 'POST',
        path: `/api/properties/${IDS.property}/move`,
        body: { clientId: BRAND_CO, vlans: { '20': 'keep' } },
      });
    });
  });

  it('offers the other clients and moves the property under the chosen one', async () => {
    const { api, form } = await openPropertyMove(propertySummary);
    expect(
      await within(form).findByText('Nothing else changes: everything below it comes along.'),
    ).toBeInTheDocument();
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls).toContainEqual({
        method: 'POST',
        path: `/api/properties/${IDS.property}/move`,
        body: { clientId: BRAND_CO },
      });
    });
  });
});
