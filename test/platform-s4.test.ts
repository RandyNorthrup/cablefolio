// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  API_ERROR,
  BILLING_CANCELLED_KEEP_SECONDS,
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
  ORGANIZATION_CANCELLED_NOTICE_SECONDS,
  ORGANIZATION_DELETION_WAIT_DAYS,
  ORGANIZATION_DELETION_WAIT_SECONDS,
  ORGANIZATION_OBJECT_PREFIX,
  SECONDS_PER_DAY,
  SESSION_COOKIE_NAME,
  SIGNUPS_PER_DOMAIN,
} from '../shared/constants.ts';
import { PHOTO_FORM_FIELDS } from '../shared/schemas/photo.ts';
import { readPlainArchive } from '../worker/backup/restore.ts';
import { recordSignupAttempt } from '../worker/db/login-attempts.ts';
import { addMembershipStatement } from '../worker/db/memberships.ts';
import {
  processOrganizationDeletion,
  purgeOrganization,
} from '../worker/db/organization-deletion.ts';
import { listOrganizationIds } from '../worker/db/organizations.ts';
import { isoAt, nowSeconds } from '../worker/db/time.ts';
import { markEmailVerified, setEmailStatements } from '../worker/db/user-emails.ts';
import { loadConfig } from '../worker/env.ts';
import { scheduledFor } from '../worker/index.ts';
import { addAccount, apiClient, call, login, signInAs } from './helpers.ts';
import { identityWorker } from './identity.ts';
import { jpegHeader, pngHeader } from './images.ts';
import { addItem, attachmentForm, createSite, photoForm } from './site.ts';
import { createTenant, setOrganizationColumns } from './tenancy.ts';
import type {
  OrganizationDeletion,
  OrganizationExportSummary,
  PlatformOrganization,
  PlatformSupportView,
  SupportGrant,
} from '../shared/schemas/organization.ts';
import type { User } from '../shared/schemas/user.ts';

const PASSWORD = 'platform-s4-phrase-long-1';
const IMAGE_EDGE = 64;
let operatorCookie = '';

beforeAll(async () => {
  // Seed the default organization's owner before any extra tenant org exists (`ensureOwner`).
  operatorCookie = await login();
});

function sessionCookies(token: string): Readonly<Record<string, string>> {
  return { [SESSION_COOKIE_NAME]: token };
}

/** The app's configuration with mail that `send` handles. */
function mailing(send: () => Promise<{ messageId: string }>) {
  return { ...loadConfig(env), mail: { from: 'App <app@example.com>', sender: { send } } };
}

async function noticeOf(organizationId: string): Promise<string | null> {
  const row = await env.DB.prepare(
    'SELECT deletion_notified_at AS at FROM organizations WHERE id = ?1',
  )
    .bind(organizationId)
    .first<{ at: string | null }>();
  return row?.at ?? null;
}

/** End the organization's subscription so its data is kept until `keptUntil`. */
async function endSubscription(organizationId: string, keptUntil: number): Promise<void> {
  const ended = isoAt(keptUntil - BILLING_CANCELLED_KEEP_SECONDS);
  await setOrganizationColumns(organizationId, {
    subscription_status: 'canceled',
    subscription_ended_at: ended,
    current_period_end: ended,
    trial_ends_at: ended,
  });
}

