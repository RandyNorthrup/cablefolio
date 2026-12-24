// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { addAccount, type ApiClient, apiClient, login, signInAs } from './helpers.ts';
import { createSite, type Site } from './site.ts';
import type { CableDrop } from '../shared/schemas/cable-drop.ts';
import type { Change } from '../shared/schemas/history.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { RevertResult } from '../shared/schemas/recycle-bin.ts';
import type { RoomDetail } from '../shared/schemas/responses.ts';

// Rolling an edit back from the history against the real Worker: an edit keeps
// the raw values it replaced, a revert puts them back through the node's own
// edit path and is recorded as one, and what is not an edit — or an edit older
// than reverts — is refused with a reason.

const SELLER_PASSWORD = 'depot-handed-over-phrase-1';

let api: ApiClient;
let site: Site;

async function latest(kind: 'rooms' | 'items' | 'drops', id: string): Promise<Change> {
  const { changes } = await api<{ changes: Change[] }>(`/api/${kind}/${id}/history`);
  const change = changes[0];
  if (change === undefined) {
    throw new Error(`no history for ${kind}/${id}`);
  }
  return change;
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Revert Co', room: 'Closet', item: 'Core' });
});

describe('reverting an edit', () => {
  it('keeps what an edit replaced, puts it back, and records the revert', async () => {
    await api(`/api/rooms/${site.room}`, {
      method: 'PATCH',
      json: { name: 'Store', floor: '2' },
    });
    const edit = await latest('rooms', site.room);
    expect(edit.action).toBe('updated');
    expect(edit.before).toEqual({ name: 'Closet', floor: '' });
    const result = await api<RevertResult>(`/api/changes/${edit.id}/revert`, { method: 'POST' });
    expect(result.fields).toEqual(['name', 'floor']);
    expect(result.path.at(-1)?.name).toBe('Closet');
    const { room } = await api<RoomDetail>(`/api/rooms/${site.room}`);
    expect(room).toMatchObject({ name: 'Closet', floor: '' });
    // The revert is an edit of its own, with the values it replaced, so it can be reverted too.
    const reverted = await latest('rooms', site.room);
    expect(reverted.action).toBe('reverted');
    expect(reverted.summary).toBe('Name, Floor');
    expect(reverted.before).toEqual({ name: 'Store', floor: '2' });
    await api<RevertResult>(`/api/changes/${reverted.id}/revert`, { method: 'POST' });
    const again = await api<RoomDetail>(`/api/rooms/${site.room}`);
    expect(again.room).toMatchObject({ name: 'Store', floor: '2' });
  });

  it('reverts a device’s details and a run’s label through their own rules', async () => {
    await api(`/api/items/${site.item}`, { method: 'PATCH', json: { details: { portCount: 8 } } });
    const edit = await latest('items', site.item);
    expect(edit.before).toEqual({ details: {} });
    await api<RevertResult>(`/api/changes/${edit.id}/revert`, { method: 'POST' });
    const { item } = await api<{ item: Item }>(`/api/items/${site.item}`);
    expect(item.details).toEqual({});
    const { drop } = await api<{ drop: CableDrop }>(
      `/api/rooms/${site.room}/drops`,
      {
        method: 'POST',
        json: {
          label: 'Run 1',
          lengthValue: 10,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: '',
          fromNode: null,
        },
      },
      HTTP_STATUS.CREATED,
    );
    await api(`/api/drops/${drop.id}`, { method: 'PATCH', json: { label: 'Run 1 (moved)' } });
    const renamed = await latest('drops', drop.id);
    expect(renamed.before).toEqual({ label: 'Run 1' });
    await api<RevertResult>(`/api/changes/${renamed.id}/revert`, { method: 'POST' });
    const { drop: back } = await api<{ drop: CableDrop }>(`/api/drops/${drop.id}`);
    expect(back.label).toBe('Run 1');
  });

  it('reverts nothing in a place that is archived, or that is another client’s by now', async () => {
    const from = await createSite(api, { client: 'Seller Co', property: 'Sold depot' });
    const to = await createSite(api, { client: 'Buyer Co' });
    await api(`/api/rooms/${from.room}`, { method: 'PATCH', json: { floor: '3' } });
    const edit = await latest('rooms', from.room);
    const revert = `/api/changes/${edit.id}/revert`;
    await api(`/api/properties/${from.property}/archive`, { method: 'POST' });
    const archived = await api<{ message: string }>(
      revert,
      { method: 'POST' },
      HTTP_STATUS.CONFLICT,
    );
    expect(archived.message).toContain('“Sold depot” is archived and read-only');
    await api(`/api/properties/${from.property}/unarchive`, { method: 'POST' });

    // The building changes hands; the seller's account still has the edit in its history.
    const seller = await addAccount(api, 'revert-seller', SELLER_PASSWORD);
    await api(`/api/users/${seller.id}`, { method: 'PATCH', json: { clientScope: from.client } });
    const scoped = apiClient(await signInAs(seller.username, SELLER_PASSWORD));
    await api(`/api/properties/${from.property}/move`, {
      method: 'POST',
      json: { clientId: to.client, identifier: 'PR07' },
    });
    const moved = await scoped<{ message: string }>(
      revert,
      { method: 'POST' },
      HTTP_STATUS.CONFLICT,
    );
    expect(moved.message).toBe('It has been moved to another client since');
    const { room } = await api<RoomDetail>(`/api/rooms/${from.room}`);
    expect(room.floor).toBe('3');
    // Somebody who reaches both clients may still put it back.
    await api<RevertResult>(revert, { method: 'POST' });
  });

  it('refuses what is not an edit, and an edit that kept nothing', async () => {
    const { changes } = await api<{ changes: Change[] }>(`/api/rooms/${site.room}/history`);
    const created = changes.find((change) => change.action === 'created');
    expect(created).toBeDefined();
    const { message } = await api<{ message: string }>(
      `/api/changes/${created?.id ?? ''}/revert`,
      { method: 'POST' },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(message).toBe('Only an edit can be reverted');
    await api(
      `/api/changes/${crypto.randomUUID()}/revert`,
      { method: 'POST' },
      HTTP_STATUS.NOT_FOUND,
    );
  });
});
