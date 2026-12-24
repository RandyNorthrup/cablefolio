// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  HTTP_STATUS,
  IMPORT_MAX_ROWS,
  IMPORTS_PER_HOUR,
  DEFAULT_ORGANIZATION_ID,
} from '../shared/constants.ts';
import { recordAttempt } from '../worker/db/login-attempts.ts';
import { nowSeconds } from '../worker/db/time.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { addItem, addRoom, createSite, itemHistory, nodeHistory, type Site } from './site.ts';
import type { ImportBatchPage } from '../shared/schemas/import-batch.ts';
import type { ImportResult, ImportRow } from '../shared/schemas/import.ts';
import type { Item } from '../shared/schemas/item.ts';

// Importing devices into a room: every row becomes an item through the
// same path as "Add device" (generated names, per-type details, a history
// row each), a row already on the property by MAC or serial is skipped
// with the existing device's name, a bad row is skipped with its reason,
// and the room's history sums the import up.

let api: ApiClient;
let site: Site;

const row = (overrides: Partial<ImportRow> & { readonly type: ImportRow['type'] }): ImportRow => ({
  name: '',
  make: '',
  model: '',
  serial: '',
  ipAddress: '',
  macAddress: '',
  firmware: '',
  ssid: '',
  details: {},
  extras: [],
  ...overrides,
});

async function importInto(
  roomId: string,
  rows: readonly unknown[],
  source = 'fing',
): Promise<ImportResult> {
  return await api<ImportResult>(`/api/rooms/${roomId}/import`, {
    method: 'POST',
    json: { source, rows },
  });
}

async function roomItems(roomId: string): Promise<Item[]> {
  const { items } = await api<{ items: Item[] }>(`/api/rooms/${roomId}`);
  return items;
}

beforeAll(async () => {
  await env.DB.prepare('DELETE FROM login_attempts').run();
  api = apiClient(await login());
  site = await createSite(api, { client: 'Import Co', item: 'Core switch' });
});

