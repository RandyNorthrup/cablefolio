// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  BYTES_PER_MEBIBYTE,
  FORM_BODY_MAX_BYTES,
  HTTP_STATUS,
  IMPORT_CHUNK_ROWS,
} from '../shared/constants.ts';
import {
  addAccount,
  type ApiClient,
  apiClient,
  call,
  errorCode,
  login,
  objectKeys,
  signInAs,
  tokenClient,
} from './helpers.ts';
import { addRoom, createSite, nodeHistory, type Site } from './site.ts';
import type { ApiTokenCreated } from '../shared/schemas/api-token.ts';
import type { AuditList } from '../shared/schemas/audit.ts';
import type {
  ImportBatch,
  ImportBatchPage,
  ImportDecisionResult,
  ImportProvenance,
  MigrationChunkResult,
} from '../shared/schemas/import-batch.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { Property } from '../shared/schemas/property.ts';
import type { VaultList, VaultReveal } from '../shared/schemas/vault.ts';

// The import review queue and the migrations that fill it against the real
// Worker: a batch's rows are matched before anything is made, a match is never
// written over but proposed, every row says what became of it, a password is
// sealed the moment it arrives and never appears anywhere in the clear, and a
// person's decision verifies a record, applies a change through the record's
// own edit, or removes what the import made — never what it did not.

const AS_OF = '2026-11-01';
const PASSWORD = 'Imported-P@ss-never-in-the-clear-91c';
const SEED = 'JBSWY3DPEHPK3PXP';
const SCOPED_PASSWORD = 'harbour-lantern-phrase-4';

let api: ApiClient;
let site: Site;

async function startBatch(source: string, clientId?: string): Promise<ImportBatch> {
  const path = clientId === undefined ? '/api/imports' : `/api/clients/${clientId}/imports`;
  const { batch } = await api<{ batch: ImportBatch }>(
    path,
    { method: 'POST', json: { source, fileName: 'export.zip', asOf: AS_OF } },
    HTTP_STATUS.CREATED,
  );
  return batch;
}

async function send(
  batchId: string,
  offset: number,
  rows: readonly unknown[],
): Promise<MigrationChunkResult> {
  return await api<MigrationChunkResult>(`/api/imports/${batchId}/rows`, {
    method: 'POST',
    json: { offset, rows },
  });
}

async function page(batchId: string, filter = 'all'): Promise<ImportBatchPage> {
  return await api<ImportBatchPage>(`/api/imports/${batchId}?filter=${filter}`);
}

/** Every row of a batch's first page, in file order. */
async function rowsOf(batchId: string) {
  const { rows } = await page(batchId);
  return rows;
}

/** A node's history as one text, for what it must and must not say. */
async function historyText(type: 'clients' | 'items', id: string): Promise<string> {
  const lines = await nodeHistory(api, type, id);
  return lines.join('\n');
}

/** The status a request answers with, signed in as the cookie's account. */
async function statusOf(path: string, cookie: string): Promise<number> {
  const response = await call(path, { cookie });
  return response.status;
}

async function decide(batchId: string, body: unknown): Promise<ImportDecisionResult> {
  return await api<ImportDecisionResult>(`/api/imports/${batchId}/decide`, {
    method: 'POST',
    json: body,
  });
}

/** The queue row at a position of a batch. */
async function rowAt(batchId: string, position: number) {
  const rows = await rowsOf(batchId);
  const found = rows.find((row) => row.position === position);
  if (found === undefined) {
    throw new Error(`no row at ${String(position)}`);
  }
  return found;
}

async function auditDetails(action: string): Promise<string[]> {
  const { events } = await api<AuditList>(`/api/audit?action=${action}`);
  return events.map((event) => event.detail);
}

const device = (overrides: Record<string, unknown>) => ({
  kind: 'item',
  type: 'switch',
  name: '',
  make: '',
  model: '',
  serial: '',
  ipAddress: '',
  macAddress: '',
  firmware: '',
  ...overrides,
});

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Queue Co', property: 'HQ', item: 'Core switch' });
  await api(`/api/items/${site.item}`, {
    method: 'PATCH',
    json: { macAddress: 'aa:bb:cc:00:10:01', model: 'USW-24' },
  });
  await api(`/api/properties/${site.property}`, {
    method: 'PATCH',
    json: { addressLine1: '1 Main St', city: 'Springfield' },
  });
});

beforeEach(async () => {
  // Each test starts several imports; the hourly allowance is not what is under test here.
  await env.DB.prepare("DELETE FROM login_attempts WHERE kind = 'import'").run();
});

