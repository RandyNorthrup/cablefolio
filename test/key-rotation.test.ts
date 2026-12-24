// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  API_ERROR,
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
  KEY_ROTATION_MAX_PASSES,
  SECRET_KEY_BYTES,
} from '../shared/constants.ts';
import { backupPassphraseContext, backupSecretContext } from '../worker/backup/run.ts';
import {
  orgEnvelopeContext,
  orgKeyContext,
  parseEnvelope,
  seal,
  unseal,
} from '../worker/crypto/aead.ts';
import { base64UrlDecode, base64UrlEncode } from '../worker/crypto/base64url.ts';
import { putSealedCredentials } from '../worker/db/credentials.ts';
import {
  finishOrganizationKeyRotation,
  shredOrganizationKey,
} from '../worker/db/organization-keys.ts';
import { loadConfig } from '../worker/env.ts';
import { rotateOrganizationKey } from '../worker/routes/credentials.ts';
import {
  openOrgSealed,
  rewrapOrganizationKeys,
  sealOrgValue,
  startOrganizationKeyRotation,
} from '../worker/routes/sealed.ts';
import {
  addAccount,
  type ApiClient,
  apiClient,
  login,
  schemaTables,
  signInAs,
  tableColumns,
} from './helpers.ts';
import { addItem, createSite, type Site } from './site.ts';
import { createTenant } from './tenancy.ts';
import type { Credentials } from '../shared/schemas/credentials.ts';
import type {
  OrganizationKeyRotateResult,
  OrganizationKeyStatus,
} from '../shared/schemas/organization.ts';
import type { RecycleBinEntry } from '../shared/schemas/recycle-bin.ts';

// POST /api/credentials/rotate through the real Worker, over one value of
// every kind the Worker seals under CREDENTIAL_KEY — device credentials,
// access codes, a second-factor secret and a recovery code, a vault entry and
// a login a client sent through the portal, a webhook's signing secret, and
// the recycle bin's copy of a deleted device's credentials, and a backup
// destination's bucket secret and passphrase — each sealed
// under the previous key first. After the rotation every one opens under the
// current key alone, which is what deleting CREDENTIAL_KEY_PREVIOUS (README
// "Rotate the credential key", step 3) leaves. The schema itself is read for
// every sealed column, so a kind added later fails here until the rotation
// covers it.

const DEVICE_LOGIN: Credentials = {
  username: 'admin',
  password: 'rotate-me-9c41',
  sshUsername: '',
  sshPort: '',
  sshPassword: '',
  sshKey: '',
  notes: '',
};

/** One sealed value planted for the rotation: where it sits and what it holds. */
interface Planted {
  readonly what: string;
  readonly table: string;
  readonly column: string;
  /** The row's key: `WHERE <keyColumn> = <keyValue>`. */
  readonly keyColumn: string;
  readonly keyValue: string;
  readonly context: string;
  readonly plaintext: string;
  /** Direct platform key ('direct': MFA and wrapped DEKs) or org envelope ('envelope'). */
  readonly mode: 'direct' | 'envelope';
}

let api: ApiClient;
let site: Site;
let previous: Uint8Array;
let current: Uint8Array;
const planted: Planted[] = [];
let binnedItem = '';

async function storedSealed(entry: Planted): Promise<string> {
  const row = await env.DB.prepare(
    `SELECT ${entry.column} AS sealed FROM ${entry.table} WHERE ${entry.keyColumn} = ?1`,
  )
    .bind(entry.keyValue)
    .first<{ sealed: string }>();
  if (row === null) {
    throw new Error(`${entry.what}: no row`);
  }
  return row.sealed;
}

/** The bin's copy of a deleted device's credentials, as the bin holds it. */
async function binnedSealed(itemId: string): Promise<string> {
  const row = await env.DB.prepare(
    "SELECT json_extract(row, '$.sealed') AS sealed FROM recycle_bin_rows WHERE table_name = 'item_credentials' AND json_extract(row, '$.item_id') = ?1",
  )
    .bind(itemId)
    .first<{ sealed: string }>();
  if (row === null) {
    throw new Error('no binned credentials');
  }
  return row.sealed;
}

/** Whether a sealed value opens under one key alone. */
async function opensUnder(key: Uint8Array, sealed: string, context: string): Promise<boolean> {
  try {
    await unseal(key, sealed, context);
    return true;
  } catch {
    return false;
  }
}

/** Where the sealed value goes among a plant's bindings. */
const SEALED = Symbol('sealed');
const AT = '2026-11-01T00:00:00.000Z';

