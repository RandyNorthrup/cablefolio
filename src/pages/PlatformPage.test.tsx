// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
  SERVICE_NOTICE_SUBJECT_MAX_LENGTH,
} from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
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
import type {
  ServiceNoticeAudience,
  ServiceNoticeDetail,
} from '../../shared/schemas/service-notice.ts';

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
      'GET /api/platform/notices': { status: HTTP_STATUS.OK, body: { notices: [] } },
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

const NOTICE_ID = '78787878-7878-4787-8787-787878787878';

const sentNotice: ServiceNoticeDetail = {
  id: NOTICE_ID,
  kind: 'subprocessors',
  subject: 'A new mail provider',
  body: 'From March 1 we send mail through Example Mail.\nNothing changes for you.',
  createdByUsername: 'randy',
  createdByDisplayName: 'Randy N.',
  createdAt: AT,
  organizations: 9,
  recipients: 12,
  sent: 7,
  waiting: 3,
  failed: 1,
  skipped: 1,
};
const { body: _words, ...listedNotice } = sentNotice;

const WITH_MAIL = { mail: true, email: 'randy@example.test', emailVerified: true };
const REACHED: ServiceNoticeAudience = { people: 12, organizations: 9, unreached: 1 };

/** The Platform page as the operator opens it, with mail set up and what else `routes` answers. */
function openPlatform(
  routes: Record<string, FakeHandler> = {},
  session: object = WITH_MAIL,
  audience: ServiceNoticeAudience = REACHED,
) {
  const api = fakeApi({
    ...signedInEmptyRoutes(),
    'GET /api/auth/session': {
      status: HTTP_STATUS.OK,
      body: { ...signedInSession, organizationId: DEFAULT_ORGANIZATION_ID, ...session },
    },
    'GET /api/platform/organizations': {
      status: HTTP_STATUS.OK,
      body: { organizations: [orgWithoutGrant] },
    },
    'GET /api/platform/notices': { status: HTTP_STATUS.OK, body: { notices: [listedNotice] } },
    'GET /api/platform/notices/audience': { status: HTTP_STATUS.OK, body: audience },
    ...routes,
  });
  render(<App initialPath="/platform" />);
  return api;
}

/** Open the form and fill it in; the dialog it is in. */
async function writeNotice(subject = 'Prices change'): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: 'Write a notice' }));
  const dialog = await screen.findByRole('dialog', { name: 'Write a notice' });
  fireEvent.change(await within(dialog).findByLabelText('About'), { target: { value: 'prices' } });
  fireEvent.change(within(dialog).getByLabelText('Subject'), { target: { value: subject } });
  fireEvent.change(within(dialog).getByLabelText('Message'), {
    target: { value: 'Six dollars.\nFrom March.' },
  });
  return dialog;
}

