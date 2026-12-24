// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { seal } from '../worker/crypto/aead.ts';
import { base64UrlDecode } from '../worker/crypto/base64url.ts';
import { type ApiClient, apiClient, call, login, sessionTokenFrom } from './helpers.ts';
import { addItem, createSite, itemHistory, type Site } from './site.ts';
import type { AuditEvent } from '../shared/schemas/audit.ts';
import type { Credentials } from '../shared/schemas/credentials.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { User } from '../shared/schemas/user.ts';

// Device credentials through the real Worker: sealed in D1, opened only by
// the reveal, recorded in the history without their values, absent from
// every other response, and re-sealed under a new key on rotation.

const SECRET = 'S3cr3t-P@ssw0rd-9f2b';
const SSH_SECRET = 'ssh-only-passphrase-7c1d';

let api: ApiClient;
let site: Site;
let router: Item;
let switchItem: Item;

const stored: Credentials = {
  username: 'admin',
  password: SECRET,
  sshUsername: 'root',
  sshPort: '2222',
  sshPassword: SSH_SECRET,
  sshKey: '-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----',
  notes: 'Console PIN 4321',
};

async function sealedRow(itemId: string): Promise<string | null> {
  const row = await env.DB.prepare('SELECT sealed FROM item_credentials WHERE item_id = ?1')
    .bind(itemId)
    .first<{ sealed: string }>();
  return row?.sealed ?? null;
}

async function historyOf(itemId: string): Promise<string[]> {
  return await itemHistory(api, itemId);
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Secrets Co', property: 'HQ', room: 'MDF' });
  router = await addItem(api, `/api/rooms/${site.room}`, 'router', 'Edge', {});
  switchItem = await addItem(api, `/api/racks/${site.rack}`, 'switch', 'Core', { portCount: 8 });
});

