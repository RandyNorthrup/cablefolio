// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../shared/constants.ts';
import { seal } from '../worker/crypto/aead.ts';
import { base64UrlDecode } from '../worker/crypto/base64url.ts';
import { vaultRoutes } from '../worker/routes/vault.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { keylessApp } from './keyless.ts';
import { createSite, nodeHistory, type Site } from './site.ts';
import type { AuditList } from '../shared/schemas/audit.ts';
import type { VaultEntry, VaultList, VaultReveal } from '../shared/schemas/vault.ts';

// The client credential vault through the real Worker: sealed in D1, opened
// only by the reveal (managers only), the reveal recorded in the audit log
// without its values, absent from every other response, re-sealed under a new
// key on rotation, and reachable only within a scoped account's own client.

const PASSWORD = 'Vault-P@ssw0rd-must-stay-sealed-7f2b';
const SEED = 'JBSWY3DPEHPK3PXP';
const NOTES = 'Second factor on the ops@ mailbox';

let api: ApiClient;
let site: Site;

const input = {
  label: 'Spectrum business portal',
  category: 'isp' as const,
  username: 'ops@acme.example',
  password: PASSWORD,
  totpSeed: SEED,
  notes: NOTES,
};

async function sealedRow(id: string): Promise<string | null> {
  const row = await env.DB.prepare('SELECT sealed FROM client_credentials WHERE id = ?1')
    .bind(id)
    .first<{ sealed: string }>();
  return row?.sealed ?? null;
}

async function addEntry(client: ApiClient, clientId: string): Promise<VaultEntry> {
  const { entry } = await client<{ entry: VaultEntry }>(
    `/api/clients/${clientId}/vault`,
    { method: 'POST', json: input },
    HTTP_STATUS.CREATED,
  );
  return entry;
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Vault Co', property: 'HQ' });
});

