// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi, type FakeReply } from '../test-utils/fake-api.ts';
import { signedInSession } from '../test-utils/fixtures.ts';

// Regression for a race seen on a slow machine: the first list request was
// still in flight when a create completed, and the stale reply won.

const CLIENT = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Late Co',
  createdAt: '2026-09-02T00:00:00.000Z',
  updatedAt: '2026-09-02T00:00:00.000Z',
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('refreshAll', () => {
  it('shows a client created while the initial list load is still in flight', async () => {
    let resolveFirst: ((reply: FakeReply) => void) | undefined;
    let listCalls = 0;
    fakeApi({
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: signedInSession,
      },
      'GET /api/clients': async () => {
        listCalls += 1;
        if (listCalls === 1) {
          return await new Promise<FakeReply>((resolve) => {
            resolveFirst = resolve;
          });
        }
        return { status: HTTP_STATUS.OK, body: { clients: [CLIENT] } };
      },
      'POST /api/clients': { status: HTTP_STATUS.CREATED, body: { client: CLIENT } },
    });
    render(<App initialPath="/" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add client' }));
    fireEvent.change(screen.getByLabelText('Client name'), { target: { value: CLIENT.name } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add client' }));
    const main = within(screen.getByRole('main'));
    expect(await main.findByRole('link', { name: CLIENT.name })).toBeInTheDocument();
    // The slow initial reply arrives last, without the new client, and must be ignored.
    resolveFirst?.({ status: HTTP_STATUS.OK, body: { clients: [] } });
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(main.getByRole('link', { name: CLIENT.name })).toBeInTheDocument();
    expect(listCalls).toBeGreaterThanOrEqual(2);
  });
});
