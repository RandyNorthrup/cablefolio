// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../shared/constants.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { createSite, itemHistory, nodeHistory, type Site } from './site.ts';
import type { Change } from '../shared/schemas/history.ts';

// NFC tags against the real Worker: writing a node's URL to a tag happens on
// the phone, and the Worker records which tag it was — by its serial number —
// as a history row on the node, and nothing else. The route is behind the
// session, the CSRF check, and the client scope like every write.

const USER_PASSWORD = 'nfc tags phrase 1';

let api: ApiClient;
let site: Site;

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Tag Co', item: 'Core switch' });
});

describe('POST /api/:kind/:id/nfc-tags', () => {
  it('records a written and a locked tag by its serial in the node’s history, and the node is unchanged', async () => {
    const { item: before } = await api<{ item: { updatedAt: string } }>(`/api/items/${site.item}`);
    const written = await api<{ tag: unknown }>(
      `/api/items/${site.item}/nfc-tags`,
      { method: 'POST', json: { serialNumber: '04:A2:5C:1A:9B:61:80', event: 'written' } },
      HTTP_STATUS.CREATED,
    );
    expect(written.tag).toEqual({
      nodeType: 'item',
      nodeId: site.item,
      serialNumber: '04:A2:5C:1A:9B:61:80',
      event: 'written',
    });
    await api(
      `/api/items/${site.item}/nfc-tags`,
      { method: 'POST', json: { serialNumber: '04:a2:5c:1a:9b:61:80', event: 'locked' } },
      HTTP_STATUS.CREATED,
    );
    const lines = await itemHistory(api, site.item);
    expect(lines.slice(0, 2)).toEqual([
      'nfc_tag_locked: NFC tag 04:a2:5c:1a:9b:61:80 locked: it can no longer be rewritten',
      'nfc_tag_written: NFC tag 04:a2:5c:1a:9b:61:80 written to open this record',
    ]);
    // The rows sit under every ancestor too, so a tag can be traced from the rack.
    expect(await nodeHistory(api, 'racks', site.rack)).toContain(
      'nfc_tag_written: NFC tag 04:a2:5c:1a:9b:61:80 written to open this record',
    );
    // Writing a tag is not an edit: the device's version is where it was.
    const { item: after } = await api<{ item: { updatedAt: string } }>(`/api/items/${site.item}`);
    expect(after.updatedAt).toBe(before.updatedAt);
    // A phone that gives no serial is said so rather than left blank.
    await api(
      `/api/rooms/${site.room}/nfc-tags`,
      { method: 'POST', json: { serialNumber: '', event: 'written' } },
      HTTP_STATUS.CREATED,
    );
    const { changes } = await api<{ changes: Change[] }>(`/api/rooms/${site.room}/history`);
    expect(changes[0]).toMatchObject({
      action: 'nfc_tag_written',
      nodeType: 'room',
      summary: 'An NFC tag with no serial number written to open this record',
    });
  });

  it('refuses a serial that is not hex pairs, an unknown event, a client, and a node that is not there', async () => {
    const bad = await api<{ error: string }>(
      `/api/items/${site.item}/nfc-tags`,
      { method: 'POST', json: { serialNumber: '04-A2-ZZ', event: 'written' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(bad.error).toBe(API_ERROR.VALIDATION);
    await api(
      `/api/items/${site.item}/nfc-tags`,
      { method: 'POST', json: { serialNumber: '04:a2', event: 'erased' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    // A client has no label, so it has no tag either.
    await api(
      `/api/clients/${site.client}/nfc-tags`,
      { method: 'POST', json: { serialNumber: '04:a2', event: 'written' } },
      HTTP_STATUS.NOT_FOUND,
    );
    await api(
      '/api/items/00000000-0000-4000-8000-000000000000/nfc-tags',
      { method: 'POST', json: { serialNumber: '04:a2', event: 'written' } },
      HTTP_STATUS.NOT_FOUND,
    );
  });

  it('needs a session and the same-origin check, and stays inside a limited account’s client', async () => {
    const anonymous = await call(`/api/items/${site.item}/nfc-tags`, {
      method: 'POST',
      json: { serialNumber: '04:a2', event: 'written' },
    });
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const crossSite = await call(`/api/items/${site.item}/nfc-tags`, {
      method: 'POST',
      cookie: await login(),
      headers: { Origin: 'https://elsewhere.example' },
      json: { serialNumber: '04:a2', event: 'written' },
    });
    expect(crossSite.status).toBe(HTTP_STATUS.FORBIDDEN);

    const other = await createSite(api, { client: 'Other Tag Co', item: 'Their switch' });
    const user = await addAccount(api, 'nfc-scoped', USER_PASSWORD);
    await api(`/api/users/${user.id}`, { method: 'PATCH', json: { clientScope: other.client } });
    const scoped = apiClient(await signInAs(user.username, USER_PASSWORD));
    await scoped(
      `/api/items/${site.item}/nfc-tags`,
      { method: 'POST', json: { serialNumber: '04:a2', event: 'written' } },
      HTTP_STATUS.NOT_FOUND,
    );
    await scoped(
      `/api/items/${other.item}/nfc-tags`,
      { method: 'POST', json: { serialNumber: '04:a2', event: 'written' } },
      HTTP_STATUS.CREATED,
    );
    expect(await itemHistory(api, site.item)).not.toContain(
      'nfc_tag_written: NFC tag 04:a2 written to open this record',
    );
  });
});
