// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { createQueryClient } from '../App.tsx';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import { IDS, organizationFixture, signedInSession } from '../test-utils/fixtures.ts';
import { GuestPasses } from './GuestPasses.tsx';
import { ToastProvider, ToastRegion } from './Toast.tsx';
import type { GuestPass } from '../../shared/schemas/guest-pass.ts';

const G1 = '11111111-1111-4111-8111-111111111111';
const G2 = '22222222-2222-4222-8222-222222222222';
const FUTURE = '2099-01-01T00:00:00.000Z';
const PAST = '2020-01-01T00:00:00.000Z';

function passFixture(overrides: Partial<GuestPass> = {}): GuestPass {
  return {
    id: G1,
    propertyId: IDS.property,
    prefix: 'abcd1234',
    guestName: 'Apex Cabling',
    guestEmail: 'crew@apex.example',
    scopeNote: 'IDF 2B rack photos',
    permissions: 'capture',
    createdBy: IDS.owner,
    createdByUsername: 'randy',
    createdByDisplayName: 'Randy',
    createdAt: '2026-12-06T00:00:00.000Z',
    expiresAt: FUTURE,
    revokedAt: null,
    revokedBy: null,
    revokedByUsername: '',
    lastUsedAt: null,
    contributionCount: 2,
    ...overrides,
  };
}

function renderPasses(routes: Record<string, FakeHandler>) {
  const api = fakeApi({
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
    ...routes,
  });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <GuestPasses propertyId={IDS.property} />
        <ToastRegion />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return api;
}

afterEach(() => {
  cleanup();
});

describe('GuestPasses', () => {
  it('creates a pass, shows its one-time link, lists past passes, and revokes an active pass', async () => {
    let stored: GuestPass[] = [
      passFixture({ id: G2, prefix: 'old00001', guestName: 'Old Sub', expiresAt: PAST }),
    ];
    renderPasses({
      [`GET /api/properties/${IDS.property}/guests`]: () => ({
        status: HTTP_STATUS.OK,
        body: { guests: stored },
      }),
      [`POST /api/properties/${IDS.property}/guests`]: (body) => {
        const input = body as {
          guestName: string;
          guestEmail: string;
          scopeNote: string;
          permissions: 'photos_notes' | 'capture';
        };
        const created = passFixture({
          guestName: input.guestName,
          guestEmail: input.guestEmail,
          scopeNote: input.scopeNote,
          permissions: input.permissions,
          contributionCount: 0,
        });
        stored = [created, ...stored];
        return {
          status: HTTP_STATUS.CREATED,
          body: { guest: created, url: 'https://example.test/share/guest/one-time-secret' },
        };
      },
      [`DELETE /api/guest-passes/${G1}`]: () => {
        stored = stored.map((entry) =>
          entry.id === G1 ? { ...entry, revokedAt: '2026-12-06T01:00:00.000Z' } : entry,
        );
        return { status: HTTP_STATUS.NO_CONTENT, body: null };
      },
    });

    expect(await screen.findByText('No active guest passes.')).toBeInTheDocument();
    expect(screen.getByText('Expired and revoked (1)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'New guest pass' }));
    const dialog = await screen.findByRole('dialog', { name: 'New guest pass' });
    fireEvent.change(within(dialog).getByLabelText(/Guest name/u), {
      target: { value: 'Summit Fiber' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Email/u), {
      target: { value: 'tech@summit.example' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Permissions/u), {
      target: { value: 'capture' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Scope note/u), {
      target: { value: 'Roof riser' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'New guest pass' }));

    expect(
      await screen.findByText('https://example.test/share/guest/one-time-secret'),
    ).toBeInTheDocument();
    expect(await screen.findByText('Summit Fiber')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Revoke guest pass for Summit Fiber' }));
    const confirmDialog = await screen.findByRole('dialog', {
      name: 'Revoke pass for Summit Fiber?',
    });
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => {
      expect(screen.getByText('No active guest passes.')).toBeInTheDocument();
    });
    expect(screen.getByText('Expired and revoked (2)')).toBeInTheDocument();
  });

  it('shows the Business tier lock when guest_contributors is absent from the plan', async () => {
    fakeApi({
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
      'GET /api/organization': {
        status: HTTP_STATUS.OK,
        body: {
          organization: organizationFixture({
            tier: 'pro',
            features: ['share_links'],
            availableIn: { guest_contributors: 'business' },
          }),
        },
      },
      [`GET /api/properties/${IDS.property}/guests`]: {
        status: HTTP_STATUS.OK,
        body: { guests: [] },
      },
    });
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ToastProvider>
          <GuestPasses propertyId={IDS.property} />
          <ToastRegion />
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('No active guest passes.')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /New guest pass/u })).toBeDisabled();
    });
  });
});
