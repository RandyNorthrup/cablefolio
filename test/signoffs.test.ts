// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS, SIGNATURE_MAX_BYTES } from '../shared/constants.ts';
import {
  addAccount,
  type ApiClient,
  apiClient,
  call,
  login,
  objectKeys,
  signInAs,
  ORGANIZATION_FOLDER,
} from './helpers.ts';
import { pngHeader } from './images.ts';
import { createSite, nodeHistory, type Site } from './site.ts';
import type {
  Checklist,
  ChecklistDetail,
  ChecklistItem,
  ChecklistSummary,
} from '../shared/schemas/checklist.ts';
import type { Signoff } from '../shared/schemas/signoff.ts';
import type { OfflineBundle } from '../shared/schemas/sync.ts';
import type { User } from '../shared/schemas/user.ts';
import type { WorkOrder, WorkOrderDetail } from '../shared/schemas/work-order.ts';
import type { ExportBody } from '../worker/db/export.ts';

// Customer sign-off against the real Worker: a drawn signature checked like a
// photo and kept in the photos bucket, a typed one with no image, the checklist
// or work order locked against every edit while it stands, a manager's re-open
// that keeps the signature in the record, the history rows both write, and the
// portal and scope boundaries around it.

const PASSWORD = 'signoff phrase one 1';
const WIDTH = 900;
const HEIGHT = 300;

let owner: ApiClient;
let member: ApiClient;
let site: Site;
let other: Site;

/** The multipart body of a sign-off; null parts are left out on purpose. */
function signoffForm(
  fields: Readonly<Record<string, string>>,
  image: Uint8Array | null = pngHeader(WIDTH, HEIGHT),
): FormData {
  const form = new FormData();
  for (const [field, value] of Object.entries(fields)) {
    form.set(field, value);
  }
  if (image !== null) {
    form.set('file', new File([image], 'signature.png', { type: 'image/png' }));
  }
  return form;
}

const DRAWN = { signerName: 'Ana Ruiz', signerRole: 'Site manager', method: 'drawn' };
const TYPED = { signerName: 'Ben Okafor', signerRole: '', method: 'typed' };

async function newList(name: string): Promise<ChecklistDetail> {
  const { checklist } = await owner<{ checklist: Checklist }>(
    `/api/properties/${site.property}/checklists`,
    { method: 'POST', json: { name, template: 'handover' } },
    HTTP_STATUS.CREATED,
  );
  return await owner<ChecklistDetail>(`/api/checklists/${checklist.id}`);
}

async function sign(
  path: string,
  form: FormData,
  expected: number = HTTP_STATUS.CREATED,
): Promise<Signoff> {
  const { signoff } = await owner<{ signoff: Signoff }>(
    path,
    { method: 'POST', body: form },
    expected,
  );
  return signoff;
}

/** The message a refused request answers with. */
async function refused(
  api: ApiClient,
  path: string,
  init: { method: string; json?: unknown; body?: FormData },
  expected: number,
): Promise<string> {
  const { message } = await api<{ message: string }>(path, init, expected);
  return message;
}

async function latestOnProperty(): Promise<string | undefined> {
  const [newest] = await nodeHistory(owner, 'properties', site.property);
  return newest;
}

function firstStep(detail: ChecklistDetail): ChecklistItem {
  const [step] = detail.items;
  if (step === undefined) {
    throw new Error('the list has no steps');
  }
  return step;
}

beforeAll(async () => {
  owner = apiClient(await login());
  await addAccount(owner, 'signoffuser', PASSWORD);
  member = apiClient(await signInAs('signoffuser', PASSWORD));
  site = await createSite(owner, { client: 'Signoff Co', property: 'Clinic' });
  other = await createSite(owner, { client: 'Elsewhere Co', property: 'Annex' });
});

