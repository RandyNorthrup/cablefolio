// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { addItem, addProperty, addRoom, createSite, itemHistory, type Site } from './site.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { ClientTree } from '../shared/schemas/responses.ts';
import type { SwitchStack } from '../shared/schemas/switch-stack.ts';

// Switch stacks (migration 0100) against the real Worker: the shared rules
// decide what may be stacked, a switch is in one stack, the stack reads back in
// order with the client tree, a save replaces the members whole, every switch
// it touches carries the change in its history, and a deleted switch takes its
// membership with it.

let api: ApiClient;
let site: Site;
let sw1: Item;
let sw2: Item;
let sw3: Item;
let panel: Item;
let annex: Item;

function member(itemId: string, position: number, master = false) {
  return { itemId, position, master };
}

async function make(json: unknown, expected: number = HTTP_STATUS.CREATED) {
  return await api<{ stack: SwitchStack; message?: string }>(
    `/api/clients/${site.client}/stacks`,
    { method: 'POST', json },
    expected,
  );
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Stack Co', room: 'MDF', item: 'Spare item' });
  sw1 = await addItem(api, `/api/racks/${site.rack}`, 'switch', 'SW1');
  sw2 = await addItem(api, `/api/racks/${site.rack}`, 'switch', 'SW2');
  sw3 = await addItem(api, `/api/racks/${site.rack}`, 'switch', 'SW3');
  panel = await addItem(api, `/api/racks/${site.rack}`, 'patch_panel', 'Panel', { portCount: 24 });
  // A second property of the same client, with a switch of its own.
  const property = await addProperty(api, site.client, 'Annex');
  const room = await addRoom(api, property.id, 'Store');
  annex = await addItem(api, `/api/rooms/${room.id}`, 'switch', 'Annex SW');
});

describe('switch stacks', () => {
  it('needs a session', async () => {
    const response = await call(`/api/clients/${site.client}/stacks`);
    expect(response.status).toBe(HTTP_STATUS.UNAUTHORIZED);
  });

  it('makes a stack, reads it in order with the tree, and records it on each switch', async () => {
    const { stack } = await make({
      name: '  Core stack ',
      members: [member(sw2.id, 2), member(sw1.id, 1, true)],
    });
    expect(stack.name).toBe('Core stack');
    expect(stack.members).toEqual([member(sw1.id, 1, true), member(sw2.id, 2)]);
    const tree = await api<ClientTree>(`/api/clients/${site.client}/tree`);
    expect(tree.stacks?.map((entry) => entry.id)).toEqual([stack.id]);
    const { stacks } = await api<{ stacks: SwitchStack[] }>(`/api/clients/${site.client}/stacks`);
    expect(stacks).toEqual([stack]);
    for (const id of [sw1.id, sw2.id]) {
      expect(await itemHistory(api, id)).toContain(
        'updated: Stack made: Core stack: SW1 (master), SW2',
      );
    }
    expect(await itemHistory(api, sw3.id)).not.toContain(
      'updated: Stack made: Core stack: SW1 (master), SW2',
    );
  });

  it('refuses a switch already in a stack with a conflict, and a broken stack with the rule', async () => {
    const clash = await make(
      { name: 'Edge', members: [member(sw3.id, 1, true), member(sw1.id, 2)] },
      HTTP_STATUS.CONFLICT,
    );
    expect(clash.message).toBe('SW1 is already in Core stack');
    const notSwitch = await make(
      { name: 'Edge', members: [member(sw3.id, 1, true), member(panel.id, 2)] },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(notSwitch.message).toBe('Panel is not a switch');
    const apart = await make(
      { name: 'Edge', members: [member(sw3.id, 1, true), member(annex.id, 2)] },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(apart.message).toBe('The switches of a stack are at one property');
    const twoMasters = await make(
      { name: 'Edge', members: [member(sw3.id, 1, true), member(annex.id, 2, true)] },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(twoMasters.message).toBeTruthy();
    // One switch is not a stack.
    await make({ name: 'Edge', members: [member(sw3.id, 1, true)] }, HTTP_STATUS.BAD_REQUEST);
  });

  it('replaces the members whole on a save, and logs it on every switch it touched', async () => {
    const { stacks } = await api<{ stacks: SwitchStack[] }>(`/api/clients/${site.client}/stacks`);
    const core = stacks[0];
    if (core === undefined) {
      throw new Error('the core stack is there');
    }
    const { stack } = await api<{ stack: SwitchStack }>(`/api/stacks/${core.id}`, {
      method: 'PUT',
      json: { name: 'Core', members: [member(sw3.id, 1, true), member(sw1.id, 2)] },
    });
    expect(stack.members).toEqual([member(sw3.id, 1, true), member(sw1.id, 2)]);
    // SW2 left the stack and its history says so; SW3 joined and its history says so.
    for (const id of [sw2.id, sw3.id]) {
      expect(await itemHistory(api, id)).toContain(
        'updated: Stack changed: Core: SW3 (master), SW1',
      );
    }
    // SW2 is free again, so it may start a stack of its own with nothing taken.
    await api(
      `/api/stacks/${crypto.randomUUID()}`,
      { method: 'PUT', json: { name: 'X', members: [member(sw2.id, 1, true), member(sw1.id, 2)] } },
      HTTP_STATUS.NOT_FOUND,
    );
  });

  it('takes a deleted switch out of its stack, and removes a stack on request', async () => {
    const { stacks } = await api<{ stacks: SwitchStack[] }>(`/api/clients/${site.client}/stacks`);
    const core = stacks[0];
    if (core === undefined) {
      throw new Error('the core stack is there');
    }
    await api(`/api/items/${sw1.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const after = await api<{ stacks: SwitchStack[] }>(`/api/clients/${site.client}/stacks`);
    expect(after.stacks[0]?.members).toEqual([member(sw3.id, 1, true)]);
    await api(`/api/stacks/${core.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const gone = await api<{ stacks: SwitchStack[] }>(`/api/clients/${site.client}/stacks`);
    expect(gone.stacks).toEqual([]);
    expect(await itemHistory(api, sw3.id)).toContain('updated: Stack removed: Core: SW3 (master)');
    await api(`/api/stacks/${core.id}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
  });
});