/** Open a rotated row under `kek` alone, unwrapping the default org's DEK for `e1.` envelopes. */
async function openAfterRotation(
  kek: Uint8Array,
  sealed: string,
  context: string,
  mode: 'direct' | 'envelope',
  orgDek: Uint8Array,
): Promise<string> {
  if (mode === 'direct') {
    expect(parseEnvelope(sealed)).toBeNull();
    return await unseal(kek, sealed, context);
  }
  const envelope = parseEnvelope(sealed);
  if (envelope === null) {
    throw new Error(`expected e1 envelope for ${context}, got ${sealed.slice(0, 12)}`);
  }
  return await unseal(orgDek, envelope.inner, orgEnvelopeContext(DEFAULT_ORGANIZATION_ID, context));
}

/** Seal `plaintext` under the previous key and write it with `sql`; remember it for the checks. */
async function plant(entry: Planted, sql: string, ...bindings: unknown[]): Promise<void> {
  const sealed = await seal(previous, entry.plaintext, entry.context);
  await env.DB.prepare(sql)
    .bind(...bindings.map((value) => (value === SEALED ? sealed : value)))
    .run();
  planted.push(entry);
}

beforeAll(async () => {
  api = apiClient(await login());
  previous = base64UrlDecode(env.CREDENTIAL_KEY_PREVIOUS);
  current = base64UrlDecode(env.CREDENTIAL_KEY);
  site = await createSite(api, { client: 'Rotation Co', property: 'Plant' });
  const enrolled = await addAccount(api, 'rotationmfa', 'a-long-enough-phrase');

  const currentDekText = base64UrlEncode(crypto.getRandomValues(new Uint8Array(SECRET_KEY_BYTES)));
  const previousDekText = base64UrlEncode(crypto.getRandomValues(new Uint8Array(SECRET_KEY_BYTES)));
  const orgKeyCtx = orgKeyContext(DEFAULT_ORGANIZATION_ID);
  await env.DB.prepare(
    'INSERT INTO organization_keys (organization_id, key_sealed, previous_key_sealed, version, created_at, rotated_at) VALUES (?1, ?2, ?3, 2, ?4, ?4)',
  )
    .bind(
      DEFAULT_ORGANIZATION_ID,
      await seal(previous, currentDekText, orgKeyCtx),
      await seal(previous, previousDekText, orgKeyCtx),
      AT,
    )
    .run();
  planted.push(
    {
      what: 'organization data key',
      table: 'organization_keys',
      column: 'key_sealed',
      keyColumn: 'organization_id',
      keyValue: DEFAULT_ORGANIZATION_ID,
      context: orgKeyCtx,
      plaintext: currentDekText,
      mode: 'direct',
    },
    {
      what: 'organization previous data key',
      table: 'organization_keys',
      column: 'previous_key_sealed',
      keyColumn: 'organization_id',
      keyValue: DEFAULT_ORGANIZATION_ID,
      context: orgKeyCtx,
      plaintext: previousDekText,
      mode: 'direct',
    },
  );

  await plant(
    {
      what: 'device credentials',
      table: 'item_credentials',
      column: 'sealed',
      keyColumn: 'item_id',
      keyValue: site.item,
      context: site.item,
      plaintext: JSON.stringify(DEVICE_LOGIN),
      mode: 'envelope',
    },
    'INSERT INTO item_credentials (item_id, sealed, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)',
    site.item,
    SEALED,
    AT,
    '',
  );
  await plant(
    {
      what: 'access codes',
      table: 'property_access',
      column: 'sealed',
      keyColumn: 'property_id',
      keyValue: site.property,
      context: site.property,
      plaintext: JSON.stringify({ alarmCode: '4821', gateCode: '', lockboxCode: '', notes: '' }),
      mode: 'envelope',
    },
    'INSERT INTO property_access (property_id, sealed, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)',
    site.property,
    SEALED,
    AT,
    '',
  );
  await plant(
    {
      what: 'second-factor secret',
      table: 'user_mfa',
      column: 'secret_sealed',
      keyColumn: 'user_id',
      keyValue: enrolled.id,
      context: `mfa:${enrolled.id}`,
      plaintext: 'JBSWY3DPEHPK3PXP',
      mode: 'direct',
    },
    'INSERT INTO user_mfa (user_id, secret_sealed, enabled_at, last_step, created_at) VALUES (?1, ?2, ?3, 0, ?3)',
    enrolled.id,
    SEALED,
    AT,
  );
  const codeId = crypto.randomUUID();
  await plant(
    {
      what: 'recovery code',
      table: 'mfa_recovery_codes',
      column: 'code_sealed',
      keyColumn: 'id',
      keyValue: codeId,
      context: `recovery:${codeId}`,
      plaintext: 'k3x9-q7mw',
      mode: 'direct',
    },
    'INSERT INTO mfa_recovery_codes (id, user_id, code_sealed, used_at, created_at) VALUES (?1, ?2, ?3, NULL, ?4)',
    codeId,
    enrolled.id,
    SEALED,
    AT,
  );
  for (const review of ['accepted', 'submitted'] as const) {
    const entryId = crypto.randomUUID();
    await plant(
      {
        what: `vault entry (${review})`,
        table: 'client_credentials',
        column: 'sealed',
        keyColumn: 'id',
        keyValue: entryId,
        context: entryId,
        plaintext: JSON.stringify({ password: `vault-${review}`, totpSeed: '', notes: '' }),
        mode: 'envelope',
      },
      "INSERT INTO client_credentials (id, client_id, label, category, username, sealed, updated_at, updated_by, review) VALUES (?1, ?2, ?3, 'isp', 'acct', ?4, ?5, '', ?6)",
      entryId,
      site.client,
      `ISP login (${review})`,
      SEALED,
      AT,
      review,
    );
  }
  // A proposed change to a vault entry an import is holding, sealed against the
  // entry it would change.
  const batchId = crypto.randomUUID();
  const proposalId = crypto.randomUUID();
  const proposedFor = planted.find((entry) => entry.table === 'client_credentials')?.keyValue ?? '';
  await env.DB.prepare(
    "INSERT INTO import_batches (id, client_id, source, as_of, created_at, updated_at, organization_id) VALUES (?1, ?2, 'bitwarden-json', '2026-11-01', ?3, ?3, (SELECT organization_id FROM clients WHERE id = ?2))",
  )
    .bind(batchId, site.client, AT)
    .run();
  await plant(
    {
      what: 'proposed vault change',
      table: 'import_rows',
      column: 'sealed',
      keyColumn: 'id',
      keyValue: proposalId,
      context: proposedFor,
      plaintext: JSON.stringify({ password: 'from-the-export', totpSeed: '', notes: '' }),
      mode: 'envelope',
    },
    `INSERT INTO import_rows (id, batch_id, position, kind, action, state, target_id, label, changes, sealed)
     VALUES (?1, ?2, 0, 'vault', 'change', 'pending', ?3, 'ISP login', '[{"key":"password","label":"Password","before":"","after":"","secret":true}]', ?4)`,
    proposalId,
    batchId,
    proposedFor,
    SEALED,
  );
  const webhookId = crypto.randomUUID();
  await plant(
    {
      what: 'webhook signing secret',
      table: 'webhooks',
      column: 'sealed_secret',
      keyColumn: 'id',
      keyValue: webhookId,
      context: `webhook:${webhookId}`,
      plaintext: 'signing-secret-stand-in',
      mode: 'envelope',
    },
    "INSERT INTO webhooks (id, url, events, sealed_secret, enabled, created_by, created_by_username, created_at, updated_at, last_delivery_at, last_status, failures, organization_id) VALUES (?1, 'https://hooks.example.com/pm', '[]', ?2, 1, NULL, '', ?3, ?3, NULL, NULL, 0, (SELECT id FROM organizations WHERE slug = 'default'))",
    webhookId,
    SEALED,
    AT,
  );

  // A backup destination keeps two sealed values in one row: its access key's
  // secret and the passphrase its archives are derived from.
  const destinationId = crypto.randomUUID();
  const bucketSecret: Planted = {
    what: 'backup destination secret',
    table: 'backup_destinations',
    column: 'secret_sealed',
    keyColumn: 'id',
    keyValue: destinationId,
    context: backupSecretContext(destinationId),
    plaintext: 'bucket-secret-stand-in',
    mode: 'envelope',
  };
  const passphrase: Planted = {
    ...bucketSecret,
    what: 'backup passphrase',
    column: 'passphrase_sealed',
    context: backupPassphraseContext(destinationId),
    plaintext: 'a passphrase stand-in for the rotation',
    mode: 'envelope',
  };
  await env.DB.prepare(
    "INSERT INTO backup_destinations (id, name, provider, endpoint, region, bucket, prefix, access_key_id, secret_sealed, passphrase_sealed, keep, hour_utc, enabled, origin, created_by_username, created_at, updated_at, organization_id) VALUES (?1, 'Rotation bucket', 'r2', 'https://s3.backup.example.test', 'auto', 'rotation-bucket', '', 'AKIDROTATION', ?2, ?3, 7, 3, 1, '', '', ?4, ?4, (SELECT id FROM organizations WHERE slug = 'default'))",
  )
    .bind(
      destinationId,
      await seal(previous, bucketSecret.plaintext, bucketSecret.context),
      await seal(previous, passphrase.plaintext, passphrase.context),
      AT,
    )
    .run();
  planted.push(bucketSecret, passphrase);

  // A device whose credentials were sealed under the previous key, then
  // deleted: the bin keeps a verbatim copy of the sealed row.
  const doomed = await addItem(api, `/api/rooms/${site.room}`, 'router', 'Old edge', {});
  binnedItem = doomed.id;
  await env.DB.prepare(
    'INSERT INTO item_credentials (item_id, sealed, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)',
  )
    .bind(binnedItem, await seal(previous, JSON.stringify(DEVICE_LOGIN), binnedItem), AT, '')
    .run();
  await api(`/api/items/${binnedItem}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
});

describe('POST /api/credentials/rotate', () => {
  it('re-seals every sealed value of every kind so it opens under the current key alone', async () => {
    // Before: each opens under the previous key only, so the check below means something.
    for (const entry of planted) {
      const before = await storedSealed(entry);
      expect({ what: entry.what, opens: await opensUnder(current, before, entry.context) }).toEqual(
        { what: entry.what, opens: false },
      );
    }
    expect(await opensUnder(current, await binnedSealed(binnedItem), binnedItem)).toBe(false);

    const rotated = await api<{ resealed: number; unreadable: number }>('/api/credentials/rotate', {
      method: 'POST',
    });
    expect(rotated).toEqual({ resealed: planted.length + 1, unreadable: 0 });

    const orgKeyRow = await env.DB.prepare(
      'SELECT key_sealed FROM organization_keys WHERE organization_id = ?1',
    )
      .bind(DEFAULT_ORGANIZATION_ID)
      .first<{ key_sealed: string }>();
    const orgDek = base64UrlDecode(
      await unseal(current, orgKeyRow?.key_sealed ?? '', orgKeyContext(DEFAULT_ORGANIZATION_ID)),
    );
    for (const entry of planted) {
      const after = await storedSealed(entry);
      expect({
        what: entry.what,
        opened: await openAfterRotation(current, after, entry.context, entry.mode, orgDek),
      }).toEqual({
        what: entry.what,
        opened: entry.plaintext,
      });
    }
    expect(
      await openAfterRotation(
        current,
        await binnedSealed(binnedItem),
        binnedItem,
        'envelope',
        orgDek,
      ),
    ).toBe(JSON.stringify(DEVICE_LOGIN));

    // The bin's copy is still a whole row: restored, it opens and reveals.
    const { entries } = await api<{ entries: RecycleBinEntry[] }>('/api/recycle-bin');
    const entry = entries.find((each) => each.nodeId === binnedItem);
    await api(`/api/recycle-bin/${entry?.id ?? ''}/restore`, { method: 'POST' });
    const { credentials } = await api<{ credentials: Credentials }>(
      `/api/items/${binnedItem}/credentials`,
    );
    expect(credentials).toEqual(DEVICE_LOGIN);
  });

  it('covers every sealed column the schema has', async () => {
    const sealedColumns: string[] = [];
    for (const table of await schemaTables()) {
      for (const column of await tableColumns(table)) {
        if (column.includes('sealed')) {
          sealedColumns.push(`${table}.${column}`);
        }
      }
    }
    const covered = new Set(planted.map((entry) => `${entry.table}.${entry.column}`));
    expect(sealedColumns.toSorted()).toEqual([...covered].toSorted());
  });

  it('leaves a binned copy that opens with neither key as it was, and rotates the rest', async () => {
    const lost = await addItem(api, `/api/rooms/${site.room}`, 'router', 'Lost edge', {});
    const elsewhere = crypto.getRandomValues(new Uint8Array(32));
    const unopenable = await seal(elsewhere, JSON.stringify(DEVICE_LOGIN), lost.id);
    await env.DB.prepare(
      'INSERT INTO item_credentials (item_id, sealed, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)',
    )
      .bind(lost.id, unopenable, AT, '')
      .run();
    await api(`/api/items/${lost.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);

    const rotated = await api<{ resealed: number; unreadable: number }>('/api/credentials/rotate', {
      method: 'POST',
    });
    expect(rotated.unreadable).toBe(1);
    // Already-enveloped e1 rows are untouched on a second KEK rotation: only wrapped org keys + MFA re-seal.
    expect(rotated.resealed).toBe(planted.filter((entry) => entry.mode === 'direct').length);
    expect(await binnedSealed(lost.id)).toBe(unopenable);
    const { events } = await api<{ events: { action: string; detail: string }[] }>(
      '/api/audit?action=credential_key_rotated',
    );
    expect(events[0]?.detail).toContain('1 in the recycle bin open with neither key');
  });
});

