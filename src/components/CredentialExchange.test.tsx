// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// jscpd:ignore-start -- test import header, identical to other page tests by necessity
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { formatDay, formatWhen } from '../../shared/date-format.ts';
import { openClientPage as openClient } from '../test-utils/client-page.tsx';
import { type FakeHandler } from '../test-utils/fake-api.ts';
import { IDS, signedInSession } from '../test-utils/fixtures.ts';
import type { CredentialRequest } from '../../shared/schemas/credential-request.ts';
import type { SecretLink } from '../../shared/schemas/secret-link.ts';
// jscpd:ignore-end

// Credential exchange on a client page: a manager sends a vault entry once and
// is shown the link's URL once; the one-time links list says how each ended and
// revokes a live one; credential requests are asked, canceled, accepted, and
// rejected from their list; an entry a client sent is marked for review and
// cannot be sent on or removed around the review; and a plain user sees none of
// the manager's controls.

const VAULT_ID = '99999999-9999-4999-8999-999999999999';
const SENT_ID = '88888888-8888-4888-8888-888888888888';
const LINK_ID = '77777777-7777-4777-8777-777777777777';
const REQUEST_ID = '66666666-6666-4666-8666-666666666666';
const AT = '2026-11-10T09:00:00.000Z';
const LATER = '2099-11-11T09:00:00.000Z';
const URL_ONCE = 'https://projects.example/share/once/abcDEF0123456789abcDEF0123456789abcDEF01234';

const entry = {
  id: VAULT_ID,
  clientId: IDS.client,
  label: 'Spectrum portal',
  category: 'isp' as const,
  username: 'ops@acme.example',
  updatedAt: AT,
  review: 'accepted' as const,
};
const sentByClient = { ...entry, id: SENT_ID, label: 'Router admin', review: 'submitted' as const };

const link: SecretLink = {
  id: LINK_ID,
  clientId: IDS.client,
  sourceType: 'vault',
  sourceId: VAULT_ID,
  sourceName: 'Spectrum portal',
  prefix: 'abcDEF01',
  label: 'For Dave',
  createdBy: IDS.owner,
  createdByUsername: 'randy',
  createdByDisplayName: '',
  createdAt: AT,
  expiresAt: LATER,
  viewedAt: null,
  revokedAt: null,
  expiredAt: null,
};

const request: CredentialRequest = {
  id: REQUEST_ID,
  clientId: IDS.client,
  label: 'Router admin',
  category: 'other',
  message: '',
  state: 'submitted',
  vaultEntryId: SENT_ID,
  requestedByUsername: 'randy',
  requestedAt: AT,
  submittedByUsername: 'acme-portal',
  submittedAt: AT,
  decidedByUsername: '',
  decidedAt: null,
  requestedByDisplayName: '',
  submittedByDisplayName: '',
  decidedByDisplayName: '',
};

afterEach(() => {
  vi.unstubAllGlobals();
});

function routes(extra: Record<string, FakeHandler>): Record<string, FakeHandler> {
  return {
    [`GET /api/clients/${IDS.client}/vault`]: {
      status: HTTP_STATUS.OK,
      body: { entries: [entry, sentByClient] },
    },
    [`GET /api/clients/${IDS.client}/secret-links`]: {
      status: HTTP_STATUS.OK,
      body: { links: [link, { ...link, id: IDS.owner, label: '', viewedAt: AT }] },
    },
    [`GET /api/clients/${IDS.client}/credential-requests`]: {
      status: HTTP_STATUS.OK,
      body: { requests: [request, { ...request, id: IDS.room, label: 'DNS', state: 'open' }] },
    },
    ...extra,
  };
}

