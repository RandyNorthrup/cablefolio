// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, CONTACT_NAME_MAX_LENGTH, HTTP_STATUS } from '../shared/constants.ts';
import { deleteContactsUnder } from '../worker/db/contacts.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { createSite, nodeHistory, type Site } from './site.ts';
import type { Contact } from '../shared/schemas/contact.ts';
import type { Change } from '../shared/schemas/history.ts';
import type { SearchResponse } from '../shared/schemas/search.ts';
import type { ExportBody } from '../worker/db/export.ts';

// Contacts against the real Worker: who to call about a client or a
// property, kept by anyone signed in, the preferred one first and only one
// of them, every write a change-history entry on the node, found by
// search, in the export, and gone with their node.

let api: ApiClient;
let site: Site;
let other: Site;

async function contactsOf(path: string): Promise<Contact[]> {
  const { contacts } = await api<{ contacts: Contact[] }>(`${path}/contacts`);
  return contacts;
}

/** Each contact's name and whether it is the preferred one, in list order. */
async function roster(path: string): Promise<[string, boolean][]> {
  const contacts = await contactsOf(path);
  return contacts.map((contact) => [contact.name, contact.preferred]);
}

async function idsOf(path: string): Promise<string[]> {
  const contacts = await contactsOf(path);
  return contacts.map((contact) => contact.id);
}

/** The contact of that name on the node, or a failure naming it. */
async function contactNamed(path: string, name: string): Promise<Contact> {
  const contacts = await contactsOf(path);
  const contact = contacts.find((entry) => entry.name === name);
  if (contact === undefined) {
    throw new Error(`no contact ${name}`);
  }
  return contact;
}

async function addContact(
  path: string,
  input: Partial<Contact> & { readonly name: string },
): Promise<Contact> {
  const { contact } = await api<{ contact: Contact }>(
    `${path}/contacts`,
    { method: 'POST', json: { role: '', phone: '', email: '', ...input } },
    HTTP_STATUS.CREATED,
  );
  return contact;
}

async function find(query: string): Promise<SearchResponse> {
  return await api<SearchResponse>(`/api/search?q=${encodeURIComponent(query)}`);
}

async function contactCount(): Promise<number> {
  const row = await env.DB.prepare('SELECT count(*) AS n FROM contacts').first<{ n: number }>();
  return row?.n ?? 0;
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Harbor Dental', property: 'Harbor Clinic' });
  other = await createSite(api, { client: 'Other Co', property: 'Elsewhere' });
});

