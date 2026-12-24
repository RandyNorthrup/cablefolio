// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { clientPath, IDS, signedInEmptyRoutes, signedInSession } from '../test-utils/fixtures.ts';
import type { RecycleBinEntry, RestoreResult } from '../../shared/schemas/recycle-bin.ts';
import type { Role } from '../../shared/schemas/user.ts';

// The recycle bin page: what was deleted, where it was, a restore that says
// what came back, and a purge that asks first.

afterEach(() => {
  vi.unstubAllGlobals();
});

const ENTRY_ID = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1';
const roomPath = [
  ...clientPath,
  { type: 'property', id: IDS.property, name: 'Clinic', identifier: 'PR01' },
  { type: 'room', id: IDS.room, name: 'Closet', identifier: 'RM01' },
] as const;

const entry: RecycleBinEntry = {
  id: ENTRY_ID,
  nodeType: 'room',
  nodeId: IDS.room,
  nodeName: 'Closet',
  path: [...roomPath],
  clientId: IDS.client,
  parent: { type: 'property', id: IDS.property, name: 'Clinic' },
  deletedAt: '2026-09-15T10:00:00.000Z',
  deletedBy: IDS.owner,
  deletedByUsername: 'randy',
  // The header names this account "Randy N"; so does the bin.
  deletedByDisplayName: 'Randy N',
  expiresAt: '2026-10-15T10:00:00.000Z',
  summary: '1 rack, 2 devices',
  rows: 5,
};

const restored: RestoreResult = {
  path: [...roomPath],
  restored: 4,
  leftOut: [{ what: 'links', count: 1 }],
};

function routes(role: Role = signedInSession.role) {
  return {
    ...signedInEmptyRoutes(),
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: { ...signedInSession, role } },
    'GET /api/recycle-bin': { status: HTTP_STATUS.OK, body: { entries: [entry] } },
    [`POST /api/recycle-bin/${ENTRY_ID}/restore`]: { status: HTTP_STATUS.OK, body: restored },
    [`DELETE /api/recycle-bin/${ENTRY_ID}`]: { status: HTTP_STATUS.NO_CONTENT },
  };
}

describe('RecycleBinPage', () => {
  it('lists what was deleted with where it was, restores it, and says what was left out', async () => {
    const api = fakeApi(routes());
    render(<App initialPath="/recycle-bin" />);
    const row = within(await screen.findByRole('list', { name: 'Deleted' })).getByRole('listitem');
    expect(within(row).getByText('Closet')).toBeInTheDocument();
    expect(within(row).getByText(/Was in Acme Dental › Clinic/u)).toBeInTheDocument();
    expect(within(row).getByText(/Removed by Randy N/u)).toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { name: 'Restore Closet' }));
    await waitFor(() => {
      expect(api.calls).toContainEqual({
        method: 'POST',
        path: `/api/recycle-bin/${ENTRY_ID}/restore`,
        body: undefined,
      });
    });
    expect(await within(row).findByRole('status')).toHaveTextContent(
      'Left out: links (1) — what they pointed at is gone, or their place has since been taken.',
    );
    // Once back, the name links to the node and the actions are gone.
    expect(within(row).getByRole('link', { name: 'Closet' })).toHaveAttribute(
      'href',
      `/rooms/${IDS.room}`,
    );
    expect(within(row).queryByRole('button', { name: 'Restore Closet' })).not.toBeInTheDocument();
  });

  it('asks before removing an entry for good, and only a manager may', async () => {
    const api = fakeApi(routes());
    render(<App initialPath="/recycle-bin" />);
    const row = within(await screen.findByRole('list', { name: 'Deleted' })).getByRole('listitem');
    fireEvent.click(within(row).getByRole('button', { name: 'Remove for good: Closet' }));
    expect(screen.getByText(/can no longer be restored/u)).toBeInTheDocument();
    // A room's files and signatures go with it; its photos stay where the client lists them.
    expect(
      screen.getByText(/Its files and signatures are removed with it; its photos stay/u),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove for good' }));
    await waitFor(() => {
      expect(api.calls).toContainEqual({
        method: 'DELETE',
        path: `/api/recycle-bin/${ENTRY_ID}`,
        body: undefined,
      });
    });
  });

  it('offers a plain user the restore but not the purge', async () => {
    fakeApi(routes('user'));
    render(<App initialPath="/recycle-bin" />);
    const row = within(await screen.findByRole('list', { name: 'Deleted' })).getByRole('listitem');
    expect(within(row).getByRole('button', { name: 'Restore Closet' })).toBeInTheDocument();
    expect(
      within(row).queryByRole('button', { name: 'Remove for good: Closet' }),
    ).not.toBeInTheDocument();
  });

  it('says when nothing has been deleted', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/recycle-bin': { status: HTTP_STATUS.OK, body: { entries: [] } },
    });
    render(<App initialPath="/recycle-bin" />);
    expect(await screen.findByText('Nothing has been deleted recently.')).toBeInTheDocument();
  });
});