describe('POST /api/rooms/:id/import', () => {
  it('creates a device per row, names blank rows, and writes the history', async () => {
    const office = await addRoom(api, site.property, 'Office');
    const result = await importInto(office.id, [
      row({
        type: 'access_point',
        name: 'Lobby AP',
        make: 'Ubiquiti',
        model: 'U6-LR',
        ipAddress: '10.0.0.20',
        macAddress: 'aa:bb:cc:00:00:01',
        ssid: 'Clinic',
        extras: [{ key: 'Vendor', value: 'Ubiquiti Networks' }],
      }),
      row({ type: 'access_point', macAddress: 'aa:bb:cc:00:00:02' }),
      row({ type: 'printer', serial: 'PRN-123' }),
    ]);
    expect(result.created).toBe(3);
    expect(result.skipped).toEqual([]);
    expect(result.items.map((item) => item.name)).toEqual(['Lobby AP', 'AP 1', 'Printer 1']);

    const items = await roomItems(office.id);
    const lobby = items.find((item) => item.name === 'Lobby AP');
    expect(lobby).toMatchObject({
      type: 'access_point',
      make: 'Ubiquiti',
      model: 'U6-LR',
      ipAddress: '10.0.0.20',
      macAddress: 'aa:bb:cc:00:00:01',
      extras: [{ key: 'Vendor', value: 'Ubiquiti Networks' }],
      roomId: office.id,
      rackId: null,
    });
    // The SSID the scan reported became a WLAN of the client, and the device
    // broadcasts that row rather than a copy of the name.
    const { wlans } = await api<{ wlans: { id: string; ssid: string }[] }>(
      `/api/clients/${site.client}/wlans`,
    );
    expect(wlans.map((wlan) => wlan.ssid)).toEqual(['Clinic']);
    expect(lobby?.details).toEqual({ ssids: [wlans[0]?.id] });
    expect(await itemHistory(api, result.items[0]!.id)).toEqual(['created: Access point added']);
    expect(await nodeHistory(api, 'rooms', office.id)).toEqual([
      'import_completed: 3 devices from a Fing export',
      'created: Printer added',
      'created: Access point added',
      'created: Access point added',
      'created: Room added',
    ]);
  });

  it('never writes over a device already on the property: what differs waits as a proposed change', async () => {
    const closet = await addRoom(api, site.property, 'Closet 2');
    // The site's rack switch carries the MAC written upper-case with dashes; a room camera the serial.
    await api(`/api/items/${site.item}`, {
      method: 'PATCH',
      json: { macAddress: 'AA-BB-CC-DD-EE-FF' },
    });
    const cam = await addItem(api, `/api/rooms/${site.room}`, 'camera', 'Door cam', {});
    await api(`/api/items/${cam.id}`, { method: 'PATCH', json: { serial: 'CAM-777' } });

    const result = await importInto(closet.id, [
      row({ type: 'switch', name: 'Again', macAddress: 'aa:bb:cc:dd:ee:ff' }),
      row({ type: 'camera', name: 'Cam again', serial: ' cam-777 ' }),
      row({ type: 'camera', name: 'New cam', serial: 'CAM-778', macAddress: 'aa:bb:cc:dd:ee:01' }),
      // The same MAC later in the file repeats the row just added.
      row({ type: 'camera', name: 'Twice', macAddress: 'AA:BB:CC:DD:EE:01' }),
      // A row that says nothing the device does not already hold.
      row({ type: 'switch', name: 'Core switch', macAddress: 'AA-BB-CC-DD-EE-FF' }),
    ]);
    expect(result.created).toBe(1);
    expect(result.items.map((item) => item.name)).toEqual(['New cam']);
    expect(result.proposed).toBe(3);
    expect(result.skipped).toEqual([
      {
        index: 4,
        reason: 'MAC address AA-BB-CC-DD-EE-FF is already on Core switch; nothing differs',
      },
    ]);
    // Nothing was written over: the switch keeps its name until a person accepts the change.
    const core = await api<{ item: Item }>(`/api/items/${site.item}`);
    expect(core.item.name).toBe('Core switch');
    const page = await api<ImportBatchPage>(`/api/imports/${result.batchId ?? ''}?filter=all`);
    expect(page.rows.map((entry) => [entry.position, entry.action, entry.label])).toEqual([
      [0, 'change', 'Core switch'],
      [1, 'change', 'Door cam'],
      [2, 'create', 'New cam'],
      [3, 'change', 'New cam'],
      [4, 'same', 'Core switch'],
    ]);
    expect(page.rows[0]?.changes).toEqual([
      { key: 'name', label: 'Name', before: 'Core switch', after: 'Again', secret: false },
    ]);
    expect(page.batch).toMatchObject({
      source: 'fing',
      counts: { pending: 4, changes: 3, same: 1 },
    });
    expect(await nodeHistory(api, 'rooms', closet.id)).toContain(
      'import_completed: 1 device from a Fing export; 3 changes proposed; 1 row skipped',
    );
  });

  it('counts every MAC a device carries, its other MACs too', async () => {
    const closet = await addRoom(api, site.property, 'Closet 3');
    const nas = await addItem(api, `/api/rooms/${site.room}`, 'server_nas', 'Backup NAS', {});
    await api(`/api/items/${nas.id}`, {
      method: 'PATCH',
      json: { extraMacs: [{ mac: 'aa:bb:cc:dd:ee:0a', label: 'NIC 2' }] },
    });
    const result = await importInto(closet.id, [
      // A row naming the NAS's second NIC is the NAS again.
      row({ type: 'server_nas', name: 'NAS again', macAddress: 'AABBCCDDEE0A' }),
      // A row whose other MAC is already a device's main one, likewise.
      row({
        type: 'camera',
        name: 'Two-port cam',
        macAddress: 'aa:bb:cc:dd:ee:0b',
        extraMacs: [{ mac: 'aa:bb:cc:dd:ee:ff', label: 'PoE' }],
      }),
      // A row whose other MAC repeats its own main one is refused as the form would.
      row({
        type: 'camera',
        name: 'Same port twice',
        macAddress: 'aa:bb:cc:dd:ee:0c',
        extraMacs: [{ mac: 'AA-BB-CC-DD-EE-0C', label: '' }],
      }),
      // A new device's other MACs land on it, and count for the rows after it.
      row({
        type: 'camera',
        name: 'Fresh cam',
        macAddress: 'aa:bb:cc:dd:ee:0d',
        extraMacs: [{ mac: 'aa:bb:cc:dd:ee:0e', label: 'Wi-Fi' }],
      }),
      row({ type: 'camera', name: 'Fresh again', macAddress: 'aa-bb-cc-dd-ee-0e' }),
    ]);
    expect(result.items.map((item) => item.name)).toEqual(['Fresh cam']);
    // A row repeating a device by any of its MACs is that device: its name and
    // its own main MAC differ, so they wait as a proposal; the clash is skipped.
    expect(result.skipped).toEqual([
      { index: 2, reason: 'aa:bb:cc:dd:ee:0c is already the main MAC address' },
    ]);
    const page = await api<ImportBatchPage>(`/api/imports/${result.batchId ?? ''}?filter=all`);
    expect(
      page.rows.map((entry) => [entry.position, entry.action, entry.label, entry.detail]),
    ).toEqual([
      [0, 'change', 'Backup NAS', 'MAC address AABBCCDDEE0A is already on Backup NAS'],
      [1, 'change', 'Core switch', 'MAC address aa:bb:cc:dd:ee:ff is already on Core switch'],
      [2, 'skip', 'Same port twice', 'aa:bb:cc:dd:ee:0c is already the main MAC address'],
      [3, 'create', 'Fresh cam', 'Closet 3 · aa:bb:cc:dd:ee:0d'],
      [4, 'change', 'Fresh cam', 'MAC address aa-bb-cc-dd-ee-0e is already on Fresh cam'],
    ]);
    const added = await roomItems(closet.id);
    const fresh = added.find((item) => item.name === 'Fresh cam');
    expect(fresh?.extraMacs).toEqual([{ mac: 'aa:bb:cc:dd:ee:0e', label: 'Wi-Fi' }]);
  });

  it('does not treat a MAC or serial on another property as a duplicate', async () => {
    const other = await createSite(api, { client: 'Other Co', item: 'Other switch' });
    const result = await importInto(other.room, [
      row({ type: 'switch', name: 'Same MAC', macAddress: 'aa:bb:cc:dd:ee:ff' }),
      row({ type: 'camera', name: 'Same serial', serial: 'CAM-777' }),
    ]);
    expect(result.created).toBe(2);
    expect(result.skipped).toEqual([]);
  });

  it('skips a row that fails validation with the reason, and writes no summary when nothing was added', async () => {
    const empty = await addRoom(api, site.property, 'Empty');
    const result = await importInto(empty.id, [
      row({ type: 'patch_panel', name: 'Panel' }),
      { type: 'spaceship', name: 'Enterprise' },
      row({ type: 'switch', name: 'Bad details', details: { portCount: 'many' } }),
      'not even an object',
    ]);
    expect(result.created).toBe(0);
    expect(result.items).toEqual([]);
    expect(result.skipped.map((skip) => skip.index)).toEqual([0, 1, 2, 3]);
    expect(result.skipped[0]!.reason).toBe('Patch panel can only be placed in a rack');
    expect(result.skipped[1]!.reason).toMatch(/^type: /u);
    expect(result.skipped[2]!.reason).toMatch(/^Details do not match a switch/u);
    expect(result.skipped[3]!.reason).toBe('Not a device row');
    expect(await roomItems(empty.id)).toEqual([]);
    expect(await nodeHistory(api, 'rooms', empty.id)).toEqual(['created: Room added']);
  });

  it('refuses an empty file, too many rows, and an unknown source with 400', async () => {
    const itemsBefore = await roomItems(site.room);
    const before = itemsBefore.length;
    const tooMany = await call(`/api/rooms/${site.room}/import`, {
      method: 'POST',
      cookie: await login(),
      json: {
        source: 'generic',
        rows: Array.from({ length: IMPORT_MAX_ROWS + 1 }, () => row({ type: 'other' })),
      },
    });
    expect(tooMany.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await tooMany.json()).toMatchObject({
      error: API_ERROR.VALIDATION,
      issues: [{ path: 'rows', message: `At most ${String(IMPORT_MAX_ROWS)} rows in one import` }],
    });
    const none = await call(`/api/rooms/${site.room}/import`, {
      method: 'POST',
      cookie: await login(),
      json: { source: 'generic', rows: [] },
    });
    expect(none.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const unknown = await call(`/api/rooms/${site.room}/import`, {
      method: 'POST',
      cookie: await login(),
      json: { source: 'nmap', rows: [row({ type: 'other' })] },
    });
    expect(unknown.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await roomItems(site.room)).toHaveLength(before);
  });

  it('answers 404 for a room that does not exist and 401 without a session', async () => {
    const missing = await call('/api/rooms/00000000-0000-4000-8000-000000000000/import', {
      method: 'POST',
      cookie: await login(),
      json: { source: 'generic', rows: [row({ type: 'other' })] },
    });
    expect(missing.status).toBe(HTTP_STATUS.NOT_FOUND);
    const anonymous = await call(`/api/rooms/${site.room}/import`, {
      method: 'POST',
      json: { source: 'generic', rows: [row({ type: 'other' })] },
    });
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
  });

  it('reconciles added, changed, unchanged, and missing devices, and stamps verified_at when rows are accepted', async () => {
    const cookie = await login();
    const fresh = await createSite(api);
    const mk = async (body: Record<string, unknown>) => {
      const created = await api<{
        item: { id: string; name: string; status: string; verifiedAt: string | null };
      }>(
        `/api/rooms/${fresh.room}/items`,
        {
          method: 'POST',
          json: { locationNote: '', details: {}, extras: [], ...body },
        },
        HTTP_STATUS.CREATED,
      );
      return created.item;
    };

    const changed = await mk({
      type: 'access_point',
      name: 'Lobby AP',
      make: 'Ubiquiti',
      model: 'U6-Pro',
      serial: 'SN-AP-1',
      ipAddress: '10.0.1.10',
      macAddress: 'aa:bb:cc:10:00:01',
      firmware: '6.5',
    });
    const absentAccept = await mk({
      type: 'camera',
      name: 'North cam',
      make: '',
      model: '',
      serial: '',
      ipAddress: '10.0.1.20',
      macAddress: 'aa:bb:cc:10:00:02',
      firmware: '',
    });
    const absentReject = await mk({
      type: 'camera',
      name: 'South cam',
      make: '',
      model: '',
      serial: 'SN-CAM-SOUTH',
      ipAddress: '',
      macAddress: '',
      firmware: '',
    });
    // Passive / unidentified device (no MAC or serial) must never be flagged missing.
    await mk({
      type: 'other',
      name: 'Cable tray',
      make: '',
      model: '',
      serial: '',
      ipAddress: '',
      macAddress: '',
      firmware: '',
    });

    const response = await call(`/api/rooms/${fresh.room}/import`, {
      method: 'POST',
      cookie,
      json: {
        source: 'unifi',
        fileName: 'site-export.csv',
        asOf: '2026-12-05',
        reconcile: true,
        rows: [
          row({
            type: 'access_point',
            name: 'Lobby AP',
            macAddress: 'AA-BB-CC-10-00-01',
            firmware: '7.0',
          }),
          row({
            type: 'camera',
            name: 'New door cam',
            macAddress: 'aa:bb:cc:10:00:99',
          }),
        ],
      },
    });
    expect(response.status).toBe(HTTP_STATUS.OK);
    const body = await response.json<{
      created: number;
      proposed: number;
      missing: number;
      batchId: string;
      items: { id: string; name: string }[];
    }>();
    expect(body.missing).toBe(2);
    expect(body).toMatchObject({ created: 1, proposed: 3, missing: 2 });
    const createdId = body.items[0]?.id ?? '';

    const batch = await api<{
      rows: { id: string; action: string; targetId: string; label: string; detail: string }[];
    }>(`/api/imports/${body.batchId}?filter=pending`);
    expect(batch.rows).toHaveLength(4);
    const createdRow = batch.rows.find((entry) => entry.targetId === createdId);
    const changedRow = batch.rows.find((entry) => entry.targetId === changed.id);
    const northRow = batch.rows.find((entry) => entry.targetId === absentAccept.id);
    const southRow = batch.rows.find((entry) => entry.targetId === absentReject.id);
    expect(northRow?.detail).toBe('Missing from UniFi export (as of 2026-12-05)');
    expect(southRow?.detail).toBe('Missing from UniFi export (as of 2026-12-05)');
    expect(batch.rows.some((entry) => entry.label === 'Cable tray')).toBe(false);

    // Accept the new device, the firmware change, and North cam's missing->retired row.
    const accept = await api<{ decided: number; refused: unknown[] }>(
      `/api/imports/${body.batchId}/decide`,
      {
        method: 'POST',
        json: {
          decision: 'accept',
          rowIds: [createdRow?.id, changedRow?.id, northRow?.id],
        },
      },
    );
    expect(accept).toMatchObject({ decided: 3, refused: [] });

    // Reject South cam's missing row so it stays installed and unverified.
    const reject = await api<{ decided: number; refused: unknown[] }>(
      `/api/imports/${body.batchId}/decide`,
      {
        method: 'POST',
        json: { decision: 'reject', rowIds: [southRow?.id] },
      },
    );
    expect(reject).toMatchObject({ decided: 1, refused: [] });

    const fetchItem = async (id: string) => {
      const envelope = await api<{
        item: { firmware: string; status: string; verifiedAt: string | null };
      }>(`/api/items/${id}`);
      return envelope.item;
    };

    const afterCreated = await fetchItem(createdId);
    expect(afterCreated.verifiedAt).not.toBeNull();
    const afterChanged = await fetchItem(changed.id);
    expect(afterChanged.firmware).toBe('7.0');
    expect(afterChanged.verifiedAt).not.toBeNull();
    const afterNorth = await fetchItem(absentAccept.id);
    expect(afterNorth.status).toBe('retired');
    expect(afterNorth.verifiedAt).not.toBeNull();
    const afterSouth = await fetchItem(absentReject.id);
    expect(afterSouth.status).toBe('installed');
    expect(afterSouth.verifiedAt).toBeNull();
  });

  it('refuses an import past the hourly quota with 429', async () => {
    const { userId } = await api<{ userId: string }>('/api/auth/session');
    const now = nowSeconds();
    for (let index = 0; index < IMPORTS_PER_HOUR; index += 1) {
      await recordAttempt(
        env.DB,
        {
          kind: 'import',
          ip: 'test',
          subject: userId,
          success: true,
          organizationId: DEFAULT_ORGANIZATION_ID,
        },
        now,
      );
    }
    const refused = await call(`/api/rooms/${site.room}/import`, {
      method: 'POST',
      cookie: await login(),
      json: { source: 'generic', rows: [row({ type: 'other', name: 'Late' })] },
    });
    expect(refused.status).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    expect(refused.headers.get('Retry-After')).toMatch(/^\d+$/u);
    expect(await refused.json()).toMatchObject({ error: API_ERROR.RATE_LIMITED });
    const items = await roomItems(site.room);
    expect(items.map((item) => item.name)).not.toContain('Late');
  });
});