describe('an account-wide migration', () => {
  it('matches what the map holds, makes the rest, and keeps every row with what became of it', async () => {
    const batch = await startBatch('itglue-export');
    expect(batch).toMatchObject({ clientId: null, source: 'itglue-export', asOf: AS_OF });
    const first = await send(batch.id, 0, [
      { kind: 'client', ref: 'org:1', name: ' queue co ' },
      { kind: 'client', ref: 'org:2', name: 'Fresh Org' },
      {
        kind: 'property',
        ref: 'loc:1',
        parent: 'org:1',
        name: 'hq',
        addressLine1: '9 Side St',
        city: 'Springfield',
      },
      { kind: 'property', ref: 'loc:2', parent: 'org:2', name: 'Main office', city: 'Shelbyville' },
    ]);
    expect(first.outcomes.map((outcome) => outcome.action)).toEqual([
      'same',
      'create',
      'change',
      'create',
    ]);
    const second = await send(batch.id, 4, [
      { kind: 'contact', parent: 'loc:2', name: 'Nora Diaz', role: 'Office manager' },
      device({
        ref: 'cfg:1',
        parent: 'loc:2',
        name: 'Front desk AP',
        type: 'access_point',
        macAddress: 'aa:bb:cc:00:20:01',
      }),
      // The site's own switch by its MAC: what differs is proposed, never written.
      device({ parent: 'loc:1', name: 'Core', model: 'USW-48', macAddress: 'AA-BB-CC-00-10-01' }),
      {
        kind: 'article',
        parent: 'org:2',
        title: 'Reboot order',
        body: '## Steps\n\n1. Modem\n2. Firewall',
        folder: 'Runbooks',
      },
      {
        kind: 'record',
        parent: 'org:2',
        recordKind: 'domain',
        name: 'fresh.example',
        identifier: '',
        expiresOn: '2027-03-01',
        renewalNotes: '',
      },
      { kind: 'vlan', parent: 'org:2', tag: 10, name: 'Staff', subnet: '10.0.10.0/24' },
      { kind: 'note', parent: 'org:2', text: 'Quick notes: alarm code is with the office manager' },
      { kind: 'room', ref: 'room:2', parent: 'loc:2', name: 'Imported — to sort' },
      { kind: 'rack', ref: 'rack:2', parent: 'room:2', name: 'Comms', units: 12, role: '' },
      device({
        parent: 'loc:2',
        rack: 'rack:2',
        name: 'Edge firewall',
        type: 'firewall',
        units: 1,
      }),
      { kind: 'printer', name: 'Not a kind' },
      { kind: 'property', parent: 'org:99', name: 'Nowhere' },
    ]);
    expect(second.outcomes.map((outcome) => [outcome.position, outcome.action])).toEqual([
      [4, 'create'],
      [5, 'create'],
      [6, 'change'],
      [7, 'create'],
      [8, 'create'],
      [9, 'create'],
      [10, 'create'],
      [11, 'create'],
      [12, 'create'],
      [13, 'create'],
      [14, 'skip'],
      [15, 'skip'],
    ]);
    expect(second.outcomes[10]?.detail).toContain('kind');
    expect(second.outcomes[10]?.label).toBe('Not a kind');
    expect(second.outcomes[11]?.detail).toBe('Nothing earlier in the file is org:99');
    expect(second.counts).toMatchObject({
      total: 16,
      pending: 13,
      changes: 2,
      same: 1,
      skipped: 2,
    });

    // The existing client was used, not doubled; the new one exists with its property.
    const { clients } = await api<{ clients: { id: string; name: string }[] }>('/api/clients');
    expect(clients.filter((client) => client.name.toLowerCase() === 'queue co')).toHaveLength(1);
    const fresh = clients.find((client) => client.name === 'Fresh Org');
    expect(fresh).toBeDefined();
    // A device the export places at a site but in no room waits unplaced in that property.
    const listed = await rowsOf(batch.id);
    const front = listed.find((row) => row.label === 'Front desk AP');
    const { item: ap } = await api<{ item: Item }>(`/api/items/${front?.targetId ?? ''}`);
    expect(ap).toMatchObject({ roomId: null, rackId: null, macAddress: 'aa:bb:cc:00:20:01' });
    // Nothing the map held was written over.
    const { item: core } = await api<{ item: Item }>(`/api/items/${site.item}`);
    expect(core).toMatchObject({ name: 'Core switch', model: 'USW-24' });
    const { property: hq } = await api<{ property: Property }>(`/api/properties/${site.property}`);
    expect(hq.addressLine1).toBe('1 Main St');
    const proposal = await rowAt(batch.id, 6);
    expect(proposal.changes.map((change) => [change.label, change.before, change.after])).toEqual([
      ['Name', 'Core switch', 'Core'],
      ['Model', 'USW-24', 'USW-48'],
    ]);
    const moved = await rowAt(batch.id, 2);
    expect(moved.changes).toEqual([
      {
        key: 'addressLine1',
        label: 'Address',
        before: '1 Main St',
        after: '9 Side St',
        secret: false,
      },
    ]);
    // The pending filter lists what waits, and each row knows its record is there.
    const pending = await page(batch.id, 'pending');
    expect(pending.matching).toBe(13);
    expect(pending.rows.every((row) => row.exists)).toBe(true);
    expect(await auditDetails('import_started')).toContain(
      'IT Glue export · export.zip, as of 2026-11-01',
    );
  });

  it('answers a chunk sent twice from what it already did, making nothing twice', async () => {
    const batch = await startBatch('hudu-export');
    const rows = [{ kind: 'client', ref: 'company:7', name: 'Twice Co' }];
    const once = await send(batch.id, 0, rows);
    const again = await send(batch.id, 0, rows);
    expect(again.outcomes).toEqual(once.outcomes);
    const { clients } = await api<{ clients: { name: string }[] }>('/api/clients');
    expect(clients.filter((client) => client.name === 'Twice Co')).toHaveLength(1);
    expect(again.counts.total).toBe(1);
  });

  it('skips a row under an archived client, one whose parent was skipped, and a chunk too large', async () => {
    const archived = await createSite(api, { client: 'Shelved Co' });
    await api(`/api/clients/${archived.client}/archive`, { method: 'POST' });
    const batch = await startBatch('itglue-export');
    const result = await send(batch.id, 0, [
      { kind: 'client', ref: 'org:a', name: 'Shelved Co' },
      { kind: 'contact', parent: 'org:a', name: 'Archie' },
      { kind: 'client', ref: 'org:b', name: '' },
      { kind: 'contact', parent: 'org:b', name: 'Orphan' },
    ]);
    expect(result.outcomes.map((outcome) => outcome.action)).toEqual([
      'same',
      'skip',
      'skip',
      'skip',
    ]);
    expect(result.outcomes[1]?.detail).toBe(
      'Shelved Co is archived; unarchive it to import into it',
    );
    expect(result.outcomes[3]?.detail).toMatch(/was skipped, so this row has nowhere to go/u);
    const tooMany = Array.from({ length: IMPORT_CHUNK_ROWS + 1 }, (_, index) => ({
      kind: 'client',
      name: `Bulk ${String(index)}`,
    }));
    const refused = await call(`/api/imports/${batch.id}/rows`, {
      method: 'POST',
      cookie: await login(),
      json: { offset: 4, rows: tooMany },
    });
    expect(refused.status).toBe(HTTP_STATUS.BAD_REQUEST);
  });
});

