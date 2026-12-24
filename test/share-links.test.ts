// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  GALLERY_PHOTOS_MAX_BYTES,
  HTTP_STATUS,
  SHARE_LINK_MAX_DAYS,
  SHARE_MAX_FAILURES_PER_IP,
  SHARE_PATH_PREFIX,
  SHARE_VIEWS_PER_HOUR,
} from '../shared/constants.ts';
import { type ShareLink, shareLinkState } from '../shared/schemas/share-link.ts';
import { recordAttempt } from '../worker/db/login-attempts.ts';
import { nowSeconds } from '../worker/db/time.ts';
import {
  addAccount,
  type ApiClient,
  apiClient,
  call,
  login,
  signInAs,
  tokenClient,
} from './helpers.ts';
import { jpegHeader } from './images.ts';
import { createSite, photoForm, type Site } from './site.ts';
import type { ApiTokenCreated } from '../shared/schemas/api-token.ts';
import type { AuditEvent, AuditList } from '../shared/schemas/audit.ts';

// Read-only share links (gap 22, migration 0036) against the real Worker.
// The share route is the app's second unauthenticated surface, so what is
// asserted here is mostly what it refuses: an unknown, expired, or revoked
// secret; a client id or any other path; anything but the HTML report; a
// visitor who guesses or reloads too often. What it allows is asserted
// just as precisely: the report, with the banner, without the notes log.

const VIEWER_IP = '203.0.113.7';
const GUESSER_IP = '203.0.113.8';
const OTHER_VIEWER_IP = '203.0.113.99';
const USER_PASSWORD = 'plain-member-phrase-4';
const ACCESS_FACT = 'Gate code 4821, key in the lockbox';
const WIDTH = 640;
const HEIGHT = 480;
const THUMB_EDGE = 160;

interface Created {
  readonly share: ShareLink;
  readonly url: string;
}

let cookie = '';
let owner: ApiClient;
let site: Site;
let userCookie = '';

/** The path part of a share URL, which is what `call` takes. */
function pathOf(url: string): string {
  return new URL(url).pathname;
}

async function openShare(url: string, headers: Record<string, string> = {}): Promise<Response> {
  return await call(pathOf(url), { headers: { 'CF-Connecting-IP': VIEWER_IP, ...headers } });
}

/** The status of one request on its own, so no assertion reaches into an await. */
async function statusOf(path: string, ip?: string): Promise<number> {
  const response = await call(
    path,
    ip === undefined ? {} : { headers: { 'CF-Connecting-IP': ip } },
  );
  return response.status;
}

/** The view count of the property's only share link. */
async function firstShare(): Promise<ShareLink | undefined> {
  const list = await shares();
  return list[0];
}

async function makeLink(label: string, expiresInDays = 7): Promise<Created> {
  return await owner<Created>(
    `/api/properties/${site.property}/shares`,
    { method: 'POST', json: { label, expiresInDays } },
    HTTP_STATUS.CREATED,
  );
}

async function auditActions(): Promise<string[]> {
  const { events } = await owner<AuditList>('/api/audit');
  return events.map((event: AuditEvent) => event.action);
}

async function auditDetail(action: string): Promise<string> {
  const { events } = await owner<AuditList>('/api/audit');
  return events.find((event: AuditEvent) => event.action === action)?.detail ?? '';
}

async function shares(): Promise<ShareLink[]> {
  const { shares: list } = await owner<{ shares: ShareLink[] }>(
    `/api/properties/${site.property}/shares`,
  );
  return list;
}

beforeAll(async () => {
  cookie = await login();
  owner = apiClient(cookie);
  site = await createSite(owner, {
    client: 'Share & Co',
    property: 'Clinic',
    room: 'Server closet',
    rack: 'Rack A',
    item: 'Core switch',
  });
  await owner(
    `/api/properties/${site.property}/notes`,
    { method: 'POST', json: { body: ACCESS_FACT } },
    HTTP_STATUS.CREATED,
  );
  await owner(
    `/api/rooms/${site.room}/photos`,
    {
      method: 'POST',
      body: photoForm(jpegHeader(WIDTH, HEIGHT), jpegHeader(THUMB_EDGE, THUMB_EDGE), 'Front'),
    },
    HTTP_STATUS.CREATED,
  );
  await addAccount(owner, 'share-user', USER_PASSWORD);
  userCookie = await signInAs('share-user', USER_PASSWORD);
});

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM login_attempts').run();
  await env.DB.prepare('DELETE FROM share_links').run();
  await env.DB.prepare("DELETE FROM audit_events WHERE action LIKE 'share%'").run();
});

