// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { AUDIT_LABELS } from '../../shared/schemas/audit.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { IDS, signedInEmptyRoutes } from '../test-utils/fixtures.ts';
import type { AuditAction, AuditEvent } from '../../shared/schemas/audit.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const BOB_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const NEWEST = '2026-09-03T15:00:00.000Z';
const OLDER = '2026-09-03T14:00:00.000Z';
const OLDEST = '2026-09-02T09:30:00.000Z';

/** An event whose id is the hex digit `digit` repeated into a UUID. */
function event(digit: string, action: AuditAction, at: string, extras: Partial<AuditEvent> = {}) {
  const base: AuditEvent = {
    id: `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`,
    at,
    action,
    actorId: IDS.owner,
    actorUsername: 'randy',
    targetId: null,
    targetUsername: '',
    actorDisplayName: '',
    targetDisplayName: '',
    ip: '203.0.113.7',
    userAgent: 'Mozilla/5.0 (iPhone) Safari/605.1',
    device: 'Safari on iPhone',
    detail: '',
    label: AUDIT_LABELS[action],
  };
  return { ...base, ...extras };
}

const passwordSet = event('a', 'password_set', NEWEST, {
  targetId: BOB_ID,
  targetUsername: 'bob',
  detail: 'ended 2 sessions',
});
const failed = event('b', 'login_failed', OLDER, {
  actorId: null,
  actorUsername: 'nobody',
  ip: '198.51.100.9',
  device: 'Firefox on Linux',
});
const signedIn = event('c', 'login_succeeded', OLDEST);

const before = (at: string) => `GET /api/audit?before=${encodeURIComponent(at)}`;