describe('passwords into the sealed vault', () => {
  it('seals every password on arrival, so no value is in the queue, the history, or the audit log', async () => {
    // A login tied to a device arrives with the device in a full export; a
    // password export carries logins and their clients alone (saas: the Worker
    // refuses any other row in one, worker/routes/imports.ts).
    const batch = await startBatch('itglue-export');
    const result = await send(batch.id, 0, [
      { kind: 'client', ref: 'org', name: 'Queue Co' },
      { kind: 'property', ref: 'site', parent: 'org', name: 'HQ' },
      device({ ref: 'dev', parent: 'site', name: 'Core', macAddress: 'aa:bb:cc:00:10:01' }),
      {
        kind: 'vault',
        parent: 'org',
        label: 'Router admin',
        category: 'other',
        username: 'admin',
        password: PASSWORD,
        totpSeed: SEED,
        notes: 'Imported from a folder',
        link: 'dev',
      },
      {
        kind: 'vault',
        parent: 'org',
        label: 'Bad seed',
        username: 'x',
        password: 'p',
        totpSeed: 'not base32!',
      },
    ]);
    expect(result.outcomes.map((outcome) => outcome.action)).toEqual([
      'same',
      'same',
      'change',
      'create',
      'skip',
    ]);
    expect(result.outcomes[4]?.detail).toMatch(/base32/u);
    const { entries } = await api<VaultList>(`/api/clients/${site.client}/vault`);
    const entry = entries.find((one) => one.label === 'Router admin');
    // The list says the entry is imported and not yet verified, and links to its batch.
    expect(entry).toMatchObject({ username: 'admin', importBatchId: batch.id });
    // Nowhere but the sealed column holds the password, and that holds no plaintext.
    const dump = JSON.stringify(
      await env.DB.prepare('SELECT * FROM import_rows WHERE batch_id = ?1').bind(batch.id).all(),
    );
    expect(dump).not.toContain(PASSWORD);
    const sealed = await env.DB.prepare('SELECT sealed FROM client_credentials WHERE id = ?1')
      .bind(entry?.id ?? '')
      .first<{ sealed: string }>();
    expect(sealed?.sealed).not.toContain(PASSWORD);
    expect(await historyText('clients', site.client)).not.toContain(PASSWORD);
    const started = await auditDetails('import_started');
    expect(started.join('\n')).not.toContain(PASSWORD);
    // The export tied the login to the device, so the entry is related to it.
    const { relationships } = await api<{ relationships: { other: { name: string } }[] }>(
      `/api/annotations/vault/${entry?.id ?? ''}/relationships`,
    );
    expect(relationships.map((relationship) => relationship.other.name)).toEqual(['Core switch']);
    // The reveal audit applies from the first moment.
    const reveal = await api<VaultReveal>(`/api/vault/${entry?.id ?? ''}/reveal`);
    expect(reveal.secret).toMatchObject({ password: PASSWORD, totpSeed: SEED });
    expect(reveal.totp).not.toBeNull();
    expect(await auditDetails('vault_revealed')).toContain('Router admin (Other)');
  });

  it('proposes a different password for a login already in the vault, and applies only what it names', async () => {
    const { entry } = await api<{ entry: { id: string } }>(
      `/api/clients/${site.client}/vault`,
      {
        method: 'POST',
        json: {
          label: 'ISP portal',
          category: 'isp',
          username: 'ops',
          password: 'old-password',
          totpSeed: '',
          notes: 'typed before',
        },
      },
      HTTP_STATUS.CREATED,
    );
    const batch = await startBatch('lastpass-csv', site.client);
    const result = await send(batch.id, 0, [
      {
        kind: 'vault',
        label: 'isp portal',
        username: 'OPS',
        password: 'new-password',
        category: 'isp',
      },
      {
        kind: 'vault',
        label: 'ISP portal',
        username: 'ops',
        password: 'old-password',
        category: 'isp',
      },
    ]);
    // The second row says nothing the entry does not already hold.
    expect(result.outcomes.map((outcome) => outcome.action)).toEqual(['change', 'same']);
    const proposal = await rowAt(batch.id, 0);
    expect(proposal.changes).toEqual([
      { key: 'password', label: 'Password', before: '', after: '', secret: true },
    ]);
    expect(await decide(batch.id, { decision: 'accept', rowIds: [proposal.id] })).toMatchObject({
      decided: 1,
      refused: [],
    });
    const reveal = await api<VaultReveal>(`/api/vault/${entry.id}/reveal`);
    expect(reveal.secret).toEqual({
      password: 'new-password',
      totpSeed: '',
      notes: 'typed before',
    });
  });

  it('leaves a login alone that somebody edited after the import proposed another password for it', async () => {
    const login = {
      label: 'Camera NVR',
      category: 'other',
      username: 'ops',
      password: 'old-password',
      totpSeed: '',
      notes: '',
    };
    const { entry } = await api<{ entry: { id: string } }>(
      `/api/clients/${site.client}/vault`,
      { method: 'POST', json: login },
      HTTP_STATUS.CREATED,
    );
    const batch = await startBatch('lastpass-csv', site.client);
    await send(batch.id, 0, [
      { kind: 'vault', label: login.label, username: 'ops', password: 'the-files-password' },
    ]);
    const proposal = await rowAt(batch.id, 0);
    expect(proposal.action).toBe('change');
    // The password is changed on the device, and in the vault, before anyone reviews the import.
    await api(`/api/vault/${entry.id}`, {
      method: 'PUT',
      json: { ...login, password: 'changed-since' },
    });
    const refused = await decide(batch.id, { decision: 'accept', rowIds: [proposal.id] });
    expect(refused.decided).toBe(0);
    expect(refused.refused[0]?.reason).toBe(
      'Camera NVR was edited after the import; reject this change and edit by hand',
    );
    const reveal = await api<VaultReveal>(`/api/vault/${entry.id}/reveal`);
    expect(reveal.secret.password).toBe('changed-since');
  });
});

