// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { formatDay } from '../../shared/date-format.ts';
import { createQueryClient } from '../App.tsx';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import { IDS } from '../test-utils/fixtures.ts';
import { NodeNotices } from './NodeNotices.tsx';
import type { PathEntry } from '../../shared/schemas/common.ts';
import type { Note } from '../../shared/schemas/note.ts';

// The banners at the top of a node's page: the flags pinned on the node and
// above it, each in its level's mark, saying where it is pinned; hidden for
// this view on request, never lost — a hidden flag leaves a line that brings it
// back.

const PATH: PathEntry[] = [
  { type: 'client', id: IDS.client, name: 'Acme Dental' },
  { type: 'property', id: IDS.property, name: 'Main Clinic' },
  { type: 'room', id: IDS.room, name: 'Server room' },
];

function flag(overrides: Partial<Note>): Note {
  return {
    id: crypto.randomUUID(),
    nodeType: 'property',
    nodeId: IDS.property,
    userId: IDS.owner,
    username: 'randy',
    displayName: 'Randy N',
    body: 'Gate code changed',
    level: 'warning',
    pinned: true,
    ticketRef: '',
    ticketUrl: '',
    createdAt: '2026-09-03T14:05:00.000Z',
    ...overrides,
  };
}

function renderNotices(reply: FakeHandler) {
  fakeApi({ [`GET /api/rooms/${IDS.room}/flags`]: reply });
  const client = createQueryClient();
  render(
    <QueryClientProvider client={client}>
      <NodeNotices type="room" id={IDS.room} path={PATH} />
    </QueryClientProvider>,
  );
  return client;
}

/** An import's provenance of the room, as the Worker answers it. */
function provenance(action: 'create' | 'change', reviewable: boolean) {
  return {
    batchId: '15151515-1515-4515-8515-151515151515',
    rowId: '16161616-1616-4616-8616-161616161616',
    source: 'itglue-export',
    fileName: 'export.zip',
    asOf: '2026-11-01',
    action,
    state: 'pending',
    reviewable,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('NodeNotices', () => {
  it('shows each flag with its level and where it is pinned, in the order the Worker gives', async () => {
    renderNotices({
      status: HTTP_STATUS.OK,
      body: {
        flags: [
          flag({
            body: 'Do not power-cycle the NVR',
            level: 'danger',
            nodeType: 'room',
            nodeId: IDS.room,
          }),
          flag({}),
        ],
      },
    });
    const region = await screen.findByRole('region', { name: 'Flags' });
    const items = within(region).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Danger');
    expect(items[0]).toHaveTextContent('Do not power-cycle the NVR');
    expect(items[0]).toHaveTextContent('Pinned on this room · Randy N');
    expect(items[1]).toHaveTextContent('Warning');
    expect(items[1]).toHaveTextContent('Pinned on Main Clinic (property)');
    // Never an alert: a flag is read on arrival, not announced over the page.
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('hides a flag for this view and brings it back from the line it leaves', async () => {
    renderNotices({ status: HTTP_STATUS.OK, body: { flags: [flag({})] } });
    const region = await screen.findByRole('region', { name: 'Flags' });
    fireEvent.click(within(region).getByRole('button', { name: /Hide this flag for now/u }));
    expect(within(region).queryByRole('listitem')).toBeNull();
    expect(region).toHaveTextContent('1 flag hidden for now.');
    fireEvent.click(within(region).getByRole('button', { name: 'Show it' }));
    expect(within(region).getByRole('listitem')).toHaveTextContent('Gate code changed');
    expect(region).not.toHaveTextContent('hidden for now');
  });

  it('draws nothing with no flags, and says so when they could not be read', async () => {
    const client = renderNotices({ status: HTTP_STATUS.OK, body: { flags: [] } });
    await waitFor(() => {
      expect(client.getQueryState(['notes', 'flags', 'room', IDS.room])?.status).toBe('success');
    });
    expect(screen.queryByRole('region', { name: 'Flags' })).toBeNull();
    expect(screen.queryByText(/could not be read/u)).toBeNull();
    vi.unstubAllGlobals();
    renderNotices({ status: HTTP_STATUS.INTERNAL_SERVER_ERROR, body: {} });
    expect(
      await screen.findByText('The flags pinned on this page could not be read.'),
    ).toBeInTheDocument();
  });

  it('names the import that made the node while no one has verified it, and one that proposes changes', async () => {
    fakeApi({
      [`GET /api/rooms/${IDS.room}/flags`]: {
        status: HTTP_STATUS.OK,
        body: { flags: [], archived: null },
      },
      [`GET /api/annotations/room/${IDS.room}/provenance`]: {
        status: HTTP_STATUS.OK,
        body: { provenance: [provenance('create', true)] },
      },
    });
    render(
      <QueryClientProvider client={createQueryClient()}>
        <NodeNotices type="room" id={IDS.room} path={PATH} />
      </QueryClientProvider>,
    );
    const banner = await screen.findByRole('region', { name: 'Imported' });
    expect(banner).toHaveTextContent(
      `This room was imported from IT Glue export (export.zip), as of ${formatDay('2026-11-01')}, and no one has verified it yet.`,
    );
    expect(within(banner).getByRole('link', { name: 'Review the import' })).toHaveAttribute(
      'href',
      '/imports/15151515-1515-4515-8515-151515151515',
    );
    vi.unstubAllGlobals();
    fakeApi({
      [`GET /api/rooms/${IDS.room}/flags`]: {
        status: HTTP_STATUS.OK,
        body: { flags: [], archived: null },
      },
      [`GET /api/annotations/room/${IDS.room}/provenance`]: {
        status: HTTP_STATUS.OK,
        body: { provenance: [provenance('change', false)] },
      },
    });
    render(
      <QueryClientProvider client={createQueryClient()}>
        <NodeNotices type="room" id={IDS.room} path={PATH} />
      </QueryClientProvider>,
    );
    const proposed = await screen.findByText(
      /proposes changes to this room; nothing has been written over/u,
    );
    // An account limited to one client reads it, but cannot open an account-wide batch.
    expect(within(proposed.closest('section')!).queryByRole('link')).toBeNull();
  });

  it('shows a pinned flag’s ticket reference, linked only for safe http(s) URLs', async () => {
    renderNotices({
      status: HTTP_STATUS.OK,
      body: {
        flags: [
          flag({ ticketRef: 'HALO-7', ticketUrl: 'https://psa.example/tickets/7' }),
          flag({ body: 'Second flag', ticketRef: 'INC-8', ticketUrl: 'javascript:void(0)' }),
        ],
        archived: null,
      },
    });
    const safe = await screen.findByRole('link', { name: 'Ticket HALO-7' });
    expect(safe).toHaveAttribute('href', 'https://psa.example/tickets/7');
    expect(screen.getByText(/Ticket INC-8/u)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Ticket INC-8' })).toBeNull();
  });
});
