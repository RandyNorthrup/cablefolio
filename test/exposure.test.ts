// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { createSite, type Site } from './site.ts';
import type { AuditList } from '../shared/schemas/audit.ts';
import type { ExposureEntry, ExposureReport } from '../shared/schemas/exposure.ts';
import type { User } from '../shared/schemas/user.ts';
import type { VaultEntry } from '../shared/schemas/vault.ts';

// The credential exposure report, against the real Worker: an admin who is
// leaving revealed a device's credentials, a property's access codes, and vault
// entries; the report lists each still stored and unchanged since, with where
// it lives and when, drops one changed after the reveal and brings it back when
// revealed again, keeps one re-saved with nothing changed, traces a reveal
// recorded before reveals named their entry, never carries a value, is
// downloadable as an audited CSV, and is for managers only.

const LEAVER_PASSWORD = 'departing phrase one 1';
const USER_PASSWORD = 'exposure-user-phrase-2';
const SCOPED_PASSWORD = 'exposure-scoped-phrase-3';
const DEVICE_SECRET = 'Dev1ce-S3cret-never-in-a-report';
const ALARM = '480917';
const VAULT_SECRET = 'Vault-S3cret-never-in-a-report';

const CREDENTIALS = {
  username: 'admin',
  password: DEVICE_SECRET,
  sshUsername: '',
  sshPort: '',
  sshPassword: '',
  sshKey: '',
  notes: '',
};
const ACCESS = { alarmCode: ALARM, gateCode: '', lockboxCode: '', notes: '' };

let owner: ApiClient;
let leaver: ApiClient;
let leaverAccount: User;
let site: Site;
let portal: VaultEntry;
let dns: VaultEntry;

function vaultInput(label: string, category: string) {
  return { label, category, username: 'ops', password: VAULT_SECRET, totpSeed: '', notes: '' };
}

async function addVaultEntry(label: string, category: string): Promise<VaultEntry> {
  const { entry } = await owner<{ entry: VaultEntry }>(
    `/api/clients/${site.client}/vault`,
    { method: 'POST', json: vaultInput(label, category) },
    HTTP_STATUS.CREATED,
  );
  return entry;
}

async function report(): Promise<ExposureEntry[]> {
  const { entries } = await owner<ExposureReport>(`/api/users/${leaverAccount.id}/exposure`);
  return entries;
}

function summary(entries: readonly ExposureEntry[]): string[] {
  return entries.map((entry) => `${entry.kind}: ${entry.name} ×${String(entry.reveals)}`);
}

beforeAll(async () => {
  owner = apiClient(await login());
  site = await createSite(owner, {
    client: 'Exposure Co',
    property: 'Head office',
    room: 'Comms',
    rack: 'Rack E',
    item: 'Edge router',
  });
  await owner(`/api/items/${site.item}/credentials`, { method: 'PUT', json: CREDENTIALS });
  await owner(`/api/properties/${site.property}/access`, { method: 'PUT', json: ACCESS });
  portal = await addVaultEntry('ISP portal login', 'isp');
  dns = await addVaultEntry('DNS console', 'dns');
  leaverAccount = await addAccount(owner, 'leaver', LEAVER_PASSWORD, 'admin');
  leaver = apiClient(await signInAs('leaver', LEAVER_PASSWORD));
  // What the leaver saw: the device twice, the codes, and both vault entries.
  await leaver(`/api/items/${site.item}/credentials`);
  await leaver(`/api/items/${site.item}/credentials`);
  await leaver(`/api/properties/${site.property}/access`);
  await leaver(`/api/vault/${portal.id}/reveal`);
  await leaver(`/api/vault/${dns.id}/reveal`);
  // The owner's own reveal is not the leaver's exposure.
  await owner(`/api/vault/${portal.id}/reveal`);
});

