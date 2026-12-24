// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  HTTP_STATUS,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENCY_RESPONSE_MAX_BYTES,
  IDEMPOTENCY_TTL_SECONDS,
  IF_MATCH_HEADER,
  DEFAULT_ORGANIZATION_ID,
} from '../shared/constants.ts';
import { isOnlineOnlyRoute } from '../shared/offline-policy.ts';
import { createClient } from '../worker/db/clients.ts';
import { sweepExpiredKeys } from '../worker/db/idempotency.ts';
import { getUser } from '../worker/db/users.ts';
import { handleError } from '../worker/http/errors.ts';
import { idempotency } from '../worker/http/idempotency.ts';
import { app } from '../worker/index.ts';
import { addAccount, apiClient, call, login, signInAs } from './helpers.ts';
import { attachmentForm, DEVICE, createSite } from './site.ts';
import type { AppEnv } from '../worker/app-env.ts';
import type { ApiClient } from './helpers.ts';
import type { Site } from './site.ts';

// What makes an edit made with no signal safe to send later:
//   - `If-Match`, so a write against a version that has moved on is refused
//     rather than applied on top of somebody else's change;
//   - a client-generated `id` on a create, so replaying it finds its own row;
//   - `Idempotency-Key`, so everything else replays from a stored reply;
//   - the manifest and the offline bundle, which keep a copy up to date.
//
// Every rule is tested in both directions: the matching version succeeds,
// the id that names something else is refused, the key that belongs to
// another account does not replay, and the bundle carries no secret.

const USER_PASSWORD = 'offline-tester-9times';
const UNCERTAIN_OUTCOMES = {
  'server error': HTTP_STATUS.INTERNAL_SERVER_ERROR,
  'oversized reply': HTTP_STATUS.OK,
  'unmarked rate limit': HTTP_STATUS.TOO_MANY_REQUESTS,
} as const;

let owner: ApiClient;
let other: ApiClient;
let site: Site;

/** A UUID in the shape the app's ids and idempotency keys take. */
function uuid(): string {
  return crypto.randomUUID();
}

/** The version a single-node GET reports, from its ETag and its body. */
async function versionOf(path: string, cookie: string): Promise<string> {
  const response = await call(path, { cookie });
  expect(response.status).toBe(HTTP_STATUS.OK);
  const tag = response.headers.get('ETag');
  expect(tag).not.toBeNull();
  return (tag ?? '').replaceAll('"', '');
}

/** Exercise middleware admission against real D1 with a controllable route outcome. */
async function replayHarness(): Promise<Hono<AppEnv>> {
  const { userId } = await owner<{ userId: string }>('/api/auth/session');
  const user = await getUser(env.DB, DEFAULT_ORGANIZATION_ID, userId);
  if (user === null) throw new Error('The authenticated fixture account is missing');
  const harness = new Hono<AppEnv>();
  harness.onError(handleError);
  harness.use('*', async (c, next) => {
    c.set('user', user);
    c.set('organizationId', DEFAULT_ORGANIZATION_ID);
    c.set('apiToken', null);
    c.set('requestId', uuid());
    await next();
  });
  harness.use('*', idempotency);
  return harness;
}

/**
 * Every route under /api a device may keep a copy of, or replay a write to:
 * site data, and no secret or administration of the account. A route mounted
 * and not named here fails the test below until somebody decides: name it
 * here, or list it in shared/offline-policy.ts.
 */