describe('per-organization envelope encryption and rotation', () => {
  it('rotates one organization’s DEK across all its secrets without touching another organization', async () => {
    const orgA = await createTenant('env-alpha', 'envelope-alpha-phrase-1');
    const orgB = await createTenant('env-beta', 'envelope-beta-phrase-2');
    const siteA = await createSite(orgA.api, { client: 'Env Alpha Co', property: 'HQ A' });
    const siteB = await createSite(orgB.api, { client: 'Env Beta Co', property: 'HQ B' });

    // Before first secret, status shows unconfigured without leaking key bytes.
    const initialA = await orgA.api<OrganizationKeyStatus>('/api/organization/keys');
    expect(initialA).toEqual({
      available: true,
      configured: false,
      version: null,
      rotatedAt: null,
      rotating: false,
      shreddedAt: null,
    });

    // Plain user is refused key metadata and rotation.
    const plain = await addAccount(orgA.api, 'env-plain', 'envelope-plain-phrase-3', 'user');
    const asPlain = apiClient(await signInAs(plain.username, 'envelope-plain-phrase-3'));
    await asPlain('/api/organization/keys', {}, HTTP_STATUS.FORBIDDEN);
    await asPlain('/api/organization/keys/rotate', { method: 'POST' }, HTTP_STATUS.FORBIDDEN);

    // Store secrets in both orgs (including a binned credential in orgA).
    await orgA.api(`/api/items/${siteA.item}/credentials`, { method: 'PUT', json: DEVICE_LOGIN });
    await orgA.api(`/api/properties/${siteA.property}/access`, {
      method: 'PUT',
      json: { alarmCode: '1111', gateCode: '', lockboxCode: '', notes: '' },
    });
    const vaultA = await orgA.api<{ entry: { id: string } }>(
      `/api/clients/${siteA.client}/vault`,
      {
        method: 'POST',
        json: {
          label: 'ISP A',
          category: 'isp',
          username: 'u-a',
          password: 'pw-a',
          totpSeed: '',
          notes: '',
        },
      },
      HTTP_STATUS.CREATED,
    );
    const hookA = await orgA.api<{ webhook: { id: string } }>(
      '/api/webhooks',
      { method: 'POST', json: { url: 'https://hooks.example.com/a', events: ['change'] } },
      HTTP_STATUS.CREATED,
    );
    const doomedA = await addItem(orgA.api, `/api/rooms/${siteA.room}`, 'router', 'Bin A', {});
    await orgA.api(`/api/items/${doomedA.id}/credentials`, { method: 'PUT', json: DEVICE_LOGIN });
    await orgA.api(`/api/items/${doomedA.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);

    await orgB.api(`/api/items/${siteB.item}/credentials`, { method: 'PUT', json: DEVICE_LOGIN });

    const beforeKeyB = await env.DB.prepare(
      'SELECT key_sealed, version FROM organization_keys WHERE organization_id = ?1',
    )
      .bind(orgB.organizationId)
      .first<{ key_sealed: string; version: number }>();
    const beforeCredB = await env.DB.prepare(
      'SELECT sealed FROM item_credentials WHERE item_id = ?1',
    )
      .bind(siteB.item)
      .first<{ sealed: string }>();
    const beforeCredA = await env.DB.prepare(
      'SELECT sealed FROM item_credentials WHERE item_id = ?1',
    )
      .bind(siteA.item)
      .first<{ sealed: string }>();
    expect(beforeCredA?.sealed.startsWith('e1.1.v1.')).toBe(true);
    expect(beforeCredB?.sealed.startsWith('e1.1.v1.')).toBe(true);

    // Rotate orgA alone.
    const rotated = await orgA.api<OrganizationKeyRotateResult>('/api/organization/keys/rotate', {
      method: 'POST',
    });
    expect(rotated.version).toBe(2);
    expect(rotated.resealed).toBe(5);
    expect(rotated.unreadable).toBe(0);

    const statusA = await orgA.api<OrganizationKeyStatus>('/api/organization/keys');
    expect(statusA).toMatchObject({
      available: true,
      configured: true,
      version: 2,
      rotating: false,
      shreddedAt: null,
    });
    const afterCredA = await env.DB.prepare(
      'SELECT sealed FROM item_credentials WHERE item_id = ?1',
    )
      .bind(siteA.item)
      .first<{ sealed: string }>();
    expect(afterCredA?.sealed.startsWith('e1.2.v1.')).toBe(true);
    const afterHookA = await env.DB.prepare('SELECT sealed_secret FROM webhooks WHERE id = ?1')
      .bind(hookA.webhook.id)
      .first<{ sealed_secret: string }>();
    expect(afterHookA?.sealed_secret.startsWith('e1.2.v1.')).toBe(true);
    const binnedAfterA = await binnedSealed(doomedA.id);
    expect(binnedAfterA.startsWith('e1.2.v1.')).toBe(true);

    // OrgA reveals still return plaintext.
    const revealedA = await orgA.api<{ credentials: Credentials }>(
      `/api/items/${siteA.item}/credentials`,
    );
    expect(revealedA.credentials).toEqual(DEVICE_LOGIN);
    const revealedVaultA = await orgA.api<{ secret: { password: string } }>(
      `/api/vault/${vaultA.entry.id}/reveal`,
    );
    expect(revealedVaultA.secret.password).toBe('pw-a');

    // OrgB's key and ciphertext are completely untouched.
    const afterKeyB = await env.DB.prepare(
      'SELECT key_sealed, version FROM organization_keys WHERE organization_id = ?1',
    )
      .bind(orgB.organizationId)
      .first<{ key_sealed: string; version: number }>();
    const afterCredB = await env.DB.prepare(
      'SELECT sealed FROM item_credentials WHERE item_id = ?1',
    )
      .bind(siteB.item)
      .first<{ sealed: string }>();
    expect(afterKeyB).toEqual(beforeKeyB);
    expect(afterCredB).toEqual(beforeCredB);

    // Audit recorded without leaking key material.
    const auditA = await orgA.api<{ events: { action: string; detail: string }[] }>(
      '/api/audit?action=organization_key_rotated',
    );
    expect(auditA.events[0]?.detail).toContain('version 2, re-sealed 5');

    // Ciphertext copied from orgA onto orgB's row fails closed.
    const savedB = afterCredB?.sealed ?? '';
    await env.DB.prepare('UPDATE item_credentials SET sealed = ?2 WHERE item_id = ?1')
      .bind(siteB.item, afterCredA?.sealed ?? '')
      .run();
    const mismatch = await orgB.api<{ error: string }>(
      `/api/items/${siteB.item}/credentials`,
      {},
      HTTP_STATUS.SERVICE_UNAVAILABLE,
    );
    expect(mismatch.error).toBe(API_ERROR.CREDENTIALS_UNAVAILABLE);
    await env.DB.prepare('UPDATE item_credentials SET sealed = ?2 WHERE item_id = ?1')
      .bind(siteB.item, savedB)
      .run();

    // Crash recovery: simulate interrupted rotation with previous_key_sealed still populated.
    const keyARow = await env.DB.prepare(
      'SELECT key_sealed FROM organization_keys WHERE organization_id = ?1',
    )
      .bind(orgA.organizationId)
      .first<{ key_sealed: string }>();
    const freshDek = base64UrlEncode(crypto.getRandomValues(new Uint8Array(SECRET_KEY_BYTES)));
    await env.DB.prepare(
      'UPDATE organization_keys SET previous_key_sealed = key_sealed, key_sealed = ?2, version = 3 WHERE organization_id = ?1',
    )
      .bind(orgA.organizationId, await seal(current, freshDek, orgKeyContext(orgA.organizationId)))
      .run();
    expect(keyARow).not.toBeNull();
    // Both status and reveal work mid-rotation.
    const midStatus = await orgA.api<OrganizationKeyStatus>('/api/organization/keys');
    expect(midStatus.rotating).toBe(true);
    const midReveal = await orgA.api<{ credentials: Credentials }>(
      `/api/items/${siteA.item}/credentials`,
    );
    expect(midReveal.credentials).toEqual(DEVICE_LOGIN);
    // Resuming rotation keeps version 3 (does not discard previous_key_sealed) and finishes cleanly.
    const resumed = await orgA.api<OrganizationKeyRotateResult>('/api/organization/keys/rotate', {
      method: 'POST',
    });
    expect(resumed.version).toBe(3);
    const resumedStatus = await orgA.api<OrganizationKeyStatus>('/api/organization/keys');
    expect(resumedStatus.rotating).toBe(false);
    const v3Cred = await env.DB.prepare('SELECT sealed FROM item_credentials WHERE item_id = ?1')
      .bind(siteA.item)
      .first<{ sealed: string }>();
    expect(v3Cred?.sealed.startsWith('e1.3.v1.')).toBe(true);

    // Crypto-shredding orgA makes both e1 envelopes and legacy v1 rows fail closed without affecting orgB.
    await shredOrganizationKey(env.DB, orgA.organizationId);
    const shreddedStatus = await orgA.api<OrganizationKeyStatus>('/api/organization/keys');
    expect(shreddedStatus.configured).toBe(false);
    expect(shreddedStatus.shreddedAt).not.toBeNull();
    await orgA.api(`/api/items/${siteA.item}/credentials`, {}, HTTP_STATUS.SERVICE_UNAVAILABLE);
    // Even a legacy direct v1 row under the shredded org fails closed.
    const legacyItem = await addItem(
      orgA.api,
      `/api/rooms/${siteA.room}`,
      'switch',
      'Legacy A',
      {},
    );
    await env.DB.prepare(
      'INSERT INTO item_credentials (item_id, sealed, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)',
    )
      .bind(legacyItem.id, await seal(current, JSON.stringify(DEVICE_LOGIN), legacyItem.id), AT, '')
      .run();
    await orgA.api(`/api/items/${legacyItem.id}/credentials`, {}, HTTP_STATUS.SERVICE_UNAVAILABLE);
    // New writes and rotations under the shredded org are also refused.
    await orgA.api(
      `/api/items/${siteA.item}/credentials`,
      { method: 'PUT', json: DEVICE_LOGIN },
      HTTP_STATUS.SERVICE_UNAVAILABLE,
    );
    await orgA.api(
      '/api/organization/keys/rotate',
      { method: 'POST' },
      HTTP_STATUS.SERVICE_UNAVAILABLE,
    );
    // OrgB is completely unaffected.
    const orgBReveal = await orgB.api<{ credentials: Credentials }>(
      `/api/items/${siteB.item}/credentials`,
    );
    expect(orgBReveal.credentials).toEqual(DEVICE_LOGIN);
  });
});

/**
 * Run `meanwhile` just before a statement that holds `fragment`, and whose
 * first value is `first`, runs: the first `times` of them.
 */
function before(fragment: string, meanwhile: () => Promise<void>, first: string, times = 1): void {
  const prepare = env.DB.prepare.bind(env.DB);
  let due = times;
  vi.spyOn(env.DB, 'prepare').mockImplementation((sql) => {
    const statement = prepare(sql);
    if (!sql.includes(fragment)) {
      return statement;
    }
    const bind = statement.bind.bind(statement);
    return Object.assign(statement, {
      bind: (...values: unknown[]) => {
        const bound = bind(...values);
        const run = bound.run.bind(bound);
        return Object.assign(bound, {
          run: async () => {
            if (due > 0 && values[0] === first) {
              due -= 1;
              await meanwhile();
            }
            return await run();
          },
        });
      },
    });
  });
}

describe('two rotations at once', () => {
  const CONTEXT = 'raced-secret';

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** An organization of its own with one secret sealed, and what opens it. */
  async function sealed(slug: string) {
    const keys = loadConfig(env).credentialKeys;
    if (keys === null) {
      throw new Error('the tests run with a credential key');
    }
    const { organizationId, api: tenant } = await createTenant(slug, 'raced-rotation-phrase-1');
    const seal = async (text: string) =>
      await sealOrgValue(env.DB, keys, organizationId, text, CONTEXT);
    return {
      keys,
      organizationId,
      api: tenant,
      seal,
      open: async (value: string) =>
        await openOrgSealed(env.DB, keys, organizationId, value, CONTEXT),
      first: await seal('sealed before'),
    };
  }

  it('never lets the platform’s re-wrap write over a key the organization has just rotated to', async () => {
    const { keys, organizationId, seal, open, first } = await sealed('raced-rewrap');
    const during: string[] = [];
    // Between the re-wrap's read and its write, the organization rotates and seals a secret.
    before(
      'SET key_sealed = ?2, previous_key_sealed = ?3',
      async () => {
        await startOrganizationKeyRotation(env.DB, keys, organizationId);
        during.push(await seal('sealed meanwhile'));
      },
      organizationId,
    );
    await rewrapOrganizationKeys(env.DB, keys);
    expect(during).toHaveLength(1);
    expect(await open(during[0] ?? '')).toBe('sealed meanwhile');
    expect(await open(first)).toBe('sealed before');
  });

  it('keeps a login saved while its organization’s key is rotated, under either key', async () => {
    const { keys, organizationId, api: tenant } = await sealed('raced-login');
    const { room } = await createSite(tenant);
    const loginOf = async (itemId: string, password: string) =>
      await sealOrgValue(
        env.DB,
        keys,
        organizationId,
        JSON.stringify({ ...DEVICE_LOGIN, password }),
        itemId,
      );
    for (const late of [false, true]) {
      const item = await addItem(tenant, `/api/rooms/${room}`, 'router', `Raced ${String(late)}`);
      const replaced = await loginOf(item.id, 'replaced meanwhile');
      await putSealedCredentials(env.DB, item.id, replaced, '');
      // The late one read the key before the rotation began, and writes after.
      const early = await loginOf(item.id, 'saved meanwhile');
      let saves = 0;
      before(
        'UPDATE item_credentials SET sealed = ?2',
        async () => {
          saves += 1;
          const value = late ? early : await loginOf(item.id, 'saved meanwhile');
          await putSealedCredentials(env.DB, item.id, value, '');
        },
        item.id,
      );
      await rotateOrganizationKey(env.DB, keys, organizationId);
      vi.restoreAllMocks();
      expect(saves).toBe(1);
      const { credentials } = await tenant<{ credentials: Credentials }>(
        `/api/items/${item.id}/credentials`,
      );
      expect(credentials.password).toBe('saved meanwhile');
    }
  });

  it('gives up with both keys kept when a login never stays under the new one', async () => {
    const { keys, organizationId, api: tenant } = await sealed('raced-forever');
    const { room } = await createSite(tenant);
    const { id } = await addItem(tenant, `/api/rooms/${room}`, 'router', 'Never settled');
    const early: string[] = [];
    for (let made = 0; made <= KEY_ROTATION_MAX_PASSES; made += 1) {
      early.push(
        await sealOrgValue(env.DB, keys, organizationId, JSON.stringify(DEVICE_LOGIN), id),
      );
    }
    const save = async () => {
      await putSealedCredentials(env.DB, id, early.pop() ?? '', '');
    };
    await save();
    before('UPDATE item_credentials SET sealed = ?2', save, id, KEY_ROTATION_MAX_PASSES);
    await expect(rotateOrganizationKey(env.DB, keys, organizationId)).rejects.toMatchObject({
      code: API_ERROR.CONFLICT,
    });
    vi.restoreAllMocks();
    expect(early).toHaveLength(0);
    const reveal = async () =>
      await tenant<{ credentials: Credentials }>(`/api/items/${id}/credentials`);
    expect(await reveal()).toMatchObject({ credentials: DEVICE_LOGIN });
    // The next one goes on from there, and ends.
    const { version } = await rotateOrganizationKey(env.DB, keys, organizationId);
    expect(await reveal()).toMatchObject({ credentials: DEVICE_LOGIN });
    const { sealed: now } = await env.DB.prepare(
      'SELECT sealed FROM item_credentials WHERE item_id = ?1',
    )
      .bind(id)
      .first<{ sealed: string }>()
      .then((row) => row ?? { sealed: '' });
    expect(parseEnvelope(now)?.version).toBe(version);
  });

  it('never lets a rotation that ends late drop the key a newer one still needs', async () => {
    const { keys, organizationId, seal, open } = await sealed('raced-finish');
    const older = await startOrganizationKeyRotation(env.DB, keys, organizationId);
    await finishOrganizationKeyRotation(env.DB, organizationId, older.version);
    const value = await seal('sealed between them');
    const newer = await startOrganizationKeyRotation(env.DB, keys, organizationId);
    expect(newer.version).toBe(older.version + 1);
    await finishOrganizationKeyRotation(env.DB, organizationId, older.version);
    expect(await open(value)).toBe('sealed between them');
    // Its own end does drop it: every row has been re-sealed by then.
    await finishOrganizationKeyRotation(env.DB, organizationId, newer.version);
    await expect(open(value)).rejects.toMatchObject({ code: API_ERROR.CREDENTIALS_UNAVAILABLE });
  });
});