describe('deciding on a batch', () => {
  it('verifies a record on accept, with a history row on it and one audit row for the decision', async () => {
    const batch = await startBatch('itglue-export');
    await send(batch.id, 0, [{ kind: 'client', ref: 'org', name: 'Verify Co' }]);
    const row = await rowAt(batch.id, 0);
    const result = await decide(batch.id, { decision: 'accept', rowIds: [row.id] });
    expect(result).toMatchObject({ decided: 1, remaining: 0, counts: { accepted: 1, pending: 0 } });
    const history = await nodeHistory(api, 'clients', row.targetId);
    expect(history).toContain(
      'import_verified: Client verified: Verify Co — from IT Glue export · export.zip, as of 2026-11-01',
    );
    expect(await auditDetails('import_decided')).toContain(
      'Accepted 1 row of IT Glue export · export.zip, as of 2026-11-01',
    );
    // A decided row is not decided again.
    expect(await decide(batch.id, { decision: 'reject', rowIds: [row.id] })).toMatchObject({
      decided: 0,
    });
    const settled = await rowAt(batch.id, 0);
    expect(settled.state).toBe('accepted');
  });

  it('stamps an accepted device as last verified by the person’s name, as the audit walk does', async () => {
    const batch = await startBatch('hudu-export');
    await send(batch.id, 0, [
      { kind: 'client', ref: 'c', name: 'Stamp Co' },
      { kind: 'property', ref: 'p', parent: 'c', name: 'Stamp depot' },
      device({ parent: 'p', name: 'Stamp switch', macAddress: 'aa:bb:cc:00:30:77' }),
    ]);
    const row = await rowAt(batch.id, 2);
    await decide(batch.id, { decision: 'accept', rowIds: [row.id] });
    const { item } = await api<{ item: Item }>(`/api/items/${row.targetId}`);
    expect(item.verifiedAt).not.toBeNull();
    expect(item.verifiedBy).toBe('tester');
  });

  it('removes a rejected record with what the import filed under it, and settles those rows too', async () => {
    const batch = await startBatch('hudu-export');
    await send(batch.id, 0, [
      { kind: 'client', ref: 'c', name: 'Reject Co' },
      { kind: 'property', ref: 'p', parent: 'c', name: 'Depot' },
      device({ parent: 'p', name: 'Depot switch', macAddress: 'aa:bb:cc:00:30:01' }),
    ]);
    const property = await rowAt(batch.id, 1);
    const result = await decide(batch.id, { decision: 'reject', rowIds: [property.id] });
    expect(result).toMatchObject({ decided: 1, refused: [] });
    expect(await statusOf(`/api/properties/${property.targetId}`, await login())).toBe(
      HTTP_STATUS.NOT_FOUND,
    );
    // The device went with its property, so its row is settled as rejected.
    const rows = await rowsOf(batch.id);
    expect(rows.map((row) => [row.position, row.state, row.exists])).toEqual([
      [0, 'pending', true],
      [1, 'rejected', false],
      [2, 'rejected', false],
    ]);
    expect(await nodeHistory(api, 'clients', rows[0]?.targetId ?? '')).toContain(
      'deleted: Removed with 1 device (import rejected)',
    );
  });

  it('refuses to reject a record that holds something the import did not bring', async () => {
    const batch = await startBatch('itglue-export');
    await send(batch.id, 0, [
      { kind: 'client', ref: 'c', name: 'Held Co' },
      { kind: 'property', ref: 'p', parent: 'c', name: 'Annex' },
    ]);
    const property = await rowAt(batch.id, 1);
    await addRoom(api, property.targetId, 'Hand-made room');
    const result = await decide(batch.id, { decision: 'reject', rowIds: [property.id] });
    expect(result.decided).toBe(0);
    expect(result.refused[0]?.reason).toBe(
      'Annex holds 1 record this import did not bring or that a person has verified; move or remove it first',
    );
    const waiting = await rowAt(batch.id, 1);
    expect(waiting.state).toBe('pending');
  });

  it('refuses to delete a record a person has edited since, for the kinds no recycle bin keeps', async () => {
    const batch = await startBatch('itglue-export');
    await send(batch.id, 0, [
      { kind: 'client', ref: 'c', name: 'Edited Co' },
      { kind: 'contact', parent: 'c', name: 'Pat Edited' },
      { kind: 'contact', parent: 'c', name: 'Sam Untouched' },
    ]);
    const edited = await rowAt(batch.id, 1);
    const untouched = await rowAt(batch.id, 2);
    await api(`/api/contacts/${edited.targetId}`, { method: 'PATCH', json: { phone: '555-0100' } });
    const result = await decide(batch.id, {
      decision: 'reject',
      rowIds: [edited.id, untouched.id],
    });
    expect(result.decided).toBe(1);
    expect(result.refused).toEqual([
      {
        rowId: edited.id,
        label: 'Pat Edited',
        reason: 'Pat Edited was edited after the import; remove it by hand if it should not stay',
      },
    ]);
    const client = await rowAt(batch.id, 0);
    const { contacts } = await api<{ contacts: { name: string }[] }>(
      `/api/clients/${client.targetId}/contacts`,
    );
    expect(contacts.map((contact) => contact.name)).toEqual(['Pat Edited']);
  });

  it('decides nothing on a record that is archived by now, or another client’s', async () => {
    const batch = await startBatch('itglue-export');
    await send(batch.id, 0, [
      { kind: 'client', ref: 'c', name: 'Moved Co' },
      { kind: 'property', ref: 'p', parent: 'c', name: 'Moved depot' },
      device({ parent: 'p', name: 'Moved switch', macAddress: 'aa:bb:cc:00:30:91' }),
    ]);
    const client = await rowAt(batch.id, 0);
    const property = await rowAt(batch.id, 1);
    const moved = await rowAt(batch.id, 2);
    await api(`/api/properties/${property.targetId}/archive`, { method: 'POST' });
    for (const decision of ['accept', 'reject']) {
      const { refused } = await decide(batch.id, { decision, rowIds: [moved.id] });
      expect(refused.map((entry) => entry.reason)).toEqual([
        expect.stringContaining('“Moved depot” is archived and read-only'),
      ]);
    }
    await api(`/api/properties/${property.targetId}/unarchive`, { method: 'POST' });

    // An import into one client, decided by an account limited to that client.
    const own = await startBatch('m365-snapshot', client.targetId);
    await send(own.id, 0, [
      { kind: 'property', ref: 'm365:p', name: 'Handed over' },
      device({ parent: 'm365:p', name: 'Theirs now', macAddress: 'aa:bb:cc:00:30:92' }),
    ]);
    const handedOver = await rowAt(own.id, 0);
    const theirs = await rowAt(own.id, 1);
    await api(`/api/properties/${handedOver.targetId}/move`, {
      method: 'POST',
      json: { clientId: site.client },
    });
    const limited = await addAccount(api, 'movedimporter', SCOPED_PASSWORD, 'user');
    await api(`/api/users/${limited.id}`, {
      method: 'PATCH',
      json: { clientScope: client.targetId },
    });
    const scoped = apiClient(await signInAs('movedimporter', SCOPED_PASSWORD));
    const { refused } = await scoped<ImportDecisionResult>(`/api/imports/${own.id}/decide`, {
      method: 'POST',
      json: { decision: 'reject', rowIds: [theirs.id] },
    });
    expect(refused[0]?.reason).toBe('It has been moved to another client since');
    expect(await statusOf(`/api/items/${theirs.targetId}`, await login())).toBe(HTTP_STATUS.OK);
  });

  it('applies an accepted change through the record’s own edit, and refuses one the record has moved past', async () => {
    const batch = await startBatch('itglue-export');
    await send(batch.id, 0, [
      { kind: 'client', ref: 'c', name: 'Queue Co' },
      { kind: 'property', parent: 'c', name: 'HQ', postalCode: '62704' },
      device({ parent: 'c', name: 'Renamed core', macAddress: 'aa:bb:cc:00:10:01' }),
    ]);
    const property = await rowAt(batch.id, 1);
    expect(property.action).toBe('change');
    expect(await decide(batch.id, { decision: 'accept', rowIds: [property.id] })).toMatchObject({
      decided: 1,
    });
    const { property: hq } = await api<{ property: Property }>(`/api/properties/${site.property}`);
    expect(hq.postalCode).toBe('62704');
    expect(await nodeHistory(api, 'properties', site.property)).toContain('updated: Postal code');
    // A device's change whose parent is a client is skipped: devices belong under a property.
    const unplaced = await rowAt(batch.id, 2);
    expect(unplaced.action).toBe('skip');

    const second = await startBatch('itglue-export');
    await send(second.id, 0, [
      { kind: 'client', ref: 'c', name: 'Queue Co' },
      { kind: 'property', ref: 'p', parent: 'c', name: 'HQ' },
      device({ parent: 'p', firmware: '7.1.0', macAddress: 'aa:bb:cc:00:10:01' }),
    ]);
    const change = await rowAt(second.id, 2);
    // A person edits the field after the import; accepting would write over them.
    await api(`/api/items/${site.item}`, { method: 'PATCH', json: { firmware: '7.2.0' } });
    const refused = await decide(second.id, { decision: 'accept', rowIds: [change.id] });
    expect(refused.decided).toBe(0);
    expect(refused.refused[0]?.reason).toBe(
      'Firmware of Core switch changed after the import; reject this change and edit by hand',
    );
    // Rejecting drops it, and the device says so.
    expect(await decide(second.id, { decision: 'reject', rowIds: [change.id] })).toMatchObject({
      decided: 1,
    });
    const { item } = await api<{ item: Item }>(`/api/items/${site.item}`);
    expect(item.firmware).toBe('7.2.0');
    expect(await historyText('items', site.item)).toContain(
      'import_change_rejected: Core switch: Firmware — from IT Glue export',
    );
  });

  it('accepts every pending row a request at a time, and refuses a decision that names nothing', async () => {
    const batch = await startBatch('hudu-export');
    await send(batch.id, 0, [
      { kind: 'client', ref: 'c', name: 'Bulk Co' },
      ...Array.from({ length: 5 }, (_, index) => ({
        kind: 'note',
        parent: 'c',
        text: `Bulk note ${String(index)}`,
      })),
    ]);
    const all = await decide(batch.id, { decision: 'accept', all: true, kind: 'note' });
    expect(all).toMatchObject({ decided: 5, remaining: 0, counts: { pending: 1, accepted: 5 } });
    const response = await call(`/api/imports/${batch.id}/decide`, {
      method: 'POST',
      cookie: await login(),
      json: { decision: 'accept' },
    });
    expect(response.status).toBe(HTTP_STATUS.BAD_REQUEST);
  });
});