describe('AuditLog', () => {
  it('reads each event as a sentence with its note, time, address, and device', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/users': { status: HTTP_STATUS.OK, body: { users: [] } },
      'GET /api/audit': {
        status: HTTP_STATUS.OK,
        body: { events: [passwordSet, failed], truncated: false },
      },
    });
    render(<App initialPath="/audit-log" />);
    const list = await screen.findByRole('list', { name: 'Audit log' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('randy set the password of bob');
    expect(rows[0]).toHaveTextContent('ended 2 sessions');
    expect(rows[0]).toHaveTextContent('203.0.113.7');
    expect(rows[0]).toHaveTextContent('Safari on iPhone');
    expect(within(rows[0]!).getByRole('time')).toHaveAttribute('datetime', NEWEST);
    expect(rows[1]).toHaveTextContent('nobody failed to sign in');
    expect(rows[1]).toHaveTextContent('Firefox on Linux');
    expect(screen.queryByRole('button', { name: 'Older' })).not.toBeInTheDocument();
  });

  it('names the actor and the target by display name with the username beside it, and by username alone without one', async () => {
    const named = event('f', 'password_set', NEWEST, {
      actorDisplayName: 'Alex Admin',
      targetId: BOB_ID,
      targetUsername: 'bob',
      targetDisplayName: 'Bob Builder',
    });
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/users': { status: HTTP_STATUS.OK, body: { users: [] } },
      'GET /api/audit': {
        status: HTTP_STATUS.OK,
        body: { events: [named, passwordSet], truncated: false },
      },
    });
    render(<App initialPath="/audit-log" />);
    const list = await screen.findByRole('list', { name: 'Audit log' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Alex Admin (randy) set the password of Bob Builder (bob)');
    // Without display names the sentence is the usernames alone, with nothing in brackets.
    expect(rows[1]).toHaveTextContent('randy set the password of bob');
    expect(rows[1]).not.toHaveTextContent('(');
  });

  it('marks failed sign-ins, lockouts, and wrong codes with a warning pill, and nothing else', async () => {
    const locked = event('d', 'login_locked', OLDER, { actorId: null, actorUsername: 'nobody' });
    const wrongCode = event('e', 'mfa_failed', OLDER);
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/users': { status: HTTP_STATUS.OK, body: { users: [] } },
      'GET /api/audit': {
        status: HTTP_STATUS.OK,
        body: { events: [passwordSet, failed, locked, wrongCode, signedIn], truncated: false },
      },
    });
    render(<App initialPath="/audit-log" />);
    const list = await screen.findByRole('list', { name: 'Audit log' });
    const warned = within(list)
      .getAllByRole('listitem')
      .map((row) => within(row).queryByText('Warning') !== null);
    expect(warned).toEqual([false, true, true, true, false]);
  });

  it('fetches the entries before the oldest shown on "Older" and appends them', async () => {
    const api = fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/users': { status: HTTP_STATUS.OK, body: { users: [] } },
      'GET /api/audit': {
        status: HTTP_STATUS.OK,
        body: { events: [passwordSet, failed], truncated: true },
      },
      [before(OLDER)]: {
        status: HTTP_STATUS.OK,
        body: { events: [signedIn], truncated: false },
      },
    });
    render(<App initialPath="/audit-log" />);
    const list = await screen.findByRole('list', { name: 'Audit log' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => {
      expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    });
    expect(within(list).getAllByRole('listitem')[2]).toHaveTextContent('randy signed in');
    expect(
      api.calls.some((call) => call.path === `/api/audit?before=${encodeURIComponent(OLDER)}`),
    ).toBe(true);
    // The last page said there was nothing older.
    expect(screen.queryByRole('button', { name: 'Older' })).not.toBeInTheDocument();
  });

  it('filters the audit log by action', async () => {
    const api = fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/users': { status: HTTP_STATUS.OK, body: { users: [] } },
      'GET /api/audit': {
        status: HTTP_STATUS.OK,
        body: { events: [passwordSet, failed], truncated: false },
      },
      'GET /api/audit?action=login_failed': {
        status: HTTP_STATUS.OK,
        body: { events: [failed], truncated: false },
      },
    });
    render(<App initialPath="/audit-log" />);
    const list = await screen.findByRole('list', { name: 'Audit log' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'login_failed' } });
    await waitFor(() => {
      expect(
        within(screen.getByRole('list', { name: 'Audit log' })).getAllByRole('listitem'),
      ).toHaveLength(1);
    });
    expect(api.calls.some((call) => call.path === '/api/audit?action=login_failed')).toBe(true);
  });

  it('says so when nothing has been recorded', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/users': { status: HTTP_STATUS.OK, body: { users: [] } },
      'GET /api/audit': { status: HTTP_STATUS.OK, body: { events: [], truncated: false } },
    });
    render(<App initialPath="/audit-log" />);
    expect(await screen.findByText('Nothing has been recorded yet.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Audit log' })).not.toBeInTheDocument();
  });

  it('falls back to the failure state when a page cannot load', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/users': { status: HTTP_STATUS.OK, body: { users: [] } },
      'GET /api/audit': {
        status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
        body: { error: API_ERROR.INTERNAL, message: 'Unexpected server error', requestId: 'r-1' },
      },
    });
    render(<App initialPath="/audit-log" />);
    const failure = await screen.findByRole('alert');
    expect(failure).toHaveTextContent('Could not load the audit log.');
    expect(failure).toHaveTextContent('(Reference r-1)');
  });

  it('downloads the filtered log as CSV under the name the Worker gives it, and shows a refusal in words', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:audit');
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(vi.fn());
    let refuse = false;
    const api = fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/users': { status: HTTP_STATUS.OK, body: { users: [] } },
      'GET /api/audit': { status: HTTP_STATUS.OK, body: { events: [failed], truncated: false } },
      'GET /api/audit?action=login_failed': {
        status: HTTP_STATUS.OK,
        body: { events: [failed], truncated: false },
      },
      'GET /api/audit/export.csv?action=login_failed': () =>
        refuse
          ? {
              status: HTTP_STATUS.PAYLOAD_TOO_LARGE,
              body: {
                error: API_ERROR.PAYLOAD_TOO_LARGE,
                message:
                  '20001 audit entries match these filters; one download carries at most 20000.',
              },
            }
          : {
              status: HTTP_STATUS.OK,
              contentType: 'text/csv; charset=utf-8',
              text: 'When (UTC),Action',
              headers: { 'Content-Disposition': 'attachment; filename="audit-log-2026-11-10.csv"' },
            },
    });
    render(<App initialPath="/audit-log" />);
    await screen.findByRole('list', { name: 'Audit log' });
    fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'login_failed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => {
      expect(click).toHaveBeenCalledTimes(1);
    });
    expect(api.calls.map((call) => call.path)).toContain(
      '/api/audit/export.csv?action=login_failed',
    );
    const anchor = click.mock.contexts[0];
    expect(anchor).toBeInstanceOf(HTMLAnchorElement);
    expect(anchor).toHaveProperty('download', 'audit-log-2026-11-10.csv');
    expect(anchor).toHaveProperty('href', 'blob:audit');
    expect(screen.queryByRole('alert')).toBeNull();

    refuse = true;
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '20001 audit entries match these filters; one download carries at most 20000.',
    );
    expect(click).toHaveBeenCalledTimes(1);
  });
});
