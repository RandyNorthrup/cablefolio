// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS, PHOTO_ANNOTATED_REASON } from '../shared/constants.ts';
import { PHOTO_ANNOTATED_FLAG, PHOTO_FORM_FIELDS } from '../shared/schemas/photo.ts';
import { FIELD_REFUSAL } from '../worker/http/field.ts';
import { app } from '../worker/index.ts';
import { fieldOracle } from './field-oracle.ts';
import { type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { jpegHeader } from './images.ts';
import { mintToken } from './mcp-fixtures.ts';
import { createSite, photoForm, type Site } from './site.ts';
import { createTenant, type Tenant } from './tenancy.ts';
import type { AuditEvent } from '../shared/schemas/audit.ts';
import type { Organization } from '../shared/schemas/organization.ts';
import type { Photo } from '../shared/schemas/photo.ts';
import type { User } from '../shared/schemas/user.ts';
import type { VaultEntry } from '../shared/schemas/vault.ts';

// The field seat, through the real Worker: a technician's capture-only
// membership, counted apart from the staff seats.
//   - Every route the Worker serves, asked by a field seat, is refused with
//     the field seat's 403 exactly where the approved list (test/
//     field-oracle.ts) says, and reaches its handler everywhere else — the
//     capture-only boundary as a property over the whole route table, so a
//     new route cannot reach a field seat by omission.
//   - It captures for real: a photo, a run and its reading, a device's facts.
//   - It reveals a stored secret only once a manager grants it, every reveal
//     audited, and the grant goes when the seat does.
//   - A field seat takes a field seat, not a staff one, and only on a tier
//     with field seats.

const PASSWORD = 'field-seat-phrase-2026-long';
const DUMMY = 'not-a-real-id';
const PHOTO_EDGE = 32;

let tenant: Tenant;
let owner: ApiClient;
let site: Site;
let field: User;
let fieldCookie = '';
let fieldApi: ApiClient;

function token(): string {
  return crypto.randomUUID().slice(0, 8);
}

beforeAll(async () => {
  // The installation's owner signs in first, as a fresh install's first sign-in seeds it.
  await login();
  tenant = await createTenant(`field-${token()}`, PASSWORD, { tier: 'pro' });
  owner = tenant.api;
  site = await createSite(owner, { client: 'Field Co' });
  const username = `tech-${token()}`;
  ({ user: field } = await owner<{ user: User }>(
    '/api/users',
    {
      method: 'POST',
      json: { username, email: '', role: 'field', password: PASSWORD, mustChangePassword: false },
    },
    HTTP_STATUS.CREATED,
  ));
  fieldCookie = await signInAs(username, PASSWORD);
  fieldApi = apiClient(fieldCookie);
});

/** Every concrete path a route pattern stands for: each `{a|b}` alternative, each `:param` a dummy id. */
function pathsOf(pattern: string): string[] {
  let paths = [''];
  for (const segment of pattern.split('/').slice(1)) {
    const alternatives = /^:\w+\{(?<choices>[^}]+)\}$/u.exec(segment)?.groups?.['choices'];
    const options = alternatives?.split('|') ?? [segment.startsWith(':') ? DUMMY : segment];
    paths = paths.flatMap((path) => options.map((option) => `${path}/${option}`));
  }
  return paths;
}

/**
 * The routes a signed-in request reaches: under /api, past the public ones
 * mounted before the session, and not the MCP endpoint, whose transport answers
 * a session cookie 401 before the session is read — it takes a bearer token
 * alone, and test/feature-tenancy.test.ts holds a field seat's token to the
 * boundary there.
 */
function signedInRoutes(): { readonly method: string; readonly path: string }[] {
  const seen = new Set<string>();
  return app.routes
    .filter(
      (route) =>
        route.method !== 'ALL' &&
        route.path.startsWith('/api/') &&
        !/^\/api\/(?:auth|health|billing|mcp)(?:\/|$)/u.test(route.path),
    )
    .flatMap((route) => pathsOf(route.path).map((path) => ({ method: route.method, path })))
    .filter((route) => {
      const key = `${route.method} ${route.path}`;
      const fresh = !seen.has(key);
      seen.add(key);
      return fresh;
    });
}

