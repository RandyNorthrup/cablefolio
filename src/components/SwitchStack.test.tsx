// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import {
  baseRoutes,
  IDS,
  panel,
  rackPath,
  switchItem,
  treeWithRackItems,
} from '../test-utils/fixtures.ts';
import { emptyNotesRoutes } from '../test-utils/notes.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { ClientTree } from '../../shared/schemas/responses.ts';
import type { SwitchStack } from '../../shared/schemas/switch-stack.ts';

// A switch's stack on its page: made from the switch, shown on every member
// with its position and the master, and edited or removed there.

afterEach(() => {
  vi.unstubAllGlobals();
});

const SECOND_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccc11';
const STACK_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccc12';

const second: Item = { ...switchItem, id: SECOND_ID, name: 'Core switch 2', sortOrder: 3 };

const core: SwitchStack = {
  id: STACK_ID,
  clientId: IDS.client,
  name: 'Core stack',
  members: [
    { itemId: IDS.switchItem, position: 1, master: true },
    { itemId: SECOND_ID, position: 2, master: false },
  ],
  createdAt: switchItem.createdAt,
  updatedAt: switchItem.updatedAt,
};

/** The fixture client with a second switch in the rack, and the stacks given. */
function stackTree(stacks: readonly SwitchStack[]): ClientTree {
  return { ...treeWithRackItems([switchItem, panel, second]), stacks };
}

function routes(
  stacks: readonly SwitchStack[],
  extra: Record<string, FakeHandler> = {},
): Record<string, FakeHandler> {
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    [`GET /api/clients/${IDS.client}/tree`]: { status: HTTP_STATUS.OK, body: stackTree(stacks) },
    [`GET /api/items/${IDS.switchItem}`]: {
      status: HTTP_STATUS.OK,
      body: {
        item: switchItem,
        path: [...rackPath, { type: 'item', id: IDS.switchItem, name: switchItem.name }],
      },
    },
    ...extra,
  };
}

describe('SwitchStack', () => {
  it('makes a stack from the switch with another switch beside it, the master chosen', async () => {
    const api = fakeApi(
      routes([], {
        [`POST /api/clients/${IDS.client}/stacks`]: {
          status: HTTP_STATUS.CREATED,
          body: { stack: core },
        },
      }),
    );
    render(<App initialPath={`/items/${IDS.switchItem}/connections`} />);
    expect(await screen.findByText(/Not in a stack/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Make a stack' }));
    const form = await screen.findByRole('form', { name: 'Make a stack' });
    fireEvent.change(within(form).getByLabelText('Stack name'), {
      target: { value: 'Core stack' },
    });
    // Only switches are offered: the patch panel beside them is not.
    const add = within(form).getByLabelText('Add a switch');
    expect(
      within(add)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Choose a switch', 'Core switch 2']);
    fireEvent.change(add, { target: { value: SECOND_ID } });
    // The new member goes to the bottom; move it to the top and make it master.
    fireEvent.click(within(form).getByRole('button', { name: 'Move Core switch 2 up' }));
    fireEvent.change(within(form).getByLabelText('Master'), { target: { value: SECOND_ID } });
    fireEvent.click(within(form).getByRole('button', { name: 'Make a stack' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
        name: 'Core stack',
        members: [
          { itemId: SECOND_ID, position: 1, master: true },
          { itemId: IDS.switchItem, position: 2, master: false },
        ],
      });
    });
  });

  it('refuses one switch alone before it is sent', async () => {
    const api = fakeApi(routes([]));
    render(<App initialPath={`/items/${IDS.switchItem}/connections`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Make a stack' }));
    const form = await screen.findByRole('form', { name: 'Make a stack' });
    fireEvent.change(within(form).getByLabelText('Stack name'), { target: { value: 'Solo' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Make a stack' }));
    expect(await within(form).findByText(/2 switches or more/u)).toBeInTheDocument();
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);
  });

  it('lists the members in order with the master, and removes the stack after asking', async () => {
    const api = fakeApi(
      routes([core], {
        [`DELETE /api/stacks/${STACK_ID}`]: { status: HTTP_STATUS.NO_CONTENT },
      }),
    );
    render(<App initialPath={`/items/${IDS.switchItem}/connections`} />);
    const members = await screen.findByRole('list', { name: 'Core stack members' });
    const rows = within(members).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      '1Core switch (this switch)Master',
      '2Core switch 2',
    ]);
    expect(within(members).getByRole('link', { name: 'Core switch 2' })).toHaveAttribute(
      'href',
      `/items/${SECOND_ID}`,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove stack' }));
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(false);
    const confirm = await screen.findByRole('dialog', { name: 'Remove Core stack?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove stack' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    });
  });
});