describe('Full organization archive export and deletion lifecycle', () => {
  it('exports the organization’s JSON and stored R2 files as a restorable zip without secrets or other tenants', async () => {
    const orgA = await createTenant('s4-exp-a', PASSWORD);
    const orgB = await createTenant('s4-exp-b', PASSWORD);
    const siteA = await createSite(orgA.api, {
      client: 'Export Alpha Client',
      property: 'Alpha HQ',
    });
    const siteB = await createSite(orgB.api, { client: 'Export Beta Client', property: 'Beta HQ' });

    const photoBytes = jpegHeader(IMAGE_EDGE, IMAGE_EDGE);
    const thumbBytes = jpegHeader(IMAGE_EDGE / 2, IMAGE_EDGE / 2);
    await orgA.api(
      `/api/items/${siteA.item}/photos`,
      { method: 'POST', body: photoForm(photoBytes, thumbBytes, 'Rack front') },
      HTTP_STATUS.CREATED,
    );
    await orgA.api(
      `/api/properties/${siteA.property}/attachments`,
      {
        method: 'POST',
        body: attachmentForm(pngHeader(IMAGE_EDGE, IMAGE_EDGE), 'floor.png', 'plan'),
      },
      HTTP_STATUS.CREATED,
    );
    await orgA.api(`/api/items/${siteA.item}/credentials`, {
      method: 'PUT',
      json: {
        username: 'admin',
        password: 'never-in-org-export-zip-991',
        sshUsername: '',
        sshPort: '',
        sshPassword: '',
        sshKey: '',
        notes: '',
      },
    });
    await orgB.api(
      `/api/items/${siteB.item}/photos`,
      { method: 'POST', body: photoForm(photoBytes, thumbBytes, 'Beta secret photo') },
      HTTP_STATUS.CREATED,
    );

    // Plain user is refused both preview and zip.
    const plain = await addAccount(orgA.api, 's4-exp-user', PASSWORD, 'user');
    const asPlain = apiClient(await signInAs(plain.username, PASSWORD));
    await asPlain('/api/organization/export', {}, HTTP_STATUS.FORBIDDEN);
    await asPlain('/api/organization/export.zip', {}, HTTP_STATUS.FORBIDDEN);

    const preview = await orgA.api<OrganizationExportSummary>('/api/organization/export');
    expect(preview.tables).toBeGreaterThan(20);
    expect(preview.rows).toBeGreaterThan(0);
    expect(preview.files).toBe(3); // photo + thumb + plan attachment
    expect(preview.fileBytes).toBeGreaterThan(0);

    const response = await call('/api/organization/export.zip', { cookie: orgA.cookie });
    expect(response.status).toBe(HTTP_STATUS.OK);
    expect(response.headers.get('Content-Type')).toBe('application/zip');
    expect(response.headers.get('Content-Disposition')).toContain('s4-exp-a-export-');

    const zipBytes = new Uint8Array(await response.arrayBuffer());
    const archive = readPlainArchive(zipBytes);
    const jsonText = JSON.stringify(archive.body);
    expect(jsonText).toContain('Export Alpha Client');
    expect(jsonText).not.toContain('Export Beta Client');
    expect(jsonText).not.toContain('never-in-org-export-zip-991');
    expect(archive.files).toHaveLength(3);
    for (const file of archive.files) {
      expect(file.key.startsWith(`${ORGANIZATION_OBJECT_PREFIX}/${orgA.organizationId}/`)).toBe(
        true,
      );
      expect(file.data.length).toBe(file.bytes);
    }

    const audit = await orgA.api<{ events: { action: string; detail: string }[] }>(
      '/api/audit?action=export_downloaded',
    );
    expect(audit.events[0]?.detail).toContain('Full organization archive:');
  });

  it('enforces owner-only confirmation, waiting period, cancellation, crypto-shredding, and full D1/R2 purge', async () => {
    const identity = identityWorker();
    const operator = apiClient(operatorCookie);
    // Default org can never be deleted.
    await operator(
      '/api/organization/deletion',
      { method: 'POST', json: { confirm: 'default' } },
      HTTP_STATUS.FORBIDDEN,
    );

    const doomed = await createTenant('s4-del-org', PASSWORD);
    const survivor = await createTenant('s4-keep-org', PASSWORD);
    await env.DB.batch(
      setEmailStatements(env.DB, doomed.ownerId, 'owner@s4-del-org.example', true),
    );
    const admin = await addAccount(doomed.api, 's4-del-admin', PASSWORD, 'admin');
    const asAdmin = apiClient(await signInAs(admin.username, PASSWORD));

    const siteD = await createSite(doomed.api, { client: 'Doomed Client', property: 'Doomed HQ' });
    const siteS = await createSite(survivor.api, { client: 'Keep Client', property: 'Keep HQ' });

    // Create scoped portal account (tests trg_clients_keep_scoped_members ordering on purge!).
    await doomed.api(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 's4-del-portal',
          email: '',
          role: 'client',
          password: PASSWORD,
          mustChangePassword: false,
          clientScope: siteD.client,
        },
      },
      HTTP_STATUS.CREATED,
    );

    // Seed sealed credentials, photo, attachment, logo, note, contact, recycle bin entry, and stray R2 key.
    await doomed.api(`/api/items/${siteD.item}/credentials`, {
      method: 'PUT',
      json: {
        username: 'root',
        password: 'shred-me-now-42',
        sshUsername: '',
        sshPort: '',
        sshPassword: '',
        sshKey: '',
        notes: '',
      },
    });
    const photo = await doomed.api<{ photo: { id: string } }>(
      `/api/items/${siteD.item}/photos`,
      {
        method: 'POST',
        body: photoForm(
          jpegHeader(IMAGE_EDGE, IMAGE_EDGE),
          jpegHeader(IMAGE_EDGE / 2, IMAGE_EDGE / 2),
          'Doomed photo',
        ),
      },
      HTTP_STATUS.CREATED,
    );
    const binned = await addItem(doomed.api, `/api/rooms/${siteD.room}`, 'router', 'Binned', {});
    await doomed.api(`/api/items/${binned.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await doomed.api(
      `/api/items/${siteD.item}/notes`,
      {
        method: 'POST',
        json: { body: 'Doomed note', level: 'info', pinned: false },
      },
      HTTP_STATUS.CREATED,
    );
    const strayKey = `${ORGANIZATION_OBJECT_PREFIX}/${doomed.organizationId}/stray/orphan.bin`;
    await env.PHOTOS.put(strayKey, new Uint8Array([1, 2, 3]));

    const survivorPhoto = await survivor.api<{ photo: { id: string } }>(
      `/api/items/${siteS.item}/photos`,
      {
        method: 'POST',
        body: photoForm(
          jpegHeader(IMAGE_EDGE, IMAGE_EDGE),
          jpegHeader(IMAGE_EDGE / 2, IMAGE_EDGE / 2),
          'Survivor photo',
        ),
      },
      HTTP_STATUS.CREATED,
    );
    const survivorKey = await env.DB.prepare('SELECT r2_key FROM photos WHERE id = ?1')
      .bind(survivorPhoto.photo.id)
      .first<{ r2_key: string }>();

    // Admin cannot schedule or cancel deletion.
    await asAdmin(
      '/api/organization/deletion',
      { method: 'POST', json: { confirm: 'Tenant s4-del-org' } },
      HTTP_STATUS.FORBIDDEN,
    );
    // Wrong confirmation refused.
    await doomed.api(
      '/api/organization/deletion',
      { method: 'POST', json: { confirm: 'not-the-name' } },
      HTTP_STATUS.BAD_REQUEST,
    );

    // Owner schedules deletion through identityWorker (with mail enabled).
    const reqRes = await identity.call('/api/organization/deletion', {
      method: 'POST',
      cookies: sessionCookies(doomed.cookie),
      json: { confirm: 'Tenant s4-del-org', reason: 'Closing shop' },
    });
    expect(reqRes.status).toBe(HTTP_STATUS.OK);
    const scheduled = await reqRes.json<OrganizationDeletion>();
    expect(scheduled.state).toBe('scheduled');
    expect(scheduled.waitDays).toBe(ORGANIZATION_DELETION_WAIT_DAYS);
    expect(scheduled.canCancel).toBe(true);
    expect(scheduled.reason).toBe('Closing shop');
    expect(
      identity.mails.some(
        (mail) =>
          mail.to === 'owner@s4-del-org.example' && mail.subject.includes('scheduled for deletion'),
      ),
    ).toBe(true);

    // Duplicate request returns 409.
    await doomed.api(
      '/api/organization/deletion',
      { method: 'POST', json: { confirm: 's4-del-org' } },
      HTTP_STATUS.CONFLICT,
    );

    // Cron before waiting period expires does NOT purge.
    const beforeDue = nowSeconds() + 60;
    await scheduledFor(env, doomed.organizationId, beforeDue);
    const stillThere = await env.DB.prepare('SELECT id FROM organizations WHERE id = ?1')
      .bind(doomed.organizationId)
      .first();
    expect(stillThere).not.toBeNull();

    // Owner cancels deletion.
    const cancelRes = await identity.call('/api/organization/deletion', {
      method: 'DELETE',
      cookies: sessionCookies(doomed.cookie),
    });
    expect(cancelRes.status).toBe(HTTP_STATUS.OK);
    const canceled = await cancelRes.json<OrganizationDeletion>();
    expect(canceled.state).toBe('none');
    expect(identity.mails.some((mail) => mail.subject.includes('was canceled'))).toBe(true);
    await doomed.api('/api/organization/deletion', { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);

    // Re-schedule and advance cron past waiting period -> crypto-shred + D1 + R2 purge.
    const doomedPhotoKey = await env.DB.prepare('SELECT r2_key FROM photos WHERE id = ?1')
      .bind(photo.photo.id)
      .first<{ r2_key: string }>();
    await doomed.api('/api/organization/deletion', {
      method: 'POST',
      json: { confirm: 's4-del-org' },
    });
    const afterDue = nowSeconds() + ORGANIZATION_DELETION_WAIT_SECONDS + 10;
    await scheduledFor(env, doomed.organizationId, afterDue);

    expect(
      await env.DB.prepare('SELECT id FROM organizations WHERE id = ?1')
        .bind(doomed.organizationId)
        .first(),
    ).toBeNull();
    expect(
      await env.DB.prepare(
        'SELECT organization_id FROM organization_keys WHERE organization_id = ?1',
      )
        .bind(doomed.organizationId)
        .first(),
    ).toBeNull();
    expect(
      await env.DB.prepare('SELECT id FROM clients WHERE organization_id = ?1')
        .bind(doomed.organizationId)
        .first(),
    ).toBeNull();
    expect(
      await env.DB.prepare('SELECT id FROM notes WHERE node_id = ?1').bind(siteD.item).first(),
    ).toBeNull();
    expect(
      await env.DB.prepare('SELECT id FROM photos WHERE id = ?1').bind(photo.photo.id).first(),
    ).toBeNull();
    expect(await env.PHOTOS.get(doomedPhotoKey?.r2_key ?? '')).toBeNull();
    expect(await env.PHOTOS.get(strayKey)).toBeNull();

    // Sibling organization and its R2 bytes are completely untouched.
    expect(
      await env.DB.prepare('SELECT id FROM organizations WHERE id = ?1')
        .bind(survivor.organizationId)
        .first(),
    ).not.toBeNull();
    expect(await env.PHOTOS.get(survivorKey?.r2_key ?? '')).not.toBeNull();

    // Default org carries content-free purge audit record.
    const purgeAudit = await operator<{ events: { action: string; detail: string }[] }>(
      '/api/audit?action=organization_purged',
    );
    expect(purgeAudit.events[0]?.detail).toContain('s4-del-org');
    expect(purgeAudit.events[0]?.detail).not.toContain('Doomed Client');
    expect(purgeAudit.events[0]?.detail).not.toContain('shred-me-now-42');
  });

  it('deletes the accounts of members who belong nowhere else, pictures included, and keeps the rest', async () => {
    const closing = await createTenant('s4-leavers', 'leavers-owner-phrase-1');
    const staying = await createTenant('s4-stayers', 'stayers-owner-phrase-2');
    await addMembershipStatement(env.DB, {
      organizationId: closing.organizationId,
      userId: staying.ownerId,
      role: 'user',
      clientScope: null,
      invitedBy: null,
    }).run();
    const picture = async (cookie: string): Promise<string> => {
      const form = new FormData();
      form.append(
        PHOTO_FORM_FIELDS.file,
        new File([jpegHeader(IMAGE_EDGE, IMAGE_EDGE)], 'me.jpg', { type: 'image/jpeg' }),
      );
      await apiClient(cookie)('/api/users/me/avatar', { method: 'PUT', body: form });
      const { user } = await apiClient(cookie)<{ user: User }>('/api/users/me');
      const row = await env.DB.prepare('SELECT avatar_key FROM users WHERE id = ?1')
        .bind(user.id)
        .first<{ avatar_key: string }>();
      return row?.avatar_key ?? '';
    };
    const leaving = await picture(closing.cookie);
    const kept = await picture(staying.cookie);
    await purgeOrganization(env.DB, env.PHOTOS, env.APP_NAME, closing.organizationId, 'test');
    const { results } = await env.DB.prepare('SELECT id FROM users WHERE id IN (?1, ?2)')
      .bind(closing.ownerId, staying.ownerId)
      .all<{ id: string }>();
    expect(results).toEqual([{ id: staying.ownerId }]);
    expect(await env.PHOTOS.head(leaving)).toBeNull();
    expect(await env.PHOTOS.head(kept)).not.toBeNull();
    // The one who stays still signs in to the organization they have left.
    await staying.api('/api/clients');
  });

  it('always sends advance notice before purging a canceled organization past retention', async () => {
    const org = await createTenant('s4-cancel-org', PASSWORD, { tier: 'pro' });
    const now = nowSeconds();
    // Simulate a subscription that ended 40 days ago (past 30-day keptUntil) with NO notice sent yet.
    const endedIso = isoAt(now - 40 * 24 * 60 * 60);
    await setOrganizationColumns(org.organizationId, {
      subscription_status: 'canceled',
      subscription_ended_at: endedIso,
      current_period_end: endedIso,
      trial_ends_at: endedIso,
    });
    const config = loadConfig(env);
    // First run notifies rather than purging without notice.
    const first = await processOrganizationDeletion(
      env.DB,
      env.PHOTOS,
      config,
      org.organizationId,
      now,
    );
    expect(first).toBe('notified');
    expect(
      await env.DB.prepare('SELECT id FROM organizations WHERE id = ?1')
        .bind(org.organizationId)
        .first(),
    ).not.toBeNull();
    // Halfway through notice period -> still kept.
    const mid = await processOrganizationDeletion(
      env.DB,
      env.PHOTOS,
      config,
      org.organizationId,
      now + Math.floor(ORGANIZATION_CANCELLED_NOTICE_SECONDS / 2),
    );
    expect(mid).toBe('none');
    // After the full 7-day notice window -> purged.
    const done = await processOrganizationDeletion(
      env.DB,
      env.PHOTOS,
      config,
      org.organizationId,
      now + ORGANIZATION_CANCELLED_NOTICE_SECONDS + 10,
    );
    expect(done).toBe('purged');
    expect(
      await env.DB.prepare('SELECT id FROM organizations WHERE id = ?1')
        .bind(org.organizationId)
        .first(),
    ).toBeNull();
  });

  it('gives notice again when an organization that came back ends a second time', async () => {
    const org = await createTenant('s4-twice', PASSWORD, { tier: 'pro' });
    const now = nowSeconds();
    const run = async (at: number) =>
      await processOrganizationDeletion(
        env.DB,
        env.PHOTOS,
        loadConfig(env),
        org.organizationId,
        at,
      );
    await endSubscription(org.organizationId, now + SECONDS_PER_DAY);
    expect(await run(now)).toBe('notified');
    // It subscribes again before that day, and ends a year later.
    const later = now + 365 * SECONDS_PER_DAY;
    await endSubscription(org.organizationId, later);
    expect(await run(later + SECONDS_PER_DAY)).toBe('notified');
    expect(await run(later + 2 * SECONDS_PER_DAY)).toBe('none');
  });

  it('tries the notice again while no mail goes out, and still gives the full week', async () => {
    const org = await createTenant('s4-unsent', PASSWORD, { tier: 'pro' });
    const now = nowSeconds();
    const keptUntil = now + SECONDS_PER_DAY;
    await endSubscription(org.organizationId, keptUntil);
    const down = mailing(async () => await Promise.reject(new Error('mail is down')));
    const run = async (at: number) =>
      await processOrganizationDeletion(env.DB, env.PHOTOS, down, org.organizationId, at);
    expect(await run(now)).toBe('none');
    expect(await noticeOf(org.organizationId)).toBeNull();
    // From the day itself it stands as given: nobody can be waited for without end.
    expect(await run(keptUntil)).toBe('notified');
    expect(await run(keptUntil + ORGANIZATION_CANCELLED_NOTICE_SECONDS - 1)).toBe('none');
    expect(await run(keptUntil + ORGANIZATION_CANCELLED_NOTICE_SECONDS)).toBe('purged');
  });

  it('keeps every row while the storage will not delete, and finishes on the next turn', async () => {
    const org = await createTenant('s4-storage', PASSWORD);
    const key = `${ORGANIZATION_OBJECT_PREFIX}/${org.organizationId}/photos/left.jpg`;
    await env.PHOTOS.put(key, new Uint8Array([1]));
    const purge = async () =>
      await purgeOrganization(env.DB, env.PHOTOS, env.APP_NAME, org.organizationId, 'test');
    const down = vi.spyOn(env.PHOTOS, 'delete').mockRejectedValue(new Error('storage is down'));
    await expect(purge()).rejects.toThrow('storage is down');
    down.mockRestore();
    expect(await listOrganizationIds(env.DB)).toContain(org.organizationId);
    expect(await purge()).toEqual({ purged: true, deletedObjects: 1 });
    expect(await env.PHOTOS.head(key)).toBeNull();
    expect(await listOrganizationIds(env.DB)).not.toContain(org.organizationId);
  });
});

describe('Platform administration and time-limited support grants', () => {
  it('shows operators aggregate metadata only and gates tenant diagnostics behind an active audited grant', async () => {
    const operator = apiClient(operatorCookie);
    const defaultUser = await addAccount(operator, 's4-plain-default', PASSWORD, 'user');
    const asDefaultUser = apiClient(await signInAs(defaultUser.username, PASSWORD));

    const tenant = await createTenant('s4-sup-a', PASSWORD, { tier: 'pro' });
    const other = await createTenant('s4-sup-b', PASSWORD, { tier: 'free' });
    const site = await createSite(tenant.api, {
      client: 'TopSecret Client Marker 881',
      property: 'Vault Site',
    });
    await tenant.api(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 's4-sup-field',
          email: '',
          role: 'field',
          password: PASSWORD,
          mustChangePassword: false,
          clientScope: null,
        },
      },
      HTTP_STATUS.CREATED,
    );
    await tenant.api(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 's4-sup-portal',
          email: '',
          role: 'client',
          password: PASSWORD,
          mustChangePassword: false,
          clientScope: site.client,
        },
      },
      HTTP_STATUS.CREATED,
    );

    // Non-operator (tenant owner and default plain user) cannot reach /api/platform/*.
    for (const caller of [tenant.api, asDefaultUser]) {
      await caller('/api/platform/organizations', {}, HTTP_STATUS.FORBIDDEN);
      await caller(
        `/api/platform/organizations/${tenant.organizationId}`,
        {},
        HTTP_STATUS.FORBIDDEN,
      );
      await caller(
        `/api/platform/organizations/${tenant.organizationId}/support`,
        {},
        HTTP_STATUS.FORBIDDEN,
      );
    }

    // Operator list & detail expose counts & state ONLY — zero tenant record names.
    const list = await operator<{ organizations: PlatformOrganization[] }>(
      '/api/platform/organizations',
    );
    const listText = JSON.stringify(list);
    expect(listText).not.toContain('TopSecret Client Marker 881');
    const entry = list.organizations.find((o) => o.id === tenant.organizationId);
    expect(entry).toMatchObject({
      slug: 's4-sup-a',
      tier: 'pro',
      activeSupportGrant: null,
      usage: {
        staffSeats: 1,
        fieldSeats: 1,
        portalAccounts: 1,
        clients: 1,
        properties: 1,
        items: 1,
      },
    });
    const detail = await operator<{ organization: PlatformOrganization }>(
      `/api/platform/organizations/${tenant.organizationId}`,
    );
    expect(detail.organization.id).toBe(tenant.organizationId);
    expect(JSON.stringify(detail)).not.toContain('TopSecret Client Marker 881');

    // Without a grant, operator support view fails with 403 support_grant_required.
    const denied = await operator<{ error: string }>(
      `/api/platform/organizations/${tenant.organizationId}/support`,
      {},
      HTTP_STATUS.FORBIDDEN,
    );
    expect(denied.error).toBe(API_ERROR.SUPPORT_GRANT_REQUIRED);

    // Tenant grants temporary access.
    const { grant } = await tenant.api<{ grant: SupportGrant }>(
      '/api/organization/support-grants',
      { method: 'POST', json: { reason: 'Help debug import #42', durationHours: 6 } },
      HTTP_STATUS.CREATED,
    );
    expect(grant.active).toBe(true);
    expect(grant.organizationId).toBe(tenant.organizationId);

    // Another organization cannot revoke tenant's grant.
    await other.api(
      `/api/organization/support-grants/${grant.id}`,
      { method: 'DELETE' },
      HTTP_STATUS.NOT_FOUND,
    );

    // Operator can now open the read-only support view, and it is audited in the tenant's own log.
    const view = await operator<PlatformSupportView>(
      `/api/platform/organizations/${tenant.organizationId}/support`,
    );
    expect(view.grant.id).toBe(grant.id);
    expect(view.clients[0]?.name).toBe('TopSecret Client Marker 881');
    expect(view.members.some((m) => m.role === 'field')).toBe(true);
    expect(JSON.stringify(view)).not.toContain('passwordHash');

    const tenantAudit = await tenant.api<{ events: { action: string; detail: string }[] }>(
      '/api/audit?action=support_access_viewed',
    );
    expect(tenantAudit.events[0]?.detail).toContain(grant.id);
    expect(tenantAudit.events[0]?.detail).toContain('Help debug import #42');

    // Early revocation immediately closes operator access.
    await tenant.api(
      `/api/organization/support-grants/${grant.id}`,
      { method: 'DELETE' },
      HTTP_STATUS.NO_CONTENT,
    );
    await operator(
      `/api/platform/organizations/${tenant.organizationId}/support`,
      {},
      HTTP_STATUS.FORBIDDEN,
    );

    // An expired grant is also refused.
    const expired = await tenant.api<{ grant: SupportGrant }>(
      '/api/organization/support-grants',
      { method: 'POST', json: { reason: 'Old ticket', durationHours: 1 } },
      HTTP_STATUS.CREATED,
    );
    await env.DB.prepare('UPDATE support_grants SET expires_at = ?2 WHERE id = ?1')
      .bind(expired.grant.id, '2020-01-01T00:00:00.000Z')
      .run();
    await operator(
      `/api/platform/organizations/${tenant.organizationId}/support`,
      {},
      HTTP_STATUS.FORBIDDEN,
    );
  });
});

describe('Open sign-up abuse controls', () => {
  it('refuses disposable email domains and subdomains before sending mail', async () => {
    const identity = identityWorker();
    for (const email of ['a@mailinator.com', 'b@sub.yopmail.com', 'C@TEMP-MAIL.ORG']) {
      const response = await identity.call('/api/auth/signup', {
        method: 'POST',
        json: {
          email,
          password: PASSWORD,
          organizationName: 'Burner Co',
          displayName: 'Test',
          plan: 'trial',
        },
        headers: { 'CF-Connecting-IP': '198.51.100.10' },
      });
      expect(response.status).toBe(HTTP_STATUS.BAD_REQUEST);
    }
    expect(identity.mails).toHaveLength(0);
  });

  it('rate-limits sign-ups per email domain across distinct source IPs without blocking other domains', async () => {
    const identity = identityWorker();
    const now = nowSeconds();
    const domain = 's4-flood-domain.example';
    for (let i = 0; i < SIGNUPS_PER_DOMAIN; i += 1) {
      await recordSignupAttempt(
        env.DB,
        `203.0.113.${String(i + 1)}`,
        `user${String(i)}@${domain}`,
        now,
      );
    }
    const blocked = await identity.call('/api/auth/signup', {
      method: 'POST',
      json: {
        email: `another@${domain}`,
        password: PASSWORD,
        organizationName: 'Flood Co',
        displayName: '',
        plan: 'trial',
      },
      headers: { 'CF-Connecting-IP': '203.0.113.200' },
    });
    expect(blocked.status).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);

    // An unrelated domain from a fresh IP is unaffected.
    const allowed = await identity.call('/api/auth/signup', {
      method: 'POST',
      json: {
        email: 'founder@clean-domain.example',
        password: PASSWORD,
        organizationName: 'Clean Co',
        displayName: '',
        plan: 'trial',
      },
      headers: { 'CF-Connecting-IP': '203.0.113.201' },
    });
    expect(allowed.status).toBe(HTTP_STATUS.NO_CONTENT);

    // Shared webmail provider (gmail.com) allows above SIGNUPS_PER_DOMAIN up to SIGNUPS_PER_COMMON_DOMAIN.
    for (let i = 0; i < SIGNUPS_PER_DOMAIN; i += 1) {
      await recordSignupAttempt(
        env.DB,
        `198.51.100.${String(i + 20)}`,
        `legit${String(i)}@gmail.com`,
        now,
      );
    }
    const gmailOk = await identity.call('/api/auth/signup', {
      method: 'POST',
      json: {
        email: 'legit-extra@gmail.com',
        password: PASSWORD,
        organizationName: 'Gmail MSP',
        displayName: '',
        plan: 'trial',
      },
      headers: { 'CF-Connecting-IP': '198.51.100.250' },
    });
    expect(gmailOk.status).toBe(HTTP_STATUS.NO_CONTENT);
  });

  it('requires a verified email before a tenant organization can invite or share when SELF_SIGNUP is on', async () => {
    const identity = identityWorker();
    const tenant = await createTenant('s4-unverified', PASSWORD, { tier: 'pro' });
    await env.DB.batch(
      setEmailStatements(env.DB, tenant.ownerId, 'pending@s4-unverified.example', false),
    );
    const site = await createSite(tenant.api, { client: 'Unverified Co', property: 'HQ' });
    await tenant.api(`/api/items/${site.item}/credentials`, {
      method: 'PUT',
      json: {
        username: 'admin',
        password: 'pw',
        sshUsername: '',
        sshPort: '',
        sshPassword: '',
        sshKey: '',
        notes: '',
      },
    });
    const vault = await tenant.api<{ entry: { id: string } }>(
      `/api/clients/${site.client}/vault`,
      {
        method: 'POST',
        json: {
          label: 'ISP',
          category: 'isp',
          username: 'u',
          password: 'p',
          totpSeed: '',
          notes: '',
        },
      },
      HTTP_STATUS.CREATED,
    );

    const inviteBlocked = await identity.call('/api/invitations', {
      method: 'POST',
      cookies: sessionCookies(tenant.cookie),
      json: { email: 'teammate@s4-unverified.example', role: 'user', clientScope: null },
    });
    expect(inviteBlocked.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await inviteBlocked.json()).toMatchObject({
      error: API_ERROR.EMAIL_VERIFICATION_REQUIRED,
    });

    const shareBlocked = await identity.call(`/api/properties/${site.property}/shares`, {
      method: 'POST',
      cookies: sessionCookies(tenant.cookie),
      json: { label: 'Client view', expiresInDays: 7 },
    });
    expect(shareBlocked.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await shareBlocked.json()).toMatchObject({
      error: API_ERROR.EMAIL_VERIFICATION_REQUIRED,
    });

    const itemSecretBlocked = await identity.call(`/api/items/${site.item}/secret-links`, {
      method: 'POST',
      cookies: sessionCookies(tenant.cookie),
      json: { label: 'Once', expiresInDays: 1 },
    });
    expect(itemSecretBlocked.status).toBe(HTTP_STATUS.FORBIDDEN);

    const vaultSecretBlocked = await identity.call(`/api/vault/${vault.entry.id}/secret-links`, {
      method: 'POST',
      cookies: sessionCookies(tenant.cookie),
      json: { label: 'Once', expiresInDays: 1 },
    });
    expect(vaultSecretBlocked.status).toBe(HTTP_STATUS.FORBIDDEN);

    // Once verified, all outbound actions succeed.
    await markEmailVerified(env.DB, tenant.ownerId, 'pending@s4-unverified.example');
    const inviteOk = await identity.call('/api/invitations', {
      method: 'POST',
      cookies: sessionCookies(tenant.cookie),
      json: { email: 'teammate@s4-unverified.example', role: 'user', clientScope: null },
    });
    expect(inviteOk.status).toBe(HTTP_STATUS.CREATED);
    const shareOk = await identity.call(`/api/properties/${site.property}/shares`, {
      method: 'POST',
      cookies: sessionCookies(tenant.cookie),
      json: { label: 'Client view', expiresInDays: 7 },
    });
    expect(shareOk.status).toBe(HTTP_STATUS.CREATED);

    // Default organization (installation operator) is unaffected.
    const defaultSite = await createSite(apiClient(operatorCookie), {
      client: 'Default client',
      property: 'Default HQ',
    });
    const defaultShare = await identity.call(`/api/properties/${defaultSite.property}/shares`, {
      method: 'POST',
      cookies: sessionCookies(operatorCookie),
      json: { label: 'Operator share', expiresInDays: 7 },
    });
    expect(defaultShare.status).toBe(HTTP_STATUS.CREATED);
    expect(DEFAULT_ORGANIZATION_ID).toBeTruthy();
  });
});
