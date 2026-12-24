// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { type FakeHandler, fakeApi } from '../test-utils/fake-api.ts';
import { baseRoutes, client, clientPath, IDS, property } from '../test-utils/fixtures.ts';
import { emptyNotesRoutes } from '../test-utils/notes.ts';
import type { ServiceRequest } from '../../shared/schemas/service-request.ts';

// The "Service requests" section of a client page, as the team sees it: each
// request with who raised it and about what, the details and the team's answer,
// a sheet to reply in, and a button that closes or reopens the request.

const AT = '2026-09-15T09:00:00.000Z';
const PAGE = `/api/clients/${IDS.client}`;

const open: ServiceRequest = {
  id: 'e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1',
  clientId: IDS.client,
  propertyId: IDS.property,
  propertyName: property.name,
  title: 'Wi-Fi drops in the lobby',
  body: '',
  state: 'open',
  response: '',
  userId: IDS.owner,
  username: 'ana',
  displayName: 'Ana Ruiz',
  closedAt: null,
  createdAt: AT,
  updatedAt: AT,
};

const closed: ServiceRequest = {
  ...open,
  id: 'e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2',
  propertyId: null,
  propertyName: '',
  title: 'Printer offline',
  body: 'Since Monday',
  state: 'closed',
  response: 'Driver reinstalled',
  userId: null,
  username: '',
  displayName: '',
  closedAt: AT,
};

function clientRoutes(
  requests: readonly ServiceRequest[],
  extra: Record<string, FakeHandler> = {},
): Record<string, FakeHandler> {
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    [`GET ${PAGE}`]: {
      status: HTTP_STATUS.OK,
      body: { client, properties: [property], path: clientPath },
    },
    [`GET ${PAGE}/service-requests`]: {
      status: HTTP_STATUS.OK,
      body: { serviceRequests: requests },
    },
    [`GET ${PAGE}/circuits`]: { status: HTTP_STATUS.OK, body: { circuits: [] } },
    [`GET ${PAGE}/articles`]: { status: HTTP_STATUS.OK, body: { articles: [] } },
    [`GET ${PAGE}/records`]: { status: HTTP_STATUS.OK, body: { records: [] } },
    [`GET ${PAGE}/contacts`]: { status: HTTP_STATUS.OK, body: { contacts: [] } },
    ...extra,
  };
}

async function requestList(): Promise<HTMLElement> {
  return await screen.findByRole('list', { name: 'Service requests' });
}

describe('the service requests on a client page', () => {
  it('lists each request with its standing, who raised it, the details, and the answer', async () => {
    fakeApi(clientRoutes([open, closed]));
    render(<App initialPath={`/clients/${IDS.client}/requests`} />);
    const rows = within(await requestList()).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent(`Open · ${property.name} · by Ana Ruiz`);
    expect(rows[0]).not.toHaveTextContent('Reply from the team');
    expect(rows[1]).toHaveTextContent('Closed');
    expect(rows[1]).toHaveTextContent('Since Monday');
    expect(rows[1]).toHaveTextContent('Reply from the teamDriver reinstalled');
    expect(within(rows[0]!).getByRole('button', { name: 'Close request' })).toBeInTheDocument();
    expect(within(rows[1]!).getByRole('button', { name: 'Reopen' })).toBeInTheDocument();
  });

  it('says so when nobody has raised one', async () => {
    fakeApi(clientRoutes([]));
    render(<App initialPath={`/clients/${IDS.client}/requests`} />);
    expect(await screen.findByText(/No service requests yet/u)).toBeInTheDocument();
  });

  it('opens the reply on asking, saves what is written, and gives the focus back', async () => {
    const api = fakeApi(
      clientRoutes([open], {
        [`PATCH /api/service-requests/${open.id}`]: (body: unknown) => ({
          status: HTTP_STATUS.OK,
          body: { serviceRequest: { ...open, ...(body as Partial<ServiceRequest>) } },
        }),
      }),
    );
    render(<App initialPath={`/clients/${IDS.client}/requests`} />);
    const row = within(await requestList()).getAllByRole('listitem')[0]!;
    const reply = within(row).getByRole('button', { name: 'Reply' });
    reply.focus();
    fireEvent.click(reply);
    const sheet = screen.getByRole('dialog', { name: `Reply to “${open.title}”` });
    expect(within(sheet).getByLabelText('Reply')).toHaveFocus();
    fireEvent.change(within(sheet).getByLabelText('Reply'), {
      target: { value: 'Access point on order' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save reply' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(api.calls.find((call) => call.method === 'PATCH')?.body).toEqual({
      response: 'Access point on order',
    });
    expect(reply).toHaveFocus();
  });

  it('closes a request by its state alone, so a reply written meanwhile is kept', async () => {
    const api = fakeApi(
      clientRoutes([open], {
        [`PATCH /api/service-requests/${open.id}`]: {
          status: HTTP_STATUS.OK,
          body: { serviceRequest: { ...open, state: 'closed', closedAt: AT } },
        },
      }),
    );
    render(<App initialPath={`/clients/${IDS.client}/requests`} />);
    fireEvent.click(within(await requestList()).getByRole('button', { name: 'Close request' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toEqual({ state: 'closed' });
    });
  });

  it('reopens a closed request the same way', async () => {
    const api = fakeApi(
      clientRoutes([closed], {
        [`PATCH /api/service-requests/${closed.id}`]: {
          status: HTTP_STATUS.OK,
          body: { serviceRequest: { ...closed, state: 'open', closedAt: null } },
        },
      }),
    );
    render(<App initialPath={`/clients/${IDS.client}/requests`} />);
    fireEvent.click(within(await requestList()).getByRole('button', { name: 'Reopen' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toEqual({ state: 'open' });
    });
  });
});