describe('sending a vault entry once', () => {
  it('makes a one-time link and shows its URL once', async () => {
    const posted: unknown[] = [];
    await openClient(
      routes({
        [`POST /api/vault/${VAULT_ID}/secret-links`]: (body: unknown) => {
          posted.push(body);
          return { status: HTTP_STATUS.CREATED, body: { link, url: URL_ONCE } };
        },
      }),
    );
    const vault = await screen.findByRole('region', { name: /^Vault/u });
    fireEvent.click(
      await within(vault).findByRole('button', { name: 'Send once: Spectrum portal' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Send once: Spectrum portal' });
    expect(within(dialog).getByText(/never its notes or one-time-code seed/u)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Label'), { target: { value: 'For Dave' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Make the link' }));
    await waitFor(() => {
      expect(posted).toEqual([{ label: 'For Dave', expiresInDays: 1 }]);
    });
    expect(await within(dialog).findByLabelText('One-time link value')).toHaveTextContent(URL_ONCE);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => {
      expect(screen.queryByText(URL_ONCE)).toBeNull();
    });
  });

  it('refuses a link longer than a week before asking the server', async () => {
    const api = await openClient(routes({}));
    const vault = await screen.findByRole('region', { name: /^Vault/u });
    fireEvent.click(
      await within(vault).findByRole('button', { name: 'Send once: Spectrum portal' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Send once: Spectrum portal' });
    fireEvent.change(within(dialog).getByLabelText('Expires in (days)'), {
      target: { value: '8' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Make the link' }));
    expect(await within(dialog).findByText('At most 7 days')).toBeInTheDocument();
    expect(
      api.calls.some((call) => call.path.endsWith('/secret-links') && call.method === 'POST'),
    ).toBe(false);
  });

  it('marks an entry the client sent for review, with no Send once and no Remove', async () => {
    await openClient(routes({}));
    const vault = await screen.findByRole('region', { name: /^Vault/u });
    expect(await within(vault).findByText('Router admin')).toBeInTheDocument();
    expect(within(vault).getByText('Submitted — review')).toBeInTheDocument();
    expect(within(vault).queryByRole('button', { name: 'Send once: Router admin' })).toBeNull();
    // One Remove only: the accepted entry's.
    expect(within(vault).getAllByRole('button', { name: /^Remove/u })).toHaveLength(1);
  });
});

describe('one-time links and credential requests', () => {
  it('lists links by how they ended and revokes one still waiting', async () => {
    let revoked = '';
    await openClient(
      routes({
        [`DELETE /api/secret-links/${LINK_ID}`]: () => {
          revoked = LINK_ID;
          return { status: HTTP_STATUS.NO_CONTENT };
        },
      }),
    );
    const section = await screen.findByRole('region', { name: /^One-time links/u });
    expect(await within(section).findByText('Waiting to be opened')).toBeInTheDocument();
    expect(within(section).getByText('Opened')).toBeInTheDocument();
    // Only the waiting link can be revoked.
    expect(within(section).getAllByRole('button', { name: /^Revoke/u })).toHaveLength(1);
    fireEvent.click(within(section).getByRole('button', { name: 'Revoke For Dave' }));
    const confirm = await screen.findByRole('dialog', { name: 'Revoke For Dave?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => {
      expect(revoked).toBe(LINK_ID);
    });
  });

  it('dates a link revoked before its date by the revoking, not as expired', async () => {
    await openClient(
      routes({
        [`GET /api/clients/${IDS.client}/secret-links`]: {
          status: HTTP_STATUS.OK,
          body: { links: [{ ...link, label: 'Taken back', revokedAt: AT }] },
        },
      }),
    );
    const section = await screen.findByRole('region', { name: /^One-time links/u });
    const name = await within(section).findByText('Taken back');
    const row = name.closest('li');
    expect(row?.textContent).toContain(`Revoked ${formatWhen(AT)}`);
    expect(row?.textContent).not.toContain('Expired');
    expect(row?.textContent).not.toContain(formatDay(LATER));
  });

  it('asks the client, accepts an answer, and rejects one only after a confirm', async () => {
    const asked: unknown[] = [];
    const decided: string[] = [];
    await openClient(
      routes({
        [`POST /api/clients/${IDS.client}/credential-requests`]: (body: unknown) => {
          asked.push(body);
          return { status: HTTP_STATUS.CREATED, body: { request: { ...request, state: 'open' } } };
        },
        [`POST /api/credential-requests/${REQUEST_ID}/accept`]: () => {
          decided.push('accept');
          return { status: HTTP_STATUS.OK, body: { request: { ...request, state: 'accepted' } } };
        },
        [`POST /api/credential-requests/${REQUEST_ID}/reject`]: () => {
          decided.push('reject');
          return { status: HTTP_STATUS.OK, body: { request: { ...request, state: 'rejected' } } };
        },
      }),
    );
    const section = await screen.findByRole('region', { name: /^Credential requests/u });
    expect(await within(section).findByText('Waiting for the client')).toBeInTheDocument();
    expect(
      within(section).getByRole('button', { name: 'Cancel request: DNS' }),
    ).toBeInTheDocument();

    fireEvent.click(within(section).getByRole('button', { name: 'Ask the client' }));
    const form = await screen.findByRole('dialog', { name: 'Ask the client' });
    fireEvent.change(within(form).getByLabelText(/^What you need/u), {
      target: { value: 'ISP admin login' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Ask the client' }));
    await waitFor(() => {
      expect(asked).toEqual([{ label: 'ISP admin login', category: 'other', message: '' }]);
    });

    fireEvent.click(
      within(section).getByRole('button', { name: 'Accept into the vault: Router admin' }),
    );
    await waitFor(() => {
      expect(decided).toEqual(['accept']);
    });
    fireEvent.click(within(section).getByRole('button', { name: 'Reject: Router admin' }));
    // Nothing is destroyed until the confirm.
    expect(decided).toEqual(['accept']);
    const confirm = await screen.findByRole('dialog', { name: 'Reject Router admin?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Reject and destroy' }));
    await waitFor(() => {
      expect(decided).toEqual(['accept', 'reject']);
    });
  });

  it('names who made a link and who asked, sent, and decided by display name, else username', async () => {
    await openClient(
      routes({
        [`GET /api/clients/${IDS.client}/secret-links`]: {
          status: HTTP_STATUS.OK,
          body: { links: [{ ...link, createdByDisplayName: 'Alex Admin' }] },
        },
        [`GET /api/clients/${IDS.client}/credential-requests`]: {
          status: HTTP_STATUS.OK,
          body: {
            requests: [
              {
                ...request,
                state: 'accepted',
                requestedByDisplayName: 'Alex Admin',
                submittedByDisplayName: 'Dana at Acme',
                decidedByUsername: 'randy',
                decidedAt: AT,
              },
            ],
          },
        },
      }),
    );
    const links = await screen.findByRole('region', { name: /^One-time links/u });
    expect(await within(links).findByText('Made by Alex Admin')).toBeInTheDocument();
    const requests = screen.getByRole('region', { name: /^Credential requests/u });
    const row = await within(requests).findByText(/^Asked by/u);
    expect(row).toHaveTextContent(/^Asked by Alex Admin /u);
    expect(within(requests).getByText(/^Sent by/u)).toHaveTextContent(/^Sent by Dana at Acme /u);
    // The decider has no display name, so the username stands.
    expect(within(requests).getByText(/ by randy /u)).toBeInTheDocument();
    expect(within(requests).queryByText(/acme-portal/u)).toBeNull();
  });

  it('shows a plain user the requests but none of the manager’s controls', async () => {
    const api = await openClient(routes({}), 'user');
    const section = await screen.findByRole('region', { name: /^Credential requests/u });
    expect(await within(section).findByText('Router admin')).toBeInTheDocument();
    expect(within(section).queryByRole('button', { name: 'Ask the client' })).toBeNull();
    expect(within(section).queryByRole('button', { name: /^Accept/u })).toBeNull();
    expect(within(section).queryByRole('button', { name: /^Cancel request/u })).toBeNull();
    expect(screen.queryByRole('region', { name: /^One-time links/u })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Send once/u })).toBeNull();
    expect(api.calls.some((call) => call.path.endsWith('/secret-links'))).toBe(false);
  });

  it('shows a field account that may reveal secrets nothing of one-time links, which are a manager’s', async () => {
    const api = await openClient(
      routes({
        'GET /api/auth/session': {
          status: HTTP_STATUS.OK,
          body: { ...signedInSession, credentials: true, role: 'field', revealGranted: true },
        },
      }),
    );
    const vault = await screen.findByRole('region', { name: /^Vault/u });
    expect(await within(vault).findAllByRole('button', { name: /^Reveal/u })).not.toHaveLength(0);
    expect(screen.queryByRole('region', { name: /^One-time links/u })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Send once/u })).toBeNull();
    expect(api.calls.some((call) => call.path.endsWith('/secret-links'))).toBe(false);
  });
});