describe('making a share link', () => {
  it('answers the row and a URL whose secret is nowhere else', async () => {
    const made = await makeLink('For the landlord');
    expect(made.share.label).toBe('For the landlord');
    expect(made.share.viewCount).toBe(0);
    expect(made.share.lastViewedAt).toBeNull();
    expect(made.share.revokedAt).toBeNull();
    expect(made.share.createdByUsername).not.toBe('');
    expect(made.url.startsWith(`http://localhost${SHARE_PATH_PREFIX}/`)).toBe(true);

    const secret = pathOf(made.url).slice(`${SHARE_PATH_PREFIX}/`.length);
    expect(secret.startsWith(made.share.prefix)).toBe(true);
    expect(secret.length).toBeGreaterThan(made.share.prefix.length);
    // The list never carries the secret, and the row keeps only its digest.
    const listed = await shares();
    expect(JSON.stringify(listed)).not.toContain(secret);
    const row = await env.DB.prepare('SELECT token_hash FROM share_links WHERE id = ?1')
      .bind(made.share.id)
      .first<{ token_hash: string }>();
    expect(row?.token_hash).not.toBe(secret);
    expect(row?.token_hash).toMatch(/^[0-9a-f]{64}$/u);

    expect(await auditActions()).toContain('share_created');
    expect(await auditDetail('share_created')).toContain(made.share.prefix);
    expect(await auditDetail('share_created')).not.toContain(secret);
  });

  it('names its maker by display name as it is now, and by username alone without one', async () => {
    await owner('/api/users/me', { method: 'PATCH', json: { displayName: 'Olive Owner' } });
    try {
      const made = await makeLink('Named maker');
      expect(made.share.createdByDisplayName).toBe('Olive Owner');
      await owner('/api/users/me', { method: 'PATCH', json: { displayName: 'Olive O.' } });
      expect(await firstShare()).toMatchObject({ createdByDisplayName: 'Olive O.' });
    } finally {
      await owner('/api/users/me', { method: 'PATCH', json: { displayName: '' } });
    }
    expect(await firstShare()).toMatchObject({ createdByDisplayName: '' });
  });

  it('refuses a lifetime past the maximum, and accepts the maximum itself', async () => {
    await owner(
      `/api/properties/${site.property}/shares`,
      { method: 'POST', json: { label: '', expiresInDays: SHARE_LINK_MAX_DAYS + 1 } },
      HTTP_STATUS.BAD_REQUEST,
    );
    const made = await makeLink('Longest', SHARE_LINK_MAX_DAYS);
    expect(shareLinkState(made.share, Date.now())).toBe('live');
    expect(await shares()).toHaveLength(1);
  });

  it('404s a property that does not exist', async () => {
    const missing = `/api/properties/${crypto.randomUUID()}/shares`;
    const created = await call(missing, {
      cookie,
      method: 'POST',
      json: { label: '', expiresInDays: 1 },
    });
    expect(created.status).toBe(HTTP_STATUS.NOT_FOUND);
    const listed = await call(missing, { cookie });
    expect(listed.status).toBe(HTTP_STATUS.NOT_FOUND);
    // The property that does exist still answers, so this is about the id.
    const real = await call(`/api/properties/${site.property}/shares`, { cookie });
    expect(real.status).toBe(HTTP_STATUS.OK);
  });
});

