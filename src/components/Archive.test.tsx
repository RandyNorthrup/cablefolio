// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { createQueryClient } from '../App.tsx';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import { client, IDS, signedInSession } from '../test-utils/fixtures.ts';
import { ArchiveAction } from './Archive.tsx';
import { NodeNotices } from './NodeNotices.tsx';
import { ToastProvider } from './Toast.tsx';
import type { ReactNode } from 'react';

// Archiving in the app: the header action a manager alone sees, its confirm
// saying what archiving does, the Worker's refusal shown in place, and the
// banner every page below an archived record wears.

function renderWith(routes: Record<string, FakeHandler>, children: ReactNode) {
  const api = fakeApi(routes);
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>{children}</ToastProvider>
    </QueryClientProvider>,
  );
  return api;
}

function session(role: 'owner' | 'user'): Record<string, FakeHandler> {
  return {
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: { ...signedInSession, role } },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ArchiveAction', () => {
  it('lets a manager archive after a confirm that says what it does', async () => {
    const api = renderWith(
      {
        ...session('owner'),
        [`POST /api/clients/${IDS.client}/archive`]: {
          status: HTTP_STATUS.OK,
          body: {
            client: { ...client, archivedAt: '2026-09-01T00:00:00.000Z', archivedBy: 'Randy' },
          },
        },
      },
      <ArchiveAction type="client" id={IDS.client} name="Acme Dental" archived={false} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Archive client' }));
    const confirm = screen.getByRole('group', { name: 'Confirm: Archive Acme Dental?' });
    expect(confirm).toHaveTextContent('nothing in it can be changed until it is unarchived');
    expect(confirm).toHaveTextContent('Nothing is deleted.');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Archive' }));
    await waitFor(() => {
      expect(screen.queryByRole('group', { name: /Confirm/u })).toBeNull();
    });
    expect(api.calls.filter((call) => call.method === 'POST').map((call) => call.path)).toEqual([
      `/api/clients/${IDS.client}/archive`,
    ]);
  });

  it('shows nothing to an account that is not a manager', async () => {
    const api = renderWith(
      session('user'),
      <ArchiveAction type="property" id={IDS.property} name="Main Clinic" archived={false} />,
    );
    await waitFor(() => {
      expect(api.calls.some((call) => call.path === '/api/auth/session')).toBe(true);
    });
    expect(screen.queryByRole('button', { name: /archive/iu })).toBeNull();
  });

  it('shows the Worker’s refusal in the confirm rather than closing it', async () => {
    renderWith(
      {
        ...session('owner'),
        [`POST /api/properties/${IDS.property}/unarchive`]: {
          status: HTTP_STATUS.CONFLICT,
          body: {
            error: API_ERROR.ARCHIVED,
            message:
              'The client “Acme Dental” is archived and read-only. Unarchive the client to change anything in it.',
          },
        },
      },
      <ArchiveAction type="property" id={IDS.property} name="Main Clinic" archived />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Unarchive property' }));
    const confirm = screen.getByRole('group', { name: 'Confirm: Unarchive Main Clinic?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Unarchive' }));
    expect(await within(confirm).findByRole('alert')).toHaveTextContent(
      'Unarchive the client to change anything in it.',
    );
  });
});

describe('NodeNotices archived banner', () => {
  it('names the archived record above a page and links to it, with no flags beside it', async () => {
    renderWith(
      {
        ...session('owner'),
        [`GET /api/rooms/${IDS.room}/flags`]: {
          status: HTTP_STATUS.OK,
          body: {
            flags: [],
            archived: {
              type: 'property',
              id: IDS.property,
              name: 'Main Clinic',
              archivedAt: '2026-03-03T10:00:00.000Z',
              archivedBy: 'Randy N',
            },
          },
        },
      },
      <NodeNotices type="room" id={IDS.room} path={[]} />,
    );
    const banner = await screen.findByRole('region', { name: 'Archived' });
    expect(banner).toHaveTextContent('The property Main Clinic was archived on');
    expect(banner).toHaveTextContent('by Randy N. Everything in it is read-only');
    expect(within(banner).getByRole('link', { name: 'Open Main Clinic' })).toHaveAttribute(
      'href',
      `/properties/${IDS.property}`,
    );
    expect(screen.queryByRole('region', { name: 'Flags' })).toBeNull();
  });

  it('offers a manager the way back on the archived record’s own page', async () => {
    renderWith(
      {
        ...session('owner'),
        [`GET /api/properties/${IDS.property}/flags`]: {
          status: HTTP_STATUS.OK,
          body: {
            flags: [],
            archived: {
              type: 'property',
              id: IDS.property,
              name: 'Main Clinic',
              archivedAt: '2026-03-03T10:00:00.000Z',
              archivedBy: '',
            },
          },
        },
      },
      <NodeNotices type="property" id={IDS.property} path={[]} />,
    );
    const banner = await screen.findByRole('region', { name: 'Archived' });
    expect(banner).toHaveTextContent('This property was archived on');
    expect(await within(banner).findByRole('button', { name: 'Unarchive property' })).toBeVisible();
    expect(within(banner).queryByRole('link')).toBeNull();
  });
});