describe('the field seat’s boundary over every route', () => {
  it(
    'refuses exactly the routes the approved list leaves out, and lets the rest reach their handlers',
    { timeout: 180_000 },
    async () => {
      const routes = signedInRoutes();
      const disagreements: string[] = [];
      let refused = 0;
      for (const { method, path } of routes) {
        const response = await call(path, {
          method,
          cookie: fieldCookie,
          ...(method === 'GET' ? {} : { json: {} }),
        });
        const body = await response.text();
        const fieldRefused =
          response.status === HTTP_STATUS.FORBIDDEN && body.includes(FIELD_REFUSAL);
        if (fieldRefused) {
          refused += 1;
        }
        if (fieldRefused === fieldOracle(method, path)) {
          disagreements.push(`${method} ${path} → ${String(response.status)}`);
        }
      }
      expect(disagreements).toEqual([]);
      // Both sides of the line are walked: most writes refused, the map's reads open.
      expect(refused).toBeGreaterThan(routes.length / 2);
      expect(routes.length - refused).toBeGreaterThan(0);
    },
  );
});

describe('what a field seat captures', () => {
  it('adds a photo, a run and its reading, and a device’s facts, and is refused the rest', async () => {
    const photo = photoForm(
      jpegHeader(PHOTO_EDGE, PHOTO_EDGE),
      jpegHeader(PHOTO_EDGE, PHOTO_EDGE),
      'Patch panel',
    );
    const uploaded = await call(`/api/rooms/${site.room}/photos`, {
      method: 'POST',
      cookie: fieldCookie,
      body: photo,
    });
    expect(uploaded.status).toBe(HTTP_STATUS.CREATED);
    const { drop } = await fieldApi<{ drop: { id: string } }>(
      `/api/rooms/${site.room}/drops`,
      {
        method: 'POST',
        json: {
          label: `Run ${token()}`,
          cableId: '',
          lengthValue: null,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: '',
          fromNode: null,
          toNode: null,
        },
      },
      HTTP_STATUS.CREATED,
    );
    await fieldApi(
      `/api/drops/${drop.id}/readings`,
      {
        method: 'POST',
        json: {
          testedOn: '2026-11-14',
          result: 'pass',
          wiremap: 'pass',
          lengthValue: 31.5,
          lengthUnit: 'm',
          nextDb: 3.1,
          tester: 'Field tester',
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(drop.id).not.toBe('');
    const { item } = await fieldApi<{ item: { serial: string } }>(`/api/items/${site.item}`, {
      method: 'PATCH',
      json: { serial: 'SN-FIELD-1' },
    });
    expect(item.serial).toBe('SN-FIELD-1');
    for (const [method, path] of [
      ['DELETE', `/api/items/${site.item}`],
      ['POST', `/api/rooms/${site.room}/racks`],
      ['POST', '/api/clients'],
      ['PATCH', `/api/clients/${site.client}`],
      ['GET', '/api/export'],
      ['GET', '/api/users'],
      ['POST', '/api/users/me/tokens'],
    ] as const) {
      const response = await call(path, {
        method,
        cookie: fieldCookie,
        ...(method === 'GET' || method === 'DELETE' ? {} : { json: { name: 'x' } }),
      });
      expect(response.status, `${method} ${path}`).toBe(HTTP_STATUS.FORBIDDEN);
    }
    // The map itself reads as anyone's does.
    const { client } = await fieldApi<{ client: { id: string } }>(`/api/clients/${site.client}`);
    expect(client.id).toBe(site.client);
  });
});

describe('a field seat marking up a photo', () => {
  it('marks up its own new capture, and may not mark up a photo already filed', async () => {
    const edge = jpegHeader(PHOTO_EDGE, PHOTO_EDGE);
    // A filed photo, taken by the owner.
    const { photo: filed } = await owner<{ photo: Photo }>(
      `/api/rooms/${site.room}/photos`,
      { method: 'POST', body: photoForm(edge, edge, 'As found') },
      HTTP_STATUS.CREATED,
    );
    // Its own capture, marked up as it is taken, is a new photo like any other.
    const marked = await call(`/api/rooms/${site.room}/photos`, {
      method: 'POST',
      cookie: fieldCookie,
      body: photoForm(edge, edge, 'Marked as taken', 'image/jpeg', {
        [PHOTO_FORM_FIELDS.annotated]: PHOTO_ANNOTATED_FLAG,
      }),
    });
    expect(marked.status).toBe(HTTP_STATUS.CREATED);
    // Marking up a filed photo files the marked copy and archives the original:
    // the archive is not capture, so the filed photo stays as it was.
    const archive = await call(`/api/photos/${filed.id}/archive`, {
      method: 'POST',
      cookie: fieldCookie,
      json: { reason: PHOTO_ANNOTATED_REASON },
    });
    expect(archive.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await archive.text()).toContain(FIELD_REFUSAL);
    const { photos } = await owner<{ photos: Photo[] }>(`/api/rooms/${site.room}/photos`);
    expect(photos.find((photo) => photo.id === filed.id)?.archivedAt).toBeNull();
    // A staff seat's same request goes through, so the refusal is the field seat's.
    const staff = await call(`/api/photos/${filed.id}/archive`, {
      method: 'POST',
      cookie: tenant.cookie,
      json: { reason: PHOTO_ANNOTATED_REASON },
    });
    expect(staff.status).toBe(HTTP_STATUS.OK);
  });
});

describe('a field seat’s API token', () => {
  it(
    'is kept when its owner moves to a field seat, and is held to the field seat’s rules over every route',
    { timeout: 180_000 },
    async () => {
      // An organization of its own, so the seat this takes counts in no other
      // test.
      const pro = await createTenant(`field-tok-${token()}`, PASSWORD, { tier: 'pro' });
      const own = await createSite(pro.api, { client: 'Token Co' });
      const username = `moved-${token()}`;
      const { user: moved } = await pro.api<{ user: User }>(
        '/api/users',
        {
          method: 'POST',
          json: {
            username,
            email: '',
            role: 'user',
            password: PASSWORD,
            mustChangePassword: false,
          },
        },
        HTTP_STATUS.CREATED,
      );
      const bearer = await mintToken(
        apiClient(await signInAs(username, PASSWORD)),
        'Site script',
        'write',
      );
      const addRoom = async (name: string): Promise<Response> =>
        await call(`/api/properties/${own.property}/rooms`, {
          method: 'POST',
          bearer,
          json: { name, floor: '' },
        });
      // As a staff seat, the token adds a room, which a field seat may not.
      const asStaff = await addRoom(`Staff room ${token()}`);
      expect(asStaff.status).toBe(HTTP_STATUS.CREATED);
      await pro.api(`/api/users/${moved.id}`, { method: 'PATCH', json: { role: 'field' } });
      // Moving to a field seat keeps the token.
      const { tokens } = await pro.api<{ tokens: { name: string; revokedAt: string | null }[] }>(
        `/api/users/${moved.id}/tokens`,
      );
      expect(tokens.map((kept) => [kept.name, kept.revokedAt])).toEqual([['Site script', null]]);
      // Every route, asked with the token: refused wherever the approved list refuses a
      // field seat — by the field boundary, or by the routes no token ever opens — and
      // never refused by the field boundary where the list allows it.
      const disagreements: string[] = [];
      let fieldRefusals = 0;
      for (const { method, path } of signedInRoutes()) {
        const response = await call(path, {
          method,
          bearer,
          ...(method === 'GET' ? {} : { json: {} }),
        });
        const text = await response.text();
        const forbidden = response.status === HTTP_STATUS.FORBIDDEN;
        const byField = forbidden && text.includes(FIELD_REFUSAL);
        const byToken = forbidden && text.includes(API_ERROR.TOKEN_NOT_ALLOWED);
        if (byField) {
          fieldRefusals += 1;
        }
        const allowed = fieldOracle(method, path);
        if ((!allowed && !byField && !byToken) || (allowed && byField)) {
          disagreements.push(`${method} ${path} → ${String(response.status)}`);
        }
      }
      expect(disagreements).toEqual([]);
      // The field boundary itself did much of the refusing, not only the token's own rules.
      expect(fieldRefusals).toBeGreaterThan(signedInRoutes().length / 3);
      // The token still captures as the field seat does, and no longer adds a room.
      const captured = await call(`/api/items/${own.item}`, {
        method: 'PATCH',
        bearer,
        json: { serial: 'SN-TOKEN-1' },
      });
      expect(captured.status).toBe(HTTP_STATUS.OK);
      const { item } = await captured.json<{ item: { serial: string } }>();
      expect(item.serial).toBe('SN-TOKEN-1');
      const refused = await addRoom(`Field room ${token()}`);
      expect(refused.status).toBe(HTTP_STATUS.FORBIDDEN);
      expect(await refused.text()).toContain(FIELD_REFUSAL);
    },
  );
});

describe('a field seat revealing a stored secret', () => {
  it('reveals only once granted, every reveal audited, and loses the grant with the seat', async () => {
    const { entry } = await owner<{ entry: VaultEntry }>(
      `/api/clients/${site.client}/vault`,
      {
        method: 'POST',
        json: {
          label: 'Core switch admin',
          category: 'isp',
          username: 'ops',
          password: 'field-secret-1',
          totpSeed: '',
          notes: '',
        },
      },
      HTTP_STATUS.CREATED,
    );
    const reveal = async (): Promise<Response> =>
      await call(`/api/vault/${entry.id}/reveal`, { cookie: fieldCookie });
    const hidden = await reveal();
    expect(hidden.status).toBe(HTTP_STATUS.FORBIDDEN);
    const { user: granted } = await owner<{ user: User }>(`/api/users/${field.id}`, {
      method: 'PATCH',
      json: { revealGranted: true },
    });
    expect(granted.revealGranted).toBe(true);
    const shown = await reveal();
    expect(shown.status).toBe(HTTP_STATUS.OK);
    expect(await shown.text()).toContain('field-secret-1');
    const { events } = await owner<{ events: AuditEvent[] }>('/api/audit?action=vault_revealed');
    expect(events.some((event) => event.actorId === field.id)).toBe(true);
    const { events: grants } = await owner<{ events: AuditEvent[] }>(
      '/api/audit?action=user_updated',
    );
    expect(grants.some((event) => event.detail.includes('may reveal stored secrets'))).toBe(true);
    // A user never carries the grant: asking for it is refused, and moving off the
    // field seat takes it away.
    const { user: moved } = await owner<{ user: User }>(`/api/users/${field.id}`, {
      method: 'PATCH',
      json: { role: 'user' },
    });
    expect(moved.revealGranted).toBe(false);
    const refused = await call(`/api/users/${field.id}`, {
      method: 'PATCH',
      cookie: tenant.cookie,
      json: { revealGranted: true },
    });
    expect(refused.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await refused.text()).toContain('Only a field seat carries a grant');
    await owner(`/api/users/${field.id}`, { method: 'PATCH', json: { role: 'field' } });
  });
});

describe('the seat a field technician takes', () => {
  it('counts field seats apart from staff seats, against the tier’s field-seat cap', async () => {
    const { organization } = await owner<{ organization: Organization }>('/api/organization');
    // The owner takes the one staff seat; the field technician a field seat, not a second staff one.
    expect(organization.seats.used).toBe(1);
    expect(organization.seats.field.used).toBe(1);
    expect(organization.seats.field.cap).toBeGreaterThan(0);
  });

  it('is refused on a tier without field seats, naming the tier that has them', async () => {
    const starter = await createTenant(`field-s-${token()}`, PASSWORD, { tier: 'starter' });
    const response = await call('/api/users', {
      method: 'POST',
      cookie: starter.cookie,
      json: {
        username: `tech-s-${token()}`,
        email: '',
        role: 'field',
        password: PASSWORD,
        mustChangePassword: false,
      },
    });
    expect(response.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    const refusal = await response.json<{ error: string; tier: string; message: string }>();
    expect(refusal.error).toBe(API_ERROR.TIER_REQUIRED);
    expect(refusal.tier).toBe('pro');
    expect(refusal.message).toBe(
      'A field seat comes with the Pro plan. An owner or admin can change the plan in Settings → Billing.',
    );
  });

  it('stops at the trial’s field-seat cap, and never touches the staff seats', async () => {
    const trial = await createTenant(`field-t-${token()}`, PASSWORD, {
      tier: 'pro',
      trialEndsAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const { organization } = await trial.api<{ organization: Organization }>('/api/organization');
    const cap = organization.seats.field.cap ?? 0;
    for (let seat = 0; seat < cap; seat += 1) {
      await trial.api(
        '/api/users',
        {
          method: 'POST',
          json: {
            username: `tech-t-${token()}`,
            email: '',
            role: 'field',
            password: PASSWORD,
            mustChangePassword: false,
          },
        },
        HTTP_STATUS.CREATED,
      );
    }
    const over = await call('/api/users', {
      method: 'POST',
      cookie: trial.cookie,
      json: {
        username: `tech-t-${token()}`,
        email: '',
        role: 'field',
        password: PASSWORD,
        mustChangePassword: false,
      },
    });
    expect(over.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    expect(await over.text()).toContain(`has ${String(cap)} field seats`);
    const { organization: after } = await trial.api<{ organization: Organization }>(
      '/api/organization',
    );
    expect(after.seats).toMatchObject({ used: 1, field: { used: cap, cap } });
    const memberships = await env.DB.prepare(
      'SELECT count(*) AS n FROM memberships WHERE organization_id = ?1 AND field = 1',
    )
      .bind(trial.organizationId)
      .first<{ n: number }>();
    expect(memberships?.n).toBe(cap);
  });
});
