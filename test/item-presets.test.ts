// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS, PRESET_IMPORT_MAX } from '../shared/constants.ts';
import { presetLibraryParts } from '../shared/preset-library.ts';
import { presetLibraryFileName } from '../shared/report.ts';
import { nowIso } from '../worker/db/time.ts';
import { TEST_USERNAME } from './fixtures.ts';
import {
  type ApiClient,
  addAccount,
  apiClient,
  call,
  login,
  objectKeys,
  signInAs,
} from './helpers.ts';
import { jpegHeader, pngHeader } from './images.ts';
import { addItem, createSite, photoForm, type Site } from './site.ts';
import type { AuditEvent, AuditList } from '../shared/schemas/audit.ts';
import type { ItemPreset, PresetLibrary } from '../shared/schemas/item-preset.ts';

// Device model presets against the real Worker: everyone reads and saves
// them, only their maker or a manager changes or removes one, the details
// must fit the preset's own type, names are unique whatever the case, and
// a preset made from a device carries the model and nothing that names the
// one device it came from; and a library larger than one import request
// takes downloads whole and goes back in a part at a time.

const USER_PASSWORD = 'preset-phrase-one-1';
const SWITCH_DETAILS = {
  portCount: 24,
  poe: true,
  managed: true,
  poeBudgetWatts: 400,
  ports: [{ number: 1, label: 'Uplink', vlan: '10', connectedTo: 'Panel A', poe: false }],
};

let owner: ApiClient;
/** The owner's session cookie, for the reads that go through `call` directly. */
let ownerCookie = '';
let member: ApiClient;
let memberId = '';
let site: Site;

async function presets(api: ApiClient = owner): Promise<ItemPreset[]> {
  const { presets: list } = await api<{ presets: ItemPreset[] }>('/api/presets');
  return list;
}

async function savePreset(
  api: ApiClient,
  body: Record<string, unknown>,
  expected: number = HTTP_STATUS.CREATED,
): Promise<ItemPreset> {
  const { preset } = await api<{ preset: ItemPreset }>(
    '/api/presets',
    { method: 'POST', json: body },
    expected,
  );
  return preset;
}

/** A switch preset body with everything the type allows. */
function switchBody(name: string): Record<string, unknown> {
  return {
    name,
    type: 'switch',
    make: 'Ubiquiti',
    model: 'USW-24-PoE',
    units: 1,
    details: SWITCH_DETAILS,
    extras: [{ key: 'Warranty', value: '5 years' }],
  };
}

async function auditActions(): Promise<string[]> {
  const { events } = await owner<AuditList>('/api/audit');
  return events
    .filter((event: AuditEvent) => event.action.startsWith('preset_'))
    .map((event) => `${event.action}: ${event.detail} by ${event.actorUsername}`);
}

beforeAll(async () => {
  ownerCookie = await login();
  owner = apiClient(ownerCookie);
  const user = await addAccount(owner, 'preset-user', USER_PASSWORD);
  memberId = user.id;
  member = apiClient(await signInAs(user.username, USER_PASSWORD));
  site = await createSite(owner, { client: 'Preset Co', property: 'Depot', item: 'Core switch' });
});

