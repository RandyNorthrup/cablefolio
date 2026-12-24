// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  HTTP_STATUS,
  SECRET_LINK_PATH_PREFIX,
  SHARE_MAX_FAILURES_PER_IP,
  DEFAULT_ORGANIZATION_ID,
} from '../shared/constants.ts';
import { sweepExpiredSecretLinks } from '../worker/routes/secret-links.ts';
import { oncePagePolicy } from '../worker/secret-links/page.ts';
import { TEST_ORIGIN } from './fixtures.ts';
import {
  addAccount,
  type ApiClient,
  apiClient,
  call,
  errorCode,
  login,
  signInAs,
} from './helpers.ts';
import { addItem, createSite, type Site } from './site.ts';
import type { ApiTokenCreated } from '../shared/schemas/api-token.ts';
import type { AuditEvent, AuditList } from '../shared/schemas/audit.ts';
import type { SecretLink } from '../shared/schemas/secret-link.ts';
import type { VaultEntry } from '../shared/schemas/vault.ts';

// One-time secret links through the real Worker: a manager makes one for a
// vault entry or a device's login; opening the link asks and spends nothing;
// the press — a same-origin POST — shows the login once and spends the link;
// every later attempt, an expired or revoked link, a press from another site,
// and a guess are all the same refusal; each step is an audit row that never
// carries a value; and no reply is ever cached or indexed. The routes that make
// and list links are managers', and refused to API tokens and to another
// client's scoped account.

const VAULT_PASSWORD = 'Isp-Portal-P@ss-only-once-5c1d';
const DEVICE_PASSWORD = 'Nvr-Admin-P@ss-only-once-8e2a';
const MEMBER_PASSWORD = 'member-phrase-for-links-3';
const VIEWER_IP = '203.0.113.40';
const REFUSED = 'This link is not available';

let ownerCookie = '';
let owner: ApiClient;
let site: Site;
let entry: VaultEntry;

async function addEntry(clientId: string, label: string): Promise<VaultEntry> {
  const { entry: made } = await owner<{ entry: VaultEntry }>(
    `/api/clients/${clientId}/vault`,
    {
      method: 'POST',
      json: {
        label,
        category: 'isp',
        username: 'ops@acme.example',
        password: VAULT_PASSWORD,
        totpSeed: '',
        notes: 'never shown by a link',
      },
    },
    HTTP_STATUS.CREATED,
  );
  return made;
}

const FOR_DAVE = { label: 'For Dave', expiresInDays: 1 };
const OWN_PAGE: Readonly<Record<string, string>> = {
  'Sec-Fetch-Site': 'same-origin',
  Origin: TEST_ORIGIN,
};

async function makeLink(
  path: string,
  json: unknown = FOR_DAVE,
): Promise<{ link: SecretLink; url: string; secret: string }> {
  const made = await owner<{ link: SecretLink; url: string }>(
    path,
    { method: 'POST', json },
    HTTP_STATUS.CREATED,
  );
  return { ...made, secret: made.url.slice(`${TEST_ORIGIN}${SECRET_LINK_PATH_PREFIX}/`.length) };
}

/** Open the link the way a browser or a preview bot would: a plain GET. */
async function openLink(secret: string, ip = VIEWER_IP): Promise<Response> {
  return await call(`${SECRET_LINK_PATH_PREFIX}/${secret}`, {
    headers: { 'CF-Connecting-IP': ip },
  });
}

/** Press the button: a POST its own page sends, so the browser marks it same-origin. */
async function press(
  secret: string,
  headers: Readonly<Record<string, string>> = OWN_PAGE,
  ip = VIEWER_IP,
): Promise<Response> {
  return await call(`${SECRET_LINK_PATH_PREFIX}/${secret}`, {
    method: 'POST',
    headers: { 'CF-Connecting-IP': ip, ...headers },
  });
}

async function auditEvents(): Promise<AuditEvent[]> {
  const { events } = await owner<AuditList>('/api/audit');
  return events;
}

