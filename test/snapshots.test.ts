// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS, SNAPSHOT_DEFAULT_ATTESTATION } from '../shared/constants.ts';
import {
  type PropertySnapshot,
  SNAPSHOT_SIGNOFF_FIELDS,
  type SnapshotVerification,
} from '../shared/schemas/snapshot.ts';
import { readZipStored, zipEntryText } from '../shared/zip.ts';
import { sha256BytesHex } from '../worker/crypto/hex.ts';
import { getSnapshot } from '../worker/db/snapshots.ts';
import { REPORT_CSP } from '../worker/report/page.ts';
import { addAccount, apiClient, call, login, signInAs } from './helpers.ts';
import { pngHeader } from './images.ts';
import { createSite, type Site } from './site.ts';
import { createTenant, setOrganizationColumns } from './tenancy.ts';
import type { AuditList } from '../shared/schemas/audit.ts';

const SIG_WIDTH = 240;
const SIG_HEIGHT = 80;
const SECRET_ITEM_PASS = 'TOP-SECRET-DEVICE-SSH-99142';
const SECRET_VAULT_PASS = 'TOP-SECRET-VAULT-TOKEN-77319';
const FIXTURE_ALARM_CODE = 'alarm fixture 88412';
const REOPEN_REASON = 'REOPENED-THE-CLIENT-WAS-UNHAPPY-9912';
const SECRET_INTERNAL_NOTE = 'INTERNAL-STAFF-NOTE-DO-NOT-EXPORT-55210';

interface SnapshotReply {
  readonly snapshot: PropertySnapshot;
}

interface SnapshotListReply {
  readonly snapshots: PropertySnapshot[];
}

function buildSignoffForm(fields: {
  signerName: string;
  signerRole?: string;
  signerEmail?: string;
  method: 'typed' | 'drawn';
  attestation?: string;
  image?: Uint8Array;
}): FormData {
  const form = new FormData();
  form.set(SNAPSHOT_SIGNOFF_FIELDS.signerName, fields.signerName);
  form.set(SNAPSHOT_SIGNOFF_FIELDS.signerRole, fields.signerRole ?? '');
  form.set(SNAPSHOT_SIGNOFF_FIELDS.signerEmail, fields.signerEmail ?? '');
  form.set(SNAPSHOT_SIGNOFF_FIELDS.method, fields.method);
  form.set(SNAPSHOT_SIGNOFF_FIELDS.attestation, fields.attestation ?? SNAPSHOT_DEFAULT_ATTESTATION);
  if (fields.image !== undefined) {
    form.set(
      SNAPSHOT_SIGNOFF_FIELDS.file,
      new Blob([new Uint8Array(fields.image)], { type: 'image/png' }),
      'signature.png',
    );
  }
  return form;
}