/** One of each, under a client of its own; `with` changes what a second export says of them. */
const everyKind = (client: string, change: boolean) => [
  { kind: 'client', ref: 'c', name: client },
  {
    kind: 'property',
    ref: 'p',
    parent: 'c',
    name: 'Depot',
    addressLine1: change ? '2 Dock Rd' : '1 Dock Rd',
  },
  { kind: 'room', ref: 'r', parent: 'p', name: 'Telecom room' },
  { kind: 'rack', ref: 'k', parent: 'r', name: 'Rack 1', units: change ? 42 : 24, role: 'MDF' },
  device({
    ref: 'i',
    rack: 'k',
    name: 'Depot switch',
    serial: `KIND-${client}`,
    units: 1,
    firmware: change ? '2.0' : '1.0',
  }),
  { kind: 'contact', parent: 'p', name: 'Lee Ortiz', phone: change ? '555-0102' : '555-0101' },
  { kind: 'article', parent: 'c', title: 'Gate codes', body: change ? 'New.' : 'Old.' },
  {
    kind: 'record',
    parent: 'c',
    recordKind: 'domain',
    name: 'depot.example',
    expiresOn: change ? '2028-01-01' : '2027-01-01',
  },
  { kind: 'vlan', parent: 'p', tag: 30, name: change ? 'Cameras' : 'Video' },
  { kind: 'vault', parent: 'c', label: 'Depot router', password: PASSWORD, link: 'i' },
  { kind: 'note', parent: 'i', text: 'Second supply is a spare.' },
];