describe('client vault', () => {
  it.each(['read', 'write'] as const)(
    'refuses a manager bearer with %s scope while a session can reveal',
    async (scope) => {
      const target = await createSite(api, { client: `Bearer boundary ${scope}` });
      const entry = await addEntry(api, target.client);
      const issued = await api<{ secret: string }>(
        '/api/users/me/tokens',
        {
          method: 'POST',
          json: { name: `Vault boundary ${scope}`, scope, expiresInDays: 1 },
        },
        HTTP_STATUS.CREATED,
      );
      const response = await call(`/api/vault/${entry.id}/reveal`, { bearer: issued.secret });
      expect(response.status).toBe(HTTP_STATUS.FORBIDDEN);
      expect(await response.json()).toMatchObject({ error: API_ERROR.TOKEN_NOT_ALLOWED });
      const reveal = await api<VaultReveal>(`/api/vault/${entry.id}/reveal`);
      expect(reveal.secret.password).toBe(PASSWORD);
      await api(`/api/vault/${entry.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    },
  );

  it('reports none stored before anything is saved', async () => {
    const list = await api<VaultList>(`/api/clients/${site.client}/vault`);
    expect(list.entries).toEqual([]);
    const session = await api<{ credentials: boolean }>('/api/auth/session');
    expect(session.credentials).toBe(true);
  });

  it('stores an entry sealed, reveals it with a live code, and audits the reveal without values', async () => {
    const entry = await addEntry(api, site.client);
    expect(entry.label).toBe(input.label);
    expect(entry.category).toBe('isp');

    // Sealed at rest: the row carries no plaintext, only the AES-GCM value.
    const sealed = await sealedRow(entry.id);
    expect(sealed).not.toBeNull();
    expect(sealed).toMatch(/^e1\.\d+\.v1\./u);
    expect(sealed).not.toContain(PASSWORD);
    expect(sealed).not.toContain(SEED);
    expect(sealed).not.toContain(NOTES);

    // The list carries metadata only.
    const list = await api<VaultList>(`/api/clients/${site.client}/vault`);
    expect(list.entries).toHaveLength(1);
    expect(list.entries[0]).toMatchObject({ label: input.label, username: input.username });
    expect(JSON.stringify(list)).not.toContain(PASSWORD);
    expect(JSON.stringify(list)).not.toContain(SEED);

    // The reveal is the one reply that carries the plaintext, and a live code.
    const revealed = await api<VaultReveal>(`/api/vault/${entry.id}/reveal`);
    expect(revealed.secret).toEqual({ password: PASSWORD, totpSeed: SEED, notes: NOTES });
    expect(revealed.totp).not.toBeNull();
    expect(revealed.totp?.periodSeconds).toBe(30);
    expect(revealed.totp?.codes.length).toBeGreaterThanOrEqual(2);
    expect(revealed.totp?.codes[0]?.code).toMatch(/^\d{6}$/u);

    // The reveal is in the audit log, named but without a value.
    const audit = await api<AuditList>('/api/audit');
    const row = audit.events.find((event) => event.action === 'vault_revealed');
    expect(row?.detail).toContain(input.label);
    expect(JSON.stringify(audit)).not.toContain(PASSWORD);
    expect(JSON.stringify(audit)).not.toContain(SEED);
  });

  it('keeps the value out of the client read, search, the report, and the history', async () => {
    const detail = await call(`/api/clients/${site.client}`, { cookie: await login() });
    expect(await detail.text()).not.toContain(PASSWORD);
    const search = await api<{ results: unknown[] }>(
      `/api/search?q=${encodeURIComponent(PASSWORD.slice(0, 10))}`,
    );
    expect(search.results).toEqual([]);
    const report = await call(`/api/clients/${site.client}/report`, { cookie: await login() });
    expect(report.status).toBe(HTTP_STATUS.OK);
    const html = await report.text();
    expect(html).not.toContain(PASSWORD);
    expect(html).not.toContain(SEED);
    expect(html).not.toContain(NOTES);
    const history = await nodeHistory(api, 'clients', site.client);
    expect(history.some((line) => line.startsWith('vault_set: Vault entry added:'))).toBe(true);
    expect(JSON.stringify(history)).not.toContain(PASSWORD);
  });

  it('names the changed fields on an edit, never their values', async () => {
    const entry = await addEntry(api, site.client);
    await api(`/api/vault/${entry.id}`, {
      method: 'PUT',
      json: { ...input, label: 'Spectrum portal', password: 'a-different-secret-9911' },
    });
    const history = await nodeHistory(api, 'clients', site.client);
    expect(history[0]).toContain('vault_set: Vault entry changed:');
    expect(history[0]).toContain('Label');
    expect(history[0]).toContain('Password');
    expect(JSON.stringify(history)).not.toContain('a-different-secret');
  });

  it('reveals no code for an entry without a seed', async () => {
    const { entry } = await api<{ entry: VaultEntry }>(
      `/api/clients/${site.client}/vault`,
      {
        method: 'POST',
        json: { ...input, label: 'DNS console', category: 'dns', totpSeed: '' },
      },
      HTTP_STATUS.CREATED,
    );
    const revealed = await api<VaultReveal>(`/api/vault/${entry.id}/reveal`);
    expect(revealed.totp).toBeNull();
    expect(revealed.secret.totpSeed).toBe('');
  });

  it('refuses a seed that is not base32', async () => {
    const bad = await api<{ issues: { path: string }[] }>(
      `/api/clients/${site.client}/vault`,
      { method: 'POST', json: { ...input, totpSeed: 'not base32!!!' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(bad.issues.map((issue) => issue.path)).toContain('totpSeed');
  });

  it('removes an entry, and takes it with its client', async () => {
    const entry = await addEntry(api, site.client);
    await api(`/api/vault/${entry.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await sealedRow(entry.id)).toBeNull();
    const history = await nodeHistory(api, 'clients', site.client);
    expect(history[0]).toContain('vault_removed: Vault entry removed:');

    const other = await createSite(api, { client: 'Doomed Co' });
    const doomed = await addEntry(api, other.client);
    await api(`/api/clients/${other.client}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await sealedRow(doomed.id)).toBeNull();
  });

  it('opens a value sealed under the previous key and re-seals it on rotation', async () => {
    const entry = await addEntry(api, site.client);
    const previous = base64UrlDecode(env.CREDENTIAL_KEY_PREVIOUS);
    const old = await seal(
      previous,
      JSON.stringify({ password: PASSWORD, totpSeed: '', notes: '' }),
      entry.id,
    );
    await env.DB.prepare('UPDATE client_credentials SET sealed = ?2 WHERE id = ?1')
      .bind(entry.id, old)
      .run();
    const revealed = await api<VaultReveal>(`/api/vault/${entry.id}/reveal`);
    expect(revealed.secret.password).toBe(PASSWORD);

    const rotated = await api<{ resealed: number }>('/api/credentials/rotate', { method: 'POST' });
    expect(rotated.resealed).toBeGreaterThanOrEqual(1);
    expect(await sealedRow(entry.id)).not.toBe(old);

    // A value no key opens is reported, not half-returned.
    await env.DB.prepare('UPDATE client_credentials SET sealed = ?2 WHERE id = ?1')
      .bind(entry.id, await seal(crypto.getRandomValues(new Uint8Array(32)), '{}', entry.id))
      .run();
    const broken = await api<{ error: string }>(
      `/api/vault/${entry.id}/reveal`,
      {},
      HTTP_STATUS.SERVICE_UNAVAILABLE,
    );
    expect(broken.error).toBe('credentials_unavailable');
  });
});

describe('the vault is off without a CREDENTIAL_KEY', () => {
  it('answers 503 credentials_unavailable on the sealing routes', async () => {
    const app = keylessApp((a) => a.route('/', vaultRoutes));
    const entry = await addEntry(api, site.client);
    for (const [path, init] of [
      [`/vault/${entry.id}/reveal`, {}],
      [`/clients/${site.client}/vault`, { method: 'POST', body: JSON.stringify(input) }],
      [`/vault/${entry.id}`, { method: 'PUT', body: JSON.stringify(input) }],
    ] as const) {
      const response = await app.request(path, init, env);
      expect(response.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
      expect(await response.json()).toMatchObject({ error: API_ERROR.CREDENTIALS_UNAVAILABLE });
    }
  });
});

describe('vault reveal is manager-only', () => {
  it('answers 403 to a plain user, who may still add and edit', async () => {
    const entry = await addEntry(api, site.client);
    await addAccount(api, 'vaultuser', 'a-long-enough-phrase', 'user');
    const tech = apiClient(await signInAs('vaultuser', 'a-long-enough-phrase'));
    await tech(`/api/vault/${entry.id}/reveal`, {}, HTTP_STATUS.FORBIDDEN);
    // A user can still write: adding does not reveal anything.
    const added = await addEntry(tech, site.client);
    expect(added.label).toBe(input.label);
    await tech(`/api/vault/${added.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });
});

describe('per-client scope', () => {
  it('lets a scoped account reach only its own client', async () => {
    const own = await createSite(api, { client: 'Scoped Co' });
    const foreign = await createSite(api, { client: 'Other Co' });
    const ownEntry = await addEntry(api, own.client);
    const foreignEntry = await addEntry(api, foreign.client);

    const admin = await addAccount(api, 'scopedadmin', 'a-long-enough-phrase', 'admin');
    await env.DB.prepare('UPDATE memberships SET client_scope = ?2 WHERE user_id = ?1')
      .bind(admin.id, own.client)
      .run();
    const scoped = apiClient(await signInAs('scopedadmin', 'a-long-enough-phrase'));

    // Its own client, property, and vault are reachable.
    await scoped(`/api/clients/${own.client}`);
    await scoped(`/api/properties/${own.property}`);
    await scoped<VaultList>(`/api/clients/${own.client}/vault`);
    const revealed = await scoped<VaultReveal>(`/api/vault/${ownEntry.id}/reveal`);
    expect(revealed.secret.password).toBe(PASSWORD);

    // Everything under another client is a 404, even for an admin.
    await scoped(`/api/clients/${foreign.client}`, {}, HTTP_STATUS.NOT_FOUND);
    await scoped(`/api/properties/${foreign.property}`, {}, HTTP_STATUS.NOT_FOUND);
    await scoped(`/api/clients/${foreign.client}/vault`, {}, HTTP_STATUS.NOT_FOUND);
    await scoped(`/api/vault/${foreignEntry.id}/reveal`, {}, HTTP_STATUS.NOT_FOUND);
  });
});
