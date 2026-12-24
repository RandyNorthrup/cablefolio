// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ACCESS_CODE_MAX_LENGTH,
  API_ERROR,
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
} from '../shared/constants.ts';
import {
  orgEnvelopeContext,
  orgKeyContext,
  parseEnvelope,
  seal,
  unseal,
} from '../worker/crypto/aead.ts';
import { base64UrlDecode } from '../worker/crypto/base64url.ts';
import { accessRoutes } from '../worker/routes/access.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { keylessApp } from './keyless.ts';
import { createSite, nodeHistory, type Site } from './site.ts';
import type { AuditEvent } from '../shared/schemas/audit.ts';
import type { PropertyAccess } from '../shared/schemas/property-access.ts';
import type { PropertyDetail } from '../shared/schemas/responses.ts';

// A property's access codes through the real Worker: sealed in D1 like
// device credentials, opened only by the reveal, recorded in the history
// without their values, absent from every other response, off without a
// key, and re-sealed under a new key on rotation.

const GATE = 'gate-7731-secret';
const ALARM = 'alarm-2244-secret';
const NOTE = 'Keypad is behind the ivy';

let api: ApiClient;
let site: Site;

const stored: PropertyAccess = {
  alarmCode: ALARM,
  gateCode: GATE,
  lockboxCode: '',
  notes: NOTE,
};

async function sealedRow(propertyId: string): Promise<string | null> {
  const row = await env.DB.prepare('SELECT sealed FROM property_access WHERE property_id = ?1')
    .bind(propertyId)
    .first<{ sealed: string }>();
  return row?.sealed ?? null;
}

async function historyOf(propertyId: string): Promise<string[]> {
  return await nodeHistory(api, 'properties', propertyId);
}

/** The newest change under the property, as "action: summary". */
async function newestChange(propertyId: string): Promise<string | undefined> {
  const [newest] = await historyOf(propertyId);
  return newest;
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Gated Co', property: 'Compound', room: 'Gatehouse' });
});

