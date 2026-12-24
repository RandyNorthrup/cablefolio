// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { CUSTOM_TEMPLATE } from '../shared/checklists.ts';
import { HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { jpegHeader } from './images.ts';
import { createSite, DEVICE, nodeHistory, photoForm, type Site } from './site.ts';
import type { Checklist, ChecklistDetail, ChecklistItem } from '../shared/schemas/checklist.ts';
import type { ServiceRequest } from '../shared/schemas/service-request.ts';
import type { Signoff } from '../shared/schemas/signoff.ts';
import type { User } from '../shared/schemas/user.ts';

// The client portal against the real Worker: a client account is made limited
// to its client and stays so; it reads that client's record, with a property's
// whole photo timeline (its rooms' and devices' photos), and nothing else — not
// another client, not notes, files, access facts, secrets, history, the estate,
// or the accounts — and changes nothing on the map while keeping its own
// profile; its report is the client's copy; and it raises service requests the
// team answers and closes, each step a history row on the property or the
// client.

const PASSWORD = 'portal-phrase-one-1';
const PORTAL_REFUSAL =
  'A client account reads its own record and raises service requests; nothing else';
const NEEDS_SCOPE = 'A client account must be limited to a client';
const TITLE = 'Wi-Fi drops in the lobby';

/** A small photo upload with its caption. */
function picture(caption: string): FormData {
  return photoForm(jpegHeader(64, 48), jpegHeader(32, 24), caption);
}

let ownerCookie = '';
let portalCookie = '';
let owner: ApiClient;
let portal: ApiClient;
let site: Site;
let other: Site;
let account: User;

async function addClientAccount(
  username: string,
  clientScope: string | null,
  expected: number = HTTP_STATUS.CREATED,
): Promise<{ user?: User; message?: string }> {
  return await owner<{ user?: User; message?: string }>(
    '/api/users',
    {
      method: 'POST',
      json: {
        username,
        email: '',
        role: 'client',
        password: PASSWORD,
        mustChangePassword: false,
        clientScope,
      },
    },
    expected,
  );
}

beforeAll(async () => {
  ownerCookie = await login();
  owner = apiClient(ownerCookie);
  site = await createSite(owner, { client: 'Portal Co', property: 'Clinic' });
  other = await createSite(owner, { client: 'Other Co' });
  await owner(
    `/api/properties/${site.property}/notes`,
    { method: 'POST', json: { body: 'Gate code 1234' } },
    HTTP_STATUS.CREATED,
  );
  const made = await addClientAccount('portal-ana', site.client);
  if (made.user === undefined) {
    throw new Error('the client account was not made');
  }
  account = made.user;
  portalCookie = await signInAs('portal-ana', PASSWORD);
  portal = apiClient(portalCookie);
});

describe('client accounts', () => {
  it('needs a client to be limited to, and keeps it', async () => {
    const { message } = await addClientAccount('portal-bob', null, HTTP_STATUS.BAD_REQUEST);
    expect(message).toBe(NEEDS_SCOPE);
    expect(account.role).toBe('client');
    expect(account.clientScope).toBe(site.client);
    const lifted = await owner<{ message: string }>(
      `/api/users/${account.id}`,
      { method: 'PATCH', json: { clientScope: null } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(lifted.message).toBe(NEEDS_SCOPE);
    const promoted = await owner<{ message: string }>(
      `/api/users/${site.client}`,
      { method: 'PATCH', json: { role: 'client' } },
      HTTP_STATUS.NOT_FOUND,
    );
    expect(promoted.message).toContain('User');
    // The session says what it is; the accounts list shows the role.
    const session = await portal<{ role: string; clientScope: string | null }>('/api/auth/session');
    expect(session.role).toBe('client');
    expect(session.clientScope).toBe(site.client);
    const { users } = await owner<{ users: User[] }>('/api/users');
    expect(users.find((user) => user.id === account.id)?.role).toBe('client');
    // Ownership never goes to a portal sign-in.
    const transfer = await owner<{ message: string }>(
      '/api/users/transfer',
      { method: 'POST', json: { userId: account.id } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(transfer.message).toContain('staff account');
  });

  it('reads its own client and nothing else', async () => {
    const { client } = await portal<{ client: { name: string } }>(`/api/clients/${site.client}`);
    expect(client.name).toBe('Portal Co');
    await portal(`/api/clients/${site.client}/tree`);
    await portal(`/api/clients/${site.client}/contacts`);
    await portal(`/api/properties/${site.property}`);
    await portal(`/api/properties/${site.property}/checklists`);
    await portal(`/api/rooms/${site.room}/photos`);
    // Another client is as good as missing.
    await portal(`/api/clients/${other.client}`, {}, HTTP_STATUS.NOT_FOUND);
    // The rest of its own client is refused by name.
    for (const path of [
      `/api/properties/${site.property}/notes`,
      `/api/properties/${site.property}/access`,
      `/api/properties/${site.property}/history`,
      `/api/clients/${site.client}/vault`,
      `/api/clients/${site.client}/records`,
      `/api/clients/${site.client}/equipment.csv`,
      `/api/items/${site.item}`,
      `/api/rooms/${site.room}`,
      '/api/clients',
    ]) {
      const { message } = await portal<{ message: string }>(path, {}, HTTP_STATUS.FORBIDDEN);
      expect(`${path}: ${message}`).toBe(`${path}: ${PORTAL_REFUSAL}`);
    }
    // The estate and the accounts are refused as they are to any limited account.
    await portal('/api/users', {}, HTTP_STATUS.FORBIDDEN);
    await portal('/api/overview', {}, HTTP_STATUS.FORBIDDEN);
    await portal('/api/search?q=switch', {}, HTTP_STATUS.FORBIDDEN);
  });

  it('never reads how the team gets in, or what a device was bought for', async () => {
    const access = {
      parking: 'Bay 4 behind',
      entry: 'Side door by the bins',
      hours: 'After 18:00',
    };
    await owner(`/api/properties/${site.property}`, { method: 'PATCH', json: access });
    const purchase = {
      supplier: 'Quiet Wholesale',
      orderRef: 'ORD-9912',
      poNumber: 'PO-7781',
      costCents: 123_456,
    };
    await owner(`/api/items/${site.item}`, { method: 'PATCH', json: purchase });
    const loose = await owner<{ item: { id: string } }>(
      `/api/rooms/${site.room}/items`,
      {
        method: 'POST',
        json: { ...DEVICE, type: 'switch', details: {}, name: 'Loose tap', ...purchase },
      },
      HTTP_STATUS.CREATED,
    );
    const paths = [
      `/api/clients/${site.client}`,
      `/api/clients/${site.client}/tree`,
      `/api/properties/${site.property}`,
    ];
    const secrets = [...Object.values(access), 'Quiet Wholesale', 'ORD-9912', 'PO-7781', '123456'];
    for (const path of paths) {
      const seen = JSON.stringify(await portal(path));
      expect(secrets.filter((secret) => seen.includes(secret))).toEqual([]);
      const team = JSON.stringify(await owner(path));
      expect(team).toContain('Side door by the bins');
    }
    // The records themselves are still there to read.
    const tree = JSON.stringify(await portal(`/api/clients/${site.client}/tree`));
    expect(tree).toContain(site.item);
    expect(tree).toContain(loose.item.id);
  });

  it('reads its property’s whole photo timeline, its rooms’ and devices’ photos with it, and adds none', async () => {
    const filed = async (path: string, caption: string): Promise<void> => {
      await owner(path, { method: 'POST', body: picture(caption) }, HTTP_STATUS.CREATED);
    };
    await filed(`/api/rooms/${site.room}/photos`, 'Closet door');
    await filed(`/api/items/${site.item}/photos`, 'Switch front');
    await filed(`/api/rooms/${other.room}/photos`, 'Their closet');
    // Nothing is filed on the property itself; the timeline holds its subtree's.
    const { photos } = await portal<{ photos: unknown[] }>(
      `/api/properties/${site.property}/photos`,
    );
    expect(photos).toEqual([]);
    const timeline = await portal<{ entries: { photo: { caption: string } }[] }>(
      `/api/properties/${site.property}/photo-timeline`,
    );
    expect(timeline.entries.map((entry) => entry.photo.caption).toSorted()).toEqual([
      'Closet door',
      'Switch front',
    ]);
    // Another client's timeline is as good as missing, and a photo is still not the portal's to add.
    await portal(`/api/properties/${other.property}/photo-timeline`, {}, HTTP_STATUS.NOT_FOUND);
    const { message } = await portal<{ message: string }>(
      `/api/rooms/${site.room}/photos`,
      { method: 'POST', body: picture('Mine') },
      HTTP_STATUS.FORBIDDEN,
    );
    expect(message).toBe(PORTAL_REFUSAL);
  });

  it('reads no photo the team has taken off the record', async () => {
    const { photo } = await owner<{ photo: { id: string } }>(
      `/api/rooms/${site.room}/photos`,
      { method: 'POST', body: picture('Password on a sticky note') },
      HTTP_STATUS.CREATED,
    );
    const bytes = await call(`/api/photos/${photo.id}/file`, { cookie: portalCookie });
    expect(bytes.status).toBe(HTTP_STATUS.OK);
    await owner(`/api/photos/${photo.id}/archive`, {
      method: 'POST',
      json: { reason: 'Shows a password' },
    });
    for (const size of ['file', 'thumb']) {
      const gone = await call(`/api/photos/${photo.id}/${size}`, { cookie: portalCookie });
      expect(gone.status).toBe(HTTP_STATUS.NOT_FOUND);
      const kept = await call(`/api/photos/${photo.id}/${size}`, { cookie: ownerCookie });
      expect(kept.status).toBe(HTTP_STATUS.OK);
    }
    await portal(`/api/rooms/${site.room}/photos?archived=1`, {}, HTTP_STATUS.FORBIDDEN);
    await portal(`/api/clients/${site.client}/photos/archived`, {}, HTTP_STATUS.FORBIDDEN);
    const { photos } = await owner<{ photos: { caption: string }[] }>(
      `/api/rooms/${site.room}/photos?archived=1`,
    );
    expect(photos.map((entry) => entry.caption)).toEqual(['Password on a sticky note']);
  });

  it('reads a checklist without the notes a technician wrote on its steps', async () => {
    const { checklist } = await owner<{ checklist: Checklist }>(
      `/api/properties/${site.property}/checklists`,
      { method: 'POST', json: { name: 'Handover', template: CUSTOM_TEMPLATE } },
      HTTP_STATUS.CREATED,
    );
    const { item } = await owner<{ item: ChecklistItem }>(
      `/api/checklists/${checklist.id}/items`,
      { method: 'POST', json: { text: 'Label the rack' } },
      HTTP_STATUS.CREATED,
    );
    await owner(`/api/checklist-items/${item.id}`, {
      method: 'PATCH',
      json: { done: true, note: 'Rack key is under the mat' },
    });
    // The team reads the note; the client's copy of the report never carries
    // one, and neither does the client's own sign-in.
    const team = await owner<ChecklistDetail>(`/api/checklists/${checklist.id}`);
    expect(team.items.map((step) => step.note)).toEqual(['Rack key is under the mat']);
    const client = await portal<ChecklistDetail>(`/api/checklists/${checklist.id}`);
    expect(client.items.map((step) => [step.text, step.done, step.note])).toEqual([
      ['Label the rack', true, ''],
    ]);
    // Nor does it read why a manager re-opened what was signed.
    const form = new FormData();
    form.set('signerName', 'Sam Client');
    form.set('signerRole', '');
    form.set('method', 'typed');
    const { signoff } = await owner<{ signoff: Signoff }>(
      `/api/checklists/${checklist.id}/signoff`,
      { method: 'POST', body: form },
      HTTP_STATUS.CREATED,
    );
    await owner(`/api/signoffs/${signoff.id}/reopen`, {
      method: 'POST',
      json: { reason: 'They signed the wrong building' },
    });
    const reopened = await owner<ChecklistDetail>(`/api/checklists/${checklist.id}`);
    expect(reopened.signoffs.map((entry) => entry.reopenReason)).toEqual([
      'They signed the wrong building',
    ]);
    const shown = await portal<ChecklistDetail>(`/api/checklists/${checklist.id}`);
    expect(shown.signoffs.map((entry) => [entry.signerName, entry.reopenReason])).toEqual([
      ['Sam Client', ''],
    ]);
  });

  it('changes nothing on the map, but keeps its own account', async () => {
    await portal(
      `/api/properties/${site.property}`,
      { method: 'PATCH', json: { name: 'Renamed' } },
      HTTP_STATUS.FORBIDDEN,
    );
    await portal(`/api/items/${site.item}`, { method: 'DELETE' }, HTTP_STATUS.FORBIDDEN);
    await portal(
      `/api/properties/${site.property}/contacts`,
      { method: 'POST', json: { name: 'Ana', role: '', phone: '', email: '' } },
      HTTP_STATUS.FORBIDDEN,
    );
    const { property } = await owner<{ property: { name: string } }>(
      `/api/properties/${site.property}`,
    );
    expect(property.name).toBe('Clinic');
    const { user } = await portal<{ user: User }>('/api/users/me', {
      method: 'PATCH',
      json: { displayName: 'Ana at Portal Co' },
    });
    expect(user.displayName).toBe('Ana at Portal Co');
  });

  it("gets the client's copy of the report", async () => {
    const own = await call(`/api/properties/${site.property}/report`, { cookie: ownerCookie });
    expect(await own.text()).toContain('Gate code 1234');
    const theirs = await call(`/api/properties/${site.property}/report`, {
      cookie: portalCookie,
    });
    expect(theirs.status).toBe(HTTP_STATUS.OK);
    const html = await theirs.text();
    expect(html).not.toContain('Gate code 1234');
    expect(html).toContain('Clinic');
    const word = await call(`/api/clients/${site.client}/report.docx`, { cookie: portalCookie });
    expect(word.status).toBe(HTTP_STATUS.OK);
  });
});

describe('service requests', () => {
  it('is raised by the client, answered and closed by the team, with history', async () => {
    const wrong = await portal<{ message: string }>(
      `/api/clients/${site.client}/service-requests`,
      { method: 'POST', json: { title: TITLE, propertyId: other.property } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(wrong.message).toBe("The property is not one of this client's");
    const { serviceRequest } = await portal<{ serviceRequest: ServiceRequest }>(
      `/api/clients/${site.client}/service-requests`,
      { method: 'POST', json: { title: TITLE, body: 'Since Monday', propertyId: site.property } },
      HTTP_STATUS.CREATED,
    );
    expect(serviceRequest).toMatchObject({
      state: 'open',
      propertyName: 'Clinic',
      username: 'portal-ana',
      body: 'Since Monday',
      response: '',
      closedAt: null,
    });
    // The client cannot answer or close its own request.
    await portal(
      `/api/service-requests/${serviceRequest.id}`,
      { method: 'PATCH', json: { state: 'closed' } },
      HTTP_STATUS.FORBIDDEN,
    );
    // The team answers, then closes, then reopens.
    const { serviceRequest: answered } = await owner<{ serviceRequest: ServiceRequest }>(
      `/api/service-requests/${serviceRequest.id}`,
      { method: 'PATCH', json: { response: 'Access point replaced Tuesday' } },
    );
    expect(answered.state).toBe('open');
    const { serviceRequest: closed } = await owner<{ serviceRequest: ServiceRequest }>(
      `/api/service-requests/${serviceRequest.id}`,
      { method: 'PATCH', json: { state: 'closed' } },
    );
    expect(closed.closedAt).not.toBeNull();
    // The client sees the answer.
    const { serviceRequests } = await portal<{ serviceRequests: ServiceRequest[] }>(
      `/api/clients/${site.client}/service-requests`,
    );
    expect(serviceRequests.map((entry) => [entry.title, entry.state, entry.response])).toEqual([
      [TITLE, 'closed', 'Access point replaced Tuesday'],
    ]);
    const { serviceRequest: reopened } = await owner<{ serviceRequest: ServiceRequest }>(
      `/api/service-requests/${serviceRequest.id}`,
      { method: 'PATCH', json: { state: 'open' } },
    );
    expect(reopened.closedAt).toBeNull();
    expect(await nodeHistory(owner, 'properties', site.property)).toEqual(
      expect.arrayContaining([
        `service_request_raised: ${TITLE}`,
        `service_request_answered: ${TITLE}`,
        `service_request_closed: ${TITLE}`,
        `service_request_reopened: ${TITLE}`,
      ]),
    );
    // Another client's requests are out of reach; the team writes one down on the client itself.
    await portal(`/api/clients/${other.client}/service-requests`, {}, HTTP_STATUS.NOT_FOUND);
    const { serviceRequest: noted } = await owner<{ serviceRequest: ServiceRequest }>(
      `/api/clients/${site.client}/service-requests`,
      { method: 'POST', json: { title: 'Called about the printer' } },
      HTTP_STATUS.CREATED,
    );
    expect(noted.propertyId).toBeNull();
    expect(await nodeHistory(owner, 'clients', site.client)).toContain(
      'service_request_raised: Called about the printer',
    );
  });
});
