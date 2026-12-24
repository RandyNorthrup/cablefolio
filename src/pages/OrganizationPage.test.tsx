// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ORGANIZATION_ID, HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { IDS, signedInEmptyRoutes, signedInSession } from '../test-utils/fixtures.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Signed in as the owner of `organizationId`. */
function inOrganization(organizationId: string) {
  return {
    ...signedInEmptyRoutes(),
    'GET /api/auth/session': {
      status: HTTP_STATUS.OK,
      body: { ...signedInSession, organizationId },
    },
    'GET /api/organization/support-grants': { status: HTTP_STATUS.OK, body: { grants: [] } },
  };
}

describe('OrganizationPage', () => {
  it('offers managers the export as a download of /api/export', async () => {
    fakeApi(signedInEmptyRoutes());
    render(<App initialPath="/organization" />);
    const link = await screen.findByRole('link', { name: 'Export data' });
    expect(link).toHaveAttribute('href', '/api/export');
    expect(link).toHaveAttribute('download');
  });

  it('closes every share link behind a confirm, and does nothing if it is dismissed', async () => {
    const api = fakeApi({
      ...signedInEmptyRoutes(),
      'POST /api/shares/revoke-all': { status: HTTP_STATUS.OK, body: { revoked: 2 } },
    });
    render(<App initialPath="/organization" />);
    const button = await screen.findByRole('button', { name: 'Revoke every share link' });
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.calls.some((call) => call.path === '/api/shares/revoke-all')).toBe(false);

    fireEvent.click(button);
    expect(screen.getByRole('group', { name: 'Confirm: Revoke every share link?' })).toBeVisible();
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Revoke every share link' }),
    );
    await waitFor(() => {
      expect(api.calls).toContainEqual({
        method: 'POST',
        path: '/api/shares/revoke-all',
        body: undefined,
      });
    });
  });

  it('offers support access to an organization that somebody else runs, and not to the one that runs them', async () => {
    fakeApi(inOrganization(IDS.client));
    const theirs = render(<App initialPath="/organization" />);
    expect(await screen.findByRole('heading', { name: 'Support access' })).toBeInTheDocument();
    theirs.unmount();
    vi.unstubAllGlobals();
    fakeApi(inOrganization(DEFAULT_ORGANIZATION_ID));
    render(<App initialPath="/organization" />);
    expect(await screen.findByRole('heading', { name: 'Encryption key' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Support access' })).not.toBeInTheDocument();
  });

  it('gives an admin limited to one client that client’s export, and nothing of the organization’s', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { ...signedInSession, role: 'admin', clientScope: IDS.client },
      },
    });
    render(<App initialPath="/organization" />);
    expect(await screen.findByRole('link', { name: 'Export data' })).toHaveAttribute(
      'href',
      '/api/export',
    );
    expect(screen.getByText(/that client’s data alone/u)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /full archive/u })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Encryption key' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Share links' })).not.toBeInTheDocument();
  });

  it.each([
    { who: 'a user', role: 'user', clientScope: null, paths: ['/organization', '/audit-log'] },
    {
      who: 'an admin limited to one client',
      role: 'admin',
      clientScope: IDS.client,
      paths: ['/audit-log'],
    },
  ])('turns $who away', async ({ role, clientScope, paths }) => {
    for (const path of paths) {
      fakeApi({
        ...signedInEmptyRoutes(),
        'GET /api/auth/session': {
          status: HTTP_STATUS.OK,
          body: { ...signedInSession, role, clientScope },
        },
      });
      const page = render(<App initialPath={path} />);
      expect(
        await screen.findByText(/^Only the owner, or an admin not limited to one client,/u),
      ).toBeInTheDocument();
      page.unmount();
      vi.unstubAllGlobals();
    }
  });
});