describe('opening a share link', () => {
  it('serves the property report with no session, with the banner and without the notes log', async () => {
    const made = await makeLink('For the landlord');
    const response = await openShare(made.url);
    expect(response.status).toBe(HTTP_STATUS.OK);
    expect(response.headers.get('Content-Type')).toMatch(/^text\/html/u);
    expect(response.headers.get('Content-Security-Policy')).toBe(
      "default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'",
    );
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const html = await response.text();
    expect(html).toContain('<h1>Share &amp; Co — Clinic</h1>');
    expect(html).toContain('<p class="banner">Shared read-only copy · expires ');
    expect(html).toContain('Server closet');
    expect(html).toContain('Rack: Rack A');
    expect(html).toContain('Core switch');
    // Photos are the point of a shared report and stay.
    expect(html).toContain('<img src="data:image/jpeg;base64,');
    // The notes log is where access facts live; the client's copy has none.
    expect(html).not.toContain(ACCESS_FACT);
    expect(html).not.toContain('Gate code');
    expect(html).not.toContain('class="notes"');
    expect(html).not.toContain('<script');

    // The same report opened by a manager still carries all of it, so the
    // absences above are the share route's doing and not an empty site.
    const internal = await call(`/api/properties/${site.property}/report`, { cookie });
    const internalHtml = await internal.text();
    expect(internalHtml).toContain(ACCESS_FACT);
    expect(internalHtml).toContain('class="notes"');
    expect(internalHtml).not.toContain('<p class="banner">');
  });

  it('counts the view, writes share_viewed, and still works with a cookie or a bearer header', async () => {
    const made = await makeLink('Counted');
    const first = await openShare(made.url);
    expect(first.status).toBe(HTTP_STATUS.OK);
    const afterOne = await firstShare();
    expect(afterOne?.viewCount).toBe(1);
    expect(afterOne?.lastViewedAt).not.toBeNull();
    expect(await auditActions()).toContain('share_viewed');
    expect(await auditDetail('share_viewed')).toContain(made.share.prefix);

    // Anonymous means "no sign-in needed", not "signed-in visitors refused":
    // a manager following the link they just made sees the same client copy.
    const withCookie = await openShare(made.url, { Cookie: `pm_session=${cookie}` });
    expect(withCookie.status).toBe(HTTP_STATUS.OK);
    const cookieHtml = await withCookie.text();
    expect(cookieHtml).not.toContain(ACCESS_FACT);

    // An Authorization header buys nothing here and reaches no /api route.
    const withBearer = await openShare(made.url, { Authorization: 'Bearer anything-at-all' });
    expect(withBearer.status).toBe(HTTP_STATUS.OK);
    const bearerHtml = await withBearer.text();
    expect(bearerHtml).not.toContain(ACCESS_FACT);
    const secret = pathOf(made.url).slice(`${SHARE_PATH_PREFIX}/`.length);
    const apiWithSecret = await call('/api/clients', {
      headers: { Authorization: `Bearer ${secret}` },
    });
    expect(apiWithSecret.status).toBe(HTTP_STATUS.UNAUTHORIZED);

    const afterThree = await firstShare();
    expect(afterThree?.viewCount).toBe(3);
  });

  it('404s an unknown, expired, or revoked secret with the same page and audits the refusal', async () => {
    const unknown = await openShare(`http://localhost${SHARE_PATH_PREFIX}/not-a-real-secret`);
    expect(unknown.status).toBe(HTTP_STATUS.NOT_FOUND);
    expect(unknown.headers.get('Content-Type')).toMatch(/^text\/html/u);
    const unknownBody = await unknown.text();
    expect(unknownBody).toContain('This link is not available');
    expect(await auditActions()).toContain('share_rejected');
    expect(await auditDetail('share_rejected')).toBe('unknown link');

    const expired = await makeLink('Already over');
    await env.DB.prepare('UPDATE share_links SET expires_at = ?1 WHERE id = ?2')
      .bind('2020-01-01T00:00:00.000Z', expired.share.id)
      .run();
    const gone = await openShare(expired.url);
    expect(gone.status).toBe(HTTP_STATUS.NOT_FOUND);
    const goneBody = await gone.text();
    expect(goneBody).toBe(unknownBody);
    expect(await auditDetail('share_rejected')).toContain(expired.share.prefix);

    const revoked = await makeLink('Taken back');
    await owner(`/api/shares/${revoked.share.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const closed = await openShare(revoked.url);
    expect(closed.status).toBe(HTTP_STATUS.NOT_FOUND);
    const closedBody = await closed.text();
    expect(closedBody).toBe(unknownBody);
    // A refused link is never counted as a view.
    const listed = await shares();
    expect(listed.every((share) => share.viewCount === 0)).toBe(true);
  });

  it('reaches nothing but one property report: not a client, not the API, not the PDF', async () => {
    const made = await makeLink('Scoped');
    const refusedBodies: string[] = [];
    const refusedStatuses: number[] = [];
    for (const path of [
      `${SHARE_PATH_PREFIX}/${site.client}`,
      `${SHARE_PATH_PREFIX}/${site.property}`,
      `${SHARE_PATH_PREFIX}/${site.room}`,
      `${SHARE_PATH_PREFIX}/..%2Fapi%2Fclients`,
    ]) {
      const response = await call(path, { headers: { 'CF-Connecting-IP': GUESSER_IP } });
      refusedStatuses.push(response.status);
      refusedBodies.push(await response.text());
    }
    // An escaped path is refused before the share lookup runs (400, like
    // every percent-escaped path; test/encoded-paths.test.ts).
    expect(refusedStatuses).toEqual([
      HTTP_STATUS.NOT_FOUND,
      HTTP_STATUS.NOT_FOUND,
      HTTP_STATUS.NOT_FOUND,
      HTTP_STATUS.BAD_REQUEST,
    ]);
    expect(refusedBodies.every((body) => !body.includes('Server closet'))).toBe(true);

    // No PDF form, no deeper path, and no way in but GET.
    const otherPaths: number[] = [];
    for (const path of [
      `${pathOf(made.url)}.pdf`,
      `${pathOf(made.url)}/report`,
      SHARE_PATH_PREFIX,
    ]) {
      otherPaths.push(await statusOf(path));
    }
    expect(otherPaths).toEqual([
      HTTP_STATUS.NOT_FOUND,
      HTTP_STATUS.NOT_FOUND,
      HTTP_STATUS.NOT_FOUND,
    ]);
    const posted = await call(pathOf(made.url), { method: 'POST', json: {} });
    expect(posted.status).toBe(HTTP_STATUS.NOT_FOUND);
    // The report route itself still needs a session, share link or not.
    expect(await statusOf(`/api/properties/${site.property}/report`)).toBe(
      HTTP_STATUS.UNAUTHORIZED,
    );
  });
});

/** The gallery of a share link, which its report links to. */
function galleryPath(url: string): string {
  return `${pathOf(url)}/photos`;
}

describe('the shared photo gallery', () => {
  it('serves the property’s photos as a gallery under the same secret, headers and all', async () => {
    const made = await makeLink('For the landlord');
    const report = await openShare(made.url);
    expect(await report.text()).toContain(`<a href="${galleryPath(made.url)}">Photo gallery</a>`);

    const gallery = await call(galleryPath(made.url), {
      headers: { 'CF-Connecting-IP': VIEWER_IP },
    });
    expect(gallery.status).toBe(HTTP_STATUS.OK);
    expect(gallery.headers.get('Content-Type')).toMatch(/^text\/html/u);
    expect(gallery.headers.get('Content-Security-Policy')).toBe(
      "default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'",
    );
    expect(gallery.headers.get('Cache-Control')).toBe('private, no-store');
    expect(gallery.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(gallery.headers.get('Referrer-Policy')).toBe('no-referrer');

    const html = await gallery.text();
    expect(html).toContain('<h1>Clinic — photos</h1>');
    expect(html).toContain('Shared read-only copy · expires ');
    expect(html).toContain('<img src="data:image/jpeg;base64,');
    expect(html).toContain('Front');
    expect(html).toContain('Server closet');
    expect(html).toContain(`<a href="${pathOf(made.url)}">Back to the report</a>`);
    // The same things the shared report leaves out stay out of the gallery.
    expect(html).not.toContain(ACCESS_FACT);
    expect(html).not.toContain('Gate code');
    expect(html).not.toContain('<script');

    // The view is counted and audited under its own action, so a gallery
    // view is told apart from a report view in the log.
    const after = await firstShare();
    expect(after?.viewCount).toBe(2);
    expect(await auditActions()).toContain('share_gallery_viewed');
    expect(await auditDetail('share_gallery_viewed')).toContain(made.share.prefix);
    expect(await auditDetail('share_gallery_viewed')).not.toContain(
      pathOf(made.url).slice(`${SHARE_PATH_PREFIX}/`.length),
    );
  });

  it('leaves out a picture there is no room for, says so, and still opens', async () => {
    const thumb = await env.DB.prepare(
      'SELECT thumb_key FROM photos WHERE archived_at IS NULL LIMIT 1',
    ).first<{ thumb_key: string }>();
    const key = thumb?.thumb_key ?? '';
    const stored = await env.PHOTOS.get(key);
    const small = await stored?.arrayBuffer();
    // A guest's photo is its own thumbnail, at whatever size the camera made it.
    await env.PHOTOS.put(key, new Uint8Array(GALLERY_PHOTOS_MAX_BYTES + 1));
    const made = await makeLink('Too large');
    const gallery = await call(galleryPath(made.url), {
      headers: { 'CF-Connecting-IP': VIEWER_IP },
    });
    const html = await gallery.text();
    expect(html).not.toContain('<img src="data:image/jpeg;base64,');
    expect(html).toContain('1 more is in the app but not in this gallery');
    const report = await openShare(made.url);
    expect(await report.text()).toContain('1 more photo is in the app but not in this report');
    await env.PHOTOS.put(key, small ?? new ArrayBuffer(0));
    await owner(`/api/shares/${made.share.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('refuses the gallery of an unknown, expired, or revoked link exactly as the report is refused', async () => {
    const unknown = await call(`${SHARE_PATH_PREFIX}/not-a-real-secret/photos`, {
      headers: { 'CF-Connecting-IP': GUESSER_IP },
    });
    expect(unknown.status).toBe(HTTP_STATUS.NOT_FOUND);
    expect(await unknown.text()).toContain('This link is not available');
    expect(await auditActions()).toContain('share_rejected');

    const revoked = await makeLink('Taken back');
    await owner(`/api/shares/${revoked.share.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const closed = await call(galleryPath(revoked.url), {
      headers: { 'CF-Connecting-IP': VIEWER_IP },
    });
    expect(closed.status).toBe(HTTP_STATUS.NOT_FOUND);
    expect(await closed.text()).toContain('This link is not available');
    // A refused gallery is never counted as a view.
    const listed = await shares();
    expect(listed.every((share) => share.viewCount === 0)).toBe(true);
  });
});

describe('the anonymous limits', () => {
  it('429s a source that has guessed too many bad secrets, and leaves another source alone', async () => {
    const made = await makeLink('Still fine');
    const now = nowSeconds();
    for (let index = 0; index < SHARE_MAX_FAILURES_PER_IP; index += 1) {
      await recordAttempt(
        env.DB,
        { kind: 'share_reject', ip: GUESSER_IP, subject: '', success: false },
        now,
      );
    }
    const locked = await call(`${SHARE_PATH_PREFIX}/another-guess`, {
      headers: { 'CF-Connecting-IP': GUESSER_IP },
    });
    expect(locked.status).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    const lockedBody = await locked.text();
    expect(lockedBody).toContain('Too many requests');
    // A real link from that address is refused too, without being counted.
    expect(await statusOf(pathOf(made.url), GUESSER_IP)).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    const unviewed = await firstShare();
    expect(unviewed?.viewCount).toBe(0);
    const elsewhere = await openShare(made.url);
    expect(elsewhere.status).toBe(HTTP_STATUS.OK);
  });

  it('429s a source that has opened too many shared reports in the window', async () => {
    const made = await makeLink('Popular');
    const now = nowSeconds();
    for (let index = 0; index < SHARE_VIEWS_PER_HOUR; index += 1) {
      await recordAttempt(
        env.DB,
        { kind: 'share_view', ip: VIEWER_IP, subject: '', success: true },
        now,
      );
    }
    const locked = await openShare(made.url);
    expect(locked.status).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    const unviewed = await firstShare();
    expect(unviewed?.viewCount).toBe(0);
    expect(await statusOf(pathOf(made.url), OTHER_VIEWER_IP)).toBe(HTTP_STATUS.OK);
  });
});

describe('revoking', () => {
  it('keeps the row, records who did it, and 404s an unknown link', async () => {
    const made = await makeLink('One');
    await owner(`/api/shares/${made.share.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const after = await firstShare();
    expect(after?.id).toBe(made.share.id);
    expect(after?.revokedAt).not.toBeNull();
    expect(after === undefined ? null : shareLinkState(after, Date.now())).toBe('revoked');
    expect(await auditDetail('share_revoked')).toContain(made.share.prefix);
    await owner(`/api/shares/${crypto.randomUUID()}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
  });

  it('closes every live link at once and leaves the already-closed ones alone', async () => {
    const first = await makeLink('One');
    const second = await makeLink('Two');
    const third = await makeLink('Three');
    await owner(`/api/shares/${third.share.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const { revoked } = await owner<{ revoked: number }>('/api/shares/revoke-all', {
      method: 'POST',
    });
    expect(revoked).toBe(2);
    const listed = await shares();
    expect(listed.every((share) => share.revokedAt !== null)).toBe(true);
    expect(await statusOf(pathOf(first.url))).toBe(HTTP_STATUS.NOT_FOUND);
    expect(await statusOf(pathOf(second.url))).toBe(HTTP_STATUS.NOT_FOUND);
    // Nothing left to close: the count is honest rather than the row count.
    const again = await owner<{ revoked: number }>('/api/shares/revoke-all', { method: 'POST' });
    expect(again.revoked).toBe(0);
  });
});

describe('who may manage share links', () => {
  it('refuses every route to a user account, which can still read the property', async () => {
    const made = await makeLink('Managers only');
    const user = apiClient(userCookie);
    await user(`/api/properties/${site.property}/shares`, {}, HTTP_STATUS.FORBIDDEN);
    await user(
      `/api/properties/${site.property}/shares`,
      { method: 'POST', json: { label: '', expiresInDays: 1 } },
      HTTP_STATUS.FORBIDDEN,
    );
    await user(`/api/shares/${made.share.id}`, { method: 'DELETE' }, HTTP_STATUS.FORBIDDEN);
    await user('/api/shares/revoke-all', { method: 'POST' }, HTTP_STATUS.FORBIDDEN);
    // The refusal is about share links, not about the property.
    await user(`/api/properties/${site.property}`);
    const untouched = await firstShare();
    expect(untouched?.revokedAt).toBeNull();
  });

  it('is closed to a personal API token, which cannot open a property to the internet', async () => {
    const made = await makeLink('Not by token');
    // A write-scoped token does everything else on this property.
    const { token: _token, secret } = await owner<ApiTokenCreated>(
      '/api/users/me/tokens',
      { method: 'POST', json: { name: 'share-test', scope: 'write' } },
      HTTP_STATUS.CREATED,
    );
    const script = tokenClient(secret);
    await script(`/api/properties/${site.property}`);
    // …but not mint, list, or revoke a share link.
    for (const [path, init] of [
      [`/api/properties/${site.property}/shares`, {}],
      [
        `/api/properties/${site.property}/shares`,
        { method: 'POST', json: { label: '', expiresInDays: 1 } },
      ],
      [`/api/shares/${made.share.id}`, { method: 'DELETE' }],
      ['/api/shares/revoke-all', { method: 'POST' }],
    ] as const) {
      await script(path, init, HTTP_STATUS.FORBIDDEN);
    }
    const untouched = await firstShare();
    expect(untouched?.revokedAt).toBeNull();
  });

  it('needs a session at all', async () => {
    expect(await statusOf(`/api/properties/${site.property}/shares`)).toBe(
      HTTP_STATUS.UNAUTHORIZED,
    );
    expect(await statusOf('/api/shares/revoke-all')).toBe(HTTP_STATUS.UNAUTHORIZED);
  });
});
