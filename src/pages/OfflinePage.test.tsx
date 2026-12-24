// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import 'fake-indexeddb/auto';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { ToastProvider, ToastRegion } from '../components/Toast.tsx';
import { resetOfflineState } from '../offline/state.ts';
import { dropCopy, enqueue, listQueue, openCopyFor, rememberKept } from '../offline/store.ts';
import { signedInWrapper } from '../test-utils/field-seat.tsx';
import { describeSize, describeStatus, describeWrite, OfflinePage } from './OfflinePage.tsx';
import type { QueuedWrite } from '../offline/db.ts';

// Settings → Offline: what this device holds and what it still owes the
// server. Everything a person can do about a queued change is here, because
// the page the change was made on has long since closed.

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const AT = '2026-09-07T09:00:00.000Z';
const LATER = '2026-09-07T10:00:00.000Z';
const KIBIBYTE = 1024;
const MEBIBYTE = KIBIBYTE * KIBIBYTE;

function queued(overrides: Partial<QueuedWrite> = {}): QueuedWrite {
  return {
    method: 'PATCH',
    path: '/api/rooms/r1',
    body: { name: 'Plant room' },
    form: null,
    files: [],
    idempotencyKey: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    ifMatch: AT,
    entity: 'rooms/r1',
    createdIds: [],
    createdAt: AT,
    attempts: 0,
    nextAttemptAt: '',
    lastError: '',
    status: 'queued',
    serverCurrent: null,
    mine: { name: 'Plant room' },
    ...overrides,
  };
}

/** What the page says of a queued request. */
function words(method: string, path: string, body: unknown = null): string {
  return describeWrite({ method, path, body });
}

function show(): void {
  render(
    <ToastProvider>
      <OfflinePage />
      <ToastRegion />
    </ToastProvider>,
    // The page's sections ask the session what to offer (useMayWrite).
    { wrapper: signedInWrapper() },
  );
}

beforeEach(async () => {
  resetOfflineState();
  await openCopyFor(USER);
});

afterEach(async () => {
  await dropCopy();
  vi.unstubAllGlobals();
});

describe('describeSize', () => {
  it('reads a size in megabytes, to one place, from a megabyte up', () => {
    expect(describeSize(MEBIBYTE)).toBe('1.0 MB');
    expect(describeSize(MEBIBYTE * 4.25)).toBe('4.3 MB');
  });

  it('reads a smaller size in the unit that says something, never "0.0 MB"', () => {
    expect(describeSize(48 * KIBIBYTE)).toBe('48 KB');
    expect(describeSize(KIBIBYTE)).toBe('1 KB');
    expect(describeSize(MEBIBYTE - 1)).toBe('1.0 MB');
    expect(describeSize(512)).toBe('512 bytes');
    expect(describeSize(0)).toBe('0 bytes');
    expect(describeSize(48 * KIBIBYTE)).not.toMatch(/MB/u);
  });
});

describe('describeStatus', () => {
  it('says what a queued change is doing, in words', () => {
    expect(describeStatus(queued())).toBe('Waiting to send');
    expect(describeStatus(queued({ attempts: 2 }))).toBe('Waiting to try again (2 so far)');
    expect(describeStatus(queued({ status: 'failed', lastError: 'Tag taken' }))).toBe(
      'Refused: Tag taken',
    );
    expect(describeStatus(queued({ status: 'conflict' }))).toBe(
      'Changed elsewhere while it waited',
    );
  });
});

describe('describeWrite', () => {
  it('names the change, the kind of thing, and the thing itself when it says its name', () => {
    expect(words('PATCH', '/api/rooms/r1', { name: 'Plant room' })).toBe(
      'Change room · Plant room',
    );
    expect(words('PUT', '/api/racks/k1', { name: 'MDF-A' })).toBe('Change rack · MDF-A');
    // An added thing is what the path ends in, not what it is added to.
    expect(words('POST', '/api/properties/p1/items', { name: 'Core switch' })).toBe(
      'Add device · Core switch',
    );
    expect(words('POST', '/api/rooms/r1/drops', { label: 'D-01' })).toBe('Add cable run · D-01');
    expect(words('DELETE', '/api/clients/c1')).toBe('Remove client');
  });

  it('names a row that is no node of the map as the app calls one of them', () => {
    expect(words('POST', '/api/properties/p1/notes', { body: 'Gate sticks' })).toBe('Add note');
    expect(words('DELETE', '/api/ip-reservations/i1')).toBe('Remove reserved address');
    expect(words('PATCH', '/api/vlans/v1', { name: 'Voice' })).toBe('Change VLAN · Voice');
    // A checklist's items are its steps; everywhere else an item is a device.
    expect(words('POST', '/api/checklists/c1/items', { label: 'Label the rack' })).toBe(
      'Add checklist step · Label the rack',
    );
    // One nobody has worded still reads as its path does.
    expect(words('PUT', '/api/items/i1/patch-notes')).toBe('Change patch notes');
  });

  it('says what an audit step does, which adds and changes no row', () => {
    const walk = '/api/properties/p1/audit-walk';
    expect(words('POST', walk)).toBe('Start the audit');
    expect(words('POST', `${walk}/verify`)).toBe('Mark something seen on the audit');
    expect(words('POST', `${walk}/finish`)).toBe('Finish the audit');
  });

  it('leaves the name out when the change does not carry one', () => {
    expect(words('PATCH', '/api/items/i1', { status: 'installed' })).toBe('Change device');
    expect(words('PATCH', '/api/items/i1', { name: '' })).toBe('Change device');
    expect(words('PATCH', '/api/items/i1', 'name')).toBe('Change device');
  });
});

