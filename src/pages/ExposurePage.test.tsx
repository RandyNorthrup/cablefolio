// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import {
  IDS,
  ownerUser as owner,
  signedInEmptyRoutes,
  signedInSession,
} from '../test-utils/fixtures.ts';
import type { ExposureEntry, ExposureReport } from '../../shared/schemas/exposure.ts';
import type { User } from '../../shared/schemas/user.ts';

// The credential exposure report: reached from an account's row on the Accounts
// page and from the audit log's preset; it lists what the account revealed and
// has not changed since, each linked to where it is changed, names only; it
// downloads as CSV; and it is for managers only.

afterEach(() => {
  vi.unstubAllGlobals();
});

const LEAVER_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const VAULT_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const leaver: User = { ...owner, id: LEAVER_ID, username: 'leaver', role: 'admin' };
const PAGE = `/users/${LEAVER_ID}/exposure`;

const clientPlace = { type: 'client' as const, id: IDS.client, name: 'Acme', identifier: '' };
const entries: ExposureEntry[] = [
  {
    kind: 'credentials',
    recordId: IDS.switchItem,
    name: 'Edge router',
    path: [
      clientPlace,
      { type: 'property', id: IDS.property, name: 'Clinic', identifier: '' },
      { type: 'item', id: IDS.switchItem, name: 'Edge router', identifier: '' },
    ],
    revealedAt: '2026-10-02T09:00:00.000Z',
    reveals: 2,
    tracedByName: false,
  },
  {
    kind: 'vault',
    recordId: VAULT_ID,
    name: 'ISP portal login (ISP portal)',
    path: [clientPlace],
    revealedAt: '2026-10-01T09:00:00.000Z',
    reveals: 1,
    tracedByName: true,
  },
];

const LEAVER_REPORT: ExposureReport = {
  account: { id: LEAVER_ID, username: 'leaver', displayName: 'Lee Leaver' },
  entries,
};

function routes(report: ExposureReport = LEAVER_REPORT) {
  return {
    ...signedInEmptyRoutes(),
    'GET /api/users': { status: HTTP_STATUS.OK, body: { users: [owner, leaver] } },
    'GET /api/audit': { status: HTTP_STATUS.OK, body: { events: [], truncated: false } },
    [`GET /api/users/${LEAVER_ID}/exposure`]: { status: HTTP_STATUS.OK, body: report },
  };
}

describe('ExposurePage', () => {
  it('lists each secret to change, linked to where it is changed, with when it was revealed', async () => {
    fakeApi(routes());
    render(<App initialPath={PAGE} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Credential exposure: Lee Leaver' }),
    ).toBeInTheDocument();
    // The account by its display name, and by its username too where it must be beyond doubt.
    expect(
      screen.getByText(/^Every stored secret Lee Leaver \(leaver\) revealed/u),
    ).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Secrets to change' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByRole('link', { name: 'Edge router' })).toHaveAttribute(
      'href',
      `/items/${IDS.switchItem}`,
    );
    expect(rows[0]).toHaveTextContent('Device credentials · Acme › Clinic › Edge router');
    expect(rows[0]).toHaveTextContent('· 2 times');
    // A vault entry is changed on its client's Credentials part, and one traced by name says so.
    expect(
      within(rows[1]!).getByRole('link', { name: 'ISP portal login (ISP portal)' }),
    ).toHaveAttribute('href', `/clients/${IDS.client}/credentials`);
    expect(rows[1]).toHaveTextContent('Vault entry · Acme');
    expect(rows[1]).toHaveTextContent('traced by its name');
    expect(rows[1]).not.toHaveTextContent('times');
    // The way back to the accounts, in the page itself (the settings rail
    // names Accounts too).
    expect(
      within(screen.getByRole('main')).getByRole('link', { name: 'Accounts' }),
    ).toHaveAttribute('href', '/users');
  });

  it('says plainly when nothing is left to change', async () => {
    // An account with no display name reads by its username alone.
    fakeApi(
      routes({ account: { id: LEAVER_ID, username: 'leaver', displayName: '' }, entries: [] }),
    );
    render(<App initialPath={PAGE} />);
    expect(
      await screen.findByText('Nothing leaver revealed is still unchanged — no secret to rotate.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Secrets to change' })).toBeNull();
  });

  it('downloads the report as CSV, and shows a refusal in words', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:exposure');
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(vi.fn());
    let refuse = false;
    fakeApi({
      ...routes(),
      [`GET /api/users/${LEAVER_ID}/exposure.csv`]: () =>
        refuse
          ? {
              status: HTTP_STATUS.FORBIDDEN,
              body: { error: API_ERROR.FORBIDDEN, message: 'Only an admin or the owner reads it' },
            }
          : {
              status: HTTP_STATUS.OK,
              contentType: 'text/csv; charset=utf-8',
              text: 'Kind,Secret',
              headers: {
                'Content-Disposition': 'attachment; filename="leaver-credential-exposure.csv"',
              },
            },
    });
    render(<App initialPath={PAGE} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Download CSV' }));
    await waitFor(() => {
      expect(click).toHaveBeenCalledTimes(1);
    });
    expect(click.mock.contexts[0]).toHaveProperty('download', 'leaver-credential-exposure.csv');
    refuse = true;
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Only an admin or the owner reads it',
    );
  });

  it('is for managers only', async () => {
    const api = fakeApi({
      ...routes(),
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { ...signedInSession, role: 'user' },
      },
    });
    render(<App initialPath={PAGE} />);
    expect(
      await screen.findByText(/^Only the owner, or an admin not limited to one client, reads/u),
    ).toBeInTheDocument();
    expect(api.calls.some((call) => call.path === `/api/users/${LEAVER_ID}/exposure`)).toBe(false);
  });

  it('is reached from the account’s row and from the audit log’s preset', async () => {
    fakeApi(routes());
    const accounts = render(<App initialPath="/users" />);
    const list = await screen.findByRole('list', { name: 'Accounts' });
    expect(within(list).getByRole('link', { name: 'Exposure report: leaver' })).toHaveAttribute(
      'href',
      PAGE,
    );
    accounts.unmount();
    render(<App initialPath="/audit-log" />);
    const presets = await screen.findByRole('group', { name: 'Audit presets' });
    expect(within(presets).queryByRole('link')).toBeNull();
    fireEvent.change(within(presets).getByLabelText('Exposure of'), {
      target: { value: LEAVER_ID },
    });
    expect(within(presets).getByRole('link', { name: 'Open exposure report' })).toHaveAttribute(
      'href',
      PAGE,
    );
  });
});