describe('/api/presets', () => {
  it('needs a session', async () => {
    const anonymous = await call('/api/presets');
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
  });

  it('saves, lists, changes, and removes a preset', async () => {
    const saved = await savePreset(owner, switchBody('Owner switch'));
    expect(saved).toMatchObject({
      name: 'Owner switch',
      type: 'switch',
      make: 'Ubiquiti',
      model: 'USW-24-PoE',
      units: 1,
      details: SWITCH_DETAILS,
      extras: [{ key: 'Warranty', value: '5 years' }],
      username: TEST_USERNAME,
    });
    const listed = await presets();
    expect(listed.map((preset) => preset.id)).toContain(saved.id);

    const { preset: renamed } = await owner<{ preset: ItemPreset }>(`/api/presets/${saved.id}`, {
      method: 'PATCH',
      json: { name: 'Owner switch 24', units: 2 },
    });
    expect(renamed).toMatchObject({ name: 'Owner switch 24', units: 2, model: 'USW-24-PoE' });
    // The patch left everything it did not mention alone.
    expect(renamed.details).toEqual(SWITCH_DETAILS);

    await owner(`/api/presets/${saved.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const afterRemoval = await presets();
    expect(afterRemoval.map((preset) => preset.id)).not.toContain(saved.id);
    await owner(`/api/presets/${saved.id}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
  });

  it('refuses a second preset of the same name, in any case', async () => {
    const first = await savePreset(owner, switchBody('UniFi USW-24'));
    // The rule names the clash; the database's own unique index would only
    // answer a generic conflict, so the message proves the rule ran.
    const refused = await owner<{ message: string }>(
      '/api/presets',
      { method: 'POST', json: switchBody('unifi usw-24') },
      HTTP_STATUS.CONFLICT,
    );
    expect(refused.message).toBe('A preset called "unifi usw-24" already exists');
    const kept = await presets();
    expect(kept.filter((preset) => preset.name.toLowerCase() === 'unifi usw-24')).toHaveLength(1);
    // Renaming onto another preset's name is refused the same way; its own name is not.
    const second = await savePreset(owner, switchBody('UniFi USW-48'));
    await owner(
      `/api/presets/${second.id}`,
      { method: 'PATCH', json: { name: 'UniFi USW-24' } },
      HTTP_STATUS.CONFLICT,
    );
    await owner(`/api/presets/${second.id}`, { method: 'PATCH', json: { name: 'UniFi USW-48' } });
    for (const id of [first.id, second.id]) {
      await owner(`/api/presets/${id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    }
  });

  it('checks the details against the preset’s own type, on create and on edit', async () => {
    const bad = await owner<{ error: string }>(
      '/api/presets',
      { method: 'POST', json: { ...switchBody('Wrong fields'), type: 'access_point' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(bad.error).toBe(API_ERROR.VALIDATION);
    const unsaved = await presets();
    expect(unsaved.map((preset) => preset.name)).not.toContain('Wrong fields');

    // The same details are fine on a switch.
    const good = await savePreset(owner, switchBody('Right fields'));
    // Changing the type without changing the details is refused, so a preset
    // never holds fields its type has no place for.
    await owner(
      `/api/presets/${good.id}`,
      { method: 'PATCH', json: { type: 'access_point' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await owner(
      `/api/presets/${good.id}`,
      { method: 'PATCH', json: { type: 'access_point', details: { mountLocation: 'Ceiling' } } },
      HTTP_STATUS.OK,
    );
    await owner(`/api/presets/${good.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('names its maker by display name as it is now, and by username alone once that is cleared', async () => {
    await member('/api/users/me', { method: 'PATCH', json: { displayName: 'Pat Tech' } });
    const named = await savePreset(member, switchBody('Named maker switch'));
    expect(named).toMatchObject({ username: 'preset-user', displayName: 'Pat Tech' });
    await member('/api/users/me', { method: 'PATCH', json: { displayName: '' } });
    const listed = await presets(owner);
    expect(listed.find((preset) => preset.id === named.id)?.displayName).toBe('');
    await owner(`/api/presets/${named.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('lets anyone save one but only its maker or a manager change or remove it', async () => {
    const mine = await savePreset(member, switchBody('Technician switch'));
    expect(mine.createdBy).toBe(memberId);
    expect(mine.username).toBe('preset-user');
    // Everyone reads the same list.
    const seenByMember = await presets(member);
    expect(seenByMember.map((preset) => preset.id)).toContain(mine.id);

    // Its maker may change it; a manager may too.
    await member(`/api/presets/${mine.id}`, { method: 'PATCH', json: { make: 'Netgear' } });
    await owner(`/api/presets/${mine.id}`, { method: 'PATCH', json: { model: 'GS724' } });

    // Someone else's preset is out of a plain user's reach.
    const theirs = await savePreset(owner, switchBody('Owner only switch'));
    await member(
      `/api/presets/${theirs.id}`,
      { method: 'PATCH', json: { make: 'Netgear' } },
      HTTP_STATUS.FORBIDDEN,
    );
    await member(`/api/presets/${theirs.id}`, { method: 'DELETE' }, HTTP_STATUS.FORBIDDEN);
    // Nothing changed while it was refused.
    const untouched = await presets();
    expect(untouched.find((preset) => preset.id === theirs.id)?.make).toBe('Ubiquiti');
    for (const id of [mine.id, theirs.id]) {
      await owner(`/api/presets/${id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    }
  });

  it('records every preset change in the audit log by name, and never in the history', async () => {
    const saved = await savePreset(owner, switchBody('Audited switch'));
    await owner(`/api/presets/${saved.id}`, { method: 'PATCH', json: { make: 'Netgear' } });
    await owner(`/api/presets/${saved.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const actions = await auditActions();
    expect(actions).toContain(`preset_created: Audited switch by ${TEST_USERNAME}`);
    expect(actions).toContain(`preset_edited: Audited switch by ${TEST_USERNAME}`);
    expect(actions).toContain(`preset_removed: Audited switch by ${TEST_USERNAME}`);
    // A preset is not a node of the map, so it leaves no change-history row.
    const { changes } = await owner<{ changes: { summary: string }[] }>('/api/history');
    expect(changes.map((change) => change.summary)).not.toContain('Audited switch');
  });
});

describe('preset library', () => {
  it('imports a library, skipping a taken name and an entry whose details do not fit, and downloads one', async () => {
    const existing = await savePreset(owner, switchBody('Library existing'));
    const result = await owner<{
      created: ItemPreset[];
      skipped: { name: string; reason: string }[];
    }>(
      '/api/presets/import',
      {
        method: 'POST',
        json: {
          presets: [
            switchBody('Library new'),
            switchBody('library EXISTING'),
            { ...switchBody('Library unfit'), details: { ssids: 'not a switch field' } },
            switchBody('Library new'),
          ],
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(result.created.map((preset) => preset.name)).toEqual(['Library new']);
    expect(result.created[0]?.createdBy).not.toBe(existing.id);
    expect(result.skipped.map((entry) => entry.name)).toEqual([
      'library EXISTING',
      'Library unfit',
      'Library new',
    ]);
    expect(result.skipped[0]?.reason).toContain('already exists');
    expect(result.skipped[1]?.reason).toContain('do not fit a switch');
    expect(await auditActions()).toContain(`preset_created: Library new by ${TEST_USERNAME}`);
    // Nothing made answers 200, not 201.
    await owner(
      '/api/presets/import',
      { method: 'POST', json: { presets: [switchBody('Library new')] } },
      HTTP_STATUS.OK,
    );
    // Too many at once is refused before anything is written.
    await owner(
      '/api/presets/import',
      { method: 'POST', json: { presets: Array.from({ length: 201 }, () => switchBody('Many')) } },
      HTTP_STATUS.BAD_REQUEST,
    );
    // The download is the same shape, without who made them.
    const response = await call('/api/presets/library.json', { cookie: await login() });
    expect(response.status).toBe(HTTP_STATUS.OK);
    expect(response.headers.get('Content-Disposition')).toBe(
      `attachment; filename="${presetLibraryFileName(env.APP_NAME)}"`,
    );
    const library = await response.json<{ presets: Record<string, unknown>[] }>();
    const names = library.presets.map((preset) => preset['name']);
    expect(names).toContain('Library new');
    expect(library.presets.every((preset) => !('createdBy' in preset))).toBe(true);
  });
});

describe('a library past one request’s limit', () => {
  it('downloads every preset, and goes back in whole a part at a time, though not in one request', async () => {
    const count = PRESET_IMPORT_MAX + 1;
    const made = nowIso();
    // More presets than one import request takes, written straight to the table.
    await env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?1)
       INSERT INTO item_presets (id, name, type, make, model, units, details, extras, created_by, username, created_at, updated_at, organization_id)
       SELECT printf('00000000-0000-4000-8000-%012d', i), 'Round trip ' || i, 'switch', 'X', 'M' || i, 1,
         ?2, '[]', NULL, '', ?3, ?3, (SELECT id FROM organizations WHERE slug = 'default') FROM n`,
    )
      .bind(count, JSON.stringify(SWITCH_DETAILS), made)
      .run();
    const response = await call('/api/presets/library.json', { cookie: await login() });
    const library = await response.json<PresetLibrary>();
    const ours = library.presets.filter((preset) => preset.name.startsWith('Round trip '));
    expect(ours).toHaveLength(count);
    // The whole file in one request is past the limit, as it always was.
    await owner(
      '/api/presets/import',
      { method: 'POST', json: { presets: ours } },
      HTTP_STATUS.BAD_REQUEST,
    );
    // Sent the way the import sheet sends it, every preset comes back.
    await env.DB.prepare("DELETE FROM item_presets WHERE name LIKE 'Round trip %'").run();
    const parts = presetLibraryParts({ presets: ours });
    expect(parts.length).toBeGreaterThan(1);
    let created = 0;
    for (const part of parts) {
      const result = await owner<{ created: ItemPreset[] }>(
        '/api/presets/import',
        { method: 'POST', json: part },
        HTTP_STATUS.CREATED,
      );
      created += result.created.length;
    }
    expect(created).toBe(count);
    const back = await presets();
    expect(back.filter((preset) => preset.name.startsWith('Round trip '))).toHaveLength(count);
  });
});

describe('POST /api/items/:id/preset', () => {
  it('takes the model off a device and leaves everything that names that one device', async () => {
    const device = await addItem(owner, `/api/rooms/${site.room}`, 'access_point', 'Lobby AP', {
      mountLocation: 'Ceiling',
    });
    await owner(`/api/items/${device.id}`, {
      method: 'PATCH',
      json: {
        make: 'Ubiquiti',
        model: 'U6-Pro',
        serial: 'SN-SECRET-1',
        ipAddress: '10.0.0.9',
        macAddress: 'aa:bb:cc:dd:ee:ff',
        firmware: '6.6.55',
        locationNote: 'Above the reception desk',
      },
    });
    const { preset } = await owner<{ preset: ItemPreset }>(
      `/api/items/${device.id}/preset`,
      { method: 'POST', json: { name: 'U6-Pro' } },
      HTTP_STATUS.CREATED,
    );
    expect(preset).toMatchObject({
      name: 'U6-Pro',
      type: 'access_point',
      make: 'Ubiquiti',
      model: 'U6-Pro',
      details: { mountLocation: 'Ceiling' },
    });
    // Nothing that identifies the device it came from travels with it.
    const carried = JSON.stringify(preset);
    for (const secret of [
      'SN-SECRET-1',
      '10.0.0.9',
      'aa:bb:cc:dd:ee:ff',
      '6.6.55',
      'Above the reception desk',
      'Lobby AP',
    ]) {
      expect(carried).not.toContain(secret);
    }
    await owner(`/api/presets/${preset.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('is a 404 for a device that is not there, and a 409 for a name in use', async () => {
    await owner(
      `/api/items/${site.item}/preset`,
      { method: 'POST', json: { name: 'Missing device preset' } },
      HTTP_STATUS.CREATED,
    );
    await owner(
      `/api/items/${site.item}/preset`,
      { method: 'POST', json: { name: 'missing device preset' } },
      HTTP_STATUS.CONFLICT,
    );
    await owner(
      `/api/items/${site.client}/preset`,
      { method: 'POST', json: { name: 'No such device' } },
      HTTP_STATUS.NOT_FOUND,
    );
    const listed = await presets();
    const saved = listed.find((preset) => preset.name === 'Missing device preset');
    expect(saved).toBeDefined();
    await owner(`/api/presets/${saved?.id ?? ''}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });
});

describe('preset templates', () => {
  const layout = {
    heightU: 1,
    enforceNames: true,
    front: {
      groups: [
        { connector: 'RJ45', prefix: 'SW', direction: 'ltr', rows: 1, cols: 24, startNumber: 1 },
      ],
      texts: [{ text: 'Console' }],
      icons: [],
    },
    back: { groups: [], texts: [], icons: [] },
  };

  it('saves, reads back, and clears a face layout, and refuses a bad one', async () => {
    const created = await savePreset(owner, { ...switchBody('USW-24 template'), layout });
    expect(created.layout).toEqual(layout);
    const listed = await presets();
    expect(listed.find((preset) => preset.id === created.id)?.layout).toEqual(layout);
    // A patch clears the layout with null.
    const { preset } = await owner<{ preset: ItemPreset }>(
      `/api/presets/${created.id}`,
      { method: 'PATCH', json: { layout: null } },
      HTTP_STATUS.OK,
    );
    expect(preset.layout).toBeNull();
    // A layout with a height out of range is refused.
    await owner(
      `/api/presets/${created.id}`,
      { method: 'PATCH', json: { layout: { ...layout, heightU: 0 } } },
      HTTP_STATUS.BAD_REQUEST,
    );
  });
});

describe('a preset’s product picture', () => {
  it('takes an image, serves it back, replaces it, and lets the old bytes go', async () => {
    const created = await savePreset(owner, switchBody('USW-24 pictured'));
    expect(created.pictureUpdatedAt).toBeNull();
    // Nothing to serve before one is uploaded.
    const before = await call(`/api/presets/${created.id}/picture`, { cookie: ownerCookie });
    expect(before.status).toBe(HTTP_STATUS.NOT_FOUND);

    const { preset: pictured } = await owner<{ preset: ItemPreset }>(
      `/api/presets/${created.id}/picture`,
      { method: 'PUT', body: photoForm(pngHeader(64, 64), null, undefined, 'image/png') },
    );
    expect(pictured.pictureUpdatedAt).not.toBeNull();
    const served = await call(`/api/presets/${created.id}/picture`, { cookie: ownerCookie });
    expect(served.status).toBe(HTTP_STATUS.OK);
    expect(served.headers.get('Content-Type')).toBe('image/png');
    // The bucket key never leaves the Worker; the row says only when it changed.
    expect(JSON.stringify(pictured)).not.toContain('presets/picture');
    // A session is needed to read it, as for every other byte the app serves.
    const anonymous = await call(`/api/presets/${created.id}/picture`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);

    // Not an image: refused, and the picture already saved stays.
    await owner(
      `/api/presets/${created.id}/picture`,
      { method: 'PUT', body: photoForm(new TextEncoder().encode('not a picture'), null) },
      HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE,
    );
    const stillThere = await presets();
    expect(stillThere.find((preset) => preset.id === created.id)?.pictureUpdatedAt).toBe(
      pictured.pictureUpdatedAt,
    );

    // A replacement gets a new address, so a cached one is never shown instead,
    // and the bytes it replaced are taken out of the bucket rather than left.
    const { preset: replaced } = await owner<{ preset: ItemPreset }>(
      `/api/presets/${created.id}/picture`,
      { method: 'PUT', body: photoForm(jpegHeader(32, 32), null, undefined, 'image/jpeg') },
    );
    expect(replaced.pictureUpdatedAt).not.toBe(pictured.pictureUpdatedAt);
    expect(await objectKeys('presets/picture')).toHaveLength(1);
    const reserved = await call(`/api/presets/${created.id}/picture`, { cookie: ownerCookie });
    expect(reserved.headers.get('Content-Type')).toBe('image/jpeg');

    const { preset: cleared } = await owner<{ preset: ItemPreset }>(
      `/api/presets/${created.id}/picture`,
      { method: 'DELETE' },
    );
    expect(cleared.pictureUpdatedAt).toBeNull();
    expect(await objectKeys('presets/picture')).toEqual([]);
    const gone = await call(`/api/presets/${created.id}/picture`, { cookie: ownerCookie });
    expect(gone.status).toBe(HTTP_STATUS.NOT_FOUND);
    // Removing a picture that is not there says so rather than answering success.
    await owner(`/api/presets/${created.id}/picture`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
  });

  it('lets only whoever may change the preset change its picture', async () => {
    const mine = await savePreset(owner, switchBody('USW-24 owner picture'));
    await member(
      `/api/presets/${mine.id}/picture`,
      { method: 'PUT', body: photoForm(pngHeader(8, 8), null, undefined, 'image/png') },
      HTTP_STATUS.FORBIDDEN,
    );
    // The maker may, and anyone signed in may look at what they saved.
    const theirs = await savePreset(member, switchBody('USW-24 member picture'));
    await member(`/api/presets/${theirs.id}/picture`, {
      method: 'PUT',
      body: photoForm(pngHeader(8, 8), null, undefined, 'image/png'),
    });
    const readable = await call(`/api/presets/${theirs.id}/picture`, { cookie: ownerCookie });
    expect(readable.status).toBe(HTTP_STATUS.OK);
    // A preset that is not there is a 404, not a 403.
    await owner(
      '/api/presets/00000000-0000-4000-8000-000000000000/picture',
      { method: 'DELETE' },
      HTTP_STATUS.NOT_FOUND,
    );
  });
});
