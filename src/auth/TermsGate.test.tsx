// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { formatDay } from '../../shared/date-format.ts';
import { APP_NAME } from '../app-name.ts';
import { App } from '../App.tsx';
import { type FakeHandler, fakeApi, heldAnswer } from '../test-utils/fake-api.ts';
import {
  IDS,
  nonManagerSessions,
  organizationFixture,
  signedInEmptyRoutes,
  signedInSession,
} from '../test-utils/fixtures.ts';
import type { OrganizationTerms } from '../../shared/schemas/terms.ts';

// The service's terms as the app asks for them: the page in place of the app
// until an owner or admin has accepted them, whom anyone else is told to ask,
// what stays open to whoever will not accept, and the banner and page a later
// version is accepted on. The gate shuts on an answer that says so and on
// nothing else, so it neither flashes nor holds anybody offline.

const LINKS = {
  termsUrl: 'https://service.example/terms/',
  dpaUrl: 'https://service.example/dpa/',
  privacyUrl: 'https://service.example/privacy/',
};
const NEEDED: OrganizationTerms = {
  ...LINKS,
  version: '2026-12-25',
  state: 'needed',
  acceptedVersion: null,
  acceptedAt: null,
};
const ACCEPTED: OrganizationTerms = {
  ...NEEDED,
  state: 'accepted',
  acceptedVersion: NEEDED.version,
  acceptedAt: '2026-12-26T09:00:00.000Z',
};
const CHANGED: OrganizationTerms = {
  ...ACCEPTED,
  version: '2027-06-01',
  state: 'changed',
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function answer(terms: OrganizationTerms | null) {
  const organization = organizationFixture({ name: 'Harbor Networks', tier: 'pro', terms });
  return { status: HTTP_STATUS.OK, body: { organization } };
}

/** The app over an organization in this state of its terms, which accepting moves to accepted. */
function open(
  path: string,
  terms: OrganizationTerms | null,
  session: Record<string, unknown> = {},
  routes: Record<string, FakeHandler> = {},
) {
  let held = terms;
  const api = fakeApi({
    ...signedInEmptyRoutes(),
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: { ...signedInSession, ...session } },
    'GET /api/organization': () => answer(held),
    'POST /api/organization/terms': () => {
      held = held === null ? null : { ...ACCEPTED, version: held.version };
      return answer(held);
    },
    ...routes,
  });
  render(<App initialPath={path} />);
  return api;
}

const agreement = () =>
  screen.findByRole('checkbox', {
    name: 'I agree to the Terms of service and the Data processing agreement for Harbor Networks, and I am allowed to accept them for it.',
  });

