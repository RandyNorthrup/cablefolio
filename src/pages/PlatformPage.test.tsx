// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ORGANIZATION_ID, HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import {
  IDS,
  organizationFixture,
  ownerUser,
  signedInEmptyRoutes,
  signedInSession,
} from '../test-utils/fixtures.ts';
import type {
  PlatformOrganization,
  PlatformSupportView,
} from '../../shared/schemas/organization.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const AT = '2026-12-01T00:00:00.000Z';
const EXPIRES = '2026-12-10T00:00:00.000Z';
const TENANT_ID = '12121212-1212-4121-8121-121212121212';
const GRANT_ID = '34343434-3434-4343-8343-343434343434';

const orgWithGrant: PlatformOrganization = {
  id: TENANT_ID,
  name: 'Harbor IT',
  slug: 'harbor-it',
  tier: 'pro',
  standing: 'active',
  subscriptionStatus: 'active',
  trialEndsAt: null,
  createdAt: AT,
  deletionScheduledFor: null,
  keyVersion: 2,
  keyShreddedAt: null,
  usage: {
    staffSeats: 3,
    fieldSeats: 1,
    portalAccounts: 2,
    clients: 4,
    properties: 7,
    items: 42,
    storageUsedBytes: 2048,
  },
  activeSupportGrant: {
    id: GRANT_ID,
    reason: 'Ticket #404',
    grantedByUsername: 'harbor-owner',
    expiresAt: EXPIRES,
  },
};

const orgWithoutGrant: PlatformOrganization = {
  ...orgWithGrant,
  id: '56565656-5656-4565-8565-565656565656',
  name: 'Closed Shop',
  slug: 'closed-shop',
  tier: 'free',
  standing: 'free',
  subscriptionStatus: null,
  activeSupportGrant: null,
  keyVersion: null,
  deletionScheduledFor: EXPIRES,
};

const supportView: PlatformSupportView = {
  organization: orgWithGrant,
  grant: {
    id: GRANT_ID,
    organizationId: TENANT_ID,
    grantedByUsername: 'harbor-owner',
    reason: 'Ticket #404',
    createdAt: AT,
    expiresAt: EXPIRES,
    revokedAt: null,
    revokedByUsername: '',
    active: true,
  },
  clients: [
    {
      id: IDS.client,
      name: 'Acme Dental',
      identifier: 'ACME',
      archived: false,
      properties: 2,
      rooms: 5,
      items: 18,
      drops: 12,
    },
  ],
  members: [
    {
      id: IDS.owner,
      username: 'harbor-owner',
      displayName: 'Harbor Owner',
      role: 'owner',
      clientScope: null,
      mfaEnabled: true,
      emailVerified: true,
    },
  ],
  recentAudit: [],
};