/** The kinds no recycle bin keeps, each with the table its record lives in. */
const RECORD_TABLES = {
  contact: 'contacts',
  article: 'articles',
  record: 'records',
  vlan: 'vlans',
  vault: 'client_credentials',
  note: 'notes',
} as const;

const reasons = (result: ImportDecisionResult) => result.refused.map((entry) => entry.reason);

describe('every kind a migration files', () => {
  it('takes a rejected record of every kind out again, and says so on its node', async () => {
    const batch = await startBatch('itglue-export');
    const { outcomes } = await send(batch.id, 0, everyKind('Rejected Co', false));
    expect(outcomes.map((outcome) => outcome.action)).toEqual(outcomes.map(() => 'create'));
    const rows = await rowsOf(batch.id);
    const at = (kind: string) => rows.find((row) => row.kind === kind)?.targetId ?? '';
    for (const [kind, table] of Object.entries(RECORD_TABLES)) {
      const row = rows.find((entry) => entry.kind === kind);
      const result = await decide(batch.id, { decision: 'reject', rowIds: [row?.id] });
      expect({ kind, ...result }).toMatchObject({ kind, decided: 1, refused: [] });
      const left = await env.DB.prepare(`SELECT count(*) AS n FROM ${table} WHERE id = ?1`)
        .bind(at(kind))
        .first<{ n: number }>();
      expect({ kind, left: left?.n }).toEqual({ kind, left: 0 });
    }
    const said = [
      await historyText('clients', at('client')),
      ...(await nodeHistory(api, 'properties', at('property'))),
      await historyText('items', at('item')),
    ].join('\n');
    for (const line of [
      'contact_removed: Lee Ortiz (import rejected)',
      'article_removed: Gate codes (import rejected)',
      'record_removed: depot.example (import rejected)',
      'vlan_removed: 30 · Video (import rejected)',
      'vault_removed: Vault entry removed: Depot router (import rejected)',
      'note_removed: Second supply is a spare. (import rejected)',
    ]) {
      expect(said).toContain(line);
    }
    // What is left is the tree, and rejecting it takes the client with it.
    const rest = await decide(batch.id, { decision: 'reject', all: true });
    expect(rest).toMatchObject({ refused: [], remaining: 0, counts: { pending: 0 } });
    expect(await statusOf(`/api/clients/${at('client')}`, await login())).toBe(
      HTTP_STATUS.NOT_FOUND,
    );
  });

  it('proposes what a later export says differently of every kind, and applies each on accept', async () => {
    const first = await startBatch('itglue-export');
    await send(first.id, 0, everyKind('Accepted Co', false));
    const second = await startBatch('itglue-export');
    const { outcomes } = await send(second.id, 0, everyKind('Accepted Co', true));
    expect(outcomes.map((outcome) => outcome.action)).toEqual([
      'same',
      'change',
      'same',
      'change',
      'change',
      'change',
      'change',
      'change',
      'change',
      'same',
      'same',
    ]);
    const accepted = await decide(second.id, { decision: 'accept', all: true });
    expect(accepted).toMatchObject({ decided: 7, refused: [], remaining: 0 });
    // Said a third time, the export has nothing left to propose.
    const third = await startBatch('itglue-export');
    const again = await send(third.id, 0, everyKind('Accepted Co', true));
    expect(new Set(again.outcomes.map((outcome) => outcome.action))).toEqual(new Set(['same']));
  });

  it('refuses a change to a record a person has edited since, whatever its kind', async () => {
    const first = await startBatch('itglue-export');
    await send(first.id, 0, everyKind('Overtaken Co', false));
    const second = await startBatch('itglue-export');
    await send(second.id, 0, everyKind('Overtaken Co', true));
    const rows = await rowsOf(second.id);
    const at = (kind: string) => rows.find((row) => row.kind === kind)?.targetId ?? '';
    for (const [path, json] of [
      [`properties/${at('property')}`, { addressLine1: '3 Dock Rd' }],
      [`racks/${at('rack')}`, { units: 36 }],
      [`contacts/${at('contact')}`, { phone: '555-0103' }],
      [`articles/${at('article')}`, { body: 'By hand.' }],
      [`records/${at('record')}`, { expiresOn: '2029-01-01' }],
      [`vlans/${at('vlan')}`, { name: 'Door entry' }],
    ] as const) {
      await api(`/api/${path}`, { method: 'PATCH', json });
    }
    const result = await decide(second.id, { decision: 'accept', all: true });
    expect(result.decided).toBe(1);
    expect(reasons(result)).toHaveLength(6);
    for (const reason of reasons(result)) {
      expect(reason).toMatch(/ changed after the import; reject this change and edit by hand$/u);
    }
  });

  it('skips a row its parent cannot hold, with the reason', async () => {
    const batch = await startBatch('itglue-export');
    const { outcomes } = await send(batch.id, 0, [
      ...everyKind('Misfiled Co', false).slice(0, 5),
      { kind: 'rack', parent: 'p', name: 'Rack in no room', units: 12, role: '' },
      device({ rack: 'r', name: 'In a room it calls a rack' }),
      device({ parent: 'c', name: 'Under a client' }),
      device({ parent: 'r', name: 'Loose in the room' }),
      { kind: 'contact', parent: 'i', name: 'On a device' },
      { kind: 'contact', parent: 'nowhere', name: 'On nothing' },
      { kind: 'vlan', parent: 'p', tag: 31, name: 'Bad subnet', subnet: 'not a subnet' },
      { kind: 'vault', parent: 'c', label: 'Bad seed', totpSeed: '1!' },
      { kind: 'note', parent: 'k', text: 'On the rack.' },
      { kind: 'note', parent: 'r', text: 'On the room.' },
    ]);
    const rows = await rowsOf(batch.id);
    expect(outcomes.slice(5).map((outcome) => outcome.action)).toEqual([
      'skip',
      'skip',
      'skip',
      'create',
      'skip',
      'skip',
      'skip',
      'skip',
      'create',
      'create',
    ]);
    const why = rows.filter((row) => row.action === 'skip').map((row) => row.detail);
    expect(why.slice(0, 5)).toEqual([
      'A rack belongs in a room',
      'Telecom room is not a rack',
      'A device or a room belongs under a property',
      'Depot switch is not a client or a property',
      'Nothing earlier in the file is nowhere',
    ]);
    expect(why.every((reason) => reason !== '')).toBe(true);
  });
});

