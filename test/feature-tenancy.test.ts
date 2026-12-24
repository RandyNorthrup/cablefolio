// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../shared/constants.ts';
import { type BackupDestination, backupManifestSchema } from '../shared/schemas/backup.ts';
import { customFieldsFixture } from '../shared/test-fixtures.ts';
import { bytesSource, openArchive } from '../worker/backup/archive.ts';
import { readPlainArchive } from '../worker/backup/restore.ts';
import { type BackupDeps, runDueBackups } from '../worker/backup/run.ts';
import { getSubscription, setSubscription } from '../worker/db/digests.ts';
import { unsubscribeToken } from '../worker/digest/compose.ts';
import { loadConfig } from '../worker/env.ts';
import { FIELD_REFUSAL } from '../worker/http/field.ts';
import { sendDueDigests } from '../worker/routes/digest.ts';
import { S3_ACCESS_KEY, S3_ORIGIN, S3_SECRET } from './backups/fake-s3.ts';
import { addAccount, type ApiClient, apiClient, call, errorCode, signInAs } from './helpers.ts';
import { callTool, mintToken } from './mcp-fixtures.ts';
import { addItem, addProperty, createSite, type Site } from './site.ts';
import { createTenant, setOrganizationColumns, type Tenant } from './tenancy.ts';
import type { FirstRun } from '../shared/schemas/starter.ts';

// Features that keep something of their own for each organization —
// the import review queue (0124), backup destinations and their runs (0125),
// the expiry digest (0126), the sample client (0127), and the MCP server —
// asked from both sides, beyond the isolation suite's 404s: what a run carries,
// what a digest lists, what a token's tools read. Then the plan's gates on
// them: the MCP server from Pro, the IT Glue and Hudu importers read by what an
// import carries, and the property cap on a templated property and the sample
// client.

const PASSWORD = 'feature-tenancy-phrase-1';
const PASSPHRASE = 'a long passphrase for these tests';

let alpha: Tenant;
let zeta: Tenant;
let alphaSite: Site;
let zetaSite: Site;

function token(): string {
  return crypto.randomUUID().slice(0, 8);
}

function destinationInput(bucket: string, name = `Offsite ${bucket}`) {
  return {
    name,
    provider: 'r2',
    endpoint: S3_ORIGIN,
    region: 'auto',
    bucket,
    prefix: '',
    accessKeyId: S3_ACCESS_KEY,
    secretAccessKey: S3_SECRET,
    passphrase: PASSPHRASE,
    keep: 7,
    hourUtc: 4,
  };
}

async function addDestination(api: ApiClient, bucket: string, name?: string) {
  const { destination } = await api<{ destination: BackupDestination }>(
    '/api/backups',
    { method: 'POST', json: destinationInput(bucket, name) },
    HTTP_STATUS.CREATED,
  );
  return destination;
}

/** The Worker's dependencies for a backup run, as the cron gives them. */
function backupDeps(): BackupDeps {
  return {
    db: env.DB,
    bucket: env.PHOTOS,
    config: loadConfig(env),
    fetcher: async (request: Request) => await fetch(request),
  };
}

/** The configuration with a stand-in mail sender, and every mail it was given. */
function mailCatcher() {
  const sent: { subject: string; text: string }[] = [];
  const config = {
    ...loadConfig(env),
    mail: {
      from: 'Docs <no-reply@example.com>',
      sender: {
        send: async (message: EmailMessage | EmailMessageBuilder) => {
          if ('subject' in message) {
            sent.push({ subject: message.subject, text: message.text ?? '' });
          }
          return await Promise.resolve({ messageId: 'm' });
        },
      },
    },
  };
  return { config, sent };
}

async function statusOf(path: string, init: Parameters<typeof call>[1]): Promise<number> {
  const response = await call(path, init);
  return response.status;
}

beforeAll(async () => {
  alpha = await createTenant(`w23a-${token()}`, PASSWORD);
  zeta = await createTenant(`w23z-${token()}`, PASSWORD);
  alphaSite = await createSite(alpha.api, { client: 'Alpha Shared Co', property: 'Alpha HQ' });
  zetaSite = await createSite(zeta.api, { client: 'Zeta Shared Co', property: 'Zeta HQ' });
});