describe('PlatformPage and organization platform controls', () => {
  it('shows aggregate organization metrics to the operator and opens support view only when granted', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { ...signedInSession, organizationId: DEFAULT_ORGANIZATION_ID },
      },
      'GET /api/platform/organizations': {
        status: HTTP_STATUS.OK,
        body: { organizations: [orgWithGrant, orgWithoutGrant] },
      },
      [`GET /api/platform/organizations/${TENANT_ID}/support`]: {
        status: HTTP_STATUS.OK,
        body: supportView,
      },
    });
    render(<App initialPath="/platform" />);
    const list = await screen.findByRole('list', { name: 'Organizations' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Harbor IT');
    expect(rows[0]).toHaveTextContent('Key v2');
    expect(rows[1]).toHaveTextContent('Closed Shop');
    expect(rows[1]).toHaveTextContent('No support grant');
    // Tenant client name is absent until the operator opens the audited support view.
    expect(screen.queryByText('Acme Dental')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Support view' }));
    expect(await screen.findByText('Acme Dental')).toBeInTheDocument();
    expect(screen.getByText(/Ticket #404/u)).toBeInTheDocument();
  });

  it('is listed in Settings only once the installation holds another organization', async () => {
    for (const tenants of [false, true]) {
      fakeApi({
        ...signedInEmptyRoutes(),
        'GET /api/auth/session': {
          status: HTTP_STATUS.OK,
          body: { ...signedInSession, organizationId: DEFAULT_ORGANIZATION_ID, tenants },
        },
      });
      const page = render(<App initialPath="/settings" />);
      expect(await screen.findAllByRole('link', { name: /^Organization/u })).not.toHaveLength(0);
      expect(screen.queryAllByRole('link', { name: /^Platform/u }).length > 0).toBe(tenants);
      page.unmount();
      vi.unstubAllGlobals();
    }
  });

  it('blocks non-default tenant managers from opening PlatformPage', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { ...signedInSession, organizationId: TENANT_ID, organizationName: 'Harbor IT' },
      },
    });
    render(<App initialPath="/platform" />);
    expect(await screen.findByText(/^Only the people who run this server/u)).toBeInTheDocument();
  });

  it('rotates encryption key, grants/revokes support access, and schedules/cancels deletion on Organization', async () => {
    const calls: string[] = [];
    let scheduled = false;
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { ...signedInSession, organizationId: TENANT_ID, organizationName: 'Harbor IT' },
      },
      'GET /api/organization': {
        status: HTTP_STATUS.OK,
        body: {
          organization: organizationFixture({ id: TENANT_ID, name: 'Harbor IT', tier: 'pro' }),
        },
      },
      'GET /api/users': { status: HTTP_STATUS.OK, body: { users: [ownerUser] } },
      'GET /api/audit': { status: HTTP_STATUS.OK, body: { events: [], truncated: false } },
      'POST /api/organization/keys/rotate': () => {
        calls.push('rotate');
        return {
          status: HTTP_STATUS.OK,
          body: { version: 2, rotatedAt: AT, resealed: 4, unreadable: 0 },
        };
      },
      'GET /api/organization/support-grants': {
        status: HTTP_STATUS.OK,
        body: { grants: [supportView.grant] },
      },
      'POST /api/organization/support-grants': () => {
        calls.push('grant');
        return { status: HTTP_STATUS.CREATED, body: { grant: supportView.grant } };
      },
      [`DELETE /api/organization/support-grants/${GRANT_ID}`]: () => {
        calls.push('revoke');
        return { status: HTTP_STATUS.NO_CONTENT, body: undefined };
      },
      'GET /api/organization/deletion': () => ({
        status: HTTP_STATUS.OK,
        body: scheduled
          ? {
              state: 'scheduled',
              requestedAt: AT,
              scheduledFor: EXPIRES,
              requestedBy: 'randy',
              reason: 'Closing',
              notifiedAt: AT,
              canCancel: true,
              canDelete: true,
              waitDays: 14,
            }
          : {
              state: 'none',
              requestedAt: null,
              scheduledFor: null,
              requestedBy: null,
              reason: '',
              notifiedAt: null,
              canCancel: false,
              canDelete: true,
              waitDays: 14,
            },
      }),
      'POST /api/organization/deletion': () => {
        calls.push('delete-schedule');
        scheduled = true;
        return {
          status: HTTP_STATUS.OK,
          body: {
            state: 'scheduled',
            requestedAt: AT,
            scheduledFor: EXPIRES,
            requestedBy: 'randy',
            reason: 'Closing',
            notifiedAt: AT,
            canCancel: true,
            canDelete: true,
            waitDays: 14,
          },
        };
      },
      'DELETE /api/organization/deletion': () => {
        calls.push('delete-cancel');
        scheduled = false;
        return {
          status: HTTP_STATUS.OK,
          body: {
            state: 'none',
            requestedAt: null,
            scheduledFor: null,
            requestedBy: null,
            reason: '',
            notifiedAt: null,
            canCancel: false,
            canDelete: true,
            waitDays: 14,
          },
        };
      },
    });
    render(<App initialPath="/organization" />);
    expect(
      await screen.findByRole('link', { name: 'Download full archive (.zip)' }),
    ).toHaveAttribute('href', '/api/organization/export.zip');

    // Rotate encryption key.
    fireEvent.click(await screen.findByRole('button', { name: 'Rotate encryption key' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rotate encryption key' }));
    await waitFor(() => {
      expect(calls).toContain('rotate');
    });

    // Revoke existing support grant.
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }));
    await waitFor(() => {
      expect(calls).toContain('revoke');
    });

    // Grant support access.
    fireEvent.click(screen.getByRole('button', { name: 'Grant support access' }));
    const form = await screen.findByRole('form', { name: 'Grant support access' });
    fireEvent.change(within(form).getByLabelText('Reason'), { target: { value: 'Debug #9' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Grant access' }));
    await waitFor(() => {
      expect(calls).toContain('grant');
    });

    // Schedule and then cancel deletion.
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule organization deletion' }));
    const delDialog = await screen.findByRole('dialog');
    const confirmBtn = within(delDialog).getByRole('button', { name: 'Schedule deletion' });
    expect(confirmBtn).toBeDisabled();
    fireEvent.change(within(delDialog).getByLabelText('Organization name'), {
      target: { value: 'Harbor IT' },
    });
    expect(confirmBtn).not.toBeDisabled();
    fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(calls).toContain('delete-schedule');
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel scheduled deletion' }));
    await waitFor(() => {
      expect(calls).toContain('delete-cancel');
    });
  });
});
