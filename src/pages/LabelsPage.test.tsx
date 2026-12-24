// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import * as saveFile from '../save-file.ts';
import { fakeApi } from '../test-utils/fake-api.ts';
import { expectNotOffered, expectOffered, fieldSession } from '../test-utils/field-seat.tsx';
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
  subRoom,
  subRoomPath,
  switchItem,
} from '../test-utils/fixtures.ts';
import { sheetZoom } from './LabelsPage.tsx';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  // The stock and the lines are remembered on the device; each test starts afresh.
  localStorage.clear();
});

/** The routes a property's labels page reads: the base tree and the property. */
function propertyRoutes() {
  return {
    ...baseRoutes(),
    [`GET /api/properties/${IDS.property}`]: {
      status: HTTP_STATUS.OK,
      body: { property, rooms: [room], path: propertyPath },
    },
  };
}

function labelNames(): string[] {
  return screen
    .getAllByRole('img', { name: /^QR code opening/u })
    .map((code) => code.getAttribute('alt') ?? '');
}

describe('LabelsPage', () => {
  it('prints a QR label per room, rack, device, and panel of the property, and runs on request', async () => {
    fakeApi(propertyRoutes());
    render(<App initialPath={`/properties/${IDS.property}/labels`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Labels for Clinic' }),
    ).toBeInTheDocument();
    const sheet = await screen.findByRole('list', { name: 'Label sheet 1' });
    // Rooms are on the sheet by default so a technician can scan the room and
    // then the device; the property's own sticker is asked for.
    expect(labelNames()).toEqual([
      'QR code opening Server closet',
      'QR code opening Rack 1',
      'QR code opening Core switch',
      'QR code opening Panel A',
      'QR code opening Under the desk',
      'QR code opening AP Lobby',
    ]);
    expect(screen.getByText('6 labels on 1 sheet.')).toBeInTheDocument();
    // Each code is drawn on the device, from the node's own address, with its words beside it.
    const code = within(sheet).getAllByRole('img')[0];
    expect(code).toHaveAttribute('src', expect.stringMatching(/^data:image\/svg\+xml/u));
    expect(sheet).toHaveTextContent('Rack 1');
    // The rack and the sub-room both sit in the server closet.
    expect(within(sheet).getAllByText('Clinic › Server closet')).toHaveLength(2);
    expect(within(sheet).getAllByText('Clinic › Server closet › Rack 1')).toHaveLength(2);
    expect(within(sheet).getByText('Clinic › Server closet › Under the desk')).toBeInTheDocument();
    expect(within(sheet).getByText('Switch')).toBeInTheDocument();

    // Runs are off the sheet until asked for; devices can be left off.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Runs' }));
    expect(labelNames()).toContain('QR code opening D-01');
    expect(screen.getByText('Cat6')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Devices' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Rooms' }));
    expect(labelNames()).toEqual([
      'QR code opening Rack 1',
      'QR code opening Panel A',
      'QR code opening D-01',
    ]);

    // The property's own sticker is one label, named by its address.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Property' }));
    expect(labelNames()).toContain('QR code opening Clinic');
    expect(screen.getByText('1 Main St, Springfield, OR, 97477')).toBeInTheDocument();
  });

  it('lays the labels out as tape, prints, and says when nothing is chosen', async () => {
    fakeApi(propertyRoutes());
    const print = vi.fn();
    vi.stubGlobal('print', print);
    render(<App initialPath={`/properties/${IDS.property}/labels`} />);
    await screen.findByRole('list', { name: 'Label sheet 1' });
    fireEvent.change(screen.getByLabelText('Stock'), { target: { value: 'tape-24' } });
    expect(screen.getByRole('list', { name: 'Tape labels' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Label sheet 1' })).not.toBeInTheDocument();
    expect(screen.getByText('6 labels.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Print' }));
    expect(print).toHaveBeenCalledTimes(1);

    for (const kind of ['Rooms', 'Racks', 'Devices', 'Patch panels']) {
      fireEvent.click(screen.getByRole('checkbox', { name: kind }));
    }
    expect(screen.getByText(/Nothing to print/u)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print' })).toBeDisabled();
  });

  it('prints the chosen lines under each name on the chosen stock, and remembers both', async () => {
    fakeApi(propertyRoutes());
    const first = render(<App initialPath={`/properties/${IDS.property}/labels`} />);
    await screen.findByRole('list', { name: 'Label sheet 1' });
    expect(screen.queryByText('IP 10.0.0.2')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'IP address' }));
    expect(screen.getByText('IP 10.0.0.2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Path' }));
    expect(screen.queryByText('Clinic › Server closet › Rack 1')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Stock'), { target: { value: 'avery-l7651' } });
    // Each sheet goes to the named page of its stock's size.
    expect(screen.getByRole('list', { name: 'Label sheet 1' })).toHaveAttribute(
      'data-page',
      'a4-sheet',
    );
    expect(screen.getByText('6 labels on 1 sheet.')).toBeInTheDocument();
    first.unmount();

    // Back on the page later, this device still has the same choices.
    render(<App initialPath={`/properties/${IDS.property}/labels`} />);
    await screen.findByRole('list', { name: 'Label sheet 1' });
    expect(screen.getByLabelText('Stock')).toHaveValue('avery-l7651');
    expect(screen.getByRole('checkbox', { name: 'IP address' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Path' })).not.toBeChecked();
    expect(screen.getByText('IP 10.0.0.2')).toBeInTheDocument();
  });

  it('names the lines a small stock has no room for, and how to set a labeler up', async () => {
    fakeApi(propertyRoutes());
    render(<App initialPath={`/properties/${IDS.property}/labels`} />);
    await screen.findByRole('list', { name: 'Label sheet 1' });
    fireEvent.click(screen.getByRole('checkbox', { name: 'IP address' }));
    expect(screen.queryByText(/left off/u)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Stock'), { target: { value: 'tape-12' } });
    expect(
      screen.getByText(
        'Tape: 12 mm has room for 2 lines under the name: IP address left off where a label had more.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('IP 10.0.0.2')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Stock')).toHaveAccessibleDescription(
      "Each label prints as its own 50 × 12 mm page: set the printer's paper to that size.",
    );
    expect(screen.getByRole('list', { name: 'Tape labels' })).toHaveAttribute(
      'data-page',
      'tape-12',
    );
  });

  it('prints both-ends wire flags for the runs on request', async () => {
    fakeApi(propertyRoutes());
    render(<App initialPath={`/properties/${IDS.property}/labels`} />);
    await screen.findByRole('list', { name: 'Label sheet 1' });
    // The wire-flags option appears because the property has a run; turning it
    // on prints two flags for that run, each opening it.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Wire flags (both ends)' }));
    const flags = await screen.findByRole('list', { name: 'Wire flag sheet 1' });
    expect(within(flags).getAllByText('CBL-0001')).toHaveLength(2);
    expect(within(flags).getByText(/Near end/u)).toBeInTheDocument();
    expect(within(flags).getByText(/Far end/u)).toBeInTheDocument();
  });

  it('draws a sheet down to the room a phone has, and gives a label’s spare lines to its path', async () => {
    // A phone's 408px of room for a Letter page 816px wide (215.9 mm).
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 408, 600),
    );
    fakeApi(propertyRoutes());
    render(<App initialPath={`/properties/${IDS.property}/labels`} />);
    const sheet = await screen.findByRole('list', { name: 'Label sheet 1' });
    const zoom = Number(sheet.parentElement?.style.getPropertyValue('--sheet-zoom'));
    expect(zoom).toBeCloseTo(0.5, 2);
    // A Letter label has room for more lines than its type and path, so the
    // path may wrap over them; on 12 mm tape its two lines are all there is.
    const path = within(sheet).getAllByText('Clinic › Server closet')[0];
    expect(path).toHaveAttribute('data-wraps');
    expect(within(sheet).getAllByText('Switch')[0]).not.toHaveAttribute('data-wraps');
    fireEvent.change(screen.getByLabelText('Stock'), { target: { value: 'tape-12' } });
    const tape = screen.getByRole('list', { name: 'Tape labels' });
    expect(within(tape).getAllByText('Clinic › Server closet')[0]).not.toHaveAttribute(
      'data-wraps',
    );
  });

  it('draws a sheet at its true size wherever it fits, and before the room is known', () => {
    expect(sheetZoom(408, 816)).toBe(0.5);
    expect(sheetZoom(1600, 816)).toBe(1);
    expect(sheetZoom(0, 816)).toBe(1);
  });

  it('labels one rack and what it holds', async () => {
    fakeApi({
      ...baseRoutes(),
      [`GET /api/racks/${IDS.rack}`]: {
        status: HTTP_STATUS.OK,
        body: { rack, items: [switchItem, panel], path: rackPath },
      },
    });
    render(<App initialPath={`/racks/${IDS.rack}/labels`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Labels for Rack 1' }),
    ).toBeInTheDocument();
    await screen.findByRole('list', { name: 'Label sheet 1' });
    expect(labelNames()).toEqual([
      'QR code opening Rack 1',
      'QR code opening Core switch',
      'QR code opening Panel A',
    ]);
    // The trail leads back to the rack.
    expect(
      within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole('link', {
        name: 'Rack 1',
      }),
    ).toHaveAttribute('href', `/racks/${IDS.rack}`);
  });

  it('labels one room and what is in it, with the wire flags of its own runs', async () => {
    fakeApi({
      ...baseRoutes(),
      [`GET /api/rooms/${IDS.subRoom}`]: {
        status: HTTP_STATUS.OK,
        body: { room: subRoom, rooms: [], racks: [], items: [], drops: [], path: subRoomPath },
      },
    });
    render(<App initialPath={`/rooms/${IDS.subRoom}/labels`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Labels for Under the desk' }),
    ).toBeInTheDocument();
    await screen.findByRole('list', { name: 'Label sheet 1' });
    expect(labelNames()).toEqual(['QR code opening Under the desk', 'QR code opening AP Lobby']);
    // The property's own sticker is not a room's to print.
    expect(screen.queryByRole('checkbox', { name: 'Property' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Wire flags (both ends)' }));
    const flags = await screen.findByRole('list', { name: 'Wire flag sheet 1' });
    expect(within(flags).getAllByText('CBL-0001')).toHaveLength(2);
  });

  it('counts the rooms inside a room as part of it, and offers a rack only what a rack holds', async () => {
    fakeApi({
      ...baseRoutes(),
      [`GET /api/rooms/${IDS.room}`]: {
        status: HTTP_STATUS.OK,
        body: { room, rooms: [subRoom], racks: [rack], items: [], drops: [], path: roomPath },
      },
      [`GET /api/racks/${IDS.rack}`]: {
        status: HTTP_STATUS.OK,
        body: { rack, items: [switchItem, panel], path: rackPath },
      },
    });
    const closet = render(<App initialPath={`/rooms/${IDS.room}/labels`} />);
    await screen.findByRole('list', { name: 'Label sheet 1' });
    expect(labelNames()).toEqual([
      'QR code opening Server closet',
      'QR code opening Rack 1',
      'QR code opening Core switch',
      'QR code opening Panel A',
      'QR code opening Under the desk',
      'QR code opening AP Lobby',
    ]);
    closet.unmount();

    render(<App initialPath={`/racks/${IDS.rack}/labels`} />);
    await screen.findByRole('list', { name: 'Label sheet 1' });
    const kinds = screen.getByRole('group', { name: 'Print labels for' });
    expect(within(kinds).getAllByRole('checkbox')).toHaveLength(3);
    for (const name of ['Racks', 'Devices', 'Patch panels']) {
      expect(within(kinds).getByRole('checkbox', { name })).toBeChecked();
    }
  });

  it('downloads vendor-tailored CSVs for DYMO, Brady, Brother, and Epson', async () => {
    fakeApi(propertyRoutes());
    const saved: { blob: Blob; name: string }[] = [];
    vi.spyOn(saveFile, 'saveBlob').mockImplementation((blob, name) => {
      saved.push({ blob, name });
    });

    render(<App initialPath={`/properties/${IDS.property}/labels`} />);
    await screen.findByRole('list', { name: 'Label sheet 1' });

    fireEvent.change(screen.getByLabelText('Labeler export'), { target: { value: 'brother' } });
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));

    expect(saved).toHaveLength(1);
    expect(saved[0]?.name).toBe('clinic-brother-labels.csv');
    const text = await saved[0]?.blob.text();
    expect(text).toContain('Title,Subtitle,Detail1,Detail2,QR_URL');
    expect(text).toContain('Core switch');
  });

  it('prints labels for a field seat and exports none', async () => {
    fakeApi({
      ...propertyRoutes(),
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: fieldSession },
    });
    render(<App initialPath={`/properties/${IDS.property}/labels`} />);
    await screen.findByRole('list', { name: 'Label sheet 1' });
    expectOffered(['Print']);
    expectNotOffered(['Download CSV']);
    expect(screen.queryByLabelText('Labeler export')).not.toBeInTheDocument();
  });

  it('prints a single replacement label for one device without kind checkboxes', async () => {
    fakeApi({
      ...baseRoutes(),
      [`GET /api/items/${IDS.switchItem}`]: {
        status: HTTP_STATUS.OK,
        body: {
          item: switchItem,
          path: [...rackPath, { type: 'item', id: IDS.switchItem, name: switchItem.name }],
        },
      },
    });
    render(<App initialPath={`/items/${IDS.switchItem}/labels`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Label for Core switch' }),
    ).toBeInTheDocument();
    await screen.findByRole('list', { name: 'Label sheet 1' });
    expect(labelNames()).toEqual(['QR code opening Core switch']);
    expect(screen.queryByText('Print labels for')).not.toBeInTheDocument();
  });
});