describe('the terms gate', () => {
  it('holds an owner at the terms, the box empty, until they are accepted, and then opens the app', async () => {
    const api = open('/', NEEDED);
    const box = await agreement();
    expect(screen.getByRole('heading', { name: 'Accept the terms to continue' })).toBeVisible();
    expect(screen.queryByRole('navigation', { name: 'Account' })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toBe(`Terms of service · ${APP_NAME}`);
    });
    expect(box).not.toBeChecked();
    const go = screen.getByRole('button', { name: 'Continue' });
    expect(go).toBeDisabled();
    fireEvent.click(box);
    expect(go).toBeEnabled();
    fireEvent.click(go);
    expect(await screen.findByRole('navigation', { name: 'Account' })).toBeInTheDocument();
    expect(api.calls.find((call) => call.method === 'POST')).toMatchObject({
      path: '/api/organization/terms',
      body: { version: NEEDED.version },
    });
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
  });

  it('links each document in a new tab, so nobody loses the page', async () => {
    open('/', NEEDED);
    await agreement();
    for (const [name, address] of [
      [/^Terms of service/u, LINKS.termsUrl],
      [/^Data processing agreement/u, LINKS.dpaUrl],
      [/^Privacy policy/u, LINKS.privacyUrl],
    ] as const) {
      const link = screen.getByRole('link', { name });
      expect(link).toHaveAttribute('href', address);
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
    }
  });

  it('shows the refusal where the terms changed while the page was open', async () => {
    const message = 'The terms have changed since this page was opened.';
    open(
      '/',
      NEEDED,
      {},
      {
        'POST /api/organization/terms': {
          status: HTTP_STATUS.CONFLICT,
          body: { error: API_ERROR.CONFLICT, message },
        },
      },
    );
    fireEvent.click(await agreement());
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.queryByRole('navigation', { name: 'Account' })).not.toBeInTheDocument();
  });

  it.each(nonManagerSessions)(
    'tells a $account whom to ask, and lets them sign out',
    async ({ session }) => {
      const api = open('/organization', NEEDED, session, {
        'POST /api/auth/logout': { status: HTTP_STATUS.NO_CONTENT },
      });
      expect(await screen.findByRole('heading', { name: 'Not open yet' })).toBeVisible();
      expect(screen.getByText(/has to accept the terms of service first/u)).toHaveTextContent(
        'An owner or admin of Harbor Networks has to accept',
      );
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Organization page' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
      await waitFor(() => {
        expect(api.calls.some((call) => call.path === '/api/auth/logout')).toBe(true);
      });
    },
  );

  it('leaves a manager who does not agree the way to export and to deletion, and says why nothing else opens', async () => {
    open('/', NEEDED);
    fireEvent.click(await screen.findByRole('link', { name: 'Organization page' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Organization' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
    expect(screen.getByText(/Nothing can be changed here until/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Read and accept them' }));
    expect(await agreement()).toBeInTheDocument();
  });

  it('holds up nobody’s other organizations', async () => {
    const other = { id: IDS.client, name: 'Quay Security' };
    const api = open(
      '/',
      NEEDED,
      {
        organizationId: IDS.property,
        organizations: [{ id: IDS.property, name: 'Harbor Networks' }, other],
      },
      { 'POST /api/users/me/organizations/switch': { status: HTTP_STATUS.NO_CONTENT } },
    );
    await agreement();
    expect(screen.queryByRole('button', { name: 'Go to Harbor Networks' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Go to Quay Security' }));
    await waitFor(() => {
      expect(
        api.calls.find((call) => call.path === '/api/users/me/organizations/switch')?.body,
      ).toEqual({ organizationId: other.id });
    });
  });

  it('draws the app while the organization is read, and stays out of the way of one that agreed', async () => {
    const { handler, release } = heldAnswer(answer(ACCEPTED).body);
    open('/', ACCEPTED, {}, { 'GET /api/organization': handler });
    expect(await screen.findByRole('navigation', { name: 'Account' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /I agree/u })).not.toBeInTheDocument();
    release();
    expect(await screen.findByRole('heading', { name: 'Clients' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /I agree/u })).not.toBeInTheDocument();
  });

  it.each([
    ['the installation has no terms', { status: HTTP_STATUS.OK, body: answer(null).body }],
    [
      'the organization cannot be read',
      { status: HTTP_STATUS.SERVICE_UNAVAILABLE, body: { error: API_ERROR.INTERNAL, message: '' } },
    ],
  ])('is not there when %s', async (_why, reply) => {
    open('/', null, {}, { 'GET /api/organization': reply });
    expect(await screen.findByRole('heading', { name: 'Clients' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
  });

  it('holds nobody offline, where nothing could be accepted', async () => {
    open('/', NEEDED);
    await agreement();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(await screen.findByRole('navigation', { name: 'Account' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /I agree/u })).not.toBeInTheDocument();
  });
});

describe('a later version of the terms', () => {
  it('is told to a manager in a line, and accepted on its own page', async () => {
    const api = open('/', CHANGED);
    expect(
      await screen.findByText(
        new RegExp(`terms of service changed on ${formatDay(CHANGED.version)}`, 'u'),
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Read and accept them' }));
    fireEvent.click(await agreement());
    expect(screen.queryByText(/terms of service changed on/u)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(
      await screen.findByText(
        `The terms of ${formatDay(CHANGED.version)} were accepted on ${formatDay(ACCEPTED.acceptedAt ?? '')}.`,
      ),
    ).toBeInTheDocument();
    expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
      version: CHANGED.version,
    });
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
  });

  it.each(nonManagerSessions)('is no business of a $account’s', async ({ session }) => {
    open('/terms', CHANGED, session);
    expect(await screen.findByText(/accepts the terms/u)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText(/terms of service changed on/u)).not.toBeInTheDocument();
  });

  it('has no page where the installation has no terms', async () => {
    open('/terms', null);
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});
