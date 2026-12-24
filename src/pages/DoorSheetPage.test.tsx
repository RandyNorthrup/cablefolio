// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import {
  baseRoutes,
  IDS,
  panel,
  property,
  propertyPath,
  rack,
  rackPath,
  room,
  roomPath,
  switchItem,
  tree,
  ups,
} from '../test-utils/fixtures.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('DoorSheetPage', () => {
  it('renders a single-rack door sheet with QR code, mounted schedule, and print action', async () => {
    const print = vi.fn();
    vi.stubGlobal('print', print);
    fakeApi({
      ...baseRoutes(),
      [`GET /api/racks/${IDS.rack}`]: {
        status: HTTP_STATUS.OK,
        body: { rack, items: [switchItem, panel], path: rackPath },
      },
    });
    render(<App initialPath={`/racks/${IDS.rack}/door-sheet`} />);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Door sheet for Rack 1' }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: 'QR code opening Rack 1' })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Door sheet for Rack 1' })).toBeInTheDocument();
    expect(screen.getAllByText('Core switch').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Print' }));
    expect(print).toHaveBeenCalledOnce();
  });

  it('draws no sheet to print when the links could not be read', async () => {
    fakeApi({
      ...baseRoutes(),
      [`GET /api/racks/${IDS.rack}`]: {
        status: HTTP_STATUS.OK,
        body: { rack, items: [switchItem, panel], path: rackPath },
      },
      [`GET /api/clients/${IDS.client}/connections`]: {
        status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
        body: { error: 'Internal Server Error' },
      },
    });
    render(<App initialPath={`/racks/${IDS.rack}/door-sheet`} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the rack details.');
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    // What would come out of the printer is the message.
    expect(screen.getByRole('button', { name: 'Print' })).toBeDisabled();
  });

  it('defaults property rack audit to four-up landscape layout and switches to single door sheets', async () => {
    fakeApi({
      ...baseRoutes(),
      [`GET /api/properties/${IDS.property}`]: {
        status: HTTP_STATUS.OK,
        body: { property, rooms: [room], path: propertyPath },
      },
    });
    render(<App initialPath={`/properties/${IDS.property}/rack-audit`} />);

    const auditSheet = await screen.findByRole('article', { name: 'Rack audit sheet 1' });
    expect(auditSheet).toHaveAttribute('data-layout', 'four-up');
    expect(screen.getByText('Checked by:')).toBeInTheDocument();

    // Without the check boxes there is nothing to sign for.
    fireEvent.click(screen.getByLabelText('Audit check boxes & sign-off'));
    expect(screen.queryByText('Checked by:')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Audit check boxes & sign-off'));

    fireEvent.click(screen.getByRole('button', { name: 'Door sheet (1 per page)' }));
    expect(screen.getByRole('article', { name: 'Door sheet for Rack 1' })).toHaveAttribute(
      'data-layout',
      'door',
    );
  });

  it('renders a room closet door sheet with unracked summary and rack sheet', async () => {
    fakeApi({
      ...baseRoutes(),
      [`GET /api/rooms/${IDS.room}`]: {
        status: HTTP_STATUS.OK,
        body: { room, rooms: [], racks: [rack], items: [], drops: [], path: roomPath },
      },
    });
    render(<App initialPath={`/rooms/${IDS.room}/door-sheet`} />);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Closet door sheet for Server closet' }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('article', { name: 'Door sheet for Rack 1' }),
    ).toBeInTheDocument();
  });

  it('toggles rear elevation, recorded links, and audit check boxes on a door sheet', async () => {
    const rearPdu = { ...ups, name: 'Rear PDU', face: 'back' as const };
    const propTree = tree.properties[0]!;
    const roomTree = propTree.rooms[0]!;
    const rackTree = roomTree.racks[0]!;
    const customTree = {
      ...tree,
      properties: [
        {
          ...propTree,
          rooms: [
            {
              ...roomTree,
              racks: [{ ...rackTree, items: [switchItem, panel, rearPdu] }],
            },
          ],
        },
      ],
    };
    fakeApi({
      ...baseRoutes(),
      [`GET /api/clients/${IDS.client}/tree`]: { status: HTTP_STATUS.OK, body: customTree },
      [`GET /api/racks/${IDS.rack}`]: {
        status: HTTP_STATUS.OK,
        body: { rack, items: [switchItem, panel, rearPdu], path: rackPath },
      },
    });
    render(<App initialPath={`/racks/${IDS.rack}/door-sheet`} />);

    expect(
      await screen.findByRole('heading', { level: 3, name: 'Rear elevation' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: /^Recorded links/u })).toBeInTheDocument();
    expect(screen.queryByText('Checked by:')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Include rear elevation'));
    expect(
      screen.queryByRole('heading', { level: 3, name: 'Rear elevation' }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/^Include links/u));
    expect(
      screen.queryByRole('heading', { level: 3, name: /^Recorded links/u }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Audit check boxes & sign-off'));
    expect(screen.getByText('Checked by:')).toBeInTheDocument();
  });
});