describe('OfflinePage', () => {
  it('says plainly when nothing is kept and nothing is waiting', async () => {
    show();
    expect(await screen.findByText(/Nothing is kept yet/u)).toBeInTheDocument();
    expect(await screen.findByText('Everything is sent.')).toBeInTheDocument();
  });

  it('lists what is kept, with its size and what would not fit', async () => {
    await rememberKept({
      propertyId: 'p1',
      name: 'Depot',
      keptAt: AT,
      bytes: MEBIBYTE * 2,
      skipped: ['Switch manual'],
      failed: ['Rack photo'],
      nodeIds: ['p1'],
    });
    show();
    const list = await screen.findByRole('list', { name: 'Kept properties' });
    expect(await within(list).findByText('Depot')).toBeInTheDocument();
    expect(within(list).getByText(/2\.0 MB/u)).toBeInTheDocument();
    expect(
      within(list).getByText(
        /1 too large to keep: Switch manual · 1 could not be read: Rack photo/u,
      ),
    ).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: 'Forget' })).toBeInTheDocument();
  });

  it('forgets a kept property when asked, and says so', async () => {
    await rememberKept({
      propertyId: 'p1',
      name: 'Depot',
      keptAt: AT,
      bytes: 0,
      skipped: [],
      nodeIds: ['p1'],
    });
    show();
    const list = await screen.findByRole('list', { name: 'Kept properties' });
    fireEvent.click(await within(list).findByRole('button', { name: 'Forget' }));
    expect(await screen.findByText('Forgotten')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText(/Nothing is kept yet/u)).toBeInTheDocument();
    });
  });

  it('lists a waiting change and lets it be thrown away', async () => {
    await enqueue(queued());
    show();
    const list = await screen.findByRole('list', { name: 'Waiting to sync' });
    // In words, never as the request that will carry it.
    expect(await within(list).findByText('Change room · Plant room')).toBeInTheDocument();
    expect(list).not.toHaveTextContent('/api/');
    expect(within(list).getByText(/Waiting to send/u)).toBeInTheDocument();
    fireEvent.click(within(list).getByRole('button', { name: 'Discard' }));
    await waitFor(async () => {
      expect(await listQueue()).toEqual([]);
    });
  });

  it('shows both sides of a conflict and settles it either way', async () => {
    await enqueue(
      queued({
        status: 'conflict',
        mine: { name: 'Plant room' },
        serverCurrent: { id: 'r1', name: 'Boiler room', updatedAt: LATER },
      }),
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(Response.json({ room: {} }, { status: HTTP_STATUS.OK }))),
    );
    show();
    const list = await screen.findByRole('list', { name: 'Waiting to sync' });
    expect(await within(list).findByText(/Changed elsewhere while it waited/u)).toBeInTheDocument();
    expect(within(list).getByText('Change room · Plant room')).toBeInTheDocument();
    expect(within(list).getByText('What you changed').nextElementSibling).toHaveTextContent(
      'Plant room',
    );
    expect(within(list).getByText('What the server has').nextElementSibling).toHaveTextContent(
      'Boiler room',
    );
    // A conflict offers the decision, not another try.
    expect(within(list).queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    fireEvent.click(within(list).getByRole('button', { name: 'Keep mine' }));
    await waitFor(async () => {
      expect(await listQueue()).toEqual([]);
    });
  });

  it('sends everything waiting when asked, and reports what the server refused', async () => {
    await enqueue(queued());
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          Response.json(
            { error: API_ERROR.VALIDATION, message: 'That name is taken' },
            { status: HTTP_STATUS.BAD_REQUEST },
          ),
        ),
      ),
    );
    show();
    await screen.findByRole('list', { name: 'Waiting to sync' });
    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));
    expect(await screen.findByText(/Refused: That name is taken/u)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