describe('checklist sign-off', () => {
  it('takes a drawn signature as a checked image, records it, and serves it back', async () => {
    const list = await newList('Handover');
    const signoff = await sign(`/api/checklists/${list.checklist.id}/signoff`, signoffForm(DRAWN));
    expect(signoff).toMatchObject({
      checklistId: list.checklist.id,
      workOrderId: null,
      signerName: 'Ana Ruiz',
      signerRole: 'Site manager',
      method: 'drawn',
      contentType: 'image/png',
      width: WIDTH,
      height: HEIGHT,
      username: 'tester',
      reopenedAt: null,
    });
    expect(await latestOnProperty()).toBe(
      'checklist_signed_off: Handover — Ana Ruiz, Site manager',
    );
    const image = await call(`/api/signoffs/${signoff.id}/image`, { cookie: await login() });
    expect(image.status).toBe(HTTP_STATUS.OK);
    expect(image.headers.get('Content-Type')).toBe('image/png');
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(pngHeader(WIDTH, HEIGHT));
    expect(await objectKeys(`signatures/checklist/${list.checklist.id}/`)).toEqual([
      `signatures/checklist/${list.checklist.id}/${signoff.id}.png`,
    ]);
    const detail = await owner<ChecklistDetail>(`/api/checklists/${list.checklist.id}`);
    expect(detail.signoffs).toEqual([signoff]);
    const { checklists } = await owner<{ checklists: ChecklistSummary[] }>(
      `/api/properties/${site.property}/checklists`,
    );
    expect(checklists.find((entry) => entry.id === list.checklist.id)?.signedOffAt).toBe(
      signoff.signedAt,
    );
  });

  it('takes a typed name as the signature, with no image to serve', async () => {
    const list = await newList('Typed handover');
    const signoff = await sign(
      `/api/checklists/${list.checklist.id}/signoff`,
      signoffForm(TYPED, null),
    );
    expect(signoff).toMatchObject({ method: 'typed', contentType: null, width: null });
    await owner(`/api/signoffs/${signoff.id}/image`, {}, HTTP_STATUS.NOT_FOUND);
    expect(await objectKeys(`signatures/checklist/${list.checklist.id}/`)).toEqual([]);
  });

  it('refuses a sign-off that is not one: no name, no drawing, a drawing that is not an image, or too big', async () => {
    const list = await newList('Refused');
    const path = `/api/checklists/${list.checklist.id}/signoff`;
    for (const [form, status] of [
      [signoffForm({ ...DRAWN, signerName: '  ' }), HTTP_STATUS.BAD_REQUEST],
      [signoffForm({ ...DRAWN, method: 'stamped' }), HTTP_STATUS.BAD_REQUEST],
      [signoffForm(DRAWN, null), HTTP_STATUS.BAD_REQUEST],
      [signoffForm(TYPED), HTTP_STATUS.BAD_REQUEST],
      [
        signoffForm(DRAWN, new TextEncoder().encode('not a picture')),
        HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE,
      ],
      [signoffForm(DRAWN, new Uint8Array(SIGNATURE_MAX_BYTES + 1)), HTTP_STATUS.PAYLOAD_TOO_LARGE],
    ] as const) {
      await owner(path, { method: 'POST', body: form }, status);
    }
    const detail = await owner<ChecklistDetail>(`/api/checklists/${list.checklist.id}`);
    expect(detail.signoffs).toEqual([]);
    await owner(
      '/api/checklists/00000000-0000-4000-8000-000000000000/signoff',
      { method: 'POST', body: signoffForm(DRAWN) },
      HTTP_STATUS.NOT_FOUND,
    );
  });

  it('locks a signed list against every edit, naming who signed, and refuses a second sign-off', async () => {
    const list = await newList('Locked');
    const step = firstStep(list);
    await sign(`/api/checklists/${list.checklist.id}/signoff`, signoffForm(DRAWN));
    const lock =
      /^This checklist was signed off by Ana Ruiz, Site manager on \d{4}-\d{2}-\d{2}; a manager must re-open it before it can change$/u;
    for (const [path, init] of [
      [`/api/checklists/${list.checklist.id}`, { method: 'PATCH', json: { name: 'Changed' } }],
      [`/api/checklists/${list.checklist.id}/items`, { method: 'POST', json: { text: 'More' } }],
      [`/api/checklist-items/${step.id}`, { method: 'PATCH', json: { done: true } }],
      [`/api/checklist-items/${step.id}`, { method: 'PATCH', json: { note: 'Late note' } }],
      [`/api/checklist-items/${step.id}`, { method: 'DELETE' }],
      [`/api/checklists/${list.checklist.id}`, { method: 'DELETE' }],
    ] as const) {
      expect(await refused(owner, path, init, HTTP_STATUS.CONFLICT)).toMatch(lock);
    }
    expect(
      await refused(
        owner,
        `/api/checklists/${list.checklist.id}/signoff`,
        { method: 'POST', body: signoffForm(TYPED, null) },
        HTTP_STATUS.CONFLICT,
      ),
    ).toMatch(lock);
    const after = await owner<ChecklistDetail>(`/api/checklists/${list.checklist.id}`);
    expect(after.checklist.name).toBe('Locked');
    // The offline copy carries the sign-off too, so a kept list shows locked.
    const bundle = await owner<OfflineBundle>(`/api/properties/${site.property}/offline`);
    const kept = bundle.checklists.find((entry) => entry.checklist.id === list.checklist.id);
    expect(kept?.signoffs.map((signoff) => signoff.signerName)).toEqual(['Ana Ruiz']);
    expect(
      bundle.checklists.find((entry) => entry.checklist.id !== list.checklist.id)?.signoffs ?? [],
    ).not.toContainEqual(expect.objectContaining({ checklistId: list.checklist.id }));
    expect(after.items.map((item) => item.id)).toEqual(list.items.map((item) => item.id));
    expect(after.signoffs).toHaveLength(1);
  });

  it('lets only a manager re-open a signed list, with a reason, keeping the signature in the record', async () => {
    const list = await newList('Reopened');
    const first = await sign(`/api/checklists/${list.checklist.id}/signoff`, signoffForm(DRAWN));
    await member(
      `/api/signoffs/${first.id}/reopen`,
      { method: 'POST', json: { reason: 'Mine to open' } },
      HTTP_STATUS.FORBIDDEN,
    );
    await owner(
      `/api/signoffs/${first.id}/reopen`,
      { method: 'POST', json: { reason: '  ' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    const { signoff: reopened } = await owner<{ signoff: Signoff }>(
      `/api/signoffs/${first.id}/reopen`,
      { method: 'POST', json: { reason: 'Customer asked for a second AP' } },
    );
    expect(reopened).toMatchObject({
      id: first.id,
      reopenedByUsername: 'tester',
      // The owner here has no display name, so pages fall back to the username.
      reopenedByDisplayName: '',
      reopenReason: 'Customer asked for a second AP',
    });
    expect(reopened.reopenedAt).not.toBeNull();
    expect(await latestOnProperty()).toBe(
      'checklist_reopened: Reopened — Ana Ruiz, Site manager: Customer asked for a second AP',
    );
    await owner(
      `/api/signoffs/${first.id}/reopen`,
      { method: 'POST', json: { reason: 'Again' } },
      HTTP_STATUS.CONFLICT,
    );
    // Open again: edits go through, and the customer signs again.
    await owner(`/api/checklists/${list.checklist.id}`, {
      method: 'PATCH',
      json: { name: 'Reopened, revised' },
    });
    const second = await sign(
      `/api/checklists/${list.checklist.id}/signoff`,
      signoffForm(TYPED, null),
    );
    const detail = await owner<ChecklistDetail>(`/api/checklists/${list.checklist.id}`);
    expect(detail.signoffs.map((signoff) => [signoff.id, signoff.reopenedAt === null])).toEqual([
      [second.id, true],
      [first.id, false],
    ]);
    // The first signature's bytes are still served: it is part of the record.
    const image = await call(`/api/signoffs/${first.id}/image`, { cookie: await login() });
    expect(image.status).toBe(HTTP_STATUS.OK);
  });

  it('takes the signatures’ bytes with a list deleted after it was re-opened', async () => {
    const list = await newList('Goes');
    const signoff = await sign(`/api/checklists/${list.checklist.id}/signoff`, signoffForm(DRAWN));
    await owner(`/api/signoffs/${signoff.id}/reopen`, {
      method: 'POST',
      json: { reason: 'Made in error' },
    });
    expect(await objectKeys(`signatures/checklist/${list.checklist.id}/`)).toHaveLength(1);
    await owner(
      `/api/checklists/${list.checklist.id}`,
      { method: 'DELETE' },
      HTTP_STATUS.NO_CONTENT,
    );
    expect(await objectKeys(`signatures/checklist/${list.checklist.id}/`)).toEqual([]);
    await owner(`/api/signoffs/${signoff.id}/image`, {}, HTTP_STATUS.NOT_FOUND);
  });

  it('exports the sign-offs with their signature keys, never their bytes', async () => {
    const list = await newList('Exported');
    const signoff = await sign(`/api/checklists/${list.checklist.id}/signoff`, signoffForm(DRAWN));
    const response = await call('/api/export', { cookie: await login() });
    const body = await response.json<ExportBody>();
    expect(body.tables.signoffs.find((row) => row['id'] === signoff.id)).toMatchObject({
      checklistId: list.checklist.id,
      workOrderId: null,
      signerName: 'Ana Ruiz',
      method: 'drawn',
      imageKey: `${ORGANIZATION_FOLDER}signatures/checklist/${list.checklist.id}/${signoff.id}.png`,
      contentType: 'image/png',
      reopenedAt: null,
    });
  });
});

describe('sign-off in the report', () => {
  it('prints the signature in the team’s report, and nothing of it in a shared copy', async () => {
    const list = await newList('Printed');
    await sign(`/api/checklists/${list.checklist.id}/signoff`, signoffForm(DRAWN));
    const report = await call(`/api/properties/${site.property}/report`, {
      cookie: await login(),
    });
    const html = await report.text();
    expect(html).toContain('alt="Signature of Ana Ruiz"');
    expect(html).toMatch(/<img class="signature" src="data:image\/png;base64,[^"]+"/u);
    expect(html).toContain('Signed by hand: Ana Ruiz, Site manager');
    // The share link's copy carries no checklists, and so no signatures.
    const { url } = await owner<{ url: string }>(
      `/api/properties/${site.property}/shares`,
      { method: 'POST', json: { label: 'Client', expiresInDays: 7 } },
      HTTP_STATUS.CREATED,
    );
    const shared = await call(new URL(url).pathname);
    expect(shared.status).toBe(HTTP_STATUS.OK);
    expect(await shared.text()).not.toContain('Customer sign-off');
  });
});

describe('work order sign-off', () => {
  it('locks a signed order and its lines until a manager re-opens it', async () => {
    const { workOrder } = await owner<{ workOrder: WorkOrder }>(
      `/api/properties/${site.property}/work-orders`,
      { method: 'POST', json: { title: 'Fit-out' } },
      HTTP_STATUS.CREATED,
    );
    const { line } = await owner<{ line: { id: string } }>(
      `/api/work-orders/${workOrder.id}/lines`,
      { method: 'POST', json: { kind: 'item', subjectId: site.item } },
      HTTP_STATUS.CREATED,
    );
    const signoff = await sign(`/api/work-orders/${workOrder.id}/signoff`, signoffForm(DRAWN));
    expect(signoff).toMatchObject({ workOrderId: workOrder.id, checklistId: null });
    expect(await latestOnProperty()).toBe(
      'work_order_signed_off: Fit-out — Ana Ruiz, Site manager',
    );
    const lock = /^This work order was signed off by Ana Ruiz/u;
    for (const [path, init] of [
      [`/api/work-orders/${workOrder.id}`, { method: 'PATCH', json: { title: 'Changed' } }],
      [
        `/api/work-orders/${workOrder.id}/lines`,
        { method: 'POST', json: { kind: 'drop', subjectId: site.item } },
      ],
      [`/api/work-order-lines/${line.id}`, { method: 'PATCH', json: { done: true } }],
      [`/api/work-order-lines/${line.id}`, { method: 'DELETE' }],
      [`/api/work-orders/${workOrder.id}/complete`, { method: 'POST' }],
      [`/api/work-orders/${workOrder.id}`, { method: 'DELETE' }],
    ] as const) {
      expect(await refused(owner, path, init, HTTP_STATUS.CONFLICT)).toMatch(lock);
    }
    const detail = await owner<WorkOrderDetail>(`/api/work-orders/${workOrder.id}`);
    expect(detail.signoffs).toEqual([signoff]);
    expect(detail.workOrder.state).toBe('planned');
    await owner(`/api/signoffs/${signoff.id}/reopen`, {
      method: 'POST',
      json: { reason: 'One more switch' },
    });
    expect(await latestOnProperty()).toBe(
      'work_order_reopened: Fit-out — Ana Ruiz, Site manager: One more switch',
    );
    await owner(`/api/work-orders/${workOrder.id}/complete`, {
      method: 'POST',
      json: { verifyLineIds: [line.id] },
    });
  });
});

describe('sign-off boundaries', () => {
  it('shows a client’s portal account its checklist’s signature, and lets it sign nothing', async () => {
    const list = await newList('Portal');
    const signoff = await sign(`/api/checklists/${list.checklist.id}/signoff`, signoffForm(DRAWN));
    await owner(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 'signoff-portal',
          email: '',
          role: 'client',
          password: PASSWORD,
          mustChangePassword: false,
          clientScope: site.client,
        },
      },
      HTTP_STATUS.CREATED,
    );
    const portal = apiClient(await signInAs('signoff-portal', PASSWORD));
    const detail = await portal<ChecklistDetail>(`/api/checklists/${list.checklist.id}`);
    expect(detail.signoffs.map((entry) => entry.id)).toEqual([signoff.id]);
    const image = await call(`/api/signoffs/${signoff.id}/image`, {
      cookie: await signInAs('signoff-portal', PASSWORD),
    });
    expect(image.status).toBe(HTTP_STATUS.OK);
    await portal(
      `/api/checklists/${list.checklist.id}/signoff`,
      { method: 'POST', body: signoffForm(TYPED, null) },
      HTTP_STATUS.FORBIDDEN,
    );
    await portal(
      `/api/signoffs/${signoff.id}/reopen`,
      { method: 'POST', json: { reason: 'No' } },
      HTTP_STATUS.FORBIDDEN,
    );
  });

  it('hides another client’s signature from an account limited to one client', async () => {
    const { checklist } = await owner<{ checklist: Checklist }>(
      `/api/properties/${other.property}/checklists`,
      { method: 'POST', json: { name: 'Theirs', template: 'custom' } },
      HTTP_STATUS.CREATED,
    );
    const theirs = await sign(`/api/checklists/${checklist.id}/signoff`, signoffForm(DRAWN));
    const scopedUser: User = await addAccount(owner, 'signoffscoped', PASSWORD, 'admin');
    await env.DB.prepare('UPDATE memberships SET client_scope = ?2 WHERE user_id = ?1')
      .bind(scopedUser.id, site.client)
      .run();
    const scoped = apiClient(await signInAs('signoffscoped', PASSWORD));
    await scoped(`/api/signoffs/${theirs.id}/image`, {}, HTTP_STATUS.NOT_FOUND);
    await scoped(
      `/api/signoffs/${theirs.id}/reopen`,
      { method: 'POST', json: { reason: 'Not mine' } },
      HTTP_STATUS.NOT_FOUND,
    );
    // Its own client's signatures stay in reach.
    const own = await newList('Scoped own');
    const mine = await sign(`/api/checklists/${own.checklist.id}/signoff`, signoffForm(DRAWN));
    const image = await call(`/api/signoffs/${mine.id}/image`, {
      cookie: await signInAs('signoffscoped', PASSWORD),
    });
    expect(image.status).toBe(HTTP_STATUS.OK);
  });
});