describe('contacts', () => {
  it('needs a session and a node that exists, and refuses a blank name or a bad email', async () => {
    const anonymous = await call(`/api/clients/${site.client}/contacts`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    // A room is not a node contacts attach to; a property id under /clients is not a client.
    const room = await call(`/api/rooms/${site.room}/contacts`, { cookie: await login() });
    expect(room.status).toBe(HTTP_STATUS.NOT_FOUND);
    const wrongKind = await api<{ error: string }>(
      `/api/clients/${site.property}/contacts`,
      {},
      HTTP_STATUS.NOT_FOUND,
    );
    expect(wrongKind.error).toBe(API_ERROR.NOT_FOUND);
    for (const [body, path] of [
      [{ name: '  ', role: '', phone: '', email: '' }, 'name'],
      [{ name: 'x'.repeat(CONTACT_NAME_MAX_LENGTH + 1), role: '', phone: '', email: '' }, 'name'],
      [{ name: 'Ana', role: '', phone: '', email: 'not-an-address' }, 'email'],
    ] as const) {
      const refused = await api<{ error: string; issues: { path: string }[] }>(
        `/api/properties/${site.property}/contacts`,
        { method: 'POST', json: body },
        HTTP_STATUS.BAD_REQUEST,
      );
      expect(refused.error).toBe(API_ERROR.VALIDATION);
      expect(refused.issues.map((issue) => issue.path)).toEqual([path]);
    }
    expect(await contactsOf(`/api/properties/${site.property}`)).toEqual([]);
  });

  it('adds contacts to a client and a property, trimmed, not preferred unless said', async () => {
    const front = await addContact(`/api/properties/${site.property}`, {
      name: '  Front desk ',
      phone: ' 555-0100 ',
    });
    expect(front).toMatchObject({
      nodeType: 'property',
      nodeId: site.property,
      name: 'Front desk',
      role: '',
      phone: '555-0100',
      email: '',
      preferred: false,
      sortOrder: 0,
    });
    const owner = await addContact(`/api/clients/${site.client}`, {
      name: 'Dr Ana Ruiz',
      role: 'Owner',
      email: 'ana@harbor.test',
      preferred: true,
    });
    expect(owner).toMatchObject({ nodeType: 'client', nodeId: site.client, preferred: true });
    // Each node lists only its own.
    expect(await idsOf(`/api/properties/${site.property}`)).toEqual([front.id]);
    expect(await idsOf(`/api/clients/${site.client}`)).toEqual([owner.id]);
    expect(await contactsOf(`/api/properties/${other.property}`)).toEqual([]);
  });

  it('lists the preferred contact first and lets only one be preferred', async () => {
    const path = `/api/properties/${site.property}`;
    const front = await contactNamed(path, 'Front desk');
    const sam = await addContact(path, { name: 'Sam Lee', role: 'Office manager' });
    expect(await idsOf(path)).toEqual([front.id, sam.id]);

    const { contact: starred } = await api<{ contact: Contact }>(`/api/contacts/${sam.id}`, {
      method: 'PATCH',
      json: { preferred: true },
    });
    expect(starred.preferred).toBe(true);
    expect(await roster(path)).toEqual([
      ['Sam Lee', true],
      ['Front desk', false],
    ]);

    // Starring another takes the star from Sam; a new preferred contact does the same.
    await api(`/api/contacts/${front.id}`, { method: 'PATCH', json: { preferred: true } });
    expect(await roster(path)).toEqual([
      ['Front desk', true],
      ['Sam Lee', false],
    ]);
    const landlord = await addContact(path, { name: 'Landlord', preferred: true });
    expect(await roster(path)).toEqual([
      ['Landlord', true],
      ['Front desk', false],
      ['Sam Lee', false],
    ]);
    // A patch that leaves the flag out does not clear it.
    await api(`/api/contacts/${landlord.id}`, { method: 'PATCH', json: { role: 'Building' } });
    const [top] = await roster(path);
    expect(top).toEqual(['Landlord', true]);
  });

  it('records every write in the history of the node and its ancestors, field by field', async () => {
    const path = `/api/properties/${site.property}`;
    const sam = await contactNamed(path, 'Sam Lee');
    await api(`/api/contacts/${sam.id}`, {
      method: 'PATCH',
      json: { phone: '555-0199', email: 'sam@harbor.test', role: 'Office manager' },
    });
    const { changes } = await api<{ changes: Change[] }>(`${path}/history`);
    const [edit] = changes;
    expect(edit).toMatchObject({
      action: 'contact_edited',
      nodeType: 'property',
      nodeId: site.property,
      summary: 'Sam Lee: Phone, Email',
    });
    expect(edit?.fields).toEqual([
      { label: 'Phone', before: '', after: '555-0199' },
      { label: 'Email', before: '', after: 'sam@harbor.test' },
    ]);
    const property = await nodeHistory(api, 'properties', site.property);
    expect(property).toContain('contact_added: Front desk');
    expect(property).toContain('contact_added: Landlord');
    expect(property).toContain('contact_edited: Sam Lee: Preferred');
    // The client above sees the property's contacts change, and its own.
    const client = await nodeHistory(api, 'clients', site.client);
    expect(client).toContain('contact_added: Dr Ana Ruiz');
    expect(client).toContain('contact_edited: Sam Lee: Phone, Email');
    // A patch that changes nothing records nothing.
    const before = property.length;
    await api(`/api/contacts/${sam.id}`, { method: 'PATCH', json: { phone: '555-0199' } });
    expect(await nodeHistory(api, 'properties', site.property)).toHaveLength(before);
  });

  it('finds a node by a contact’s name, phone, or email, saying which', async () => {
    const byPhone = await find('555-0199');
    expect(byPhone.results).toEqual([
      {
        type: 'property',
        id: site.property,
        name: 'Harbor Clinic',
        matched: 'Contact Sam Lee · phone 555-0199',
        path: [{ type: 'client', id: site.client, name: 'Harbor Dental', identifier: 'CL01' }],
        archived: false,
      },
    ]);
    const byEmail = await find('ana@harbor');
    expect(byEmail.results.map((result) => [result.type, result.matched])).toEqual([
      ['client', 'Contact Dr Ana Ruiz · email ana@harbor.test'],
    ]);
    const byName = await find('landlord');
    expect(byName.results.map((result) => result.matched)).toEqual(['Contact Landlord']);
    // A node found by its own name is not listed a second time for its contact.
    const { results } = await find('harbor');
    expect(results.filter((result) => result.type === 'client')).toHaveLength(1);
    expect(results.find((result) => result.type === 'client')?.matched).toBe('Name Harbor Dental');
    expect(await find('nobody-here')).toEqual({ results: [], truncated: false });
  });

  it('removes a contact, once, and keeps the removal in the history', async () => {
    const path = `/api/properties/${site.property}`;
    const landlord = await contactNamed(path, 'Landlord');
    await api(`/api/contacts/${landlord.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const gone = await api<{ error: string }>(
      `/api/contacts/${landlord.id}`,
      { method: 'DELETE' },
      HTTP_STATUS.NOT_FOUND,
    );
    expect(gone.error).toBe(API_ERROR.NOT_FOUND);
    await api(
      `/api/contacts/${landlord.id}`,
      { method: 'PATCH', json: { name: 'x' } },
      HTTP_STATUS.NOT_FOUND,
    );
    // Nobody inherits the star the landlord took; the list falls back to its order.
    expect(await roster(path)).toEqual([
      ['Front desk', false],
      ['Sam Lee', false],
    ]);
    expect(await nodeHistory(api, 'properties', site.property)).toContain(
      'contact_removed: Landlord',
    );
  });

  it('exports every contact as a row of its own table', async () => {
    const body = await api<ExportBody>('/api/export');
    const names = body.tables.contacts.map((row) => row['name']);
    expect(names).toEqual(expect.arrayContaining(['Front desk', 'Sam Lee', 'Dr Ana Ruiz']));
    expect(body.tables.contacts.find((row) => row['name'] === 'Sam Lee')).toMatchObject({
      nodeType: 'property',
      nodeId: site.property,
      phone: '555-0199',
      preferred: 0,
    });
  });

  it('goes with its node: deleting a property takes its contacts, a client takes every one beneath', async () => {
    const keep = await addContact(`/api/properties/${other.property}`, { name: 'Stays' });
    await addContact(`/api/clients/${other.client}`, { name: 'Also stays' });
    const before = await contactCount();
    await api(`/api/properties/${site.property}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await contactCount()).toBe(before - 2);
    // The client's own contact is still there until the client goes.
    expect(await roster(`/api/clients/${site.client}`)).toEqual([['Dr Ana Ruiz', true]]);
    await api(`/api/clients/${site.client}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await contactCount()).toBe(before - 3);
    expect(await idsOf(`/api/properties/${other.property}`)).toEqual([keep.id]);
    // A rack scope has no contacts under it; a client scope reaches the client's own and its properties'.
    const [nothing] = await env.DB.batch([deleteContactsUnder(env.DB, 'rack', other.rack)]);
    expect(nothing?.meta.changes).toBe(0);
    const [all] = await env.DB.batch([deleteContactsUnder(env.DB, 'client', other.client)]);
    expect(all?.meta.changes).toBe(2);
    expect(await contactCount()).toBe(0);
  });
});
