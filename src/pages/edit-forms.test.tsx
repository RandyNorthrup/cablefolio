// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import {
  ap,
  baseRoutes,
  client,
  clientPath,
  IDS,
  property,
  propertyPath,
  rack,
  rackPath,
  room,
  roomPath,
  subRoom,
} from '../test-utils/fixtures.ts';
import { emptyNotesRoutes } from '../test-utils/notes.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('editing existing nodes', () => {
  it('edits a property with the form prefilled', async () => {
    const api = fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      [`GET /api/properties/${IDS.property}`]: {
        status: HTTP_STATUS.OK,
        body: { property, rooms: [], path: propertyPath },
      },
      [`PATCH /api/properties/${IDS.property}`]: { status: HTTP_STATUS.OK, body: { property } },
    });
    render(<App initialPath={`/properties/${IDS.property}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit property' }));
    expect(screen.getByLabelText('City')).toHaveValue('Springfield');
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Eugene' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Save property' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toMatchObject({
        name: 'Clinic',
        city: 'Eugene',
      });
    });
  });

  it('starts each edit form from the node’s Short ID, so saving it unchanged keeps the ID', async () => {
    // A blank Short ID asks the Worker for the next one in the parent (the
    // field's hint says so, and migration 0051's trigger does it), so a form
    // that opened blank renumbered the node on every save.
    const api = fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      [`GET /api/clients/${IDS.client}`]: {
        status: HTTP_STATUS.OK,
        body: { client: { ...client, identifier: 'CL07' }, properties: [], path: clientPath },
      },
      [`PATCH /api/clients/${IDS.client}`]: { status: HTTP_STATUS.OK, body: { client } },
      [`GET /api/properties/${IDS.property}`]: {
        status: HTTP_STATUS.OK,
        body: { property: { ...property, identifier: 'PR03' }, rooms: [], path: propertyPath },
      },
      [`PATCH /api/properties/${IDS.property}`]: { status: HTTP_STATUS.OK, body: { property } },
      [`GET /api/rooms/${IDS.room}`]: {
        status: HTTP_STATUS.OK,
        body: {
          room: { ...room, identifier: 'RM05' },
          rooms: [],
          racks: [],
          items: [],
          drops: [],
          path: roomPath,
        },
      },
      [`PATCH /api/rooms/${IDS.room}`]: { status: HTTP_STATUS.OK, body: { room } },
      [`GET /api/racks/${IDS.rack}`]: {
        status: HTTP_STATUS.OK,
        body: { rack: { ...rack, identifier: 'RK02' }, items: [], path: rackPath },
      },
      [`PATCH /api/racks/${IDS.rack}`]: { status: HTTP_STATUS.OK, body: { rack } },
    });
    const nodes = [
      { page: `/clients/${IDS.client}`, kind: 'client', id: 'CL07' },
      { page: `/properties/${IDS.property}`, kind: 'property', id: 'PR03' },
      { page: `/rooms/${IDS.room}`, kind: 'room', id: 'RM05' },
      { page: `/racks/${IDS.rack}`, kind: 'rack', id: 'RK02' },
    ];
    for (const node of nodes) {
      const { unmount } = render(<App initialPath={node.page} />);
      fireEvent.click(await screen.findByRole('button', { name: `Edit ${node.kind}` }));
      const form = screen.getByRole('form', { name: `Save ${node.kind}` });
      const field = within(form).getByLabelText('Short ID');
      const shown = field instanceof HTMLInputElement ? field.value : '(not a text field)';
      expect(`${node.kind} shows ${shown}`).toBe(`${node.kind} shows ${node.id}`);
      fireEvent.submit(form);
      await waitFor(() => {
        const patch = api.calls.find(
          (call) => call.method === 'PATCH' && call.path === `/api${node.page}`,
        );
        expect(patch?.body).toMatchObject({ identifier: node.id });
      });
      unmount();
    }
  });

  it('edits a rack and a room, and adds a rack and a sub-room from the room page', async () => {
    const api = fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      [`GET /api/racks/${IDS.rack}`]: {
        status: HTTP_STATUS.OK,
        body: { rack, items: [], path: rackPath },
      },
      [`PATCH /api/racks/${IDS.rack}`]: { status: HTTP_STATUS.OK, body: { rack } },
      [`GET /api/rooms/${IDS.room}`]: {
        status: HTTP_STATUS.OK,
        body: { room, rooms: [subRoom], racks: [rack], items: [ap], drops: [], path: roomPath },
      },
      [`PATCH /api/rooms/${IDS.room}`]: { status: HTTP_STATUS.OK, body: { room } },
      [`POST /api/rooms/${IDS.room}/racks`]: { status: HTTP_STATUS.CREATED, body: { rack } },
      [`POST /api/rooms/${IDS.room}/rooms`]: {
        status: HTTP_STATUS.CREATED,
        body: { room: subRoom },
      },
    });
    const { unmount } = render(<App initialPath={`/racks/${IDS.rack}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit rack' }));
    expect(screen.getByLabelText('Depth')).toHaveValue('18 in');
    fireEvent.change(screen.getByLabelText('Depth'), { target: { value: '24 in' } });
    // A rack records its form factor and its role on site.
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'cabinet' } });
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'MDF' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Save rack' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toMatchObject({
        depth: '24 in',
        mountType: 'Wall',
        kind: 'cabinet',
        role: 'MDF',
      });
    });
    unmount();

    render(<App initialPath={`/rooms/${IDS.room}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit room' }));
    // The old free-text story is still read and edited while the room sits on
    // no drawn floor; "Floor" itself is now the floor picker.
    fireEvent.change(screen.getByLabelText('Floor label'), { target: { value: '2' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Save room' }));
    await waitFor(() => {
      expect(
        api.calls.find((call) => call.path === `/api/rooms/${IDS.room}` && call.method === 'PATCH')
          ?.body,
      ).toMatchObject({ floor: '2' });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Add rack' }));
    fireEvent.change(screen.getByLabelText('Rack name'), { target: { value: 'Rack 2' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add rack' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.path.endsWith('/racks'))?.body).toMatchObject({
        name: 'Rack 2',
      });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Add sub-room' }));
    fireEvent.change(screen.getByLabelText('Room name'), { target: { value: 'Nook' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add sub-room' }));
    await waitFor(() => {
      expect(
        api.calls.find((call) => call.path.endsWith(`/rooms/${IDS.room}/rooms`))?.body,
      ).toMatchObject({ name: 'Nook' });
    });
    expect(
      within(screen.getByRole('list', { name: 'Sub-rooms' })).getByRole('link'),
    ).toHaveTextContent('Under the desk');
  });
});
