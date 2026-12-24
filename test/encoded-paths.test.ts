// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { createSite, type Site } from './site.ts';

// Percent-escaped paths (security review 2026-11-10). The client scope, the
// archive guard, the portal allow list, and the bearer refusal list match
// the path against route patterns, while Hono routes on the decoded path, so
// `/api/%63lients/<id>` once matched no guard and still reached the clients
// handler. Every such request is now refused before a guard reads it; each
// case below sends the escaped path an attacker would, and its plain twin to
// show the refusal is the escape and not the route.

const PASSWORD = 'encoded-path-phrase-1';

let owner: ApiClient;
let ownerCookie = '';
let own: Site;
let foreign: Site;
let scopedCookie = '';
let scopedId = '';

beforeAll(async () => {
  ownerCookie = await login();
  owner = apiClient(ownerCookie);
  own = await createSite(owner, { client: 'Escape Own Co', property: 'Own HQ' });
  foreign = await createSite(owner, { client: 'Escape Other Co', property: 'Their HQ' });
  const scoped = await addAccount(owner, 'escapescoped', PASSWORD, 'admin');
  scopedId = scoped.id;
  await env.DB.prepare('UPDATE memberships SET client_scope = ?2 WHERE user_id = ?1')
    .bind(scoped.id, own.client)
    .run();
  scopedCookie = await signInAs('escapescoped', PASSWORD);
});

describe('percent-escaped paths', () => {
  it('keeps a scoped account out of another client however the path is written', async () => {
    const escaped = await call(`/api/%63lients/${foreign.client}/tree`, { cookie: scopedCookie });
    expect(escaped.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const plain = await call(`/api/clients/${foreign.client}/tree`, { cookie: scopedCookie });
    expect(plain.status).toBe(HTTP_STATUS.NOT_FOUND);
    // Its own client stays reachable the plain way.
    const mine = await call(`/api/clients/${own.client}/tree`, { cookie: scopedCookie });
    expect(mine.status).toBe(HTTP_STATUS.OK);
  });

  it('does not let a scoped admin lift its own scope through an escaped path', async () => {
    const escaped = await call(`/api/%75sers/${scopedId}`, {
      method: 'PATCH',
      cookie: scopedCookie,
      json: { clientScope: null },
    });
    expect(escaped.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const row = await env.DB.prepare('SELECT client_scope AS scope FROM users WHERE id = ?1')
      .bind(scopedId)
      .first<{ scope: string | null }>();
    expect(row?.scope).toBe(own.client);
  });

  it('keeps an archived property read-only however the path is written', async () => {
    await owner(`/api/properties/${foreign.property}/archive`, { method: 'POST' });
    const escaped = await call(`/api/%72ooms/${foreign.room}`, {
      method: 'PATCH',
      cookie: ownerCookie,
      json: { name: 'Renamed' },
    });
    expect(escaped.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const plain = await call(`/api/rooms/${foreign.room}`, {
      method: 'PATCH',
      cookie: ownerCookie,
      json: { name: 'Renamed' },
    });
    expect(plain.status).toBe(HTTP_STATUS.CONFLICT);
    await owner(`/api/properties/${foreign.property}/unarchive`, { method: 'POST' });
  });

  it('refuses an escaped reveal route to a bearer token, as the plain one is', async () => {
    const { secret } = await owner<{ secret: string }>(
      '/api/users/me/tokens',
      { method: 'POST', json: { name: 'escape probe', scope: 'read' } },
      HTTP_STATUS.CREATED,
    );
    const escaped = await call(`/api/%76ault/${own.client}/reveal`, { bearer: secret });
    expect(escaped.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const plain = await call(`/api/vault/${own.client}/reveal`, { bearer: secret });
    expect(plain.status).toBe(HTTP_STATUS.FORBIDDEN);
  });

  it('refuses an escaped share path before it reaches the share lookup', async () => {
    const escaped = await call('/share/%61bc');
    expect(escaped.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const plain = await call('/share/abc');
    expect(plain.status).toBe(HTTP_STATUS.NOT_FOUND);
  });
});