describe('point-in-time audit snapshots and client sign-off (migration 0137)', () => {
  let ownerCookie: string;
  let userCookie: string;
  let portalCookie: string;
  let site: Site;

  beforeAll(async () => {
    ownerCookie = await login();
    const api = apiClient(ownerCookie);
    site = await createSite(api, {
      client: 'Audit Client Co',
      property: 'HQ Data Center',
      room: 'MDF',
      rack: 'Rack 1',
      item: 'Core Firewall',
    });

    // Seed secrets and internal notes that MUST NEVER appear inside a sealed snapshot ZIP.
    await api(`/api/items/${site.item}/credentials`, {
      method: 'PUT',
      json: {
        username: 'admin',
        password: SECRET_ITEM_PASS,
        sshUsername: 'root',
        sshPort: '22',
        sshPassword: SECRET_ITEM_PASS,
        sshKey: '',
        notes: '',
      },
    });
    await api(
      `/api/clients/${site.client}/vault`,
      {
        method: 'POST',
        json: {
          label: 'Firewall Cloud Key',
          category: 'other',
          username: 'svc-admin',
          password: SECRET_VAULT_PASS,
          totpSeed: '',
          notes: '',
        },
      },
      HTTP_STATUS.CREATED,
    );
    await api(`/api/properties/${site.property}/access`, {
      method: 'PUT',
      json: {
        alarmCode: FIXTURE_ALARM_CODE,
        gateCode: '',
        lockboxCode: '',
        notes: '',
      },
    });
    await api(
      `/api/properties/${site.property}/notes`,
      {
        method: 'POST',
        json: {
          body: SECRET_INTERNAL_NOTE,
          level: 'info',
          pinned: false,
        },
      },
      HTTP_STATUS.CREATED,
    );

    // Seed a checklist with a standing drawn sign-off so Sign-offs.csv and signatures/ are packed.
    const { checklist } = await api<{ checklist: { id: string } }>(
      `/api/properties/${site.property}/checklists`,
      {
        method: 'POST',
        json: { name: 'Handover Checklist', template: 'custom' },
      },
      HTTP_STATUS.CREATED,
    );
    const clSign = new FormData();
    clSign.set('signerName', 'Jordan Lee');
    clSign.set('signerRole', 'Facilities');
    clSign.set('method', 'drawn');
    clSign.set(
      'file',
      new Blob([pngHeader(SIG_WIDTH, SIG_HEIGHT)], { type: 'image/png' }),
      'cl-sig.png',
    );
    await api(
      `/api/checklists/${checklist.id}/signoff`,
      { method: 'POST', body: clSign },
      HTTP_STATUS.CREATED,
    );

    // A work order the customer signed, re-opened with a reason: the team's own.
    const { workOrder } = await api<{ workOrder: { id: string } }>(
      `/api/properties/${site.property}/work-orders`,
      { method: 'POST', json: { title: 'Swap the failing uplink' } },
      HTTP_STATUS.CREATED,
    );
    const woSign = new FormData();
    woSign.set('signerName', 'Casey Workorder');
    woSign.set('signerRole', 'Facilities');
    woSign.set('method', 'typed');
    const { signoff } = await api<{ signoff: { id: string } }>(
      `/api/work-orders/${workOrder.id}/signoff`,
      { method: 'POST', body: woSign },
      HTTP_STATUS.CREATED,
    );
    await api(`/api/signoffs/${signoff.id}/reopen`, {
      method: 'POST',
      json: { reason: REOPEN_REASON },
    });

    // Plain staff user and scoped client portal account.
    await addAccount(api, 'snap-tech', 'maple-canyon-harbor-88', 'user');
    userCookie = await signInAs('snap-tech', 'maple-canyon-harbor-88');

    await api(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 'snap-client',
          password: 'cedar-summit-beacon-77',
          role: 'client',
          clientScope: site.client,
          email: 'client@audit.example',
          mustChangePassword: false,
        },
      },
      HTTP_STATUS.CREATED,
    );
    portalCookie = await signInAs('snap-client', 'cedar-summit-beacon-77');
  });

  it('seals a client-safe ZIP with verified per-file SHA-256 digests and detects live R2 tampering', async () => {
    // Plain staff user cannot freeze a snapshot.
    const userCreate = await call(`/api/properties/${site.property}/snapshots`, {
      method: 'POST',
      cookie: userCookie,
      json: { label: 'Blocked', purpose: 'audit', notes: '' },
    });
    expect(userCreate.status).toBe(HTTP_STATUS.FORBIDDEN);

    const createdRes = await call(`/api/properties/${site.property}/snapshots`, {
      method: 'POST',
      cookie: ownerCookie,
      json: {
        label: 'Q4 2026 SOC 2 Baseline',
        purpose: 'audit',
        notes: 'Annual auditor evidence package',
      },
    });
    expect(createdRes.status).toBe(HTTP_STATUS.CREATED);
    const { snapshot } = await createdRes.json<SnapshotReply>();
    expect(snapshot.label).toBe('Q4 2026 SOC 2 Baseline');
    expect(snapshot.purpose).toBe('audit');
    expect(snapshot.signoff).toBeNull();
    expect(snapshot.archiveSha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(snapshot.manifest.counts.items).toBeGreaterThanOrEqual(1);
    expect(snapshot.manifest.counts.checklists).toBe(1);
    expect(snapshot.manifest.counts.signoffs).toBe(1);
    // Honest PDF recording: no Browser Rendering binding in test worker -> pdfIncluded false with note.
    expect(snapshot.manifest.pdfIncluded).toBe(false);
    expect(snapshot.manifest.pdfNote.length).toBeGreaterThan(0);
    // Internal R2 keys must NEVER leak in JSON responses.
    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain('r2Key');
    expect(serialized).not.toContain('r2_key');
    expect(serialized).not.toContain('signatureKey');

    // Download the immutable ZIP archive and confirm digest headers + exact byte SHA-256.
    const dlRes = await call(`/api/snapshots/${snapshot.id}/download.zip`, { cookie: ownerCookie });
    expect(dlRes.status).toBe(HTTP_STATUS.OK);
    expect(dlRes.headers.get('Content-Type')).toBe('application/zip');
    expect(dlRes.headers.get('X-Content-SHA256')).toBe(snapshot.archiveSha256);
    expect(dlRes.headers.get('ETag')).toBe(`"${snapshot.archiveSha256}"`);
    const zipBytes = new Uint8Array(await dlRes.arrayBuffer());
    expect(zipBytes.byteLength).toBe(snapshot.sizeBytes);
    expect(await sha256BytesHex(zipBytes)).toBe(snapshot.archiveSha256);

    // Unpack entries and verify every file listed in manifest.json matches its exact SHA-256.
    const entries = readZipStored(zipBytes);
    const names = entries.map((entry) => entry.name);
    expect(names).toContain('As-built-report.html');
    expect(names).toContain('As-built-report.docx');
    expect(names).toContain('Equipment-matrix.csv');
    expect(names).toContain('Cable-schedule.csv');
    expect(names).toContain('Checklist-status.csv');
    expect(names).toContain('Sign-offs.csv');
    expect(names).toContain('Contents.csv');
    expect(names).toContain('manifest.json');
    expect(names.some((name) => name.startsWith('signatures/') && name.endsWith('.png'))).toBe(
      true,
    );

    const byName = new Map(entries.map((entry) => [entry.name, entry.data]));
    for (const fileMeta of snapshot.manifest.files) {
      const data = byName.get(fileMeta.path);
      expect(data).toBeDefined();
      expect(data?.byteLength).toBe(fileMeta.sizeBytes);
      expect(await sha256BytesHex(data!)).toBe(fileMeta.sha256);
    }

    // No credentials, vault secrets, access codes, or internal staff notes may appear anywhere.
    const decoder = new TextDecoder();
    for (const entry of entries) {
      if (entry.name.endsWith('.png')) {
        continue;
      }
      const text = decoder.decode(entry.data);
      expect(text).not.toContain(SECRET_ITEM_PASS);
      expect(text).not.toContain(SECRET_VAULT_PASS);
      expect(text).not.toContain(FIXTURE_ALARM_CODE);
      expect(text).not.toContain(SECRET_INTERNAL_NOTE);
      // Work orders are the team's: not who signed one, nor why it was re-opened.
      expect(text).not.toContain('Casey Workorder');
      expect(text).not.toContain(REOPEN_REASON);
    }
    expect(zipEntryText(entries, 'Equipment-matrix.csv')).toContain('Core Firewall');
    expect(zipEntryText(entries, 'Checklist-status.csv')).toContain('Handover Checklist');
    expect(zipEntryText(entries, 'Sign-offs.csv')).toContain('Jordan Lee');

    // Audit log recorded snapshot_created and export_downloaded.
    const auditRes = await call('/api/audit?action=export_downloaded', { cookie: ownerCookie });
    const auditBody = await auditRes.json<AuditList>();
    expect(auditBody.events.some((event) => event.detail.includes(snapshot.archiveSha256))).toBe(
      true,
    );

    // Live verify passes against unmodified R2 object.
    const verifyOkRes = await call(`/api/snapshots/${snapshot.id}/verify`, { cookie: ownerCookie });
    expect(verifyOkRes.status).toBe(HTTP_STATUS.OK);
    const verifyOk = await verifyOkRes.json<SnapshotVerification>();
    expect(verifyOk.verified).toBe(true);
    expect(verifyOk.objectPresent).toBe(true);
    expect(verifyOk.actualSha256).toBe(snapshot.archiveSha256);

    // Flip 1 byte in R2 and confirm /verify immediately catches tampering.
    const stored = await getSnapshot(env.DB, snapshot.id);
    expect(stored).not.toBeNull();
    const tampered = new Uint8Array(zipBytes);
    tampered[0] = (tampered[0] ?? 0) ^ 0xff;
    await env.PHOTOS.put(stored!.r2Key, tampered);
    const verifyBadRes = await call(`/api/snapshots/${snapshot.id}/verify`, {
      cookie: ownerCookie,
    });
    const verifyBad = await verifyBadRes.json<SnapshotVerification>();
    expect(verifyBad.verified).toBe(false);
    expect(verifyBad.objectPresent).toBe(true);
    expect(verifyBad.actualSha256).not.toBe(snapshot.archiveSha256);

    // Delete R2 object and verify honest missing report; download returns 404.
    await env.PHOTOS.delete(stored!.r2Key);
    const verifyMissingRes = await call(`/api/snapshots/${snapshot.id}/verify`, {
      cookie: ownerCookie,
    });
    const verifyMissing = await verifyMissingRes.json<SnapshotVerification>();
    expect(verifyMissing.verified).toBe(false);
    expect(verifyMissing.objectPresent).toBe(false);
    expect(verifyMissing.actualSha256).toBeNull();
    const dlMissing = await call(`/api/snapshots/${snapshot.id}/download.zip`, {
      cookie: ownerCookie,
    });
    expect(dlMissing.status).toBe(HTTP_STATUS.NOT_FOUND);

    // Restore original object for clean state and confirm re-verification passes.
    await env.PHOTOS.put(stored!.r2Key, zipBytes);
    const restoredRes = await call(`/api/snapshots/${snapshot.id}/verify`, { cookie: ownerCookie });
    const verifyRestored = await restoredRes.json<SnapshotVerification>();
    expect(verifyRestored.verified).toBe(true);
  });

  it('supports client portal sign-off (typed and drawn), blocks double-sign and signed deletion, and deletes unsigned snapshots', async () => {
    const create = async (label: string) => {
      const res = await call(`/api/properties/${site.property}/snapshots`, {
        method: 'POST',
        cookie: ownerCookie,
        json: { label, purpose: 'handover', notes: '' },
      });
      expect(res.status).toBe(HTTP_STATUS.CREATED);
      const reply = await res.json<SnapshotReply>();
      return reply.snapshot;
    };

    const drawnSnap = await create('Handover Drawn Signoff');
    const typedSnap = await create('Handover Typed Signoff');
    const disposableSnap = await create('Draft Unsigned Snapshot');

    // Portal lists, reads metadata, downloads, and opens unsigned attestation certificate.
    const portalListRes = await call(`/api/properties/${site.property}/snapshots`, {
      cookie: portalCookie,
    });
    expect(portalListRes.status).toBe(HTTP_STATUS.OK);
    const portalList = await portalListRes.json<SnapshotListReply>();
    expect(portalList.snapshots.some((entry) => entry.id === drawnSnap.id)).toBe(true);

    // Portal CANNOT freeze or delete snapshots.
    const portalCreate = await call(`/api/properties/${site.property}/snapshots`, {
      method: 'POST',
      cookie: portalCookie,
      json: { label: 'No', purpose: 'audit', notes: '' },
    });
    expect(portalCreate.status).toBe(HTTP_STATUS.FORBIDDEN);
    const portalDelete = await call(`/api/snapshots/${disposableSnap.id}`, {
      method: 'DELETE',
      cookie: portalCookie,
    });
    expect(portalDelete.status).toBe(HTTP_STATUS.FORBIDDEN);

    // Invalid sign-off inputs: typed with file, drawn without file.
    const badTyped = await call(`/api/snapshots/${typedSnap.id}/signoff`, {
      method: 'POST',
      cookie: portalCookie,
      body: buildSignoffForm({
        signerName: 'Dana',
        method: 'typed',
        image: pngHeader(SIG_WIDTH, SIG_HEIGHT),
      }),
    });
    expect(badTyped.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const badDrawn = await call(`/api/snapshots/${drawnSnap.id}/signoff`, {
      method: 'POST',
      cookie: portalCookie,
      body: buildSignoffForm({ signerName: 'Dana', method: 'drawn' }),
    });
    expect(badDrawn.status).toBe(HTTP_STATUS.BAD_REQUEST);

    // Portal signs `drawnSnap` with drawn PNG signature.
    const drawnRes = await call(`/api/snapshots/${drawnSnap.id}/signoff`, {
      method: 'POST',
      cookie: portalCookie,
      body: buildSignoffForm({
        signerName: 'Dana Reyes',
        signerRole: 'IT Director',
        signerEmail: 'dana@audit.example',
        method: 'drawn',
        attestation: 'Accepted for annual cyber insurance filing.',
        image: pngHeader(SIG_WIDTH, SIG_HEIGHT),
      }),
    });
    expect(drawnRes.status).toBe(HTTP_STATUS.OK);
    const { snapshot: signedDrawn } = await drawnRes.json<SnapshotReply>();
    expect(signedDrawn.signoff).not.toBeNull();
    expect(signedDrawn.signoff?.signedVia).toBe('portal');
    expect(signedDrawn.signoff?.method).toBe('drawn');
    expect(signedDrawn.signoff?.hasImage).toBe(true);
    expect(signedDrawn.signoff?.signedSha256).toBe(drawnSnap.archiveSha256);

    // Drawn signature image serves cleanly to portal; typed/unsigned returns 404.
    const sigRes = await call(`/api/snapshots/${drawnSnap.id}/signature`, { cookie: portalCookie });
    expect(sigRes.status).toBe(HTTP_STATUS.OK);
    expect(sigRes.headers.get('Content-Type')).toBe('image/png');
    const missingSig = await call(`/api/snapshots/${typedSnap.id}/signature`, {
      cookie: ownerCookie,
    });
    expect(missingSig.status).toBe(HTTP_STATUS.NOT_FOUND);

    // Printable attestation HTML carries REPORT_CSP, SHA-256, signer name, and embedded data: signature.
    const attRes = await call(`/api/snapshots/${drawnSnap.id}/attestation`, {
      cookie: portalCookie,
    });
    expect(attRes.status).toBe(HTTP_STATUS.OK);
    expect(attRes.headers.get('Content-Security-Policy')).toBe(REPORT_CSP);
    const attHtml = await attRes.text();
    expect(attHtml).toContain(drawnSnap.archiveSha256);
    expect(attHtml).toContain('Dana Reyes');
    expect(attHtml).toContain('Signed directly in Client Portal');
    expect(attHtml).toContain('data:image/png;base64,');
    expect(attHtml).not.toContain('<script');

    // Staff records typed sign-off on `typedSnap`.
    const typedRes = await call(`/api/snapshots/${typedSnap.id}/signoff`, {
      method: 'POST',
      cookie: userCookie,
      body: buildSignoffForm({
        signerName: 'Sam Patel',
        signerRole: 'COO',
        method: 'typed',
      }),
    });
    expect(typedRes.status).toBe(HTTP_STATUS.OK);
    const { snapshot: signedTyped } = await typedRes.json<SnapshotReply>();
    expect(signedTyped.signoff?.signedVia).toBe('staff');
    expect(signedTyped.signoff?.hasImage).toBe(false);
    expect(signedTyped.signoff?.signedSha256).toBe(typedSnap.archiveSha256);

    // Double sign-off is refused with 409 Conflict.
    const doubleSign = await call(`/api/snapshots/${drawnSnap.id}/signoff`, {
      method: 'POST',
      cookie: ownerCookie,
      body: buildSignoffForm({ signerName: 'Other', method: 'typed' }),
    });
    expect(doubleSign.status).toBe(HTTP_STATUS.CONFLICT);

    // Signed snapshot is locked and CANNOT be deleted even by owner.
    const deleteSigned = await call(`/api/snapshots/${drawnSnap.id}`, {
      method: 'DELETE',
      cookie: ownerCookie,
    });
    expect(deleteSigned.status).toBe(HTTP_STATUS.CONFLICT);

    // Plain user cannot delete unsigned snapshot.
    const userDel = await call(`/api/snapshots/${disposableSnap.id}`, {
      method: 'DELETE',
      cookie: userCookie,
    });
    expect(userDel.status).toBe(HTTP_STATUS.FORBIDDEN);

    // Owner deletes unsigned snapshot -> row & R2 archive both removed.
    const beforeDel = await getSnapshot(env.DB, disposableSnap.id);
    expect(beforeDel).not.toBeNull();
    const delOk = await call(`/api/snapshots/${disposableSnap.id}`, {
      method: 'DELETE',
      cookie: ownerCookie,
    });
    expect(delOk.status).toBe(HTTP_STATUS.NO_CONTENT);
    expect(await getSnapshot(env.DB, disposableSnap.id)).toBeNull();
    expect(await env.PHOTOS.get(beforeDel!.r2Key)).toBeNull();
  });

  it('enforces Business tier gating on freeze while keeping reads, downloads, and sign-off open on downgrade', async () => {
    const tenant = await createTenant('snap-pro-gate', 'oak-river-lantern-55');
    await setOrganizationColumns(tenant.organizationId, {
      plan_tier: 'pro',
      subscription_status: 'active',
    });
    const tSite = await createSite(tenant.api, { client: 'Tier Client' });

    const refused = await call(`/api/properties/${tSite.property}/snapshots`, {
      method: 'POST',
      cookie: tenant.cookie,
      json: { label: 'Blocked on Pro', purpose: 'insurance', notes: '' },
    });
    expect(refused.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    expect(await refused.text()).toMatch(/tier_required|Business/u);

    // Upgrade to Business -> freeze succeeds and counts toward storageUsedBytes.
    await setOrganizationColumns(tenant.organizationId, {
      plan_tier: 'business',
      subscription_status: 'active',
    });
    const createdRes = await call(`/api/properties/${tSite.property}/snapshots`, {
      method: 'POST',
      cookie: tenant.cookie,
      json: { label: 'Insurer Renewal 2026', purpose: 'insurance', notes: '' },
    });
    expect(createdRes.status).toBe(HTTP_STATUS.CREATED);
    const { snapshot } = await createdRes.json<SnapshotReply>();

    const orgRes = await call('/api/organization', { cookie: tenant.cookie });
    const orgBody = await orgRes.json<{ organization: { limits: { storageUsedBytes: number } } }>();
    expect(orgBody.organization.limits.storageUsedBytes).toBeGreaterThanOrEqual(snapshot.sizeBytes);

    // Downgrade to Pro -> new freeze refused, existing list/get/download/attestation/verify/signoff stay open.
    await setOrganizationColumns(tenant.organizationId, {
      plan_tier: 'pro',
      subscription_status: 'active',
    });
    const refusedAgain = await call(`/api/properties/${tSite.property}/snapshots`, {
      method: 'POST',
      cookie: tenant.cookie,
      json: { label: 'Blocked Again', purpose: 'audit', notes: '' },
    });
    expect(refusedAgain.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);

    const listAfter = await call(`/api/properties/${tSite.property}/snapshots`, {
      cookie: tenant.cookie,
    });
    expect(listAfter.status).toBe(HTTP_STATUS.OK);
    const getAfter = await call(`/api/snapshots/${snapshot.id}`, { cookie: tenant.cookie });
    expect(getAfter.status).toBe(HTTP_STATUS.OK);
    const dlAfter = await call(`/api/snapshots/${snapshot.id}/download.zip`, {
      cookie: tenant.cookie,
    });
    expect(dlAfter.status).toBe(HTTP_STATUS.OK);
    const attAfter = await call(`/api/snapshots/${snapshot.id}/attestation`, {
      cookie: tenant.cookie,
    });
    expect(attAfter.status).toBe(HTTP_STATUS.OK);
    const verifyAfter = await call(`/api/snapshots/${snapshot.id}/verify`, {
      cookie: tenant.cookie,
    });
    expect(verifyAfter.status).toBe(HTTP_STATUS.OK);
    const signAfter = await call(`/api/snapshots/${snapshot.id}/signoff`, {
      method: 'POST',
      cookie: tenant.cookie,
      body: buildSignoffForm({ signerName: 'Casey Downgrade', method: 'typed' }),
    });
    expect(signAfter.status).toBe(HTTP_STATUS.OK);
  });
});