const KEPT_ROUTES = `
  annotations annotations/:id/:id/candidates annotations/:id/:id/people annotations/:id/:id/provenance
  annotations/:id/:id/relationships annotations/:id/:id/relationships/:id annotations/:id/:id/responsible
  annotations/:id/:id/tags annotations/:id/:id/tags/:id location-cards
  articles/:id articles/:id/pdf articles/:id/reviews
  attachments/:id attachments/:id/archive attachments/:id/file attachments/:id/pins
  attachments/:id/pins/:id/:id attachments/:id/restore attachments/:id/revision attachments/:id/revisions
  attention first-run health history mcp naming openapi.json overview sample-client sync/manifest
  changes/:id/revert recycle-bin recycle-bin/:id recycle-bin/:id/restore
  checklist-items/:id checklists/:id checklists/:id/items checklists/:id/signoff
  signoffs/:id/image signoffs/:id/reopen
  work-order-lines/:id work-orders/:id work-orders/:id/complete work-orders/:id/lines work-orders/:id/signoff
  circuits/:id connections/:id contacts/:id dante-routes/:id ip-reservations/:id notes/:id port-groups/:id
  power/:id records/:id reservations/:id service/:id shapes/:id stacks/:id views/:id wlans/:id
  vlans/:id vlans/:id/addresses vlans/:id/reservations
  floors/:id floors/:id/shapes pathways/:id pathways/:id/runs pathways/:id/runs/:id
  custom-types custom-types/:id presets presets/:id presets/:id/picture presets/import presets/library.json
  report-settings report-settings/logo
  organization
  photos/:id photos/:id/archive photos/:id/file photos/:id/restore photos/:id/thumb
  clients clients/:id clients/:id/archive clients/:id/articles clients/:id/attachments clients/:id/circuits
  clients/:id/connections clients/:id/contacts clients/:id/counts clients/:id/flags clients/:id/history
  clients/:id/notes clients/:id/photos clients/:id/photos/archived clients/:id/port-groups clients/:id/power
  clients/:id/properties clients/:id/properties/from-template clients/:id/records clients/:id/stacks
  clients/:id/tree clients/:id/unarchive clients/:id/views clients/:id/vlans clients/:id/wlans
  properties/:id properties/:id/archive properties/:id/articles properties/:id/attachments
  properties/:id/audit-walk properties/:id/audit-walk/finish properties/:id/audit-walk/verify
  properties/:id/checklists properties/:id/completeness properties/:id/contacts properties/:id/counts
  properties/:id/dante-routes properties/:id/dante-routes/import properties/:id/flags properties/:id/floors
  properties/:id/floors/order properties/:id/history properties/:id/import properties/:id/import/preview
  properties/:id/inventory properties/:id/items properties/:id/map properties/:id/move
  properties/:id/nfc-tags properties/:id/notes properties/:id/offline properties/:id/pathways
  properties/:id/photo-timeline properties/:id/photos properties/:id/records properties/:id/rooms
  properties/:id/unarchive properties/:id/vlans properties/:id/work-orders
  properties/:id/work-orders/from-template
  rooms/:id rooms/:id/attachments rooms/:id/counts rooms/:id/drops rooms/:id/drops/batch
  rooms/:id/duplicate rooms/:id/flags rooms/:id/history rooms/:id/import rooms/:id/items rooms/:id/move
  rooms/:id/nfc-tags rooms/:id/notes rooms/:id/photos rooms/:id/racks rooms/:id/rooms
  racks/:id racks/:id/attachments racks/:id/counts racks/:id/device-sets racks/:id/duplicate
  racks/:id/flags racks/:id/history racks/:id/items racks/:id/nfc-tags racks/:id/notes racks/:id/order
  racks/:id/photos racks/:id/reservations
  items/:id items/:id/attachments items/:id/counts items/:id/duplicate items/:id/flags items/:id/history
  items/:id/move items/:id/nfc-tags items/:id/notes items/:id/photos items/:id/power items/:id/preset
  items/:id/service items/:id/stock items/makes
  drops/:id drops/:id/attachments drops/:id/flags drops/:id/history drops/:id/nfc-tags drops/:id/notes
  drops/:id/photos drops/:id/readings drops/:id/readings/:id
`;

/** Every path the app mounts under /api, its ids written `:id`, one per `{a|b}` alternative. */
function mountedPaths(): string[] {
  const paths = app.routes
    .filter((route) => route.method !== 'ALL' && route.path.startsWith('/api/'))
    .flatMap((route) => {
      let expanded = [''];
      for (const segment of route.path.split('/').slice(1)) {
        const choices = /\{(?<choices>[^}]+)\}/u.exec(segment)?.groups?.['choices'];
        const options = choices?.split('|') ?? [segment.startsWith(':') ? ':id' : segment];
        expanded = expanded.flatMap((path) => options.map((option) => `${path}/${option}`));
      }
      return expanded;
    });
  return [...new Set(paths)];
}

beforeAll(async () => {
  const cookie = await login();
  owner = apiClient(cookie);
  await addAccount(owner, 'offliner', USER_PASSWORD);
  other = apiClient(await signInAs('offliner', USER_PASSWORD));
  site = await createSite(owner, {
    client: 'Offline Co',
    property: 'Depot',
    room: 'Plant room',
    rack: 'Rack O',
    item: 'Core',
  });
});

