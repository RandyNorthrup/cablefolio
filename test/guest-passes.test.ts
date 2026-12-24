// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env, exports } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { GUEST_PASS_MAX_CONTRIBUTIONS, HTTP_STATUS } from '../shared/constants.ts';
import { addAccount, apiClient, call, login, signInAs } from './helpers.ts';
import { jpegHeader, pngHeader } from './images.ts';
import { createSite, type Site } from './site.ts';
import { createTenant, setOrganizationColumns } from './tenancy.ts';
import type { ApiTokenCreated } from '../shared/schemas/api-token.ts';
import type { AuditList } from '../shared/schemas/audit.ts';
import type { GuestPass } from '../shared/schemas/guest-pass.ts';

const ORIGIN = 'http://localhost';
const GUEST_IP = '198.51.100.44';
const SEE_OTHER = 303;
const PDF_BYTES = new TextEncoder().encode('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n');

interface CreatedGuest {
  readonly guest: GuestPass;
  readonly url: string;
}

function guestHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    'CF-Connecting-IP': GUEST_IP,
    Origin: ORIGIN,
    'Sec-Fetch-Site': 'same-origin',
    ...extra,
  };
}

async function postGuest(
  path: string,
  body: FormData,
  headers: Record<string, string> = guestHeaders(),
): Promise<Response> {
  return await exports.default.fetch(
    new Request(`${ORIGIN}${path}`, {
      method: 'POST',
      body,
      headers,
      redirect: 'manual',
    }),
  );
}

/** A small photo as a phone sends it. */
function photoFile(name: string): File {
  return new File([jpegHeader(64, 48)], name, { type: 'image/jpeg' });
}