describe('credential exposure report', () => {
  it('lists every secret the account revealed, where it lives and when, and never a value', async () => {
    const entries = await report();
    expect(summary(entries).toSorted()).toEqual([
      'access: Head office ×1',
      'credentials: Edge router ×2',
      'vault: DNS console (DNS) ×1',
      'vault: ISP portal login (ISP portal) ×1',
    ]);
    const device = entries.find((entry) => entry.kind === 'credentials');
    expect(device?.path.map((place) => place.name)).toEqual([
      'Exposure Co',
      'Head office',
      'Comms',
      'Rack E',
      'Edge router',
    ]);
    expect(device?.recordId).toBe(site.item);
    expect(
      entries.find((entry) => entry.kind === 'vault')?.path.map((place) => place.name),
    ).toEqual(['Exposure Co']);
    // Newest reveal first, and no reveal by anyone else counted.
    expect(entries.map((entry) => entry.revealedAt)).toEqual(
      entries
        .map((entry) => entry.revealedAt)
        .toSorted()
        .toReversed(),
    );
    const body = JSON.stringify(entries);
    for (const secret of [DEVICE_SECRET, ALARM, VAULT_SECRET]) {
      expect(body).not.toContain(secret);
    }
  });

  it('names the account by its display name beside its username', async () => {
    const path = `/api/users/${leaverAccount.id}/exposure`;
    const unnamed = await owner<ExposureReport>(path);
    expect(unnamed.account).toEqual({ id: leaverAccount.id, username: 'leaver', displayName: '' });
    await leaver('/api/users/me', { method: 'PATCH', json: { displayName: 'Lee Leaver' } });
    try {
      const named = await owner<ExposureReport>(path);
      expect(named.account.displayName).toBe('Lee Leaver');
    } finally {
      await leaver('/api/users/me', { method: 'PATCH', json: { displayName: '' } });
    }
  });

  it('drops a secret changed after the reveal, keeps one saved unchanged, and brings one back when revealed again', async () => {
    // A device credential saved with nothing changed is still the one the leaver saw.
    await owner(`/api/items/${site.item}/credentials`, { method: 'PUT', json: CREDENTIALS });
    // The alarm code and the DNS password are changed; the DNS entry by a save of the vault entry.
    await owner(`/api/properties/${site.property}/access`, {
      method: 'PUT',
      json: { ...ACCESS, alarmCode: '113355' },
    });
    await owner(`/api/vault/${dns.id}`, {
      method: 'PUT',
      json: { ...vaultInput('DNS console', 'dns'), password: 'Rotated after leaving 1' },
    });
    expect(summary(await report()).toSorted()).toEqual([
      'credentials: Edge router ×2',
      'vault: ISP portal login (ISP portal) ×1',
    ]);
    // Seen again after the change, the new code is exposed in its turn.
    await leaver(`/api/properties/${site.property}/access`);
    expect(summary(await report())).toContain('access: Head office ×2');
    // A secret removed from the map is no longer listed: nothing is left to rotate.
    await owner(
      `/api/items/${site.item}/credentials`,
      { method: 'DELETE' },
      HTTP_STATUS.NO_CONTENT,
    );
    expect(summary(await report())).not.toContain('credentials: Edge router ×2');
  });

  it('traces a vault reveal recorded before reveals named their entry by the entry’s name', async () => {
    const legacy = await addVaultEntry('Camera cloud owner', 'camera_cloud');
    await env.DB.prepare(
      `INSERT INTO audit_events (id, at, action, actor_id, actor_username, detail, organization_id)
       VALUES (?1, ?2, 'vault_revealed', ?3, 'leaver', ?4, (SELECT id FROM organizations WHERE slug = 'default'))`,
    )
      .bind(
        crypto.randomUUID(),
        new Date(Date.now() + 1000).toISOString(),
        leaverAccount.id,
        'Camera cloud owner (Camera cloud)',
      )
      .run();
    const entries = await report();
    const traced = entries.find((entry) => entry.recordId === legacy.id);
    expect(traced).toMatchObject({ kind: 'vault', tracedByName: true, reveals: 1 });
    // One named by its id is not marked as traced by name.
    expect(entries.find((entry) => entry.recordId === portal.id)?.tracedByName).toBe(false);
  });

  it('downloads as an audited CSV through the audit log’s export path', async () => {
    const response = await call(`/api/users/${leaverAccount.id}/exposure.csv`, {
      cookie: await login(),
    });
    expect(response.status).toBe(HTTP_STATUS.OK);
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="leaver-credential-exposure.csv"',
    );
    const text = await response.text();
    expect(text).toContain('Kind,Secret,Where,Last revealed (UTC),Times revealed,Traced by');
    expect(text).toContain('Vault entry,ISP portal login (ISP portal),Exposure Co,');
    expect(text).toContain(',Its name (revealed before reveals named their entry)');
    for (const secret of [DEVICE_SECRET, ALARM, VAULT_SECRET]) {
      expect(text).not.toContain(secret);
    }
    const { events } = await owner<AuditList>('/api/audit?action=export_downloaded');
    expect(events[0]?.detail).toMatch(/^Credential exposure report of leaver: \d+ secrets?$/u);
  });

  it('is for managers only, and 404s for an account that is not there', async () => {
    const anonymous = await call(`/api/users/${leaverAccount.id}/exposure`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    await addAccount(owner, 'exposureuser', USER_PASSWORD, 'user');
    const user = apiClient(await signInAs('exposureuser', USER_PASSWORD));
    await user(`/api/users/${leaverAccount.id}/exposure`, {}, HTTP_STATUS.FORBIDDEN);
    await user(`/api/users/${leaverAccount.id}/exposure.csv`, {}, HTTP_STATUS.FORBIDDEN);
    const scoped = await addAccount(owner, 'exposurescoped', SCOPED_PASSWORD, 'admin');
    await env.DB.prepare('UPDATE memberships SET client_scope = ?2 WHERE user_id = ?1')
      .bind(scoped.id, site.client)
      .run();
    const limited = apiClient(await signInAs('exposurescoped', SCOPED_PASSWORD));
    await limited(`/api/users/${leaverAccount.id}/exposure`, {}, HTTP_STATUS.FORBIDDEN);
    await owner(`/api/users/${crypto.randomUUID()}/exposure`, {}, HTTP_STATUS.NOT_FOUND);
  });
});
