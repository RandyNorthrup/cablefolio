// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { readZipStored, zipEntryText } from '../shared/zip.ts';
import { type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { wavHeader } from './images.ts';
import { addItem, attachmentForm, createSite, type Site } from './site.ts';
import { createTenant } from './tenancy.ts';
import type { AuditList } from '../shared/schemas/audit.ts';
import type { Checklist, ChecklistDetail } from '../shared/schemas/checklist.ts';
import type { WorkOrder } from '../shared/schemas/work-order.ts';

// One-click client-ready handover pack, verified against real D1 and R2:
// bundles client-safe as-built HTML & Word reports, equipment matrix, cable
// schedule with test results, detailed tester readings (with V20 calibration
// date), patch schedule, warranties & end-of-support (without wholesale cost),
// customer sign-offs, and non-invoice attachments (staff only). Never leaks
// credentials, internal notes, access codes, or invoices.

const CONFIG_TEXT = 'hostname sw-core-01\nvlan 10\n name Staff\n';
const CONFIG_BYTES = new TextEncoder().encode(CONFIG_TEXT);
const INVOICE_BYTES = new TextEncoder().encode('%PDF-1.4\n%%wholesale-cost-secret-9981\n%%EOF\n');
const MEMO_BYTES = wavHeader();
const SECRET_PASSWORD = 'Handover-Device-Secret-7741!';
const SPARE_NAME = 'Shelf spare switch';
const SECRET_NOTE = 'INTERNAL-STAFF-NOTE-DO-NOT-HAND-OVER';
const TESTER_NOTE = 'TESTER-NOTE-REPULL-BEFORE-THEY-ASK';
const REOPEN_REASON = 'REOPENED-SIGNED-BY-THE-WRONG-PERSON';
const PORTAL_PASSWORD = 'portal-handover-phrase-9';
const OTHER_PASSWORD = 'other-handover-phrase-9';

let cookie = '';
let portalCookie = '';
let otherCookie = '';
let api: ApiClient;
let site: Site;

async function signRecord(path: string, signerName: string, signerRole: string): Promise<void> {
  const form = new FormData();
  form.append('signerName', signerName);
  form.append('signerRole', signerRole);
  form.append('method', 'typed');
  await api(path, { method: 'POST', body: form }, HTTP_STATUS.CREATED);
}

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  site = await createSite(api);

  // Add warranty, supplier, and wholesale cost on the switch.
  await api(`/api/items/${site.item}`, {
    method: 'PATCH',
    json: {
      warrantyEnds: '2029-08-15',
      supplier: 'Wholesale Distro Co',
      orderRef: 'ORD-SECRET-44',
      costCents: 149_999,
      poNumber: 'PO-SECRET-45',
    },
  });

  // Add a sealed device credential and an internal note that must NEVER leave in handover.zip.
  await api(`/api/items/${site.item}/credentials`, {
    method: 'PUT',
    json: {
      username: 'netadmin',
      password: SECRET_PASSWORD,
      sshUsername: '',
      sshPort: '',
      sshPassword: '',
      sshKey: '',
      notes: '',
    },
  });
  await api(
    `/api/properties/${site.property}/notes`,
    { method: 'POST', json: { body: SECRET_NOTE } },
    HTTP_STATUS.CREATED,
  );

  // A spare in no room yet: the team's own inventory, which a client's copy leaves out.
  await addItem(api, `/api/properties/${site.property}`, 'switch', SPARE_NAME);

  // Add a cable run with a calibrated tester reading.
  const { drop } = await api<{ drop: { id: string; cableId: string } }>(
    `/api/rooms/${site.room}/drops`,
    {
      method: 'POST',
      json: {
        label: 'Lobby jack',
        cableId: 'CBL-0501',
        cableType: 'cat6a',
        terminationType: 'rj45_keystone',
        lengthValue: 82,
        lengthUnit: 'ft',
        fromLocationText: 'MDF-A',
        fromNode: null,
      },
    },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/drops/${drop.id}/readings`,
    {
      method: 'POST',
      json: {
        result: 'pass',
        testedOn: '2026-12-01',
        lengthValue: 81,
        lengthUnit: 'ft',
        nextDb: 7.2,
        tester: 'Fluke DSX-8000',
        calibratedOn: '2026-06-15',
        notes: TESTER_NOTE,
      },
    },
    HTTP_STATUS.CREATED,
  );

  // Attach one switch config (included for staff) and one vendor invoice (always excluded).
  await api(
    `/api/items/${site.item}/attachments`,
    {
      method: 'POST',
      body: attachmentForm(
        CONFIG_BYTES,
        'sw-core.cfg',
        'config',
        'Core switch config',
        'text/plain',
      ),
    },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/items/${site.item}/attachments`,
    {
      method: 'POST',
      body: attachmentForm(
        INVOICE_BYTES,
        'distro-invoice.pdf',
        'invoice',
        'Distributor invoice',
        'application/pdf',
      ),
    },
    HTTP_STATUS.CREATED,
  );

  // What a technician said on site: a note, and never the client's (always excluded).
  await api(
    `/api/items/${site.item}/attachments`,
    {
      method: 'POST',
      body: attachmentForm(MEMO_BYTES, 'walkthrough.wav', 'audio', 'Site memo', undefined, '12'),
    },
    HTTP_STATUS.CREATED,
  );

  // Create and sign one checklist and one work order.
  const { checklist } = await api<{ checklist: Checklist }>(
    `/api/properties/${site.property}/checklists`,
    { method: 'POST', json: { name: 'Handover commissioning', template: 'handover' } },
    HTTP_STATUS.CREATED,
  );
  // Signed by the wrong person, re-opened with the reason, and signed again.
  const signChecklist = `/api/checklists/${checklist.id}/signoff`;
  await signRecord(signChecklist, 'Robin Visitor', 'Contractor');
  const signed = await api<ChecklistDetail>(`/api/checklists/${checklist.id}`);
  await api(`/api/signoffs/${signed.signoffs[0]?.id ?? ''}/reopen`, {
    method: 'POST',
    json: { reason: REOPEN_REASON },
  });
  await signRecord(signChecklist, 'Dana Client', 'Office Manager');

  const { workOrder } = await api<{ workOrder: WorkOrder }>(
    `/api/properties/${site.property}/work-orders`,
    { method: 'POST', json: { title: 'Phase 1 cabling cutover' } },
    HTTP_STATUS.CREATED,
  );
  await signRecord(`/api/work-orders/${workOrder.id}/signoff`, 'Dana Client', 'Office Manager');

  await api(
    '/api/users',
    {
      method: 'POST',
      json: {
        username: 'handover-portal',
        email: '',
        password: PORTAL_PASSWORD,
        mustChangePassword: false,
        role: 'client',
        clientScope: site.client,
      },
    },
    HTTP_STATUS.CREATED,
  );
  portalCookie = await signInAs('handover-portal', PORTAL_PASSWORD);

  const otherSite = await createSite(api);
  await api(
    '/api/users',
    {
      method: 'POST',
      json: {
        username: 'handover-other',
        email: '',
        password: OTHER_PASSWORD,
        mustChangePassword: false,
        role: 'user',
        clientScope: otherSite.client,
      },
    },
    HTTP_STATUS.CREATED,
  );
  otherCookie = await signInAs('handover-other', OTHER_PASSWORD);
});