describe('the import review queue across organizations (0124)', () => {
  it('lists, opens, fills, and decides an organization’s own batches alone, its account-wide one included', async () => {
    const start = (api: ApiClient, source: string) =>
      api<{ batch: { id: string } }>(
        '/api/imports',
        { method: 'POST', json: { source, fileName: 'export.zip', asOf: '2026-11-01' } },
        HTTP_STATUS.CREATED,
      );
    const { batch: own } = await start(alpha.api, 'itglue-export');
    const { batch: other } = await start(zeta.api, 'hudu-export');
    // An account-wide batch names no client; its own owner still opens it.
    expect(await statusOf(`/api/imports/${own.id}`, { cookie: alpha.cookie })).toBe(HTTP_STATUS.OK);
    const { batches } = await alpha.api<{ batches: { id: string }[] }>('/api/imports');
    expect(batches.map((entry) => entry.id)).toContain(own.id);
    expect(batches.map((entry) => entry.id)).not.toContain(other.id);
    for (const [method, path] of [
      ['GET', `/api/imports/${other.id}`],
      ['POST', `/api/imports/${other.id}/rows`],
      ['POST', `/api/imports/${other.id}/decide`],
      ['POST', `/api/imports/${other.id}/files`],
    ] as const) {
      const response = await call(path, {
        method,
        cookie: alpha.cookie,
        ...(method === 'GET'
          ? {}
          : { json: { offset: 0, rows: [], decision: 'accept', all: true } }),
      });
      expect(`${method} ${path} ${String(response.status)}`).toBe(
        `${method} ${path} ${String(HTTP_STATUS.NOT_FOUND)}`,
      );
    }
  });

  it('matches a migration’s clients by name within its own organization, never another’s', async () => {
    const { batch } = await alpha.api<{ batch: { id: string } }>(
      '/api/imports',
      { method: 'POST', json: { source: 'itglue-export', fileName: 'x.zip', asOf: '2026-11-01' } },
      HTTP_STATUS.CREATED,
    );
    const { outcomes } = await alpha.api<{ outcomes: { action: string }[] }>(
      `/api/imports/${batch.id}/rows`,
      {
        method: 'POST',
        json: {
          offset: 0,
          rows: [
            { kind: 'client', ref: 'itglue:organization:1', name: 'Zeta Shared Co' },
            { kind: 'client', ref: 'itglue:organization:2', name: 'Alpha Shared Co' },
          ],
        },
      },
    );
    // Zeta's client of that name is not alpha's: a new one is made; alpha's own is matched.
    expect(outcomes.map((outcome) => outcome.action)).toEqual(['create', 'same']);
    const zetaClients = await zeta.api<{ clients: { name: string }[] }>('/api/clients');
    expect(zetaClients.clients.filter((client) => client.name === 'Zeta Shared Co')).toHaveLength(
      1,
    );
  });

  it('refuses a batch whose client is another organization’s, at the database', async () => {
    await expect(
      env.DB.prepare(
        "INSERT INTO import_batches (id, client_id, source, as_of, created_at, updated_at, organization_id) VALUES (?1, ?2, 'fing', '2026-11-01', 'a', 'a', ?3)",
      )
        .bind(crypto.randomUUID(), zetaSite.client, alpha.organizationId)
        .run(),
    ).rejects.toThrow(/an import belongs to its client's organization/u);
  });
});

describe('backups across organizations (0125)', () => {
  it('lists, changes, tests, and runs an organization’s own destinations alone, names unique within it', async () => {
    const own = await addDestination(alpha.api, `w23-own-${token()}`, 'Shared name');
    // The same name in another organization is that organization's own.
    const other = await addDestination(zeta.api, `w23-other-${token()}`, 'Shared name');
    const { destinations } = await alpha.api<{ destinations: { id: string }[] }>('/api/backups');
    expect(destinations.map((entry) => entry.id)).toContain(own.id);
    expect(destinations.map((entry) => entry.id)).not.toContain(other.id);
    for (const [method, path] of [
      ['PATCH', `/api/backups/${other.id}`],
      ['DELETE', `/api/backups/${other.id}`],
      ['POST', `/api/backups/${other.id}/test`],
      ['POST', `/api/backups/${other.id}/run`],
      ['GET', `/api/backups/${other.id}/runs`],
    ] as const) {
      const status = await statusOf(path, {
        method,
        cookie: alpha.cookie,
        ...(method === 'GET' ? {} : { json: { name: 'Taken over' } }),
      });
      expect(`${method} ${path} ${String(status)}`).toBe(
        `${method} ${path} ${String(HTTP_STATUS.NOT_FOUND)}`,
      );
    }
    const { runs } = await zeta.api<{ runs: unknown[] }>(`/api/backups/${other.id}/runs`);
    expect(runs).toEqual([]);
  });

  it('backs up the organization’s own data alone, and names it in the manifest', async () => {
    const bucket = `w23-run-${token()}`;
    const destination = await addDestination(alpha.api, bucket);
    const { run } = await alpha.api<{
      run: { outcome: string; manifestKey: string; archiveKey: string };
    }>(`/api/backups/${destination.id}/run`, { method: 'POST' });
    expect(run.outcome).toBe('succeeded');
    const object = async (key: string) => {
      const stored = await fetch(
        `${S3_ORIGIN}/_s3/object?bucket=${bucket}&key=${encodeURIComponent(key)}`,
      );
      return new Uint8Array(await stored.arrayBuffer());
    };
    const manifest = z.parse(
      backupManifestSchema,
      JSON.parse(new TextDecoder().decode(await object(run.manifestKey))),
    );
    expect(manifest.organization.id, 'the organization the manifest names').toBe(
      alpha.organizationId,
    );
    const { body } = readPlainArchive(
      await openArchive(manifest, bytesSource(await object(run.archiveKey)), PASSPHRASE),
    );
    const clientIds = (body.tables['clients'] ?? []).map((row) => row['id']);
    expect(clientIds).toContain(alphaSite.client);
    expect(clientIds).not.toContain(zetaSite.client);
    // Alpha has a client named "Zeta Shared Co" of its own (the migration above
    // made it); none of zeta's records, or its property, is in alpha's backup.
    const text = JSON.stringify(body);
    expect(text).not.toContain('Zeta HQ');
    expect(text).not.toContain(zetaSite.item);
    expect(text).not.toContain(zetaSite.property);
  });

  it('opens no other organization’s sealed secret: a copied value does not open', async () => {
    const own = await addDestination(alpha.api, `w23-seal-a-${token()}`);
    const other = await addDestination(zeta.api, `w23-seal-z-${token()}`);
    await env.DB.prepare(
      `UPDATE backup_destinations SET secret_sealed = (SELECT secret_sealed FROM backup_destinations WHERE id = ?1),
         passphrase_sealed = (SELECT passphrase_sealed FROM backup_destinations WHERE id = ?1) WHERE id = ?2`,
    )
      .bind(own.id, other.id)
      .run();
    const response = await call(`/api/backups/${other.id}/test`, {
      method: 'POST',
      cookie: zeta.cookie,
    });
    expect(response.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
    expect(await response.text()).toContain('does not open with the configured key');
    // And a destination never moves to another organization.
    await expect(
      env.DB.prepare('UPDATE backup_destinations SET organization_id = ?2 WHERE id = ?1')
        .bind(own.id, zeta.organizationId)
        .run(),
    ).rejects.toThrow(/a backup destination belongs to an organization/u);
  });

  it('runs each organization’s due destinations from its own pass of the cron', async () => {
    const own = await addDestination(alpha.api, `w23-cron-a-${token()}`);
    const other = await addDestination(zeta.api, `w23-cron-z-${token()}`);
    const deps: BackupDeps = {
      db: env.DB,
      bucket: env.PHOTOS,
      config: loadConfig(env),
      fetcher: async (request: Request) => await fetch(request),
    };
    const at = new Date('2026-11-20T04:00:00Z');
    expect(await runDueBackups(deps, alpha.organizationId, at)).toBeGreaterThanOrEqual(1);
    const ownRuns = await alpha.api<{ runs: unknown[] }>(`/api/backups/${own.id}/runs`);
    const otherRuns = await zeta.api<{ runs: unknown[] }>(`/api/backups/${other.id}/runs`);
    expect(ownRuns.runs).toHaveLength(1);
    expect(otherRuns.runs).toEqual([]);
  });
});

describe('backups on the paid plans', () => {
  interface Refusal {
    readonly error: string;
    readonly message: string;
    readonly tier: string | null;
  }

  it('refuses adding, changing, testing, and running a destination without the plan, and keeps listing, the history, and removing open', async () => {
    const tenant = await createTenant(`w23b-${token()}`, PASSWORD, { tier: 'starter' });
    const kept = await addDestination(tenant.api, `w23-plan-${token()}`);
    // The organization moves down to the Free plan with the destination in
    // place.
    await setOrganizationColumns(tenant.organizationId, { plan_tier: 'free' });
    const writes: [string, string, unknown][] = [
      ['POST', '/api/backups', destinationInput(`w23-plan-new-${token()}`)],
      ['PATCH', `/api/backups/${kept.id}`, { keep: 3 }],
      ['POST', `/api/backups/${kept.id}/test`, undefined],
      ['POST', `/api/backups/${kept.id}/run`, undefined],
    ];
    for (const [method, path, json] of writes) {
      const response = await call(path, {
        method,
        cookie: tenant.cookie,
        ...(json === undefined ? {} : { json }),
      });
      expect(response.status, `${method} ${path}`).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
      expect(await response.json<Refusal>()).toMatchObject({
        error: 'tier_required',
        tier: 'starter',
        message: expect.stringContaining(
          'Backing up to your own S3 or R2 bucket comes with the Starter plan',
        ),
      });
    }
    const { destinations } = await tenant.api<{ destinations: BackupDestination[] }>(
      '/api/backups',
    );
    expect(destinations.map((destination) => destination.id)).toEqual([kept.id]);
    expect(destinations[0]?.keep, 'the refused change left it as it was').toBe(7);
    const { runs } = await tenant.api<{ runs: unknown[] }>(`/api/backups/${kept.id}/runs`);
    expect(runs, 'the refused run wrote nothing').toEqual([]);
    expect(
      await statusOf(`/api/backups/${kept.id}`, { method: 'DELETE', cookie: tenant.cookie }),
    ).toBe(HTTP_STATUS.NO_CONTENT);
  });

  it('writes nothing on the cron for an organization whose plan lacks backups, until the plan has them again', async () => {
    const tenant = await createTenant(`w23n-${token()}`, PASSWORD, { tier: 'starter' });
    const destination = await addDestination(tenant.api, `w23-night-${token()}`);
    const at = new Date('2026-11-21T04:00:00Z');
    await setOrganizationColumns(tenant.organizationId, { plan_tier: 'free' });
    expect(await runDueBackups(backupDeps(), tenant.organizationId, at)).toBe(0);
    const skipped = await tenant.api<{ runs: unknown[] }>(`/api/backups/${destination.id}/runs`);
    expect(skipped.runs).toEqual([]);
    // Back on a paid plan, the same night's slot still runs: the skip claimed nothing.
    await setOrganizationColumns(tenant.organizationId, { plan_tier: 'starter' });
    expect(await runDueBackups(backupDeps(), tenant.organizationId, at)).toBe(1);
    const ran = await tenant.api<{ runs: { outcome: string }[] }>(
      `/api/backups/${destination.id}/runs`,
    );
    expect(ran.runs.map((run) => run.outcome)).toEqual(['succeeded']);
  });

  it('is on every paid plan and the trial, and not on the Free plan', async () => {
    const tiers = loadConfig(env).tiers;
    expect(
      (['free', 'starter', 'pro', 'business'] as const).map((tier) =>
        tiers?.[tier].features.includes('scheduled_backups'),
      ),
    ).toEqual([false, true, true, true]);
    const trial = await createTenant(`w23t-${token()}`, PASSWORD, {
      tier: 'pro',
      trialEndsAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    await addDestination(trial.api, `w23-trial-${token()}`);
  });
});

describe('the expiry digest across organizations (0126)', () => {
  it('sends a person in two organizations each one’s own digest, and unsubscribes from one alone', async () => {
    const both = await addAccount(alpha.api, `w23-both-${token()}`, PASSWORD, 'user');
    await env.DB.prepare("UPDATE users SET email = 'both@example.test' WHERE id = ?1")
      .bind(both.id)
      .run();
    await env.DB.prepare(
      "INSERT INTO memberships (organization_id, user_id, role, created_at, updated_at) VALUES (?1, ?2, 'user', 'a', 'a')",
    )
      .bind(zeta.organizationId, both.id)
      .run();
    for (const [site, api] of [
      [alphaSite, alpha.api],
      [zetaSite, zeta.api],
    ] as const) {
      const item = await addItem(api, `/api/rooms/${site.room}`, 'switch', 'Due switch', {});
      const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
      await api(`/api/items/${item.id}`, { method: 'PATCH', json: { warrantyEnds: soon } });
    }
    await setSubscription(env.DB, alpha.organizationId, both.id, 'weekly', 'https://a.example');
    await setSubscription(env.DB, zeta.organizationId, both.id, 'weekly', 'https://z.example');
    const { config, sent } = mailCatcher();
    const monday = new Date('2026-11-23T07:00:00Z');
    await sendDueDigests(env.DB, config, alpha.organizationId, monday);
    const ownMail = sent.find((mail) => mail.subject.includes('Tenant w23a'));
    expect(ownMail?.text).toContain('Alpha Shared Co');
    expect(ownMail?.text).not.toContain('Zeta');
    expect(sent.some((mail) => mail.subject.includes('Tenant w23z'))).toBe(false);
    // The link stops alpha's digest; zeta's goes on.
    const link = await unsubscribeToken(loadConfig(env).sessionSecret, {
      userId: both.id,
      organizationId: alpha.organizationId,
    });
    expect(
      await statusOf(`/share/unsubscribe/${link}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'List-Unsubscribe=One-Click',
      }),
    ).toBe(HTTP_STATUS.OK);
    expect(await getSubscription(env.DB, alpha.organizationId, both.id)).toBeNull();
    expect(await getSubscription(env.DB, zeta.organizationId, both.id)).not.toBeNull();
    // A token naming an organization the person is not in changes nothing
    // anywhere.
    const outsider = await addAccount(alpha.api, `w23-out-${token()}`, PASSWORD, 'user');
    await setSubscription(
      env.DB,
      alpha.organizationId,
      outsider.id,
      'monthly',
      'https://a.example',
    );
    const forged = await unsubscribeToken(loadConfig(env).sessionSecret, {
      userId: outsider.id,
      organizationId: zeta.organizationId,
    });
    await call(`/share/unsubscribe/${forged}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    });
    expect(await getSubscription(env.DB, alpha.organizationId, outsider.id)).not.toBeNull();
    // Leaving the organization ends its digest with the membership.
    await env.DB.prepare('DELETE FROM memberships WHERE organization_id = ?1 AND user_id = ?2')
      .bind(zeta.organizationId, both.id)
      .run();
    expect(await getSubscription(env.DB, zeta.organizationId, both.id)).toBeNull();
  });

  it('is on every plan: a Free organization’s member is sent it, and its setting is never the plan’s', async () => {
    const free = await createTenant(`w23d-${token()}`, PASSWORD, { tier: 'free' });
    const site = await createSite(free.api, { client: 'Free Digest Co', property: 'Free HQ' });
    await env.DB.prepare("UPDATE users SET email = 'free-owner@example.test' WHERE id = ?1")
      .bind(free.ownerId)
      .run();
    const item = await addItem(free.api, `/api/rooms/${site.room}`, 'switch', 'Due switch', {});
    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    await free.api(`/api/items/${item.id}`, { method: 'PATCH', json: { warrantyEnds: soon } });
    // The setting is the person's own account, which no plan gates: without mail it says so.
    const setting = await call('/api/users/me/digest', {
      method: 'PUT',
      cookie: free.cookie,
      json: { frequency: 'weekly' },
    });
    expect(setting.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
    expect(await errorCode(setting)).toBe('mail_unavailable');
    await setSubscription(env.DB, free.organizationId, free.ownerId, 'weekly', 'https://f.example');
    const { config, sent } = mailCatcher();
    await sendDueDigests(env.DB, config, free.organizationId, new Date('2026-11-23T07:00:00Z'));
    expect(sent.map((mail) => mail.text).join('\n')).toContain('Free Digest Co');
  });
});

describe('custom asset types across organizations (0141)', () => {
  it('lets two organizations use one name, and refuses it twice within either', async () => {
    const input = {
      name: 'Access point',
      target: 'item',
      fields: customFieldsFixture(),
    };
    const add = async (side: Tenant, name: string, status: number) =>
      await side.api<{ customType: { id: string } }>(
        '/api/custom-types',
        { method: 'POST', json: { ...input, name } },
        status,
      );
    await add(alpha, 'Access point', HTTP_STATUS.CREATED);
    await add(zeta, 'Access point', HTTP_STATUS.CREATED);
    await add(alpha, 'ACCESS POINT', HTTP_STATUS.CONFLICT);
    const { customType } = await add(zeta, 'Camera', HTTP_STATUS.CREATED);
    await zeta.api(
      `/api/custom-types/${customType.id}`,
      { method: 'PATCH', json: { name: 'access point' } },
      HTTP_STATUS.CONFLICT,
    );
    const { types } = await zeta.api<{ types: { name: string }[] }>('/api/custom-types');
    expect(types.map((type) => type.name)).toEqual(['Access point', 'Camera']);
  });
});

describe('the sample client across organizations (0127)', () => {
  it('is one per organization: each adds and removes its own, and the other’s path never sees it', async () => {
    const before = await zeta.api<FirstRun>('/api/first-run');
    await alpha.api('/api/sample-client', { method: 'POST' }, HTTP_STATUS.CREATED);
    expect(await statusOf('/api/sample-client', { method: 'POST', cookie: alpha.cookie })).toBe(
      HTTP_STATUS.CONFLICT,
    );
    expect(await zeta.api<FirstRun>('/api/first-run')).toEqual(before);
    await zeta.api('/api/sample-client', { method: 'POST' }, HTTP_STATUS.CREATED);
    await alpha.api('/api/sample-client', { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const zetaAfter = await zeta.api<FirstRun>('/api/first-run');
    expect(zetaAfter.sample).not.toBeNull();
    const alphaAfter = await alpha.api<FirstRun>('/api/first-run');
    expect(alphaAfter.sample).toBeNull();
    await zeta.api('/api/sample-client', { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });
});

describe('the MCP server across organizations and plans', () => {
  it('answers each organization’s token from its own records alone', async () => {
    const alphaToken = await mintToken(alpha.api, 'alpha ai', 'read');
    const clients = await callTool(alphaToken, 'list_clients', {});
    expect(clients.raw).toContain(alphaSite.client);
    expect(clients.raw).not.toContain(zetaSite.client);
    const search = await callTool(alphaToken, 'search', { query: 'Zeta' });
    expect(search.raw).not.toContain(zetaSite.client);
    expect(search.raw).not.toContain(zetaSite.item);
    const device = await callTool(alphaToken, 'get_device', { device_id: zetaSite.item });
    expect(device.isError).toBe(true);
    expect(device.raw).not.toContain('Zeta HQ');
    const client = await callTool(alphaToken, 'get_client', { client_id: zetaSite.client });
    expect(client.isError).toBe(true);
  });

  it('is Pro and above: a Pro organization’s token connects, a Starter organization’s is refused', async () => {
    const pro = await createTenant(`w23p-${token()}`, PASSWORD, { tier: 'pro' });
    const proToken = await mintToken(pro.api, 'pro ai', 'read');
    const listed = await callTool(proToken, 'list_clients', {});
    expect(listed.isError).toBe(false);
    // A token minted on Pro stops reaching the server the moment the plan lacks
    // it. Starter lacks API tokens too, which the guard names first; the MCP
    // route's own line is held in worker/http/plan.test.ts.
    await setOrganizationColumns(pro.organizationId, { plan_tier: 'starter' });
    const refused = await call('/api/mcp', {
      method: 'POST',
      bearer: proToken,
      headers: { Accept: 'application/json, text/event-stream' },
      json: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    expect(refused.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    expect(await errorCode(refused)).toBe('tier_required');
  });

  it('refuses a field seat’s token at the MCP endpoint by the field boundary', async () => {
    const pro = await createTenant(`w23f-${token()}`, PASSWORD, { tier: 'pro' });
    const tech = await addAccount(pro.api, `w23-tech-${token()}`, PASSWORD, 'user');
    const techToken = await mintToken(
      apiClient(await signInAs(tech.username, PASSWORD)),
      'tech ai',
      'read',
    );
    await pro.api(`/api/users/${tech.id}`, { method: 'PATCH', json: { role: 'field' } });
    const refused = await call('/api/mcp', {
      method: 'POST',
      bearer: techToken,
      headers: { Accept: 'application/json, text/event-stream' },
      json: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    expect(refused.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await refused.text()).toContain(FIELD_REFUSAL);
  });
});

describe('where an import came from, read on the Worker', () => {
  let free: Tenant;
  let freeSite: Site;

  beforeAll(async () => {
    free = await createTenant(`w23i-${token()}`, PASSWORD, { tier: 'free' });
    freeSite = await createSite(free.api, { client: 'Free Co', property: 'Free HQ' });
  });

  const device = { type: 'switch', name: 'Core', make: '', model: '', serial: '', macAddress: '' };

  /** A device import into the Free organization's room, read as a spreadsheet with these columns. */
  async function send(columns: string[]): Promise<Response> {
    return await call(`/api/rooms/${freeSite.room}/import`, {
      method: 'POST',
      cookie: free.cookie,
      json: { source: 'generic', rows: [device], fileName: 'devices.csv', columns },
    });
  }

  /** The status a migration start on `path` with `source` gets, as the Free organization. */
  async function startStatus(path: string, source: string): Promise<number> {
    return await statusOf(path, {
      method: 'POST',
      cookie: free.cookie,
      json: { source, fileName: 'x.csv', asOf: '2026-11-01' },
    });
  }

  it('refuses an IT Glue export read as a spreadsheet, by its columns, and takes a real spreadsheet', async () => {
    const itGlue = await send(['Name', 'Configuration Type', 'Organization', 'Primary IP']);
    expect(itGlue.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    expect(await itGlue.text()).toContain(
      'Importing from IT Glue, Hudu, or Passportal comes with the Starter plan',
    );
    const spreadsheet = await send(['Name', 'Type', 'IP Address']);
    expect(spreadsheet.status).toBe(HTTP_STATUS.OK);
  });

  it('refuses a Hudu export sent to a property’s spreadsheet import, by its columns', async () => {
    const response = await call(`/api/properties/${freeSite.property}/import`, {
      method: 'POST',
      cookie: free.cookie,
      json: {
        kind: 'rooms',
        rows: [{ name: 'Lobby' }],
        fileName: 'assets.csv',
        columns: ['Name', 'Primary Serial', 'Primary MAC', 'Asset Layout'],
      },
    });
    expect(response.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    expect(await errorCode(response)).toBe('tier_required');
  });

  it('holds each migration route to its importers, and an IT Glue or Hudu importer to the plan', async () => {
    const intoClient = `/api/clients/${freeSite.client}/imports`;
    expect(await startStatus('/api/imports', 'fing')).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await startStatus(intoClient, 'itglue-export')).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await startStatus('/api/imports', 'itglue-export')).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    expect(await startStatus(intoClient, 'hudu-passwords')).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    expect(await startStatus(intoClient, 'bitwarden-csv')).toBe(HTTP_STATUS.CREATED);
    // A cloud or PSA snapshot is no documentation product's: every plan imports it.
    expect(await startStatus(intoClient, 'm365-snapshot')).toBe(HTTP_STATUS.CREATED);
    expect(await startStatus('/api/imports', 'syncro-snapshot')).toBe(HTTP_STATUS.CREATED);
  });

  it('imports every password manager and a password spreadsheet on the Free plan, and holds Passportal to the paid plans', async () => {
    // An organization of its own, so these starts count against nobody else's
    // hourly imports.
    const own = await createTenant(`w23pm-${token()}`, PASSWORD, { tier: 'free' });
    const ownSite = await createSite(own.api, { client: 'Vault Co', property: 'Vault HQ' });
    const intoClient = `/api/clients/${ownSite.client}/imports`;
    const start = async (path: string, source: string): Promise<Response> =>
      await call(path, {
        method: 'POST',
        cookie: own.cookie,
        json: { source, fileName: 'export.csv', asOf: '2026-11-01' },
      });
    const everyPlan = [
      '1password-1pux',
      '1password-csv',
      'bitwarden-json',
      'bitwarden-csv',
      'keeper-json',
      'keeper-csv',
      'lastpass-csv',
      'generic-passwords',
    ];
    const statuses: number[] = [];
    for (const source of everyPlan) {
      const response = await start(intoClient, source);
      statuses.push(response.status);
    }
    expect(statuses).toEqual(everyPlan.map(() => HTTP_STATUS.CREATED));
    const passportal = await start(intoClient, 'passportal-csv');
    expect(passportal.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    expect(await passportal.json<{ error: string; tier: string | null }>()).toMatchObject({
      error: 'tier_required',
      tier: 'starter',
    });
    // Filed by the client each login names, Passportal's export is still Passportal's.
    const accountWide = await start('/api/imports', 'passportal-csv');
    expect(accountWide.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    // A Passportal export read by hand as a device spreadsheet is known by its id column.
    const asDevices = await call(`/api/rooms/${ownSite.room}/import`, {
      method: 'POST',
      cookie: own.cookie,
      json: {
        source: 'generic',
        rows: [device],
        fileName: 'devices.csv',
        columns: ['Passportal ID', 'Client Name', 'Credential', 'Username'],
      },
    });
    expect(asDevices.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    const starter = await createTenant(`w23pp-${token()}`, PASSWORD, { tier: 'starter' });
    const starterSite = await createSite(starter.api, { client: 'Paid Co', property: 'Paid HQ' });
    const paid = await call(`/api/clients/${starterSite.client}/imports`, {
      method: 'POST',
      cookie: starter.cookie,
      json: { source: 'passportal-csv', fileName: 'export.csv', asOf: '2026-11-01' },
    });
    expect(paid.status).toBe(HTTP_STATUS.CREATED);
  });

  it('refuses a chunk that is not what its batch’s importer makes', async () => {
    const { batch } = await free.api<{ batch: { id: string } }>(
      `/api/clients/${freeSite.client}/imports`,
      {
        method: 'POST',
        json: { source: 'generic-passwords', fileName: 'p.csv', asOf: '2026-11-01' },
      },
      HTTP_STATUS.CREATED,
    );
    const chunk = (rows: unknown[]) =>
      call(`/api/imports/${batch.id}/rows`, {
        method: 'POST',
        cookie: free.cookie,
        json: { offset: 0, rows },
      });
    const vault = { kind: 'vault', label: 'Router', username: 'admin', password: 'p' };
    // IT Glue's own ids say whose export this is, whatever the batch was called.
    const borrowed = await chunk([{ ...vault, link: 'itglue:configuration:512' }]);
    expect(borrowed.status, 'a password export carrying IT Glue’s ids').toBe(
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(await borrowed.text()).toContain('These rows come from an export of IT Glue');
    // A password export makes logins and their clients, never an export's records.
    const property = await chunk([{ kind: 'property', ref: 'p:1', name: 'A fourth site' }]);
    expect(property.status, 'a password export carrying a property').toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await property.text()).toContain('A password export carries logins and their clients');
    const accepted = await chunk([vault]);
    expect(accepted.status).toBe(HTTP_STATUS.OK);
    // Files come with a full export alone.
    const files = await call(`/api/imports/${batch.id}/files`, {
      method: 'POST',
      cookie: free.cookie,
      body: new Uint8Array([1, 2, 3]),
    });
    expect(files.status).toBe(HTTP_STATUS.BAD_REQUEST);
    // A device import's batch takes no chunks at all.
    const { batchId } = await free.api<{ batchId: string }>(
      `/api/rooms/${freeSite.room}/import`,
      { method: 'POST', json: { source: 'fing', rows: [device] } },
      HTTP_STATUS.OK,
    );
    const sent = await call(`/api/imports/${batchId}/rows`, {
      method: 'POST',
      cookie: free.cookie,
      json: { offset: 1, rows: [{ kind: 'client', ref: 'c:1', name: 'Smuggled' }] },
    });
    expect(sent.status).toBe(HTTP_STATUS.BAD_REQUEST);
  });

  it('stops an IT Glue migration the moment the plan no longer includes it', async () => {
    const starter = await createTenant(`w23s-${token()}`, PASSWORD, { tier: 'starter' });
    const { batch } = await starter.api<{ batch: { id: string } }>(
      '/api/imports',
      { method: 'POST', json: { source: 'itglue-export', fileName: 'x.zip', asOf: '2026-11-01' } },
      HTTP_STATUS.CREATED,
    );
    await setOrganizationColumns(starter.organizationId, { plan_tier: 'free' });
    const response = await call(`/api/imports/${batch.id}/rows`, {
      method: 'POST',
      cookie: starter.cookie,
      json: {
        offset: 0,
        rows: [{ kind: 'client', ref: 'itglue:organization:1', name: 'Late Co' }],
      },
    });
    expect(response.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
  });
});

describe('the property cap on what makes a property', () => {
  it('holds a templated property and the sample client to the Free plan’s three', async () => {
    const free = await createTenant(`w23c-${token()}`, PASSWORD, { tier: 'free' });
    const site = await createSite(free.api, { client: 'Capped Co', property: 'One' });
    await addProperty(free.api, site.client, 'Two');
    await addProperty(free.api, site.client, 'Three');
    const templated = await call(`/api/clients/${site.client}/properties/from-template`, {
      method: 'POST',
      cookie: free.cookie,
      json: {
        template: 'small-office',
        property: {
          name: 'Four',
          kind: 'business',
          addressLine1: '',
          addressLine2: '',
          city: '',
          region: '',
          postalCode: '',
        },
      },
    });
    expect(templated.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    expect(await errorCode(templated)).toBe('property_limit');
    const sample = await call('/api/sample-client', { method: 'POST', cookie: free.cookie });
    expect(sample.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    expect(await errorCode(sample)).toBe('property_limit');
  });
});