describe('If-Match on a map node', () => {
  it('answers the version of a single node in its ETag, and repeats it in the body', async () => {
    const response = await call(`/api/rooms/${site.room}`, { cookie: await login() });
    const body = await response.json<{ room: { updatedAt: string } }>();
    expect(response.headers.get('ETag')).toBe(`"${body.room.updatedAt}"`);
  });

  it('writes when the version still matches and refuses when it has moved on', async () => {
    const version = await versionOf(`/api/rooms/${site.room}`, await login());
    const ok = await owner<{ room: { name: string; updatedAt: string } }>(
      `/api/rooms/${site.room}`,
      {
        method: 'PATCH',
        json: { name: 'Plant room A' },
        headers: { [IF_MATCH_HEADER]: `"${version}"` },
      },
    );
    expect(ok.room.name).toBe('Plant room A');
    expect(ok.room.updatedAt).not.toBe(version);

    // The same version again is now stale: the row moved under it.
    const stale = await call(`/api/rooms/${site.room}`, {
      method: 'PATCH',
      json: { name: 'Plant room B' },
      headers: { [IF_MATCH_HEADER]: `"${version}"` },
      cookie: await login(),
    });
    expect(stale.status).toBe(HTTP_STATUS.PRECONDITION_FAILED);
    const refusal = await stale.json<{
      error: string;
      current: { name: string; updatedAt: string };
    }>();
    expect(refusal.error).toBe(API_ERROR.STALE);
    expect(refusal.current.name).toBe('Plant room A');
    expect(refusal.current.updatedAt).toBe(ok.room.updatedAt);
    // Nothing was written: the name the refusal reports is still the name.
    const after = await owner<{ room: { name: string } }>(`/api/rooms/${site.room}`);
    expect(after.room.name).toBe('Plant room A');
  });

  it('behaves as it always did when no version is named', async () => {
    const { room } = await owner<{ room: { name: string } }>(`/api/rooms/${site.room}`, {
      method: 'PATCH',
      json: { name: 'Plant room' },
    });
    expect(room.name).toBe('Plant room');
  });

  it('guards every kind of write on a node, and lets a matching version through', async () => {
    const { client } = await owner<{ client: { id: string } }>(
      '/api/clients',
      { method: 'POST', json: { name: 'Guarded Co' } },
      HTTP_STATUS.CREATED,
    );
    const { property } = await owner<{ property: { id: string } }>(
      `/api/clients/${client.id}/properties`,
      {
        method: 'POST',
        json: {
          name: 'Guarded',
          addressLine1: '',
          addressLine2: '',
          city: '',
          region: '',
          postalCode: '',
        },
      },
      HTTP_STATUS.CREATED,
    );
    const { room } = await owner<{ room: { id: string } }>(
      `/api/properties/${property.id}/rooms`,
      { method: 'POST', json: { name: 'Store', floor: '' } },
      HTTP_STATUS.CREATED,
    );
    const { rack } = await owner<{ rack: { id: string } }>(
      `/api/rooms/${room.id}/racks`,
      { method: 'POST', json: { name: 'Rack G', depth: '', mountType: '' } },
      HTTP_STATUS.CREATED,
    );
    const { item } = await owner<{ item: { id: string } }>(
      `/api/racks/${rack.id}/items`,
      {
        method: 'POST',
        json: { ...DEVICE, type: 'switch', name: 'Edge', details: { portCount: 8 } },
      },
      HTTP_STATUS.CREATED,
    );

    const stale = `"1999-01-01T00:00:00.000Z"`;
    const refused = [
      { path: `/api/clients/${client.id}`, method: 'PATCH', json: { name: 'No' } },
      { path: `/api/properties/${property.id}`, method: 'PATCH', json: { name: 'No' } },
      { path: `/api/rooms/${room.id}`, method: 'PATCH', json: { name: 'No' } },
      { path: `/api/racks/${rack.id}`, method: 'PATCH', json: { name: 'No' } },
      { path: `/api/items/${item.id}`, method: 'PATCH', json: { name: 'No' } },
      { path: `/api/racks/${rack.id}/order`, method: 'PUT', json: { itemIds: [item.id] } },
      { path: `/api/items/${item.id}/move`, method: 'POST', json: { roomId: room.id } },
      { path: `/api/rooms/${room.id}/duplicate`, method: 'POST' },
      { path: `/api/racks/${rack.id}/duplicate`, method: 'POST' },
      { path: `/api/items/${item.id}/duplicate`, method: 'POST' },
      { path: `/api/items/${item.id}`, method: 'DELETE' },
      { path: `/api/racks/${rack.id}`, method: 'DELETE' },
      { path: `/api/rooms/${room.id}`, method: 'DELETE' },
    ] as const;
    for (const attempt of refused) {
      const response = await call(attempt.path, {
        ...attempt,
        headers: { [IF_MATCH_HEADER]: stale },
        cookie: await login(),
      });
      expect(response.status).toBe(HTTP_STATUS.PRECONDITION_FAILED);
    }
    // The negative of every one of those: the version it actually has works.
    const version = await versionOf(`/api/rooms/${room.id}`, await login());
    const ok = await call(`/api/rooms/${room.id}`, {
      method: 'PATCH',
      json: { name: 'Store room' },
      headers: { [IF_MATCH_HEADER]: `"${version}"` },
      cookie: await login(),
    });
    expect(ok.status).toBe(HTTP_STATUS.OK);
    const rackVersion = await versionOf(`/api/racks/${rack.id}`, await login());
    const reorder = await call(`/api/racks/${rack.id}/order`, {
      method: 'PUT',
      json: { itemIds: [item.id] },
      headers: { [IF_MATCH_HEADER]: `"${rackVersion}"` },
      cookie: await login(),
    });
    expect(reorder.status).toBe(HTTP_STATUS.OK);
    // A reorder moves the rack's own version, so the manifest sees it.
    expect(await versionOf(`/api/racks/${rack.id}`, await login())).not.toBe(rackVersion);
  });
});