describe('GET /api/properties/:id/handover.zip', () => {
  it('streams a client-safe handover ZIP for staff with reports, schedules, readings, warranties, sign-offs, and non-invoice files', async () => {
    const response = await call(`/api/properties/${site.property}/handover.zip`, { cookie });
    expect(response.status).toBe(HTTP_STATUS.OK);
    expect(response.headers.get('content-type')).toBe('application/zip');
    expect(response.headers.get('content-disposition')).toMatch(
      /^attachment; filename=".+-handover-\d{4}-\d{2}-\d{2}\.zip"$/u,
    );

    const entries = readZipStored(new Uint8Array(await response.arrayBuffer()));
    const names = entries.map((entry) => entry.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'As-built-report.html',
        'As-built-report.docx',
        'Equipment-matrix.csv',
        'Cable-schedule-and-tests.csv',
        'Tester-readings.csv',
        'Patch-schedule.csv',
        'Warranties-and-lifecycles.csv',
        'Sign-offs.csv',
        'Contents.csv',
      ]),
    );
    const configEntry = entries.find((entry) => entry.name.endsWith('sw-core.cfg'));
    expect(configEntry).toBeDefined();
    expect(zipEntryText(entries, configEntry?.name ?? '')).toContain('hostname sw-core-01');

    // Vendor invoice must NEVER be included in the client handover ZIP.
    expect(names.some((name) => name.includes('distro-invoice.pdf'))).toBe(false);

    // The equipment matrix is what is installed, as the client's report has it.
    expect((zipEntryText(entries, 'Equipment-matrix.csv') ?? '').split('\r\n')).toHaveLength(3);

    // Readings CSV carries calibration date from V20.
    const readingsCsv = zipEntryText(entries, 'Tester-readings.csv') ?? '';
    expect(readingsCsv).toContain('CBL-0501');
    expect(readingsCsv).toContain('2026-06-15');

    // Warranties CSV includes warranty end & supplier for staff, never wholesale cost.
    const warrantiesCsv = zipEntryText(entries, 'Warranties-and-lifecycles.csv') ?? '';
    expect(warrantiesCsv).toContain('2029-08-15');
    expect(warrantiesCsv).toContain('Wholesale Distro Co');
    expect(warrantiesCsv).not.toContain('1499.99');
    expect(warrantiesCsv).not.toContain('149999');

    // Sign-offs CSV carries both checklist and work-order sign-offs for staff.
    const signoffsCsv = zipEntryText(entries, 'Sign-offs.csv') ?? '';
    expect(signoffsCsv).toContain('Handover commissioning');
    expect(signoffsCsv).toContain('Phase 1 cabling cutover');
    expect(signoffsCsv).toContain('Dana Client');
    expect(signoffsCsv).toContain('Robin Visitor');
    expect(signoffsCsv).toContain('Reopened');

    // Contents.csv honestly reports the omitted PDF (no Browser Rendering in local tests) and excluded invoice.
    const contentsCsv = zipEntryText(entries, 'Contents.csv') ?? '';
    expect(contentsCsv).toContain('Excluded (vendor invoice)');
    expect(contentsCsv).toContain('Excluded (voice or video memo)');
    expect(names.some((name) => name.includes('walkthrough'))).toBe(false);
    expect(contentsCsv).toContain('Omitted:');

    // Zero credentials, zero internal staff notes, zero invoice bytes anywhere in the archive.
    for (const entry of entries) {
      if (entry.name.endsWith('.docx')) {
        continue;
      }
      const text = zipEntryText(entries, entry.name) ?? '';
      expect(text).not.toContain(SECRET_PASSWORD);
      expect(text).not.toContain(SECRET_NOTE);
      expect(text).not.toContain(TESTER_NOTE);
      expect(text).not.toContain(REOPEN_REASON);
      expect(text).not.toContain(SPARE_NAME);
      expect(text).not.toContain('wholesale-cost-secret-9981');
    }

    const log = await api<AuditList>('/api/audit?action=export_downloaded');
    expect(log.events.some((event) => event.detail.includes('Handover pack for'))).toBe(true);
  });

  it('allows a client portal account to download its own handover pack without staff files, work-order sign-offs, or supplier fields', async () => {
    const response = await call(`/api/properties/${site.property}/handover.zip`, {
      cookie: portalCookie,
    });
    expect(response.status).toBe(HTTP_STATUS.OK);
    const entries = readZipStored(new Uint8Array(await response.arrayBuffer()));
    const names = entries.map((entry) => entry.name);

    expect(names).toContain('As-built-report.html');
    expect(names).toContain('Cable-schedule-and-tests.csv');
    expect(names.some((name) => name.startsWith('files/'))).toBe(false);

    const warrantiesCsv = zipEntryText(entries, 'Warranties-and-lifecycles.csv') ?? '';
    expect(warrantiesCsv).toContain('2029-08-15');
    // What the team paid, to whom, and on which papers is nowhere in the pack,
    // the reports inside it included.
    for (const entry of entries) {
      const text = entry.name.endsWith('.docx')
        ? (zipEntryText(readZipStored(entry.data), 'word/document.xml') ?? '')
        : (zipEntryText(entries, entry.name) ?? '');
      expect(text).not.toBe('');
      const told = [
        'Wholesale Distro Co',
        'ORD-SECRET-44',
        'PO-SECRET-45',
        '1,499.99',
        '149999',
        TESTER_NOTE,
        REOPEN_REASON,
      ];
      expect(told.filter((secret) => text.includes(secret))).toEqual([]);
    }

    const signoffsCsv = zipEntryText(entries, 'Sign-offs.csv') ?? '';
    expect(signoffsCsv).toContain('Handover commissioning');
    expect(signoffsCsv).not.toContain('Work order');
    expect(signoffsCsv).not.toContain('Phase 1 cabling cutover');
  });

  it('is built for an organization on a plan as for one with none', async () => {
    const tenant = await createTenant(`pack-${crypto.randomUUID().slice(0, 6)}`, OTHER_PASSWORD, {
      tier: 'business',
    });
    const own = await createSite(tenant.api);
    const response = await call(`/api/properties/${own.property}/handover.zip`, {
      cookie: tenant.cookie,
    });
    expect(response.status).toBe(HTTP_STATUS.OK);
  });

  it('refuses unknown sections, unknown properties, signed-out callers, and other-client accounts', async () => {
    const badSection = await call(`/api/properties/${site.property}/handover.zip?sections=nope`, {
      cookie,
    });
    expect(badSection.status).toBe(HTTP_STATUS.BAD_REQUEST);

    const missing = await call(`/api/properties/${crypto.randomUUID()}/handover.zip`, { cookie });
    expect(missing.status).toBe(HTTP_STATUS.NOT_FOUND);

    const anon = await call(`/api/properties/${site.property}/handover.zip`);
    expect(anon.status).toBe(HTTP_STATUS.UNAUTHORIZED);

    const foreign = await call(`/api/properties/${site.property}/handover.zip`, {
      cookie: otherCookie,
    });
    expect(foreign.status).toBe(HTTP_STATUS.NOT_FOUND);
  });
});