describe('property access codes', () => {
  it('reports none stored before anything is saved, and 404s on a reveal or removal', async () => {
    const detail = await api<PropertyDetail>(`/api/properties/${site.property}`);
    expect(detail.access).toEqual({ stored: false, updatedAt: null });
    await api(`/api/properties/${site.property}/access`, {}, HTTP_STATUS.NOT_FOUND);
    await api(
      `/api/properties/${site.property}/access`,
      { method: 'DELETE' },
      HTTP_STATUS.NOT_FOUND,
    );
    // A property that does not exist is a 404 too, whatever the verb.
    await api(`/api/properties/${site.room}/access`, {}, HTTP_STATUS.NOT_FOUND);
    await api(
      `/api/properties/${site.room}/access`,
      { method: 'PUT', json: stored },
      HTTP_STATUS.NOT_FOUND,
    );
  });

  it('answers 503 credentials_unavailable without a CREDENTIAL_KEY', async () => {
    const app = keylessApp((a) => a.route('/', accessRoutes));
    for (const init of [
      {},
      { method: 'PUT', body: JSON.stringify(stored) },
      { method: 'DELETE' },
    ]) {
      const response = await app.request(`/properties/${site.property}/access`, init, env);
      expect(response.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
      expect(await response.json()).toMatchObject({ error: API_ERROR.CREDENTIALS_UNAVAILABLE });
    }
  });

  it('stores them sealed, reveals them on request, and records both without values', async () => {
    const saved = await api<{ stored: boolean; updatedAt: string | null }>(
      `/api/properties/${site.property}/access`,
      { method: 'PUT', json: stored },
    );
    expect(saved.stored).toBe(true);
    expect(saved.updatedAt).not.toBeNull();

    const sealed = await sealedRow(site.property);
    expect(sealed).not.toBeNull();
    expect(sealed).not.toContain(GATE);
    expect(sealed).not.toContain('ivy');

    const detail = await api<PropertyDetail>(`/api/properties/${site.property}`);
    expect(detail.access.stored).toBe(true);
    expect(detail.access.updatedAt).toBe(saved.updatedAt);
    expect(JSON.stringify(detail)).not.toContain(GATE);

    const { access } = await api<{ access: PropertyAccess }>(
      `/api/properties/${site.property}/access`,
    );
    expect(access).toEqual(stored);

    const history = await historyOf(site.property);
    expect(history).toContain('access_set: Access codes added');
    expect(history).toContain('access_revealed: Access codes revealed');
    expect(JSON.stringify(history)).not.toContain(GATE);
    expect(JSON.stringify(history)).not.toContain(ALARM);

    // The reveal is in the security audit log too; saving them is not a reveal.
    const { events } = await api<{ events: AuditEvent[] }>('/api/audit?action=access_revealed');
    expect(events.map((event) => [event.label, event.detail])).toEqual([
      ['revealed a property’s access codes', 'Compound'],
    ]);
    expect(JSON.stringify(events)).not.toContain(GATE);
  });

  it('names the changed fields on an edit, never their values, and nothing for a no-op', async () => {
    await api(`/api/properties/${site.property}/access`, {
      method: 'PUT',
      json: { ...stored, gateCode: 'gate-0000-new', lockboxCode: 'lockbox-key-88' },
    });
    const history = await historyOf(site.property);
    expect(history[0]).toBe('access_set: Access codes changed: Gate code, Lockbox code');
    expect(JSON.stringify(history)).not.toContain('gate-0000');
    expect(JSON.stringify(history)).not.toContain('lockbox-key-88');
    const before = history.length;
    await api(`/api/properties/${site.property}/access`, {
      method: 'PUT',
      json: { ...stored, gateCode: 'gate-0000-new', lockboxCode: 'lockbox-key-88' },
    });
    expect(await historyOf(site.property)).toHaveLength(before);
  });

  it('keeps the codes out of the property, the client, the tree, search, the export, and the report', async () => {
    const cookie = await login();
    const secrets = [GATE, ALARM, 'gate-0000-new', 'lockbox-key-88', 'ivy'];
    const pages = [
      `/api/properties/${site.property}`,
      `/api/clients/${site.client}`,
      `/api/clients/${site.client}/tree`,
      `/api/properties/${site.property}/history`,
      `/api/export`,
      `/api/clients/${site.client}/report`,
      `/api/properties/${site.property}/report`,
    ];
    const leaks: string[] = [];
    for (const page of pages) {
      const response = await call(page, { cookie });
      const text = await response.text();
      leaks.push(
        ...secrets
          .filter((secret) => text.includes(secret))
          .map((secret) => `${page} carries ${secret}`),
      );
      if (response.status !== HTTP_STATUS.OK) {
        leaks.push(`${page} answered ${String(response.status)}`);
      }
    }
    expect(leaks).toEqual([]);
    for (const secret of [GATE.slice(0, 8), 'ivy']) {
      const search = await api<{ results: unknown[] }>(
        `/api/search?q=${encodeURIComponent(secret)}`,
      );
      expect(search.results).toEqual([]);
    }
  });

  it('refuses an oversized code or note', async () => {
    const refused = await api<{ issues: { path: string }[] }>(
      `/api/properties/${site.property}/access`,
      { method: 'PUT', json: { ...stored, gateCode: 'x'.repeat(ACCESS_CODE_MAX_LENGTH + 1) } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(refused.issues.map((issue) => issue.path)).toEqual(['gateCode']);
  });

  it('removes them, by DELETE or by saving everything blank', async () => {
    await api(
      `/api/properties/${site.property}/access`,
      { method: 'DELETE' },
      HTTP_STATUS.NO_CONTENT,
    );
    expect(await sealedRow(site.property)).toBeNull();
    expect(await newestChange(site.property)).toBe('access_removed: Access codes removed');

    await api(`/api/properties/${site.property}/access`, { method: 'PUT', json: stored });
    const blank = await api<{ stored: boolean }>(`/api/properties/${site.property}/access`, {
      method: 'PUT',
      json: { alarmCode: '', gateCode: '', lockboxCode: '', notes: '' },
    });
    expect(blank.stored).toBe(false);
    expect(await sealedRow(site.property)).toBeNull();
    expect(await newestChange(site.property)).toBe('access_removed: Access codes removed');
  });

  it('opens a value sealed under the previous key and re-seals it on rotation', async () => {
    const previous = base64UrlDecode(env.CREDENTIAL_KEY_PREVIOUS);
    const old = await seal(previous, JSON.stringify(stored), site.property);
    await env.DB.prepare(
      "INSERT INTO property_access (property_id, sealed, updated_at, updated_by) VALUES (?1, ?2, '2026-09-06T00:00:00.000Z', '')",
    )
      .bind(site.property, old)
      .run();
    const { access } = await api<{ access: PropertyAccess }>(
      `/api/properties/${site.property}/access`,
    );
    expect(access).toEqual(stored);

    const rotated = await api<{ resealed: number }>('/api/credentials/rotate', { method: 'POST' });
    expect(rotated.resealed).toBeGreaterThanOrEqual(1);
    const resealed = await sealedRow(site.property);
    expect(resealed).not.toBe(old);
    // The re-sealed row is upgraded to an e1 envelope whose org DEK opens under the current KEK alone.
    const current = base64UrlDecode(env.CREDENTIAL_KEY);
    const envelope = parseEnvelope(resealed ?? '');
    expect(envelope).not.toBeNull();
    const keyRow = await env.DB.prepare(
      'SELECT key_sealed FROM organization_keys WHERE organization_id = ?1',
    )
      .bind(DEFAULT_ORGANIZATION_ID)
      .first<{ key_sealed: string }>();
    const dek = base64UrlDecode(
      await unseal(current, keyRow?.key_sealed ?? '', orgKeyContext(DEFAULT_ORGANIZATION_ID)),
    );
    await expect(
      unseal(previous, keyRow?.key_sealed ?? '', orgKeyContext(DEFAULT_ORGANIZATION_ID)),
    ).rejects.toThrow();
    expect(
      JSON.parse(
        await unseal(
          dek,
          envelope?.inner ?? '',
          orgEnvelopeContext(DEFAULT_ORGANIZATION_ID, site.property),
        ),
      ),
    ).toEqual(stored);
    await expect(unseal(previous, resealed ?? '', site.property)).rejects.toThrow();
    const { access: again } = await api<{ access: PropertyAccess }>(
      `/api/properties/${site.property}/access`,
    );
    expect(again).toEqual(stored);
    // A value nobody's key opens is reported, not half-returned.
    await env.DB.prepare('UPDATE property_access SET sealed = ?2 WHERE property_id = ?1')
      .bind(
        site.property,
        await seal(crypto.getRandomValues(new Uint8Array(32)), '{}', site.property),
      )
      .run();
    const broken = await api<{ error: string }>(
      `/api/properties/${site.property}/access`,
      {},
      HTTP_STATUS.SERVICE_UNAVAILABLE,
    );
    expect(broken.error).toBe(API_ERROR.CREDENTIALS_UNAVAILABLE);
  });

  it('goes with its property', async () => {
    await env.DB.prepare('DELETE FROM property_access WHERE property_id = ?1')
      .bind(site.property)
      .run();
    await api(`/api/properties/${site.property}/access`, { method: 'PUT', json: stored });
    expect(await sealedRow(site.property)).not.toBeNull();
    await api(`/api/properties/${site.property}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await sealedRow(site.property)).toBeNull();
  });
});

describe('access-code reveal is manager-only', () => {
  it('answers 403 to a plain user, who may still write the codes', async () => {
    const gated = await createSite(api, { client: 'Gate Keys Co' });
    await api(`/api/properties/${gated.property}/access`, { method: 'PUT', json: stored });
    await addAccount(api, 'accessuser', 'a-long-enough-phrase', 'user');
    const tech = apiClient(await signInAs('accessuser', 'a-long-enough-phrase'));
    await tech(`/api/properties/${gated.property}/access`, {}, HTTP_STATUS.FORBIDDEN);
    // Writing does not reveal, so a user may still save codes.
    await tech(`/api/properties/${gated.property}/access`, { method: 'PUT', json: stored });
    // A manager still reveals them.
    const { access } = await api<{ access: PropertyAccess }>(
      `/api/properties/${gated.property}/access`,
    );
    expect(access.alarmCode).toBe(ALARM);
  });
});