describe('service notices on the Platform page', () => {
  it('lists what was sent with its kind, sender, and progress, and opens one to read', async () => {
    openPlatform({
      [`GET /api/platform/notices/${NOTICE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { notice: sentNotice },
      },
    });
    const list = await screen.findByRole('list', { name: 'Service notices' });
    const row = within(list).getByRole('listitem');
    expect(row).toHaveTextContent('A new mail provider');
    expect(row).toHaveTextContent('Subprocessors');
    expect(row).toHaveTextContent('Randy N. · 12 people in 9 organizations');
    expect(row).toHaveTextContent('7 sent · 3 waiting · 1 failed');
    fireEvent.click(within(row).getByRole('button', { name: 'Read' }));
    const dialog = await screen.findByRole('dialog', { name: 'A new mail provider' });
    expect(await within(dialog).findByText(/through Example Mail\./u)).toHaveTextContent(
      'Nothing changes for you.',
    );
    expect(within(dialog).getByText('No longer there')).toBeInTheDocument();
  });

  it('tests a notice on the operator, and sends it only once the count is confirmed', async () => {
    const { calls } = openPlatform({
      'POST /api/platform/notices/test': { status: HTTP_STATUS.NO_CONTENT },
      'POST /api/platform/notices': {
        status: HTTP_STATUS.CREATED,
        body: { notice: sentNotice },
      },
    });
    const posts = () => calls.filter((call) => call.method === 'POST');
    const draft = { kind: 'prices', subject: 'Prices change', body: 'Six dollars.\nFrom March.' };
    const dialog = await writeNotice();
    expect(dialog).toHaveTextContent('This reaches 12 people in 9 organizations');
    expect(dialog).toHaveTextContent('1 organization has nobody with a confirmed address');
    expect(dialog).toHaveTextContent('The test goes to randy@example.test alone.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send me a test' }));
    expect(await screen.findByText('Test sent')).toBeInTheDocument();
    expect(posts()).toEqual([{ method: 'POST', path: '/api/platform/notices/test', body: draft }]);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    const asked = await screen.findByRole('dialog', { name: 'Send this notice?' });
    expect(asked).toHaveTextContent('Send “Prices change” to 12 people in 9 organizations?');
    expect(posts()).toHaveLength(1);
    // Going back finds the words as they were, and sends nothing.
    fireEvent.click(within(asked).getByRole('button', { name: 'Keep editing' }));
    const again = await screen.findByRole('dialog', { name: 'Write a notice' });
    expect(within(again).getByLabelText('Subject')).toHaveValue('Prices change');
    expect(posts()).toHaveLength(1);
    fireEvent.click(within(again).getByRole('button', { name: 'Continue' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Send to 12 people' }));
    expect(await screen.findByText('The notice is on its way')).toBeInTheDocument();
    expect(posts()).toHaveLength(2);
    expect(posts()[1]?.body).toEqual({ ...draft, id: expect.any(String) as string });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('keeps one id for a notice whose reply was lost, so sending again makes no second one', async () => {
    const { calls } = openPlatform({
      'POST /api/platform/notices': {
        status: HTTP_STATUS.BAD_GATEWAY,
        body: { error: 'upstream', message: 'The server did not answer' },
      },
    });
    const dialog = await writeNotice();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    const ids = () =>
      calls
        .filter((call) => call.method === 'POST')
        .map((call) => (call.body as { readonly id: string }).id);
    fireEvent.click(await screen.findByRole('button', { name: 'Send to 12 people' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The server did not answer');
    fireEvent.click(screen.getByRole('button', { name: 'Send to 12 people' }));
    await waitFor(() => {
      expect(ids()).toHaveLength(2);
    });
    expect(new Set(ids()).size).toBe(1);
  });

  it('says what is wrong with a notice instead of asking to send it', async () => {
    openPlatform();
    const dialog = await writeNotice('x'.repeat(SERVICE_NOTICE_SUBJECT_MAX_LENGTH + 1));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(within(dialog).getByLabelText('Subject')).toBeInvalid();
    expect(screen.queryByRole('dialog', { name: 'Send this notice?' })).not.toBeInTheDocument();
  });

  it('offers no test without a confirmed address, and nothing to send when nobody is reached', async () => {
    openPlatform(
      {},
      { ...WITH_MAIL, emailVerified: false },
      { people: 0, organizations: 0, unreached: 2 },
    );
    const dialog = await writeNotice();
    expect(within(dialog).getByRole('button', { name: 'Send me a test' })).toBeDisabled();
    expect(dialog).toHaveTextContent('Add and confirm your email address on Profile');
    expect(within(dialog).getByRole('button', { name: 'Continue' })).toBeDisabled();
    expect(dialog).toHaveTextContent('there is nobody to send this to');
  });

  it('says so where mail is not set up, and still lists what was sent', async () => {
    openPlatform({}, { mail: false });
    expect(
      await screen.findByText('Notices are sent by email, which is not set up on this server.'),
    ).toBeInTheDocument();
    expect(await screen.findByText('A new mail provider')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Write a notice' })).not.toBeInTheDocument();
  });
});
