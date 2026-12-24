// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS, SHARE_LINK_MAX_DAYS } from '../../shared/constants.ts';
import { formatDay } from '../../shared/date-format.ts';
import { createQueryClient } from '../App.tsx';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import { IDS, signedInSession } from '../test-utils/fixtures.ts';
import { ShareLinks } from './ShareLinks.tsx';
import { ToastProvider, ToastRegion } from './Toast.tsx';
import type { ShareLink } from '../../shared/schemas/share-link.ts';

// The Share section of a property page: the live links with their views,
// the past ones folded away, the URL shown once after a create, and the
// revoke confirm. What is asserted hardest is what is absent: no secret is
// ever in a list row, and the create's URL is not re-fetchable.

const LIST = `GET /api/properties/${IDS.property}/shares`;
const CREATE = `POST /api/properties/${IDS.property}/shares`;
const SHARE_IDS = [
  'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
  'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2',
  'a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3',
] as const;
const MADE_URL = 'https://cablefolio.example.com/share/qwertyui-a-very-long-secret-indeed';
const FAR_FUTURE = '2099-01-01T00:00:00.000Z';
const LONG_AGO = '2020-01-01T00:00:00.000Z';

function share(overrides: Partial<ShareLink>): ShareLink {
  return {
    id: SHARE_IDS[0],
    propertyId: IDS.property,
    prefix: 'qwertyui',
    label: 'For the landlord',
    createdBy: IDS.owner,
    createdByUsername: 'randy',
    createdByDisplayName: '',
    createdAt: '2026-09-06T09:00:00.000Z',
    expiresAt: FAR_FUTURE,
    revokedAt: null,
    lastViewedAt: '2026-09-06T10:30:00.000Z',
    viewCount: 3,
    ...overrides,
  };
}

const live = share({});
const expired = share({
  id: SHARE_IDS[1],
  prefix: 'expired0',
  label: 'Old survey',
  expiresAt: LONG_AGO,
  viewCount: 1,
  lastViewedAt: null,
});
const revoked = share({
  id: SHARE_IDS[2],
  prefix: 'revoked0',
  label: 'Wrong address',
  revokedAt: '2026-09-06T11:00:00.000Z',
  viewCount: 0,
  lastViewedAt: null,
});