async function latest(action: string): Promise<AuditEvent | undefined> {
  const events = await auditEvents();
  return events.find((event) => event.action === action);
}

/** The detail of the newest audit row of `action`, or '' when there is none. */
async function detailOf(action: string): Promise<string> {
  const event = await latest(action);
  return event?.detail ?? '';
}

async function statusOf(response: Promise<Response>): Promise<number> {
  const answered = await response;
  return answered.status;
}

beforeAll(async () => {
  ownerCookie = await login();
  owner = apiClient(ownerCookie);
  site = await createSite(owner, { client: 'Once Co', property: 'Office' });
  entry = await addEntry(site.client, 'Comcast business portal');
});

describe('one-time secret links: making them', () => {
  it('answers a manager with the URL once and keeps only a hash of its secret', async () => {
    const { link, url, secret } = await makeLink(`/api/vault/${entry.id}/secret-links`);
    expect(url.startsWith(`${TEST_ORIGIN}${SECRET_LINK_PATH_PREFIX}/`)).toBe(true);
    expect(secret.length).toBeGreaterThan(link.prefix.length);
    expect(secret.startsWith(link.prefix)).toBe(true);
    expect(link).toMatchObject({
      clientId: site.client,
      sourceType: 'vault',
      sourceId: entry.id,
      sourceName: 'Comcast business portal',
      label: 'For Dave',
      viewedAt: null,
      revokedAt: null,
    });
    const row = await env.DB.prepare('SELECT * FROM secret_links WHERE id = ?1')
      .bind(link.id)
      .first();
    expect(JSON.stringify(row)).not.toContain(secret);
    expect(JSON.stringify(row)).not.toContain(VAULT_PASSWORD);
    const { links } = await owner<{ links: SecretLink[] }>(
      `/api/clients/${site.client}/secret-links`,
    );
    expect(links.map((each) => each.id)).toContain(link.id);
    expect(JSON.stringify(links)).not.toContain(secret);
    const created = await latest('secret_link_created');
    expect(created?.detail).toContain(link.prefix);
    expect(created?.detail).not.toContain(secret);
  });

  it('names its maker by display name as it is now, and by username alone without one', async () => {
    await owner('/api/users/me', { method: 'PATCH', json: { displayName: 'Olive Owner' } });
    try {
      const { link } = await makeLink(`/api/vault/${entry.id}/secret-links`);
      expect(link.createdByDisplayName).toBe('Olive Owner');
      await owner('/api/users/me', { method: 'PATCH', json: { displayName: '' } });
      const { links } = await owner<{ links: SecretLink[] }>(
        `/api/clients/${site.client}/secret-links`,
      );
      expect(links.find((each) => each.id === link.id)).toMatchObject({
        createdByDisplayName: '',
        createdByUsername: link.createdByUsername,
      });
    } finally {
      await owner('/api/users/me', { method: 'PATCH', json: { displayName: '' } });
    }
  });

  it('caps a link at seven days and refuses a longer one', async () => {
    await owner(
      `/api/vault/${entry.id}/secret-links`,
      { method: 'POST', json: { label: '', expiresInDays: 8 } },
      HTTP_STATUS.BAD_REQUEST,
    );
    const { link } = await makeLink(`/api/vault/${entry.id}/secret-links`, {
      label: '',
      expiresInDays: 7,
    });
    const days = (Date.parse(link.expiresAt) - Date.parse(link.createdAt)) / 86_400_000;
    expect(Math.round(days)).toBe(7);
  });

  it('refuses a plain user, an API token, and a write without its origin', async () => {
    await addAccount(owner, 'links-member', MEMBER_PASSWORD);
    const member = apiClient(await signInAs('links-member', MEMBER_PASSWORD));
    const refused = await member<{ error: string }>(
      `/api/vault/${entry.id}/secret-links`,
      { method: 'POST', json: { label: '', expiresInDays: 1 } },
      HTTP_STATUS.FORBIDDEN,
    );
    expect(refused.error).toBe(API_ERROR.FORBIDDEN);
    await member(`/api/clients/${site.client}/secret-links`, {}, HTTP_STATUS.FORBIDDEN);

    const { secret: token } = await owner<ApiTokenCreated>(
      '/api/users/me/tokens',
      { method: 'POST', json: { name: 'links script', scope: 'write', expiresInDays: 1 } },
      HTTP_STATUS.CREATED,
    );
    const viaToken = await call(`/api/vault/${entry.id}/secret-links`, {
      method: 'POST',
      bearer: token,
      json: { label: '', expiresInDays: 1 },
    });
    expect(viaToken.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(
      await statusOf(call(`/api/clients/${site.client}/secret-links`, { bearer: token })),
    ).toBe(HTTP_STATUS.FORBIDDEN);

    const crossSite = await call(`/api/vault/${entry.id}/secret-links`, {
      method: 'POST',
      cookie: ownerCookie,
      json: { label: '', expiresInDays: 1 },
      headers: { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(crossSite.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await errorCode(crossSite)).toBe(API_ERROR.CSRF);
    // A manager's own same-origin write still works.
    await makeLink(`/api/vault/${entry.id}/secret-links`);
  });

  it("answers another client's scoped manager with the same 404 as a missing entry", async () => {
    const elsewhere = await createSite(owner, { client: 'Elsewhere Co' });
    const admin = await addAccount(owner, 'links-scoped-admin', MEMBER_PASSWORD, 'admin');
    await owner(`/api/users/${admin.id}`, {
      method: 'PATCH',
      json: { clientScope: elsewhere.client },
    });
    const scoped = apiClient(await signInAs('links-scoped-admin', MEMBER_PASSWORD));
    await scoped(
      `/api/vault/${entry.id}/secret-links`,
      { method: 'POST', json: { label: '', expiresInDays: 1 } },
      HTTP_STATUS.NOT_FOUND,
    );
    await scoped(`/api/clients/${site.client}/secret-links`, {}, HTTP_STATUS.NOT_FOUND);
    const { link } = await makeLink(`/api/vault/${entry.id}/secret-links`);
    const refused = await scoped<{ error: string }>(
      `/api/secret-links/${link.id}`,
      { method: 'DELETE' },
      HTTP_STATUS.NOT_FOUND,
    );
    expect(refused.error).toBe(API_ERROR.NOT_FOUND);
    // The link it could not reach is untouched: still live for the client it belongs to.
    const { links } = await owner<{ links: SecretLink[] }>(
      `/api/clients/${site.client}/secret-links`,
    );
    expect(links.find((each) => each.id === link.id)?.revokedAt).toBeNull();
  });

  it("makes a link to a device's stored login, and none for a device without one", async () => {
    const nvr = await addItem(owner, `/api/rooms/${site.room}`, 'nvr', 'Front NVR');
    await owner(
      `/api/items/${nvr.id}/secret-links`,
      { method: 'POST', json: { label: '', expiresInDays: 1 } },
      HTTP_STATUS.NOT_FOUND,
    );
    await owner(`/api/items/${nvr.id}/credentials`, {
      method: 'PUT',
      json: {
        username: 'admin',
        password: DEVICE_PASSWORD,
        sshUsername: '',
        sshPort: '',
        sshPassword: 'ssh-never-shown',
        sshKey: '',
        notes: '',
      },
    });
    const { link, secret } = await makeLink(`/api/items/${nvr.id}/secret-links`);
    expect(link).toMatchObject({ sourceType: 'item', sourceName: 'Front NVR' });
    const shown = await press(secret);
    const page = await shown.text();
    expect(shown.status).toBe(HTTP_STATUS.OK);
    expect(page).toContain(DEVICE_PASSWORD);
    expect(page).toContain('Front NVR');
    expect(page).not.toContain('ssh-never-shown');
  });
});

describe('one-time secret links: opening them', () => {
  it('asks on a GET, spending nothing, under a script-free no-store noindex policy', async () => {
    const { secret } = await makeLink(`/api/vault/${entry.id}/secret-links`);
    for (let preview = 0; preview < 3; preview += 1) {
      const response = await openLink(secret);
      const page = await response.text();
      expect(response.status).toBe(HTTP_STATUS.OK);
      expect(page).toContain('<form method="post">');
      expect(page).not.toContain(VAULT_PASSWORD);
      expect(page).not.toContain('ops@acme.example');
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
      expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
      expect(response.headers.get('Content-Security-Policy')).toBe(await oncePagePolicy());
    }
    const policy = await oncePagePolicy();
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).not.toContain('unsafe-inline');
    expect(policy).not.toContain('script-src');
    // Three previews later the press still shows it.
    expect(await statusOf(press(secret))).toBe(HTTP_STATUS.OK);
  });

  it('shows the login once on the press, then refuses every later attempt', async () => {
    const { link, secret } = await makeLink(`/api/vault/${entry.id}/secret-links`);
    const first = await press(secret);
    const page = await first.text();
    expect(first.status).toBe(HTTP_STATUS.OK);
    expect(page).toContain(VAULT_PASSWORD);
    expect(page).toContain('ops@acme.example');
    expect(page).toContain('Comcast business portal');
    // The seed and notes never travel on a link.
    expect(page).not.toContain('never shown by a link');
    expect(first.headers.get('Cache-Control')).toBe('no-store');

    const viewed = await latest('secret_link_viewed');
    expect(viewed?.detail).toContain(link.prefix);
    expect(viewed?.detail).not.toContain(VAULT_PASSWORD);
    expect(viewed?.ip).toBe(VIEWER_IP);

    const again = await press(secret);
    expect(again.status).toBe(HTTP_STATUS.NOT_FOUND);
    expect(await again.text()).not.toContain(VAULT_PASSWORD);
    const reopened = await openLink(secret);
    expect(reopened.status).toBe(HTTP_STATUS.NOT_FOUND);
    expect(await reopened.text()).toContain(REFUSED);
    expect(await detailOf('secret_link_refused')).toContain('viewed');

    const { links } = await owner<{ links: SecretLink[] }>(
      `/api/clients/${site.client}/secret-links`,
    );
    expect(links.find((each) => each.id === link.id)?.viewedAt).not.toBeNull();
  });

  it('refuses a press from another site or with no origin at all, and leaves the link live', async () => {
    const { secret } = await makeLink(`/api/vault/${entry.id}/secret-links`);
    const crossSite = await press(secret, {
      'Sec-Fetch-Site': 'cross-site',
      Origin: 'https://evil.example',
    });
    expect(crossSite.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await crossSite.text()).not.toContain(VAULT_PASSWORD);
    expect(await detailOf('secret_link_refused')).toBe('not sent from its own page');
    const bare = await call(`${SECRET_LINK_PATH_PREFIX}/${secret}`, {
      method: 'POST',
      headers: { 'CF-Connecting-IP': VIEWER_IP, Origin: 'null' },
    });
    expect(bare.status).toBe(HTTP_STATUS.FORBIDDEN);
    // Neither spent it: the person's own press still shows the login.
    const own = await press(secret);
    expect(own.status).toBe(HTTP_STATUS.OK);
    expect(await own.text()).toContain(VAULT_PASSWORD);
  });

  it('refuses an expired, a revoked, and an unknown link with the same page', async () => {
    const expired = await makeLink(`/api/vault/${entry.id}/secret-links`);
    await env.DB.prepare('UPDATE secret_links SET expires_at = ?1 WHERE id = ?2')
      .bind('2020-01-01T00:00:00.000Z', expired.link.id)
      .run();
    const revoked = await makeLink(`/api/vault/${entry.id}/secret-links`);
    await owner(`/api/secret-links/${revoked.link.id}`, { method: 'DELETE' }, 204);
    expect(await detailOf('secret_link_revoked')).toContain(revoked.link.prefix);
    // Revoking twice is refused: it had already ended.
    await owner(`/api/secret-links/${revoked.link.id}`, { method: 'DELETE' }, HTTP_STATUS.CONFLICT);

    const pages: string[] = [];
    for (const secret of [expired.secret, revoked.secret, 'not-a-real-secret']) {
      const response = await press(secret);
      expect(response.status).toBe(HTTP_STATUS.NOT_FOUND);
      const page = await response.text();
      expect(page).not.toContain(VAULT_PASSWORD);
      pages.push(page);
    }
    expect(new Set(pages).size).toBe(1);
    expect(pages[0]).toContain(REFUSED);
    const events = await auditEvents();
    const refusals = events
      .filter((event) => event.action === 'secret_link_refused')
      .map((event) => event.detail);
    expect(refusals).toContain('unknown link');
    expect(refusals.some((detail) => detail.includes(expired.link.prefix))).toBe(true);
    expect(refusals.some((detail) => detail.includes(revoked.link.prefix))).toBe(true);
  });

  it('closes a link with its login, so a deleted entry leaves nothing to show', async () => {
    const doomed = await addEntry(site.client, 'Registrar login');
    const { link, secret } = await makeLink(`/api/vault/${doomed.id}/secret-links`);
    await owner(`/api/vault/${doomed.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const row = await env.DB.prepare('SELECT id FROM secret_links WHERE id = ?1')
      .bind(link.id)
      .first();
    expect(row).toBeNull();
    expect(await statusOf(press(secret))).toBe(HTTP_STATUS.NOT_FOUND);
  });

  it('caps guessing per address before any lookup', async () => {
    const guesser = '198.51.100.77';
    for (let guess = 0; guess < SHARE_MAX_FAILURES_PER_IP; guess += 1) {
      expect(await statusOf(openLink(`guess-${String(guess)}`, guesser))).toBe(
        HTTP_STATUS.NOT_FOUND,
      );
    }
    const { secret } = await makeLink(`/api/vault/${entry.id}/secret-links`);
    // Even a real link is refused to that address now, and stays unspent.
    expect(await statusOf(openLink(secret, guesser))).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    expect(
      await statusOf(
        press(secret, { 'Sec-Fetch-Site': 'same-origin', Origin: TEST_ORIGIN }, guesser),
      ),
    ).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    expect(await statusOf(press(secret))).toBe(HTTP_STATUS.OK);
  });
});

describe('one-time secret links: the expiry sweep', () => {
  it('closes links past their date unopened with an audit row each, and leaves live ones', async () => {
    const stale = await makeLink(`/api/vault/${entry.id}/secret-links`, {
      label: 'Stale one',
      expiresInDays: 1,
    });
    const live = await makeLink(`/api/vault/${entry.id}/secret-links`);
    await env.DB.prepare('UPDATE secret_links SET expires_at = ?1 WHERE id = ?2')
      .bind('2020-01-01T00:00:00.000Z', stale.link.id)
      .run();
    expect(
      await sweepExpiredSecretLinks(env.DB, DEFAULT_ORGANIZATION_ID, env.APP_NAME),
    ).toBeGreaterThanOrEqual(1);
    const events = await auditEvents();
    const expired = events.filter((event) => event.action === 'secret_link_expired');
    expect(expired.map((event) => event.detail)).toContain(`${stale.link.prefix} · Stale one`);
    expect(expired.every((event) => event.actorId === null)).toBe(true);
    expect(expired.every((event) => event.actorUsername === env.APP_NAME)).toBe(true);
    // A second sweep finds nothing new to close.
    expect(await sweepExpiredSecretLinks(env.DB, DEFAULT_ORGANIZATION_ID, env.APP_NAME)).toBe(0);
    const { links } = await owner<{ links: SecretLink[] }>(
      `/api/clients/${site.client}/secret-links`,
    );
    expect(links.find((each) => each.id === stale.link.id)?.expiredAt).not.toBeNull();
    expect(links.find((each) => each.id === live.link.id)?.expiredAt).toBeNull();
    expect(await statusOf(press(live.secret))).toBe(HTTP_STATUS.OK);
  });
});