describe('guest contributor passes (migration 0136)', () => {
  let ownerCookie: string;
  let site: Site;
  let otherSite: Site;

  beforeAll(async () => {
    ownerCookie = await login();
    const api = apiClient(ownerCookie);
    site = await createSite(api, { client: 'Guest Alpha' });
    otherSite = await createSite(api, { client: 'Guest Beta' });

    // Add a sensitive internal note that must NEVER appear on a guest pass page.
    await call(`/api/properties/${site.property}/notes`, {
      method: 'POST',
      cookie: ownerCookie,
      json: {
        body: 'INTERNAL-ONLY-SECRET-ALARM-NOTE-9981',
        level: 'info',
        pinned: false,
      },
    });
  });

  it('enforces Business tier gating on creation while allowing listing and revoking on downgrade', async () => {
    const proTenant = await createTenant('guest-pro-gate', 'guest-pro-pass-long-1');
    await setOrganizationColumns(proTenant.organizationId, {
      plan_tier: 'pro',
      subscription_status: 'active',
    });
    const proSite = await createSite(proTenant.api, { client: 'Pro Client' });

    const refused = await call(`/api/properties/${proSite.property}/guests`, {
      method: 'POST',
      cookie: proTenant.cookie,
      json: {
        guestName: 'Blocked Sub',
        guestEmail: '',
        scopeNote: '',
        permissions: 'photos_notes',
        expiresInDays: 7,
      },
    });
    expect(refused.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    expect(await refused.text()).toMatch(/tier_required|Business/u);

    // Upgrade to Business -> creation succeeds.
    await setOrganizationColumns(proTenant.organizationId, {
      plan_tier: 'business',
      subscription_status: 'active',
    });
    const createdRes = await call(`/api/properties/${proSite.property}/guests`, {
      method: 'POST',
      cookie: proTenant.cookie,
      json: {
        guestName: 'Allowed Sub',
        guestEmail: 'sub@example.test',
        scopeNote: 'Cabinet labeling',
        permissions: 'photos_notes',
        expiresInDays: 3,
      },
    });
    expect(createdRes.status).toBe(HTTP_STATUS.CREATED);
    const created = await createdRes.json<CreatedGuest>();
    expect(created.url).toContain('/share/guest/');

    // Cross-tenant isolation: default owner org cannot see or revoke proTenant's guest pass.
    const crossList = await call(`/api/properties/${proSite.property}/guests`, {
      cookie: ownerCookie,
    });
    expect(crossList.status).toBe(HTTP_STATUS.NOT_FOUND);
    const crossRevoke = await call(`/api/guest-passes/${created.guest.id}`, {
      method: 'DELETE',
      cookie: ownerCookie,
    });
    expect(crossRevoke.status).toBe(HTTP_STATUS.NOT_FOUND);

    // Downgrade back to Pro -> listing and revoking stay open.
    await setOrganizationColumns(proTenant.organizationId, {
      plan_tier: 'pro',
      subscription_status: 'active',
    });
    const listed = await call(`/api/properties/${proSite.property}/guests`, {
      cookie: proTenant.cookie,
    });
    expect(listed.status).toBe(HTTP_STATUS.OK);
    const listBody = await listed.json<{ guests: GuestPass[] }>();
    expect(listBody.guests).toHaveLength(1);

    const revoked = await call(`/api/guest-passes/${created.guest.id}`, {
      method: 'DELETE',
      cookie: proTenant.cookie,
    });
    expect(revoked.status).toBe(HTTP_STATUS.NO_CONTENT);
  });

  it('refuses plain users and API bearer tokens on guest pass management routes', async () => {
    await addAccount(apiClient(ownerCookie), 'guestplain', 'maple-quartz-lantern-99', 'user');
    const userCookie = await signInAs('guestplain', 'maple-quartz-lantern-99');
    const plainRes = await call(`/api/properties/${site.property}/guests`, { cookie: userCookie });
    expect(plainRes.status).toBe(HTTP_STATUS.FORBIDDEN);

    const tokRes = await call('/api/users/me/tokens', {
      method: 'POST',
      cookie: ownerCookie,
      json: { name: 'guest-check-token', scope: 'write', expiresInDays: 7 },
    });
    const tok = await tokRes.json<ApiTokenCreated>();
    const bearerRes = await call(`/api/properties/${site.property}/guests`, {
      bearer: tok.secret,
    });
    expect(bearerRes.status).toBe(HTTP_STATUS.FORBIDDEN);
  });

  it('serves a script-free, secret-free portal, enforces permissions, blocks cross-site and cross-property posts, and closes on revoke', async () => {
    // 1. Mint a `photos_notes` pass.
    const pnRes = await call(`/api/properties/${site.property}/guests`, {
      method: 'POST',
      cookie: ownerCookie,
      json: {
        guestName: 'Jordan Sub',
        guestEmail: 'jordan@sub.example',
        scopeNote: 'Lobby & closet photos only',
        permissions: 'photos_notes',
        expiresInDays: 7,
      },
    });
    expect(pnRes.status).toBe(HTTP_STATUS.CREATED);
    const pn = await pnRes.json<CreatedGuest>();
    const pnPath = new URL(pn.url).pathname;

    // GET renders script-free HTML with SHA-256 style CSP and ZERO internal notes.
    const pageRes = await call(pnPath, { headers: { 'CF-Connecting-IP': GUEST_IP } });
    expect(pageRes.status).toBe(HTTP_STATUS.OK);
    expect(pageRes.headers.get('Cache-Control')).toBe('no-store');
    expect(pageRes.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(pageRes.headers.get('Content-Security-Policy')).toMatch(
      /default-src 'none'; style-src 'sha256-/u,
    );
    const html = await pageRes.text();
    expect(html).toContain('Jordan Sub');
    expect(html).toContain('Lobby &amp; closet photos only');
    expect(html).not.toContain('INTERNAL-ONLY-SECRET-ALARM-NOTE-9981');
    expect(html).not.toContain('Record a cable run');

    // Cross-site POST refused with 403.
    const crossSiteForm = new FormData();
    crossSiteForm.set('body', 'forged');
    const csrfRes = await call(`${pnPath}/note`, {
      method: 'POST',
      body: crossSiteForm,
      headers: {
        'CF-Connecting-IP': GUEST_IP,
        Origin: 'https://evil.example',
        'Sec-Fetch-Site': 'cross-site',
      },
    });
    expect(csrfRes.status).toBe(HTTP_STATUS.FORBIDDEN);

    // Cross-property node targeting refused with 400.
    const crossPropForm = new FormData();
    crossPropForm.set('target', `property:${otherSite.property}`);
    crossPropForm.set('body', 'sneaky cross property');
    const crossPropRes = await call(`${pnPath}/note`, {
      method: 'POST',
      body: crossPropForm,
      headers: guestHeaders(),
    });
    expect(crossPropRes.status).toBe(HTTP_STATUS.BAD_REQUEST);

    // Valid field note redirects 303 and saves with explicit guest attribution.
    const noteForm = new FormData();
    noteForm.set('target', `room:${site.room}`);
    noteForm.set('body', 'Pulled spare Cat6A service loop.');
    const noteRes = await postGuest(`${pnPath}/note`, noteForm);
    expect(noteRes.status).toBe(SEE_OTHER);
    expect(noteRes.headers.get('Location')).toBe(`${pnPath}?saved=note`);

    const roomNotesRes = await call(`/api/rooms/${site.room}/notes`, { cookie: ownerCookie });
    const roomNotes = await roomNotesRes.json<{ notes: { body: string }[] }>();
    expect(roomNotes.notes[0]?.body).toBe(
      `[Guest: Jordan Sub (${pn.guest.prefix})] Pulled spare Cat6A service loop.`,
    );

    // Valid site photo uploads to R2 and records attribution.
    const photoBody = new FormData();
    photoBody.set('target', `property:${site.property}`);
    photoBody.set('caption', 'Wall backboard mounted');
    photoBody.set('file', new File([pngHeader(64, 64)], 'board.png', { type: 'image/png' }));
    const photoRes = await postGuest(`${pnPath}/photo`, photoBody);
    expect(photoRes.status).toBe(SEE_OTHER);

    // `photos_notes` pass is refused on `/drop` and `/file`.
    const deniedDrop = new FormData();
    deniedDrop.set('roomId', site.room);
    deniedDrop.set('label', 'UNAUTHORIZED-RUN');
    const deniedDropRes = await postGuest(`${pnPath}/drop`, deniedDrop);
    expect(deniedDropRes.status).toBe(HTTP_STATUS.FORBIDDEN);

    const deniedFile = new FormData();
    deniedFile.set('kind', 'test');
    deniedFile.set('file', new File([PDF_BYTES], 'fluke.pdf', { type: 'application/pdf' }));
    const deniedFileRes = await postGuest(`${pnPath}/file`, deniedFile);
    expect(deniedFileRes.status).toBe(HTTP_STATUS.FORBIDDEN);

    // 2. Mint a `capture` pass -> cable run & test PDF allowed, invoice kind refused.
    const capRes = await call(`/api/properties/${site.property}/guests`, {
      method: 'POST',
      cookie: ownerCookie,
      json: {
        guestName: 'Fiber Crew',
        guestEmail: '',
        scopeNote: '',
        permissions: 'capture',
        expiresInDays: 1,
      },
    });
    const cap = await capRes.json<CreatedGuest>();
    const capPath = new URL(cap.url).pathname;

    const dropForm = new FormData();
    dropForm.set('roomId', site.room);
    dropForm.set('label', 'GUEST-PP1-01');
    dropForm.set('cableType', 'cat6a');
    dropForm.set('toLabel', 'Desk 4A');
    dropForm.set('notes', 'Tested clean');
    const dropRes = await postGuest(`${capPath}/drop`, dropForm);
    expect(dropRes.status).toBe(SEE_OTHER);
    // The form asks for the destination, so it is never filed as where the run
    // comes from: it is the run's note, which names the end it is.
    const run = await env.DB.prepare(
      'SELECT id, from_location_text AS comesFrom FROM cable_drops WHERE label = ?1',
    )
      .bind('GUEST-PP1-01')
      .first<{ id: string; comesFrom: string }>();
    expect(run?.comesFrom).toBe('');
    const runNotes = await call(`/api/drops/${run?.id ?? ''}/notes`, { cookie: ownerCookie });
    const { notes: onRun } = await runNotes.json<{ notes: { body: string }[] }>();
    expect(onRun.map((entry) => entry.body)).toEqual([
      `[Guest: Fiber Crew (${cap.guest.prefix})] Goes to: Desk 4A\nTested clean`,
    ]);

    const invoiceForm = new FormData();
    invoiceForm.set('kind', 'invoice');
    invoiceForm.set('file', new File([PDF_BYTES], 'inv.pdf', { type: 'application/pdf' }));
    const invRes = await postGuest(`${capPath}/file`, invoiceForm);
    expect(invRes.status).toBe(HTTP_STATUS.BAD_REQUEST);

    const fileForm = new FormData();
    fileForm.set('kind', 'test');
    fileForm.set('title', 'Fluke certification');
    fileForm.set('file', new File([PDF_BYTES], 'fluke.pdf', { type: 'application/pdf' }));
    const fileRes = await postGuest(`${capPath}/file`, fileForm);
    expect(fileRes.status).toBe(SEE_OTHER);

    // Revoking immediately yields uniform 404 (matching an unknown secret and an expired pass).
    await call(`/api/guest-passes/${pn.guest.id}`, { method: 'DELETE', cookie: ownerCookie });
    await env.DB.prepare('UPDATE guest_passes SET expires_at = ?1 WHERE id = ?2')
      .bind('2020-01-01T00:00:00.000Z', cap.guest.id)
      .run();

    const unknownRes = await call('/share/guest/definitely-not-a-real-secret', {
      headers: { 'CF-Connecting-IP': '198.51.100.45' },
    });
    const revokedRes = await call(pnPath, { headers: { 'CF-Connecting-IP': '198.51.100.45' } });
    const expiredRes = await call(capPath, { headers: { 'CF-Connecting-IP': '198.51.100.45' } });
    expect(unknownRes.status).toBe(HTTP_STATUS.NOT_FOUND);
    expect(revokedRes.status).toBe(HTTP_STATUS.NOT_FOUND);
    expect(expiredRes.status).toBe(HTTP_STATUS.NOT_FOUND);
    const [uBody, rBody, eBody] = await Promise.all([
      unknownRes.text(),
      revokedRes.text(),
      expiredRes.text(),
    ]);
    expect(rBody).toBe(uBody);
    expect(eBody).toBe(uBody);

    // Check audit events were recorded without ever leaking raw secrets.
    const auditRaw = await call('/api/audit', { cookie: ownerCookie });
    const auditRes = await auditRaw.json<AuditList>();
    const actions = new Set(auditRes.events.map((event) => event.action));
    expect(actions.has('guest_pass_created')).toBe(true);
    expect(actions.has('guest_contribution')).toBe(true);
    expect(actions.has('guest_pass_revoked')).toBe(true);
    expect(actions.has('guest_pass_refused')).toBe(true);

    // Archived property refuses guest access with 409, while revoke stays open!
    const archPassRes = await call(`/api/properties/${otherSite.property}/guests`, {
      method: 'POST',
      cookie: ownerCookie,
      json: {
        guestName: 'Arch Sub',
        guestEmail: '',
        scopeNote: '',
        permissions: 'photos_notes',
        expiresInDays: 2,
      },
    });
    const archPass = await archPassRes.json<CreatedGuest>();
    await call(`/api/properties/${otherSite.property}/archive`, {
      method: 'POST',
      cookie: ownerCookie,
      json: { reason: 'Handed over' },
    });
    const archGetRes = await call(new URL(archPass.url).pathname, {
      headers: { 'CF-Connecting-IP': '198.51.100.46' },
    });
    expect(archGetRes.status).toBe(HTTP_STATUS.CONFLICT);
    const archRevokeRes = await call(`/api/guest-passes/${archPass.guest.id}`, {
      method: 'DELETE',
      cookie: ownerCookie,
    });
    expect(archRevokeRes.status).toBe(HTTP_STATUS.NO_CONTENT);
  });

  it('counts every try, refused ones too, and takes no more than one pass may bring', async () => {
    const minted = await call(`/api/properties/${site.property}/guests`, {
      method: 'POST',
      cookie: ownerCookie,
      json: {
        guestName: 'Busy Crew',
        guestEmail: '',
        scopeNote: '',
        permissions: 'capture',
        expiresInDays: 1,
      },
    });
    const { url, guest } = await minted.json<CreatedGuest>();
    const path = new URL(url).pathname;
    const tries = async (): Promise<number> => {
      const row = await env.DB.prepare(
        "SELECT count(*) AS n FROM login_attempts WHERE kind = 'share_view' AND subject = ?1",
      )
        .bind(guest.prefix.toLowerCase())
        .first<{ n: number }>();
      return row?.n ?? 0;
    };
    const send = async (file: File): Promise<Response> => {
      const form = new FormData();
      form.set('target', `room:${site.room}`);
      form.set('file', file);
      return await postGuest(`${path}/photo`, form);
    };
    const before = await tries();
    const refused = await send(new File(['just words'], 'not-a-photo.jpg', { type: 'image/jpeg' }));
    expect(refused.status).toBeGreaterThanOrEqual(HTTP_STATUS.BAD_REQUEST);
    expect(await tries()).toBe(before + 1);

    await env.DB.prepare('UPDATE guest_passes SET contribution_count = ?1 WHERE id = ?2')
      .bind(GUEST_PASS_MAX_CONTRIBUTIONS - 1, guest.id)
      .run();
    const last = await send(photoFile('last.jpg'));
    expect(last.status).toBe(SEE_OTHER);
    const full = await send(photoFile('one-more.jpg'));
    expect(full.status).toBe(HTTP_STATUS.CONFLICT);
    expect(await full.text()).toContain(
      `used for ${String(GUEST_PASS_MAX_CONTRIBUTIONS)} contributions`,
    );
    // The team can see what it was, and take it back out.
    const { photos } = await apiClient(ownerCookie)<{ photos: { id: string }[] }>(
      `/api/rooms/${site.room}/photos`,
    );
    expect(photos).toHaveLength(1);
    await apiClient(ownerCookie)(`/api/photos/${photos[0]?.id ?? ''}/archive`, {
      method: 'POST',
      json: { reason: 'Test' },
    });
    await apiClient(ownerCookie)(
      `/api/photos/${photos[0]?.id ?? ''}`,
      { method: 'DELETE' },
      HTTP_STATUS.NO_CONTENT,
    );
  });

  it('keeps a guest’s picture without where it was taken, sent as a photo or as a file', async () => {
    const place = 'GPS 51.5007N 0.1246W';
    const picture = jpegHeader(64, 48);
    const said = new TextEncoder().encode(`Exif\0\0${place}`);
    // The picture as a phone sends it: its EXIF block straight after the start.
    const bytes = new Uint8Array([
      ...picture.subarray(0, 2),
      0xff,
      0xe1,
      0,
      said.length + 2,
      ...said,
      ...picture.subarray(2),
    ]);
    const minted = await call(`/api/properties/${site.property}/guests`, {
      method: 'POST',
      cookie: ownerCookie,
      json: {
        guestName: 'Phone Crew',
        guestEmail: '',
        scopeNote: '',
        permissions: 'capture',
        expiresInDays: 1,
      },
    });
    const { url } = await minted.json<CreatedGuest>();
    const path = new URL(url).pathname;
    const send = async (kind: string, form: FormData): Promise<void> => {
      const sent = await postGuest(`${path}/${kind}`, form);
      expect(sent.status).toBe(SEE_OTHER);
    };
    const photo = new FormData();
    photo.set('target', `room:${site.room}`);
    photo.set('file', new File([bytes], 'site.jpg', { type: 'image/jpeg' }));
    await send('photo', photo);
    const file = new FormData();
    file.set('target', `room:${site.room}`);
    file.set('kind', 'other');
    file.set('file', new File([bytes], 'site-plan.jpg', { type: 'image/jpeg' }));
    await send('file', file);

    const rows = await env.DB.prepare(
      `SELECT r2_key AS key, size_bytes AS size FROM photos WHERE node_id = ?1
       UNION ALL SELECT thumb_key, size_bytes FROM photos WHERE node_id = ?1
       UNION ALL SELECT r2_key, size_bytes FROM attachments WHERE node_id = ?1`,
    )
      .bind(site.room)
      .all<{ key: string; size: number }>();
    expect(rows.results).toHaveLength(3);
    for (const { key, size } of rows.results) {
      const stored = await env.PHOTOS.get(key);
      const kept = new Uint8Array((await stored?.arrayBuffer()) ?? new ArrayBuffer(0));
      expect(kept.length).toBeGreaterThan(0);
      expect(kept.length).toBe(size);
      expect(new TextDecoder('latin1').decode(kept)).not.toContain('GPS');
    }
  });
});