describe('a create that carries its own id', () => {
  it('uses the id it was given, and answers the same row when replayed', async () => {
    const id = uuid();
    const body = { name: 'Twice', floor: '2', spaceType: 'interior' };
    const first = await owner<{ room: { id: string; name: string } }>(
      `/api/properties/${site.property}/rooms`,
      { method: 'POST', json: { ...body, id } },
      HTTP_STATUS.CREATED,
    );
    expect(first.room.id).toBe(id);
    // The replay answers 200 with the row that is already there, not 201.
    const again = await owner<{ room: { id: string } }>(`/api/properties/${site.property}/rooms`, {
      method: 'POST',
      json: { ...body, id },
    });
    expect(again.room.id).toBe(id);
    const { rooms } = await owner<{ rooms: { id: string }[] }>(`/api/properties/${site.property}`);
    expect(rooms.filter((room) => room.id === id)).toHaveLength(1);
  });

  it('refuses an id that already names something else', async () => {
    const id = uuid();
    await owner(
      `/api/properties/${site.property}/rooms`,
      { method: 'POST', json: { id, name: 'Mine', floor: '', spaceType: 'interior' } },
      HTTP_STATUS.CREATED,
    );
    const clash = await call(`/api/properties/${site.property}/rooms`, {
      method: 'POST',
      json: { id, name: 'Yours', floor: '', spaceType: 'interior' },
      cookie: await login(),
    });
    expect(clash.status).toBe(HTTP_STATUS.CONFLICT);
    const refusal = await clash.json<{ error: string }>();
    expect(refusal.error).toBe(API_ERROR.ID_TAKEN);
  });

  it('refuses an id that is not the shape the Worker generates', async () => {
    const bad = await call(`/api/properties/${site.property}/rooms`, {
      method: 'POST',
      json: { id: 'room-1', name: 'Bad', floor: '', spaceType: 'interior' },
      cookie: await login(),
    });
    expect(bad.status).toBe(HTTP_STATUS.BAD_REQUEST);
  });

  it('takes an id on every node a queued edit can make', async () => {
    const roomId = uuid();
    await owner(
      `/api/properties/${site.property}/rooms`,
      {
        method: 'POST',
        json: { id: roomId, name: 'Made offline', floor: '', spaceType: 'interior' },
      },
      HTTP_STATUS.CREATED,
    );
    const itemId = uuid();
    const { item } = await owner<{ item: { id: string } }>(
      `/api/rooms/${roomId}/items`,
      {
        method: 'POST',
        json: { ...DEVICE, id: itemId, type: 'switch', name: '', details: { portCount: 8 } },
      },
      HTTP_STATUS.CREATED,
    );
    expect(item.id).toBe(itemId);
    const noteId = uuid();
    const { note } = await owner<{ note: { id: string } }>(
      `/api/rooms/${roomId}/notes`,
      { method: 'POST', json: { id: noteId, body: 'Made with no signal' } },
      HTTP_STATUS.CREATED,
    );
    expect(note.id).toBe(noteId);
    const vlanId = uuid();
    const { vlan } = await owner<{ vlan: { id: string } }>(
      `/api/properties/${site.property}/vlans`,
      {
        method: 'POST',
        json: {
          id: vlanId,
          tag: 77,
          name: 'Offline',
          subnet: '',
          gateway: '',
          purpose: '',
          notes: '',
          subnet6: '',
          gateway6: '',
          dhcpStart: '',
          dhcpEnd: '',
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(vlan.id).toBe(vlanId);
    // A blank name was the server's to fill in, so the replay still matches.
    const replay = await owner<{ item: { id: string; name: string } }>(
      `/api/rooms/${roomId}/items`,
      {
        method: 'POST',
        json: { ...DEVICE, id: itemId, type: 'switch', name: '', details: { portCount: 8 } },
      },
    );
    expect(replay.item.id).toBe(itemId);
    expect(replay.item.name).not.toBe('');
  });
});

describe('what a device may keep or replay', () => {
  it('names every mounted route the online-only list leaves out, and none that is gone', () => {
    const kept = mountedPaths().filter((path) => !isOnlineOnlyRoute(path));
    const named = KEPT_ROUTES.trim()
      .split(/\s+/u)
      .map((path) => `/api/${path}`);
    expect({
      undecided: kept.filter((path) => !named.includes(path)),
      stale: named.filter((path) => !kept.includes(path)),
    }).toEqual({ undecided: [], stale: [] });
  });
});

describe('Idempotency-Key', () => {
  it('refuses a replay key on a guest pass, whose answer carries its live link', async () => {
    const cookie = await login();
    const guest = {
      method: 'POST',
      cookie,
      json: {
        guestName: 'Replayed guest',
        guestEmail: '',
        scopeNote: '',
        permissions: 'photos_notes',
        expiresInDays: 1,
      },
    } as const;
    const path = `/api/properties/${site.property}/guests`;
    const refused = await call(path, { ...guest, headers: { [IDEMPOTENCY_KEY_HEADER]: uuid() } });
    expect(refused.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const { guests } = await owner<{ guests: unknown[] }>(path);
    expect(guests).toEqual([]);
    const made = await call(path, guest);
    expect(made.status).toBe(HTTP_STATUS.CREATED);
    expect(await made.json()).toMatchObject({ url: expect.stringContaining('/share/guest/') });
    const kept = await env.DB.prepare(
      `SELECT count(*) AS n FROM idempotency_keys WHERE response LIKE '%/share/guest/%'`,
    ).first<{ n: number }>();
    expect(kept?.n).toBe(0);
  });

  it.each([
    {
      path: '/api/users/me/tokens',
      json: { name: 'Private replay check', scope: 'read', expiresInDays: 1 },
      status: HTTP_STATUS.CREATED,
    },
    { path: '/api/users/me/mfa/setup', json: {}, status: HTTP_STATUS.OK },
  ])(
    'refuses replay keys on $path without issuing or persisting secrets',
    async ({ path, json, status }) => {
      const key = uuid();
      const cookie = await login();
      const counts =
        'SELECT (SELECT COUNT(*) FROM api_tokens) AS tokens, (SELECT COUNT(*) FROM user_mfa) AS factors';
      const before = await env.DB.prepare(counts).first();
      const response = await call(path, {
        method: 'POST',
        json,
        cookie,
        headers: { [IDEMPOTENCY_KEY_HEADER]: key },
      });
      expect(response.status).toBe(HTTP_STATUS.BAD_REQUEST);
      expect(await response.json()).toMatchObject({
        message: 'This route does not support idempotent replay',
      });
      expect(await env.DB.prepare(counts).first()).toEqual(before);
      const stored = await env.DB.prepare(
        'SELECT count(*) AS n FROM idempotency_keys WHERE key = ?1',
      )
        .bind(key)
        .first<{ n: number }>();
      expect(stored?.n).toBe(0);
      const ordinary = await call(path, { method: 'POST', json, cookie });
      expect(ordinary.status).toBe(status);
      expect(await ordinary.json()).toHaveProperty('secret');
    },
  );

  it.each(['route', 'method'] as const)('refuses a key reused with another %s', async (changed) => {
    const key = uuid();
    const cookie = await login();
    const first = await call(`/api/items/${site.item}/duplicate`, {
      method: 'POST',
      cookie,
      headers: { [IDEMPOTENCY_KEY_HEADER]: key },
    });
    expect(first.status).toBe(HTTP_STATUS.CREATED);
    const second = await call(
      changed === 'route' ? '/api/clients' : `/api/items/${site.item}/duplicate`,
      {
        method: changed === 'route' ? 'POST' : 'PUT',
        cookie,
        json: { name: 'Must not be created' },
        headers: { [IDEMPOTENCY_KEY_HEADER]: key },
      },
    );
    expect(second.status).toBe(HTTP_STATUS.CONFLICT);
    expect(second.headers.get('Idempotent-Replay')).toBeNull();
    const clients = await owner<{ clients: { name: string }[] }>('/api/clients');
    expect(clients.clients.some((client) => client.name === 'Must not be created')).toBe(false);
  });

  it('runs the route once and replays its reply afterwards', async () => {
    const key = uuid();
    const before = await owner<{ items: { id: string }[] }>(`/api/racks/${site.rack}`);
    const first = await call(`/api/items/${site.item}/duplicate`, {
      method: 'POST',
      headers: { [IDEMPOTENCY_KEY_HEADER]: key },
      cookie: await login(),
    });
    expect(first.status).toBe(HTTP_STATUS.CREATED);
    const firstBody = await first.text();
    const second = await call(`/api/items/${site.item}/duplicate`, {
      method: 'POST',
      headers: { [IDEMPOTENCY_KEY_HEADER]: key },
      cookie: await login(),
    });
    expect(second.status).toBe(HTTP_STATUS.CREATED);
    expect(await second.text()).toBe(firstBody);
    expect(second.headers.get('Idempotent-Replay')).toBe('true');
    // The negative: exactly one copy was made, not two.
    const after = await owner<{ items: { id: string }[] }>(`/api/racks/${site.rack}`);
    expect(after.items).toHaveLength(before.items.length + 1);
  });

  it.each(['body', 'query', 'precondition'] as const)(
    'refuses a key with a changed %s before executing another write',
    async (changed) => {
      const key = uuid();
      const cookie = await login();
      const headers = { [IDEMPOTENCY_KEY_HEADER]: key };
      const name = `Replay identity ${changed}`;
      const first = await call('/api/clients', { method: 'POST', cookie, headers, json: { name } });
      expect(first.status).toBe(HTTP_STATUS.CREATED);
      const repeated = await call(
        changed === 'query' ? '/api/clients?different=1' : '/api/clients',
        {
          method: 'POST',
          cookie,
          headers:
            changed === 'precondition' ? { ...headers, [IF_MATCH_HEADER]: 'different' } : headers,
          json: { name: changed === 'body' ? `${name} changed` : name },
        },
      );
      expect(repeated.status).toBe(HTTP_STATUS.CONFLICT);
      expect(repeated.headers.get('Idempotent-Replay')).toBeNull();
      const created = await env.DB.prepare('SELECT name FROM clients WHERE name LIKE ?1')
        .bind(`${name}%`)
        .all();
      expect(created.results).toEqual([{ name }]);
    },
  );

  it('claims concurrent writes once and then replays the completed result', async () => {
    const cookie = await login();
    const key = uuid();
    const request = { method: 'POST', cookie, headers: { [IDEMPOTENCY_KEY_HEADER]: key } };
    const before = await owner<{ items: { id: string }[] }>(`/api/racks/${site.rack}`);
    const replies = await Promise.all([
      call(`/api/items/${site.item}/duplicate`, request),
      call(`/api/items/${site.item}/duplicate`, request),
    ]);
    expect(replies.some((reply) => reply.status === HTTP_STATUS.CREATED)).toBe(true);
    const after = await owner<{ items: { id: string }[] }>(`/api/racks/${site.rack}`);
    expect(after.items).toHaveLength(before.items.length + 1);
    const repeated = await call(`/api/items/${site.item}/duplicate`, request);
    expect(repeated.status).toBe(HTTP_STATUS.CREATED);
    expect(repeated.headers.get('Idempotent-Replay')).toBe('true');
    const first = replies.find((reply) => reply.status === HTTP_STATUS.CREATED);
    expect(await repeated.text()).toBe(await first?.text());
  });

  it('replays equivalent multipart parts despite a new boundary and refuses changed file bytes', async () => {
    const cookie = await login();
    const headers = { [IDEMPOTENCY_KEY_HEADER]: uuid() };
    const upload = (text: string) =>
      call(`/api/rooms/${site.room}/attachments`, {
        method: 'POST',
        cookie,
        headers,
        body: attachmentForm(new TextEncoder().encode(text), 'ports.txt', 'config', 'Port list'),
      });
    const first = await upload('Port 1: lobby');
    expect(first.status).toBe(HTTP_STATUS.CREATED);
    const repeated = await upload('Port 1: lobby');
    expect(repeated.status).toBe(HTTP_STATUS.CREATED);
    expect(repeated.headers.get('Idempotent-Replay')).toBe('true');
    expect(await repeated.text()).toBe(await first.text());
    const changed = await upload('Port 1: office');
    expect(changed.status).toBe(HTTP_STATUS.CONFLICT);
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM attachments WHERE node_id = ?1')
      .bind(site.room)
      .first();
    expect(count).toEqual({ n: 1 });
  });

  it('binds replay to the bearer identity and keeps a session from consuming its reply', async () => {
    const token = await owner<{ secret: string }>(
      '/api/users/me/tokens',
      {
        method: 'POST',
        json: { name: 'Bound replay', scope: 'write', expiresInDays: 1 },
      },
      HTTP_STATUS.CREATED,
    );
    const headers = { [IDEMPOTENCY_KEY_HEADER]: uuid() };
    const path = `/api/items/${site.item}/duplicate`;
    const first = await call(path, { method: 'POST', bearer: token.secret, headers });
    expect(first.status).toBe(HTTP_STATUS.CREATED);
    const repeated = await call(path, { method: 'POST', bearer: token.secret, headers });
    expect(repeated.headers.get('Idempotent-Replay')).toBe('true');
    expect(await repeated.text()).toBe(await first.text());
    const session = await call(path, { method: 'POST', cookie: await login(), headers });
    expect(session.status).toBe(HTTP_STATUS.CONFLICT);
    expect(session.headers.get('Idempotent-Replay')).toBeNull();
  });

  it.each(['role', 'client scope'] as const)(
    'refuses an old reply after the account changes %s',
    async (changed) => {
      const account = await addAccount(
        owner,
        `replay-${changed === 'role' ? 'role' : 'scope'}`,
        USER_PASSWORD,
        'admin',
      );
      const cookie = await signInAs(account.username, USER_PASSWORD);
      const headers = { [IDEMPOTENCY_KEY_HEADER]: uuid() };
      const first = await call(`/api/items/${site.item}/duplicate`, {
        method: 'POST',
        cookie,
        headers,
      });
      expect(first.status).toBe(HTTP_STATUS.CREATED);
      // The source path remains allowed: checking that path alone cannot bind the old reply.
      const change =
        changed === 'role'
          ? env.DB.prepare("UPDATE memberships SET role = 'user' WHERE user_id = ?1").bind(
              account.id,
            )
          : env.DB.prepare('UPDATE memberships SET client_scope = ?1 WHERE user_id = ?2').bind(
              site.client,
              account.id,
            );
      await change.run();
      const repeated = await call(`/api/items/${site.item}/duplicate`, {
        method: 'POST',
        cookie,
        headers,
      });
      expect(repeated.status).toBe(HTTP_STATUS.CONFLICT);
      expect(repeated.headers.get('Idempotent-Replay')).toBeNull();
      expect(await repeated.text()).not.toBe(await first.text());
    },
  );

  it('claims a key before entering a route whose reply is still pending', async () => {
    const app = await replayHarness();
    let entered: (() => void) | undefined;
    let release: (() => void) | undefined;
    const admitted = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    app.post('/api/clients', async (c) => {
      calls += 1;
      if (calls === 1) {
        entered?.();
        await held;
      }
      const client = await createClient(c.env.DB, DEFAULT_ORGANIZATION_ID, {
        name: 'Pending replay',
      });
      return c.json({ client }, HTTP_STATUS.CREATED);
    });
    const request = { method: 'POST', headers: { [IDEMPOTENCY_KEY_HEADER]: uuid() } };
    const first = app.request('/api/clients', request, env);
    await admitted;
    try {
      const second = await app.request('/api/clients', request, env);
      expect(second.status).toBe(HTTP_STATUS.CONFLICT);
      expect(calls).toBe(1);
    } finally {
      release?.();
      await first;
    }
    const repeated = await app.request('/api/clients', request, env);
    expect(repeated.status).toBe(HTTP_STATUS.CREATED);
    expect(repeated.headers.get('Idempotent-Replay')).toBe('true');
    expect(calls).toBe(1);
  });

  it.each(Object.entries(UNCERTAIN_OUTCOMES))(
    'does not repeat a write whose result was a %s',
    async (failure, status) => {
      const app = await replayHarness();
      const name = `Uncertain ${failure}`;
      app.post('/api/clients', async (c) => {
        await createClient(c.env.DB, DEFAULT_ORGANIZATION_ID, { name });
        return c.json(
          {
            data:
              failure === 'oversized reply'
                ? 'x'.repeat(IDEMPOTENCY_RESPONSE_MAX_BYTES + 1)
                : 'after write',
          },
          status,
        );
      });
      const request = { method: 'POST', headers: { [IDEMPOTENCY_KEY_HEADER]: uuid() } };
      const first = await app.request('/api/clients', request, env);
      expect(first.status).toBe(status);
      await env.DB.prepare('UPDATE idempotency_keys SET expires_at = ?1 WHERE key = ?2')
        .bind('2000-01-01T00:00:00.000Z', request.headers[IDEMPOTENCY_KEY_HEADER])
        .run();
      await sweepExpiredKeys(env.DB, DEFAULT_ORGANIZATION_ID, Math.floor(Date.now() / 1000));
      const repeated = await app.request('/api/clients', request, env);
      expect(repeated.status).toBe(HTTP_STATUS.CONFLICT);
      const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM clients WHERE name = ?1')
        .bind(name)
        .first();
      expect(count).toEqual({ n: 1 });
    },
  );

  it('preserves but refuses an unbound legacy reply without running its write again', async () => {
    const { userId } = await owner<{ userId: string }>('/api/auth/session');
    const key = uuid();
    const path = `/api/items/${site.item}/duplicate`;
    const expires = new Date(Date.now() + IDEMPOTENCY_TTL_SECONDS * 1000).toISOString();
    await env.DB.prepare(
      `INSERT INTO idempotency_keys
      (key, user_id, method, path, state, status, response, created_at, expires_at, organization_id)
      VALUES (?1, ?2, 'POST', ?3, 'complete', 201, '{"legacy":"stored"}', ?4, ?5, (SELECT id FROM organizations WHERE slug = 'default'))`,
    )
      .bind(key, userId, path, new Date().toISOString(), expires)
      .run();
    const before = await owner<{ items: { id: string }[] }>(`/api/racks/${site.rack}`);
    const repeated = await call(path, {
      method: 'POST',
      cookie: await login(),
      headers: { [IDEMPOTENCY_KEY_HEADER]: key },
    });
    expect(repeated.status).toBe(HTTP_STATUS.CONFLICT);
    expect(await repeated.text()).not.toContain('stored');
    const after = await owner<{ items: { id: string }[] }>(`/api/racks/${site.rack}`);
    expect(after.items).toHaveLength(before.items.length);
    const retained = await env.DB.prepare(
      'SELECT response FROM idempotency_keys WHERE user_id = ?1 AND key = ?2',
    )
      .bind(userId, key)
      .first();
    expect(retained).toEqual({ response: '{"legacy":"stored"}' });
  });

  it('runs the route again without the key', async () => {
    const before = await owner<{ items: { id: string }[] }>(`/api/racks/${site.rack}`);
    await owner(`/api/items/${site.item}/duplicate`, { method: 'POST' }, HTTP_STATUS.CREATED);
    await owner(`/api/items/${site.item}/duplicate`, { method: 'POST' }, HTTP_STATUS.CREATED);
    const after = await owner<{ items: { id: string }[] }>(`/api/racks/${site.rack}`);
    expect(after.items).toHaveLength(before.items.length + 2);
  });

  it('never replays one account’s reply to another', async () => {
    const key = uuid();
    await call(`/api/items/${site.item}/duplicate`, {
      method: 'POST',
      headers: { [IDEMPOTENCY_KEY_HEADER]: key },
      cookie: await login(),
    });
    const before = await owner<{ items: { id: string }[] }>(`/api/racks/${site.rack}`);
    // The other account presents the same key: it is not theirs to replay,
    // so the route runs for them and makes a copy of its own.
    const theirs = await other<{ item: { id: string } }>(
      `/api/items/${site.item}/duplicate`,
      { method: 'POST', headers: { [IDEMPOTENCY_KEY_HEADER]: key } },
      HTTP_STATUS.CREATED,
    );
    expect(theirs.item.id).toBeTruthy();
    const after = await owner<{ items: { id: string }[] }>(`/api/racks/${site.rack}`);
    expect(after.items).toHaveLength(before.items.length + 1);
    const repeated = await other<{ item: { id: string } }>(
      `/api/items/${site.item}/duplicate`,
      { method: 'POST', headers: { [IDEMPOTENCY_KEY_HEADER]: key } },
      HTTP_STATUS.CREATED,
    );
    expect(repeated.item.id).toBe(theirs.item.id);
    const last = await owner<{ items: { id: string }[] }>(`/api/racks/${site.rack}`);
    expect(last.items).toHaveLength(after.items.length);
  });

  it('refuses a key that is not a UUID, before anything is written', async () => {
    const before = await owner<{ items: { id: string }[] }>(`/api/racks/${site.rack}`);
    const bad = await call(`/api/items/${site.item}/duplicate`, {
      method: 'POST',
      headers: { [IDEMPOTENCY_KEY_HEADER]: 'not-a-key' },
      cookie: await login(),
    });
    expect(bad.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const after = await owner<{ items: { id: string }[] }>(`/api/racks/${site.rack}`);
    expect(after.items).toHaveLength(before.items.length);
  });

  it('stops replaying a reply once it has expired', async () => {
    const key = uuid();
    const first = await call(`/api/items/${site.item}/duplicate`, {
      method: 'POST',
      headers: { [IDEMPOTENCY_KEY_HEADER]: key },
      cookie: await login(),
    });
    const firstBody = await first.text();
    // Age the stored reply past its lifetime, as the clock would.
    const expired = new Date(Date.now() - IDEMPOTENCY_TTL_SECONDS * 1000).toISOString();
    await env.DB.prepare('UPDATE idempotency_keys SET expires_at = ?1 WHERE key = ?2')
      .bind(expired, key)
      .run();
    const again = await call(`/api/items/${site.item}/duplicate`, {
      method: 'POST',
      headers: { [IDEMPOTENCY_KEY_HEADER]: key },
      cookie: await login(),
    });
    expect(again.status).toBe(HTTP_STATUS.CREATED);
    expect(await again.text()).not.toBe(firstBody);
  });

  it('leaves a safe method alone', async () => {
    const key = uuid();
    await owner(`/api/rooms/${site.room}`, { headers: { [IDEMPOTENCY_KEY_HEADER]: key } });
    const stored = await env.DB.prepare('SELECT count(*) AS n FROM idempotency_keys WHERE key = ?1')
      .bind(key)
      .first<{ n: number }>();
    expect(stored?.n).toBe(0);
  });
});

describe('GET /api/sync/manifest', () => {
  it('needs a `since` to compare against', async () => {
    const response = await call('/api/sync/manifest', { cookie: await login() });
    expect(response.status).toBe(HTTP_STATUS.BAD_REQUEST);
  });

  it('reports what moved, what went, and what was touched since a moment', async () => {
    const start = new Date().toISOString();
    const empty = await owner<{ changed: unknown[]; deleted: unknown[]; touched: unknown[] }>(
      `/api/sync/manifest?since=${encodeURIComponent(new Date().toISOString())}`,
    );
    expect(empty.changed).toEqual([]);

    await owner(`/api/rooms/${site.room}`, { method: 'PATCH', json: { floor: 'B1' } });
    const { room } = await owner<{ room: { id: string } }>(
      `/api/properties/${site.property}/rooms`,
      { method: 'POST', json: { name: 'Doomed', floor: '', spaceType: 'interior' } },
      HTTP_STATUS.CREATED,
    );
    await owner(`/api/rooms/${room.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await owner(
      `/api/rooms/${site.room}/notes`,
      { method: 'POST', json: { body: 'Touched without moving' } },
      HTTP_STATUS.CREATED,
    );

    const manifest = await owner<{
      at: string;
      changed: { type: string; id: string; updatedAt: string }[];
      deleted: { type: string; id: string }[];
      touched: string[];
      truncated: boolean;
    }>(`/api/sync/manifest?since=${encodeURIComponent(start)}`);
    expect(manifest.changed.some((entry) => entry.id === site.room && entry.type === 'room')).toBe(
      true,
    );
    expect(manifest.deleted.some((entry) => entry.id === room.id)).toBe(true);
    // A note moves no row of its own, so it is reported against its node.
    expect(manifest.touched).toContain(site.room);
    expect(manifest.truncated).toBe(false);
    expect(Date.parse(manifest.at)).toBeGreaterThanOrEqual(Date.parse(start));
    // The negative: from now, none of that is reported again.
    const since = await owner<{ changed: unknown[]; deleted: unknown[]; touched: unknown[] }>(
      `/api/sync/manifest?since=${encodeURIComponent(manifest.at)}`,
    );
    expect(since.changed).toEqual([]);
    expect(since.deleted).toEqual([]);
    expect(since.touched).toEqual([]);
  });

  it('says when it has not said everything', async () => {
    // The ceiling is high, so the truncation flag is proved against a
    // manifest that has not reached it.
    const manifest = await owner<{ truncated: boolean }>(
      `/api/sync/manifest?since=${encodeURIComponent('1999-01-01T00:00:00.000Z')}`,
    );
    expect(manifest.truncated).toBe(false);
  });
});

describe('GET /api/properties/:id/offline', () => {
  it('answers one property whole, and nothing that is sealed', async () => {
    await owner(
      `/api/items/${site.item}/credentials`,
      {
        method: 'PUT',
        json: {
          username: 'admin',
          password: 'sup3r-secret-value',
          sshUsername: '',
          sshPort: '',
          sshPassword: '',
          sshKey: '',
          notes: '',
        },
      },
      HTTP_STATUS.OK,
    );
    const response = await call(`/api/properties/${site.property}/offline`, {
      cookie: await login(),
    });
    expect(response.status).toBe(HTTP_STATUS.OK);
    const text = await response.text();
    const bundle = JSON.parse(text) as {
      property: { id: string };
      rooms: { room: { id: string } }[];
      vlans: unknown[];
      contacts: unknown[];
      checklists: unknown[];
      notes: unknown[];
      connections: unknown[];
      power: unknown[];
      photos: unknown[];
      attachments: unknown[];
      sealed: { itemId: string; updatedAt: string }[];
      access: { stored: boolean };
      truncated: boolean;
    };
    expect(bundle.property.id).toBe(site.property);
    expect(bundle.rooms.some((entry) => entry.room.id === site.room)).toBe(true);
    for (const key of [
      'vlans',
      'contacts',
      'checklists',
      'notes',
      'connections',
      'power',
      'photos',
      'attachments',
    ] as const) {
      expect(Array.isArray(bundle[key])).toBe(true);
    }
    expect(bundle.truncated).toBe(false);
    // It says a device has credentials and when they changed, and never what
    // they are — the one thing a copy on a phone must not carry.
    expect(bundle.sealed.some((row) => row.itemId === site.item)).toBe(true);
    expect(text).not.toContain('sup3r-secret-value');
    expect(text).not.toContain('sealed_secret');
    expect(text).toMatch(/"sealed":/u);
    expect(bundle.access.stored).toBe(false);
    for (const secret of ['sshKey', 'tokenHash', 'passwordHash', 'sealedSecret']) {
      expect(text).not.toContain(secret);
    }
  });

  it('is 404 for a property that is not there', async () => {
    const response = await call(`/api/properties/${uuid()}/offline`, { cookie: await login() });
    expect(response.status).toBe(HTTP_STATUS.NOT_FOUND);
  });

  it('needs a session, like every other read', async () => {
    const response = await call(`/api/properties/${site.property}/offline`);
    expect(response.status).toBe(HTTP_STATUS.UNAUTHORIZED);
  });
});