function renderShares(routes: Record<string, FakeHandler>) {
  const api = fakeApi({
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
    ...routes,
  });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <ShareLinks propertyId={IDS.property} />
        <ToastRegion />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return api;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ShareLinks', () => {
  it('lists live links with their prefix and views, and folds the past ones away', async () => {
    renderShares({
      [LIST]: { status: HTTP_STATUS.OK, body: { shares: [live, expired, revoked] } },
    });
    const list = await screen.findByRole('list', { name: 'Share links' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('For the landlord');
    expect(rows[0]).toHaveTextContent('qwertyui');
    expect(rows[0]).toHaveTextContent('3 views');
    // A live link wears no pill; the past ones say why they are past.
    expect(rows[0]).not.toHaveTextContent('Revoked');
    expect(rows[0]).not.toHaveTextContent('Expired');

    const past = screen.getByRole('list', { name: 'Expired and revoked share links' });
    const pastRows = within(past).getAllByRole('listitem');
    expect(pastRows).toHaveLength(2);
    expect(pastRows[0]).toHaveTextContent('Expired');
    expect(pastRows[1]).toHaveTextContent('Revoked');
    // A link revoked before its date is dated by the revoking, not by a day still to come.
    expect(pastRows[1]).toHaveTextContent(`Revoked ${formatDay(revoked.revokedAt ?? '')}`);
    expect(pastRows[1]).not.toHaveTextContent('Expires');
    expect(screen.getByText('Expired and revoked (2)')).toBeInTheDocument();
    // Only a live link can be revoked, and no row carries a whole secret.
    expect(screen.getAllByRole('button', { name: /^Revoke / })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Revoke Old survey' })).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('a-very-long-secret');
  });

  it('names who made each link by display name, else by username', async () => {
    renderShares({
      [LIST]: {
        status: HTTP_STATUS.OK,
        body: { shares: [{ ...live, createdByDisplayName: 'Alex Admin' }, revoked] },
      },
    });
    const list = await screen.findByRole('list', { name: 'Share links' });
    expect(within(list).getByRole('listitem')).toHaveTextContent('Made by Alex Admin');
    expect(within(list).getByRole('listitem')).not.toHaveTextContent('Made by randy');
    const past = screen.getByRole('list', { name: 'Expired and revoked share links' });
    expect(within(past).getByRole('listitem')).toHaveTextContent('Made by randy');
  });

  it('names everything the client copy leaves out, as the report builder leaves it out', async () => {
    renderShares({ [LIST]: { status: HTTP_STATUS.OK, body: { shares: [] } } });
    const note = await screen.findByText(/Left out are/u);
    // worker/report/html.ts: each of these renders nothing for a client's copy.
    for (const left of [
      'notes',
      'access details',
      'files',
      'checklists',
      'sign-offs',
      'work orders',
      'service history',
      'tags',
      'relationships',
      'unplaced devices',
    ]) {
      expect(note).toHaveTextContent(left);
    }
  });

  it('says when there are no live links and still shows the past ones', async () => {
    renderShares({ [LIST]: { status: HTTP_STATUS.OK, body: { shares: [revoked] } } });
    expect(await screen.findByText('No live share links.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Share links' })).not.toBeInTheDocument();
    expect(
      screen.getByRole('list', { name: 'Expired and revoked share links' }),
    ).toBeInTheDocument();
  });

  it('creates a link and shows the URL once, with the warning', async () => {
    const stored: ShareLink[] = [];
    const api = renderShares({
      [LIST]: () => ({ status: HTTP_STATUS.OK, body: { shares: stored } }),
      [CREATE]: () => {
        stored.push(live);
        return { status: HTTP_STATUS.CREATED, body: { share: live, url: MADE_URL } };
      },
    });
    await screen.findByText('No live share links.');
    fireEvent.click(screen.getByRole('button', { name: 'New share link' }));
    const form = screen.getByRole('form', { name: 'New share link' });
    fireEvent.change(within(form).getByLabelText('Label'), {
      target: { value: 'For the landlord' },
    });
    fireEvent.change(within(form).getByLabelText('Expires in (days)'), { target: { value: '14' } });
    fireEvent.click(within(form).getByRole('button', { name: 'New share link' }));

    expect(await screen.findByText(MADE_URL)).toBeInTheDocument();
    const reveal = screen.getByRole('group', { name: 'Share link' });
    expect(within(reveal).getByRole('alert')).toHaveTextContent('It is not shown again');
    expect(within(reveal).getByRole('button', { name: 'Copy share link' })).toBeInTheDocument();
    // "Done" puts the URL away, and nothing can fetch it back.
    fireEvent.click(within(reveal).getByRole('button', { name: 'Done' }));
    expect(screen.queryByText(MADE_URL)).not.toBeInTheDocument();
    expect(api.calls.filter((entry) => entry.path.endsWith('/shares'))).toContainEqual({
      method: 'POST',
      path: `/api/properties/${IDS.property}/shares`,
      body: { label: 'For the landlord', expiresInDays: 14 },
    });
    await waitFor(() => {
      expect(screen.getByRole('list', { name: 'Share links' })).toBeInTheDocument();
    });
  });

  it('refuses a lifetime past the maximum before it reaches the API', async () => {
    const api = renderShares({ [LIST]: { status: HTTP_STATUS.OK, body: { shares: [] } } });
    await screen.findByText('No live share links.');
    fireEvent.click(screen.getByRole('button', { name: 'New share link' }));
    const form = screen.getByRole('form', { name: 'New share link' });
    fireEvent.change(within(form).getByLabelText('Expires in (days)'), {
      target: { value: String(SHARE_LINK_MAX_DAYS + 1) },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'New share link' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent('At most 30 days');
    expect(api.calls.some((entry) => entry.method === 'POST')).toBe(false);
  });

  it('revokes a link behind a confirm, and does nothing if the confirm is dismissed', async () => {
    let revokedCalls = 0;
    const api = renderShares({
      [LIST]: { status: HTTP_STATUS.OK, body: { shares: [live] } },
      [`DELETE /api/shares/${live.id}`]: () => {
        revokedCalls += 1;
        return { status: HTTP_STATUS.NO_CONTENT };
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke For the landlord' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(revokedCalls).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: 'Revoke For the landlord' }));
    expect(screen.getByRole('group', { name: 'Confirm: Revoke For the landlord?' })).toBeVisible();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => {
      expect(revokedCalls).toBe(1);
    });
    expect(api.calls).toContainEqual({
      method: 'DELETE',
      path: `/api/shares/${live.id}`,
      body: undefined,
    });
  });

  it('reports a list that could not be loaded instead of showing an empty one', async () => {
    renderShares({ [LIST]: { status: HTTP_STATUS.INTERNAL_SERVER_ERROR, body: {} } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/share links/u);
    expect(screen.queryByText('No live share links.')).not.toBeInTheDocument();
  });
});