describe('device credentials', () => {
  it('reports none stored, and the feature on, before anything is saved', async () => {
    const detail = await api<{ credentials: { stored: boolean; updatedAt: string | null } }>(
      `/api/items/${router.id}`,
    );
    expect(detail.credentials).toEqual({ stored: false, updatedAt: null });
    const session = await api<{ credentials: boolean }>('/api/auth/session');
    expect(session.credentials).toBe(true);
    await api(`/api/items/${router.id}/credentials`, {}, HTTP_STATUS.NOT_FOUND);
  });

  it('stores them sealed, reveals them on request, and records both without values', async () => {
    const saved = await api<{ stored: boolean; updatedAt: string | null }>(
      `/api/items/${router.id}/credentials`,
      { method: 'PUT', json: stored },
    );
    expect(saved.stored).toBe(true);
    expect(saved.updatedAt).not.toBeNull();

    const sealed = await sealedRow(router.id);
    expect(sealed).not.toBeNull();
    expect(sealed).not.toContain(SECRET);
    expect(sealed).not.toContain('admin');

    const detail = await api<{ credentials: { stored: boolean } }>(`/api/items/${router.id}`);
    expect(detail.credentials.stored).toBe(true);
    expect(JSON.stringify(detail)).not.toContain(SECRET);

    const { credentials } = await api<{ credentials: Credentials }>(
      `/api/items/${router.id}/credentials`,
    );
    expect(credentials).toEqual(stored);

    const history = await historyOf(router.id);
    expect(history).toContain('credentials_set: Credentials added');
    expect(history).toContain('credentials_revealed: Credentials revealed');
    expect(JSON.stringify(history)).not.toContain(SECRET);

    // The reveal is in the security audit log too, beside every other reveal;
    // saving them is not a reveal and writes no audit row.
    const { events } = await api<{ events: AuditEvent[] }>(
      '/api/audit?action=credentials_revealed',
    );
    expect(events.map((event) => [event.label, event.detail])).toEqual([
      ['revealed a device’s credentials', 'Edge'],
    ]);
    expect(JSON.stringify(events)).not.toContain(SECRET);
  });

  it('names the changed fields on an edit, never their values', async () => {
    await api(`/api/items/${router.id}/credentials`, {
      method: 'PUT',
      json: { ...stored, password: 'new-one-1234', sshPort: '' },
    });
    const history = await historyOf(router.id);
    expect(history[0]).toBe('credentials_set: Credentials changed: Password, SSH port');
    expect(JSON.stringify(history)).not.toContain('new-one');
    // Saving the same values again records nothing.
    const earlier = await historyOf(router.id);
    const before = earlier.length;
    await api(`/api/items/${router.id}/credentials`, {
      method: 'PUT',
      json: { ...stored, password: 'new-one-1234', sshPort: '' },
    });
    expect(await historyOf(router.id)).toHaveLength(before);
  });

  it('keeps the values out of the tree, search, and the report', async () => {
    const tree = await call(`/api/clients/${site.client}/tree`, { cookie: await login() });
    expect(await tree.text()).not.toContain(SECRET);
    const search = await api<{ results: unknown[] }>(
      `/api/search?q=${encodeURIComponent(SECRET.slice(0, 8))}`,
    );
    expect(search.results).toEqual([]);
    const report = await call(`/api/clients/${site.client}/report`, { cookie: await login() });
    expect(report.status).toBe(HTTP_STATUS.OK);
    const html = await report.text();
    expect(html).not.toContain(SECRET);
    expect(html).not.toContain(SSH_SECRET);
    expect(html).not.toContain('Console PIN');
  });

  it('refuses a bad port or an oversized secret', async () => {
    const badPort = await api<{ issues: { path: string }[] }>(
      `/api/items/${router.id}/credentials`,
      { method: 'PUT', json: { ...stored, sshPort: '70000' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(badPort.issues.map((issue) => issue.path)).toEqual(['sshPort']);
    await api(
      `/api/items/${router.id}/credentials`,
      { method: 'PUT', json: { ...stored, password: 'x'.repeat(1001) } },
      HTTP_STATUS.BAD_REQUEST,
    );
  });

  it('removes them, by DELETE or by saving everything blank', async () => {
    await api(`/api/items/${router.id}/credentials`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await sealedRow(router.id)).toBeNull();
    const afterRemoval = await historyOf(router.id);
    expect(afterRemoval[0]).toBe('credentials_removed: Credentials removed');
    await api(`/api/items/${router.id}/credentials`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);

    await api(`/api/items/${switchItem.id}/credentials`, {
      method: 'PUT',
      json: { ...stored, sshKey: '' },
    });
    const blank = await api<{ stored: boolean }>(`/api/items/${switchItem.id}/credentials`, {
      method: 'PUT',
      json: {
        username: '',
        password: '',
        sshUsername: '',
        sshPort: '',
        sshPassword: '',
        sshKey: '',
        notes: '',
      },
    });
    expect(blank.stored).toBe(false);
    expect(await sealedRow(switchItem.id)).toBeNull();
  });

  it('goes with its item', async () => {
    const camera = await addItem(api, `/api/rooms/${site.room}`, 'camera', 'Cam', {});
    await api(`/api/items/${camera.id}/credentials`, { method: 'PUT', json: stored });
    await api(`/api/items/${camera.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await sealedRow(camera.id)).toBeNull();
  });

  it('opens a value sealed under the previous key and re-seals it on rotation', async () => {
    const previous = base64UrlDecode(env.CREDENTIAL_KEY_PREVIOUS);
    const old = await seal(previous, JSON.stringify(stored), switchItem.id);
    await env.DB.prepare(
      "INSERT INTO item_credentials (item_id, sealed, updated_at, updated_by) VALUES (?1, ?2, '2026-09-04T00:00:00.000Z', '')",
    )
      .bind(switchItem.id, old)
      .run();
    const { credentials } = await api<{ credentials: Credentials }>(
      `/api/items/${switchItem.id}/credentials`,
    );
    expect(credentials).toEqual(stored);

    const rotated = await api<{ resealed: number }>('/api/credentials/rotate', { method: 'POST' });
    expect(rotated.resealed).toBeGreaterThanOrEqual(1);
    const resealed = await sealedRow(switchItem.id);
    expect(resealed).not.toBe(old);
    // A value nobody's key opens is reported, not half-returned.
    await env.DB.prepare('UPDATE item_credentials SET sealed = ?2 WHERE item_id = ?1')
      .bind(
        switchItem.id,
        await seal(crypto.getRandomValues(new Uint8Array(32)), '{}', switchItem.id),
      )
      .run();
    const broken = await api<{ error: string }>(
      `/api/items/${switchItem.id}/credentials`,
      {},
      HTTP_STATUS.SERVICE_UNAVAILABLE,
    );
    expect(broken.error).toBe('credentials_unavailable');
  });

  it('lets only a manager rotate the key', async () => {
    const { user } = await api<{ user: User }>(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 'tech',
          email: 'tech@example.com',
          role: 'user',
          password: 'a-long-enough-phrase',
          mustChangePassword: false,
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(user.role).toBe('user');
    const response = await call('/api/auth/login', {
      method: 'POST',
      json: { username: 'tech', password: 'a-long-enough-phrase' },
    });
    const tech = apiClient(sessionTokenFrom(response));
    await tech('/api/credentials/rotate', { method: 'POST' }, HTTP_STATUS.FORBIDDEN);
    // A technician can still write credentials, but revealing them is a
    // manager's right now; the reveal route answers 403.
    await tech(`/api/items/${router.id}/credentials`, { method: 'PUT', json: stored });
    await tech(`/api/items/${router.id}/credentials`, {}, HTTP_STATUS.FORBIDDEN);
    // A manager still reveals them.
    const { credentials } = await api<{ credentials: Credentials }>(
      `/api/items/${router.id}/credentials`,
    );
    expect(credentials.username).toBe('admin');
  });
});
