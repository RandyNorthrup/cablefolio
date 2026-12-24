// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { APP_NAME } from '../app-name.ts';
import { App } from '../App.tsx';
import { type FakeHandler, fakeApi } from '../test-utils/fake-api.ts';
import { organizationFixture, signedInSession } from '../test-utils/fixtures.ts';
import type { ApiToken } from '../../shared/schemas/api-token.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const AT = '2026-09-01T09:30:00.000Z';
const SECRET = 'pm_0123456789abcdefghijklmnopqrstuvwxyzABCDEFG';
/** A token still in force whenever the test runs: a fixed date turned it "Expired" once it passed. */
const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;
const IN_FORCE_UNTIL = new Date(Date.now() + NINETY_DAYS_MS).toISOString();

const ci: ApiToken = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  name: 'CI',
  prefix: 'pm_01234',
  scope: 'read',
  expiresAt: IN_FORCE_UNTIL,
  lastUsedAt: new Date().toISOString(),
  createdAt: AT,
  revokedAt: null,
};

const backup: ApiToken = {
  ...ci,
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  name: 'Backup job',
  prefix: 'pm_98765',
  scope: 'write',
  expiresAt: null,
  lastUsedAt: null,
};

const old: ApiToken = {
  ...ci,
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
  name: 'Old laptop',
  prefix: 'pm_55555',
  revokedAt: '2026-09-02T09:30:00.000Z',
};

function tokensApi(tokens: ApiToken[], routes: Record<string, FakeHandler> = {}) {
  const state = { tokens };
  const api = fakeApi({
    'GET /api/auth/session': {
      status: HTTP_STATUS.OK,
      body: { ...signedInSession, role: 'user' },
    },
    'GET /api/users/me/tokens': () => ({ status: HTTP_STATUS.OK, body: { tokens: state.tokens } }),
    ...routes,
  });
  return { ...api, state };
}

async function openPage(): Promise<HTMLElement> {
  render(<App initialPath="/api-tokens" />);
  await screen.findByRole('heading', { level: 1, name: 'API tokens' });
  return await screen.findByRole('list', { name: 'Personal API tokens' });
}