describe('files of a migration', () => {
  it('keeps a file the app stores, skips one it does not, and removes a rejected one with its bytes', async () => {
    const batch = await startBatch('itglue-export');
    await send(batch.id, 0, [{ kind: 'client', ref: 'org', name: 'Files Co' }]);
    const upload = async (query: string, body: string) =>
      await api<{ outcome: { action: string; detail: string } }>(
        `/api/imports/${batch.id}/files?${query}`,
        { method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream' } },
      );
    const kept = await upload('parent=org&name=readme.txt&position=1', 'Plain text notes\n');
    expect(kept.outcome.action).toBe('create');
    const exe = await upload('parent=org&name=setup.exe&position=2', 'MZ\u0090\u0000binary');
    expect(exe.outcome).toMatchObject({ action: 'skip' });
    expect(exe.outcome.detail).toMatch(/must be a PDF/u);
    const huge = await upload('parent=org&name=big.pdf&position=3&tooLarge=314572800', '');
    expect(huge.outcome).toEqual({
      action: 'skip',
      detail: 'The file is 314.6 MB, past the largest file the app keeps',
      label: 'big.pdf',
      position: 3,
    });
    // The same file again is already recorded.
    const again = await upload('parent=org&name=readme.txt&position=4', 'Plain text notes\n');
    expect(again.outcome.action).toBe('same');
    // A body that never says how long it is stops at the ceiling all the same.
    const chunk = new Uint8Array(BYTES_PER_MEBIBYTE);
    let left = 2 * (FORM_BODY_MAX_BYTES / BYTES_PER_MEBIBYTE);
    const endless = new ReadableStream<Uint8Array>({
      pull: (controller) => {
        left -= 1;
        controller.enqueue(chunk);
        if (left === 0) {
          controller.close();
        }
      },
    });
    const unsized = await call(`/api/imports/${batch.id}/files?parent=org&name=x.pdf&position=5`, {
      method: 'POST',
      cookie: await login(),
      body: endless,
      headers: { 'Content-Type': 'application/octet-stream' },
    });
    expect(await unsized.json()).toMatchObject({ outcome: { action: 'skip' } });
    expect(left).toBeGreaterThan(0);
    const file = await rowAt(batch.id, 1);
    const client = await rowAt(batch.id, 0);
    expect(await objectKeys(`attachments/client/${client.targetId}/`)).toHaveLength(1);
    expect(await decide(batch.id, { decision: 'reject', rowIds: [file.id] })).toMatchObject({
      decided: 1,
    });
    expect(await objectKeys(`attachments/client/${client.targetId}/`)).toEqual([]);
  });
});

// The rows are the shapes the browser's readers send (src/import/cloud-snapshot.ts, psa-snapshot.ts).
describe('a cloud or PSA snapshot', () => {
  it.each(['m365-snapshot', 'google-workspace-snapshot'])(
    'takes %s into one client, its blank parent being that client',
    async (source) => {
      const batch = await startBatch(source, site.client);
      expect(batch).toMatchObject({ source, clientId: site.client });
      const { outcomes } = await send(batch.id, 0, [
        {
          kind: 'record',
          parent: '',
          recordKind: 'licence',
          name: `Seats from ${source}`,
          identifier: 'SPE_E3',
          expiresOn: '',
          renewalNotes: '3 of 5 assigned',
        },
        { kind: 'property', parent: '', ref: 'cloud:unplaced', name: `Unplaced ${source}` },
        device({ parent: 'cloud:unplaced', name: `Laptop ${source}`, type: 'other' }),
      ]);
      expect(outcomes.map((outcome) => outcome.action)).toEqual(['create', 'create', 'create']);
    },
  );

  it.each(['halopsa-snapshot', 'syncro-snapshot'])(
    'takes %s for the whole account, with the clients it names',
    async (source) => {
      const batch = await startBatch(source);
      expect(batch).toMatchObject({ source, clientId: null });
      const { outcomes } = await send(batch.id, 0, [
        { kind: 'client', ref: 'psa:client:1', name: `Customer of ${source}` },
        { kind: 'property', parent: 'psa:client:1', ref: 'psa:site:1', name: 'Main site' },
        device({ parent: 'psa:site:1', name: `Server ${source}`, type: 'other' }),
      ]);
      expect(outcomes.map((outcome) => outcome.action)).toEqual(['create', 'create', 'create']);
    },
  );

  it('refuses an importer nobody knows, a PSA snapshot into one client, and IT Glue’s or Hudu’s ids in either', async () => {
    const cookie = await login();
    const post = async (path: string, json: unknown): Promise<Response> =>
      await call(path, { method: 'POST', cookie, json });
    const unknown = await post('/api/imports', { source: 'okta-snapshot', asOf: AS_OF });
    expect(unknown.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const intoClient = await post(`/api/clients/${site.client}/imports`, {
      source: 'syncro-snapshot',
      asOf: AS_OF,
    });
    expect(intoClient.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const cloud = await startBatch('m365-snapshot', site.client);
    const psa = await startBatch('halopsa-snapshot');
    for (const [batchId, ref] of [
      [cloud.id, 'itglue:configuration:512'],
      [psa.id, 'hudu:asset:9'],
    ] as const) {
      const refused = await post(`/api/imports/${batchId}/rows`, {
        offset: 0,
        rows: [{ kind: 'property', parent: '', ref, name: 'Smuggled HQ' }],
      });
      expect(refused.status).toBe(HTTP_STATUS.BAD_REQUEST);
      expect(await rowsOf(batchId)).toEqual([]);
    }
  });
});

describe('who reaches a batch', () => {
  it('keeps an account-wide batch from an account limited to one client, and every batch from a token', async () => {
    const wide = await startBatch('itglue-export');
    const own = await startBatch('bitwarden-csv', site.client);
    const scopedUser = await addAccount(api, 'scopedimporter', SCOPED_PASSWORD, 'user');
    // A scope is the membership's; `users` only mirrors it.
    await env.DB.prepare('UPDATE memberships SET client_scope = ?2 WHERE user_id = ?1')
      .bind(scopedUser.id, site.client)
      .run();
    const cookie = await signInAs('scopedimporter', SCOPED_PASSWORD);
    const scoped = apiClient(cookie);
    expect(await statusOf(`/api/imports/${wide.id}`, cookie)).toBe(HTTP_STATUS.NOT_FOUND);
    expect(await statusOf('/api/imports', cookie)).toBe(HTTP_STATUS.FORBIDDEN);
    const start = await call('/api/imports', {
      method: 'POST',
      cookie,
      json: { source: 'itglue-export', asOf: AS_OF },
    });
    expect(start.status).toBe(HTTP_STATUS.FORBIDDEN);
    const mine = await scoped<{ batches: ImportBatch[] }>(`/api/clients/${site.client}/imports`);
    expect(mine.batches.map((batch) => batch.id)).toContain(own.id);
    expect(mine.batches.map((batch) => batch.id)).not.toContain(wide.id);
    await scoped(`/api/imports/${own.id}`);

    const { secret } = await api<ApiTokenCreated>(
      '/api/users/me/tokens',
      { method: 'POST', json: { name: 'import script', scope: 'write' } },
      HTTP_STATUS.CREATED,
    );
    const viaToken = await call(`/api/imports/${own.id}`, { bearer: secret });
    expect(viaToken.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await errorCode(viaToken)).toBe(API_ERROR.TOKEN_NOT_ALLOWED);
    await expect(tokenClient(secret)(`/api/clients/${site.client}/imports`)).rejects.toThrow();
  });
});

describe('provenance', () => {
  it('names the import that made a record and whether a person has verified it', async () => {
    const batch = await startBatch('itglue-export');
    await send(batch.id, 0, [{ kind: 'client', ref: 'c', name: 'Provenance Co' }]);
    const row = await rowAt(batch.id, 0);
    const before = await api<{ provenance: ImportProvenance[] }>(
      `/api/annotations/client/${row.targetId}/provenance`,
    );
    expect(before.provenance).toEqual([
      {
        batchId: batch.id,
        rowId: row.id,
        source: 'itglue-export',
        fileName: 'export.zip',
        asOf: AS_OF,
        action: 'create',
        state: 'pending',
        reviewable: true,
      },
    ]);
    await decide(batch.id, { decision: 'accept', all: true });
    const after = await api<{ provenance: ImportProvenance[] }>(
      `/api/annotations/client/${row.targetId}/provenance`,
    );
    expect(after.provenance[0]?.state).toBe('accepted');
    const handMade = await api<{ provenance: ImportProvenance[] }>(
      `/api/annotations/client/${site.client}/provenance`,
    );
    expect(handMade.provenance.every((entry) => entry.action === 'change')).toBe(true);
  });
});
