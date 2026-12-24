// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { SIDEBAR_CLIENT_PAGE_ROWS } from '../constants.ts';
import { fakeApi, type FakeReply } from '../test-utils/fake-api.ts';
import { manyClients, signedInSession } from '../test-utils/fixtures.ts';

const CLIENT_ID = '11111111-1111-4111-8111-111111111111';
const AT = '2026-09-02T00:00:00.000Z';
const CLIENT = { id: CLIENT_ID, name: 'Acme Dental', createdAt: AT, updatedAt: AT };

function routes(tree: FakeReply): Record<string, FakeReply> {
  return {
    'GET /api/auth/session': {
      status: HTTP_STATUS.OK,
      body: signedInSession,
    },
    [`GET /api/clients/${CLIENT_ID}`]: {
      status: HTTP_STATUS.OK,
      body: {
        client: CLIENT,
        properties: [],
        path: [{ type: 'client', id: CLIENT_ID, name: 'Acme Dental' }],
      },
    },
    [`GET /api/clients/${CLIENT_ID}/tree`]: tree,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The client names the rail lists, in the order it lists them. */
function railNames(rail: HTMLElement): string[] {
  return within(rail)
    .queryAllByRole('listitem')
    .map((row) => within(row).getByRole('link').textContent);
}

/** The rail of the client list page, over an estate `extra` clients past one page. */
async function railPastOnePage(extra: number): Promise<HTMLElement> {
  fakeApi({
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
    'GET /api/clients': {
      status: HTTP_STATUS.OK,
      body: { clients: manyClients(SIDEBAR_CLIENT_PAGE_ROWS + extra) },
    },
  });
  render(<App initialPath="/" />);
  const rail = await screen.findByRole('navigation', { name: 'Clients' });
  await within(rail).findByRole('link', { name: 'Client 00' });
  return rail;
}

describe('SidebarNav', () => {
  it('lists every client on the client list page, each a link to its page', async () => {
    fakeApi({
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
      'GET /api/clients': {
        status: HTTP_STATUS.OK,
        body: {
          clients: [
            CLIENT,
            { ...CLIENT, id: CLIENT_ID.replace('1111-8', '2222-8'), name: 'Bay Clinic' },
          ],
        },
      },
    });
    render(<App initialPath="/" />);
    const rail = await screen.findByRole('navigation', { name: 'Clients' });
    expect(await within(rail).findByRole('link', { name: 'Acme Dental' })).toHaveAttribute(
      'href',
      `/clients/${CLIENT_ID}`,
    );
    expect(within(rail).getByRole('link', { name: 'Bay Clinic' })).toBeInTheDocument();
  });

  it('lists a page of the clients and shows the next page on request', async () => {
    const extra = 3;
    const rail = await railPastOnePage(extra);
    expect(railNames(rail)).toHaveLength(SIDEBAR_CLIENT_PAGE_ROWS);
    expect(railNames(rail)).not.toContain('Client 27');
    fireEvent.click(within(rail).getByRole('button', { name: `Show ${String(extra)} more` }));
    expect(railNames(rail)).toHaveLength(SIDEBAR_CLIENT_PAGE_ROWS + extra);
    expect(railNames(rail)).toContain('Client 27');
    expect(
      within(rail).queryByRole('button', { name: /^Show \d+ more$/u }),
    ).not.toBeInTheDocument();
  });

  it('reaches a client past the first page by its name and by its ID', async () => {
    const rail = await railPastOnePage(3);
    const find = within(rail).getByRole('searchbox', { name: 'Find a client by name or ID' });
    // The name of a client twenty-seven rows past the end of the first page.
    fireEvent.change(find, { target: { value: 'client 27' } });
    expect(railNames(rail)).toEqual(['Client 27']);
    // And its short ID, which its name does not contain.
    fireEvent.change(find, { target: { value: 'C-27' } });
    expect(railNames(rail)).toEqual(['Client 27']);
    fireEvent.change(find, { target: { value: 'no such client' } });
    expect(railNames(rail)).toEqual([]);
    expect(within(rail).getByText('No client matches that.')).toBeInTheDocument();
  });

  it('keeps the client whose page is opening in the rail while that page loads', async () => {
    const clients = manyClients(SIDEBAR_CLIENT_PAGE_ROWS + 3);
    const last = clients.at(-1);
    if (last === undefined) {
      throw new Error('the estate has a last client');
    }
    fakeApi({
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
      'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients } },
      // The client's own page never answers, so the rail stays the client
      // list — where the client being opened must still be, though it sorts
      // onto the last page of it.
      [`GET /api/clients/${last.id}`]: () =>
        new Promise<never>(() => {
          // Never resolved: the read is still in flight for the whole test.
        }),
    });
    render(<App initialPath={`/clients/${last.id}`} />);
    const rail = await screen.findByRole('navigation', { name: 'Clients' });
    await within(rail).findByRole('link', { name: 'Client 00' });
    expect(railNames(rail)).toContain(last.name);
    expect(within(rail).getByRole('link', { name: last.name })).toHaveAttribute(
      'aria-current',
      'page',
    );
    // It rides along with the first page rather than displacing a row of it.
    expect(railNames(rail)).toHaveLength(SIDEBAR_CLIENT_PAGE_ROWS + 1);
  });

  it('says so on the client list page when there are no clients yet', async () => {
    fakeApi({
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
      'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients: [] } },
    });
    render(<App initialPath="/" />);
    const rail = await screen.findByRole('navigation', { name: 'Clients' });
    expect(
      await within(rail).findByText('None yet. Add a client to start a map.'),
    ).toBeInTheDocument();
  });

  it('offers a way back and names the client, and says when it has no properties yet', async () => {
    fakeApi(routes({ status: HTTP_STATUS.OK, body: { client: CLIENT, properties: [] } }));
    render(<App initialPath={`/clients/${CLIENT_ID}`} />);
    const rail = await screen.findByRole('navigation', { name: 'Client tree' });
    expect(within(rail).getByRole('link', { name: 'All clients' })).toHaveAttribute('href', '/');
    expect(await within(rail).findByRole('link', { name: 'Acme Dental' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(rail).getByText('No properties yet.')).toBeInTheDocument();
  });

  it('reports a tree that could not be loaded without alarming the page', async () => {
    fakeApi(
      routes({ status: HTTP_STATUS.INTERNAL_SERVER_ERROR, body: { error: 'internal_error' } }),
    );
    render(<App initialPath={`/clients/${CLIENT_ID}`} />);
    const rail = await screen.findByRole('navigation', { name: 'Client tree' });
    expect(await within(rail).findByText('The tree could not be loaded.')).toBeInTheDocument();
    expect(within(rail).queryByRole('alert')).not.toBeInTheDocument();
  });
});