describe('ApiTokensPage', () => {
  it('lists tokens with their prefix, scope, expiry, and use, and marks revoked ones', async () => {
    tokensApi([ci, backup, old]);
    const list = await openPage();
    await waitFor(() => {
      expect(document.title).toBe(`API tokens · ${APP_NAME}`);
    });
    const [first, second, third] = within(list).getAllByRole('listitem');
    expect(first).toHaveTextContent('CI');
    expect(first).toHaveTextContent('pm_01234…');
    expect(first).toHaveTextContent('Read only');
    expect(first).toHaveTextContent(/Expires \w{3} \d{1,2}, \d{4}/u);
    expect(first).toHaveTextContent('Last used just now');
    expect(within(first!).getByRole('button', { name: 'Revoke CI' })).toBeInTheDocument();
    expect(second).toHaveTextContent('Read and write');
    expect(second).toHaveTextContent('Never expires');
    expect(second).toHaveTextContent('Never used');
    expect(third).toHaveTextContent('Revoked');
    expect(within(third!).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Skip to content' })).toBeInTheDocument();
  });

  it('says what no token may do, folded under one line', async () => {
    tokensApi([ci]);
    await openPage();
    const limits = screen.getByText('What a token can never do').closest('details')!;
    expect(limits).not.toHaveAttribute('open');
    expect(limits).toHaveTextContent('Reveal or change device logins');
    expect(limits).toHaveTextContent('Add, change, or remove accounts and invitations');
    expect(limits).toHaveTextContent('Manage share links, guest links');
  });

  it('creates a token, shows the secret once with a copy button, and lists it afterwards', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const api = tokensApi([], {
      'POST /api/users/me/tokens': (body) => {
        api.state.tokens = [ci];
        return {
          status: HTTP_STATUS.CREATED,
          body: { token: { ...ci, name: (body as { name: string }).name }, secret: SECRET },
        };
      },
    });
    render(<App initialPath="/api-tokens" />);
    expect(await screen.findByText('No API tokens yet.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create token' }));
    const form = screen.getByRole('form', { name: 'Create token' });
    expect(within(form).getByLabelText('Name')).toHaveFocus();
    fireEvent.submit(form);
    expect(await within(form).findByRole('alert')).toHaveTextContent('Required');
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'CI' } });
    fireEvent.change(within(form).getByLabelText('Access'), { target: { value: 'read' } });
    fireEvent.change(within(form).getByLabelText('Expires in'), { target: { value: 'never' } });
    fireEvent.submit(form);
    const reveal = await screen.findByRole('group', { name: 'API token' });
    // An abbreviation keeps its capitals in the middle of the sentence.
    expect(within(reveal).getByRole('alert')).toHaveTextContent('Copy this API token now');
    expect(within(reveal).getByRole('alert')).toHaveTextContent('not shown again');
    expect(within(reveal).getByLabelText('API token value')).toHaveTextContent(SECRET);
    fireEvent.click(within(reveal).getByRole('button', { name: 'Copy API token' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(SECRET);
    });
    expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
      name: 'CI',
      scope: 'read',
      expiresInDays: null,
    });
    fireEvent.click(within(reveal).getByRole('button', { name: 'Done' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    const list = await screen.findByRole('list', { name: 'Personal API tokens' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByText(SECRET)).not.toBeInTheDocument();
  });

  it('keeps the cap refusal in the form', async () => {
    tokensApi([ci], {
      'POST /api/users/me/tokens': {
        status: HTTP_STATUS.BAD_REQUEST,
        body: { error: API_ERROR.VALIDATION, message: 'You already have 10 live tokens' },
      },
    });
    await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'Create token' }));
    const form = screen.getByRole('form', { name: 'Create token' });
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'One more' } });
    fireEvent.submit(form);
    expect(await within(form).findByRole('alert')).toHaveTextContent('10 live tokens');
  });

  it('shows how to connect an AI client: the server URL, then each client’s recipe to copy', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    tokensApi([ci]);
    await openPage();
    const panel = screen.getByRole('region', { name: 'Connect an AI client' });
    const area = within(panel);
    const url = `${window.location.origin}/api/mcp`;
    expect(area.getByText(url)).toBeInTheDocument();
    expect(panel).toHaveTextContent('never sees a password, a device login, an access code');
    expect(panel).toHaveTextContent('600 calls an hour');
    fireEvent.click(area.getByRole('button', { name: 'Copy server URL' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(url);
    });
    // Claude's connector is the first recipe: its steps, then the header to add.
    const group = area.getByRole('group', { name: 'AI client' });
    expect(within(group).getByRole('button', { name: 'Claude' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(panel).toHaveTextContent('Customize → Connectors');
    expect(area.getByText('Authorization: Bearer YOUR_READ_TOKEN')).toBeInTheDocument();
    fireEvent.click(within(group).getByRole('button', { name: 'Claude Code' }));
    const slug = APP_NAME.toLowerCase().replaceAll(/[^a-z0-9]+/gu, '-');
    expect(
      area.getByText(
        `claude mcp add --transport http ${slug} ${url} --header "Authorization: Bearer YOUR_READ_TOKEN"`,
      ),
    ).toBeInTheDocument();
    expect(panel).toHaveTextContent('.mcp.json');
    fireEvent.click(area.getByRole('button', { name: 'Copy Claude Code command' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining('claude mcp add'));
    });
    fireEvent.click(within(group).getByRole('button', { name: 'Desktop config' }));
    expect(panel).toHaveTextContent('mcp-remote');
    expect(panel).toHaveTextContent('Authorization:${AUTH_HEADER}');
    fireEvent.click(within(group).getByRole('button', { name: 'Other clients' }));
    expect(panel).toHaveTextContent('Streamable HTTP');
    expect(panel).toHaveTextContent('ChatGPT’s connectors sign in with OAuth only');
    expect(panel).not.toHaveTextContent('mcp-remote');
  });

  it('says the AI client panel comes with Pro on a plan without the MCP server, and shows no setup', async () => {
    tokensApi([ci], {
      'GET /api/organization': {
        status: HTTP_STATUS.OK,
        body: {
          organization: organizationFixture({
            tier: 'starter',
            features: ['api_tokens'],
            availableIn: { mcp_server: 'pro' },
          }),
        },
      },
    });
    await openPage();
    const panel = screen.getByRole('region', { name: 'Connect an AI client' });
    await waitFor(() => {
      expect(panel).toHaveTextContent('Connecting an AI client over MCP comes with the Pro plan.');
    });
    expect(within(panel).queryByText(`${window.location.origin}/api/mcp`)).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Copy server URL' })).toBeNull();
  });

  it('brings the AI client panel into view when the API reference links to it', async () => {
    tokensApi([ci]);
    window.location.hash = '#connect-ai-client';
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView');
    scrolled.mockClear();
    try {
      await openPage();
      await waitFor(() => {
        expect(scrolled).toHaveBeenCalledWith({ block: 'start' });
      });
      expect(scrolled.mock.contexts[0]).toHaveAttribute('id', 'connect-ai-client');
    } finally {
      window.location.hash = '';
      scrolled.mockRestore();
    }
  });

  it('revokes a token after a confirm and says so', async () => {
    const api = tokensApi([ci, backup], {
      [`DELETE /api/users/me/tokens/${ci.id}`]: () => {
        api.state.tokens = [{ ...ci, revokedAt: AT }, backup];
        return { status: HTTP_STATUS.NO_CONTENT };
      },
    });
    const list = await openPage();
    fireEvent.click(within(list).getByRole('button', { name: 'Revoke CI' }));
    const dialog = screen.getByRole('dialog', { name: 'Revoke CI?' });
    expect(dialog).toHaveTextContent('pm_01234…');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Revoke' }));
    expect(await screen.findByText('Token revoked')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Revoke CI' })).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Revoke Backup job' })).toBeInTheDocument();
  });
});
