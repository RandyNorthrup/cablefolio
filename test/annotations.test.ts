// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS, DEFAULT_ORGANIZATION_ID } from '../shared/constants.ts';
import { annotationIndex, locationCards } from '../worker/db/annotations.ts';
import { loadExport } from '../worker/db/export.ts';
import { resolveEndpoint } from '../worker/db/relationship-endpoints.ts';
import { relationshipReport } from '../worker/db/relationships.ts';
import { placeOfRequest } from '../worker/http/client-scope.ts';
import { loadReport } from '../worker/report/data.ts';
import { buildReportHtml } from '../worker/report/html.ts';
import { addAccount, apiClient, call, login, signInAs, type ApiClient } from './helpers.ts';
import { addProperty, createSite, DEVICE, type Site } from './site.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { RelationshipView } from '../shared/schemas/relationship.ts';
import type { ResourcePage } from '../shared/schemas/resources.ts';
import type { ResponsiblePerson } from '../shared/schemas/responsibility.ts';
import type { Tag } from '../shared/schemas/tag.ts';

let api: ApiClient;
let site: Site;
let other: Site;
const at = (type: string, id: string) => `/api/annotations/${type}/${id}`;

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Annotation client', item: 'Annotation switch' });
  other = await createSite(api, { client: 'Foreign annotation client', item: 'Foreign switch' });
});

describe('node annotations', () => {
  it('requires a session, valid nodes and CSRF for mutations', async () => {
    const anonymous = await call(`${at('item', site.item)}/tags`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    await api(`${at('item', site.client)}/tags`, {}, HTTP_STATUS.NOT_FOUND);
    await api(
      `${at('item', site.item)}/tags`,
      { method: 'POST', json: { name: ' ', color: 'red' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await api(
      `${at('item', site.item)}/tags`,
      { method: 'POST', json: { name: 'Invalid', color: 'orange' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await api(
      `${at('item', site.item)}/tags`,
      { method: 'POST', headers: { Origin: 'https://foreign.invalid' }, json: { name: 'Blocked' } },
      HTTP_STATUS.FORBIDDEN,
    );
  });

  it('reuses tags within one client, preserves color, filters and searches the actual tagged nodes', async () => {
    const { tag } = await api<{ tag: Tag }>(
      `${at('item', site.item)}/tags`,
      { method: 'POST', json: { name: '  CriticalUnique  ', color: 'red' } },
      HTTP_STATUS.CREATED,
    );
    const reused = await api<{ tag: Tag }>(
      `${at('rack', site.rack)}/tags`,
      { method: 'POST', json: { name: 'criticalunique', color: 'blue' } },
      HTTP_STATUS.CREATED,
    );
    expect(reused.tag).toEqual(tag);
    const foreign = await api<{ tag: Tag }>(
      `${at('item', other.item)}/tags`,
      { method: 'POST', json: { name: 'CriticalUnique', color: 'green' } },
      HTTP_STATUS.CREATED,
    );
    expect(foreign.tag.id).not.toBe(tag.id);
    expect(foreign.tag.color).toBe('green');
    const response = await api<{ results: { id: string; matched: string }[] }>(
      '/api/search?q=CriticalUnique',
    );
    expect(response.results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: site.item, matched: 'Tag CriticalUnique' }),
        expect.objectContaining({ id: site.rack }),
      ]),
    );
    expect(response.results.map((entry) => entry.id)).not.toContain(site.room);
    const resources = await api<{ rows: { id: string; cells: Record<string, string> }[] }>(
      `/api/resources/devices?filters=${encodeURIComponent(JSON.stringify({ tags: 'criticalunique' }))}`,
    );
    expect(resources.rows.map((entry) => entry.id)).toContain(site.item);
    expect(resources.rows.map((entry) => entry.id)).not.toContain(site.room);
    await api(`${at('item', site.item)}/tags/${tag.id}`, {
      method: 'PATCH',
      json: { color: 'violet' },
    });
    const rack = await api<{ tags: Tag[] }>(`${at('rack', site.rack)}/tags`);
    expect(rack.tags[0]?.color).toBe('violet');
    await api(
      `${at('rack', site.rack)}/tags/${tag.id}`,
      { method: 'DELETE' },
      HTTP_STATUS.NO_CONTENT,
    );
    expect(await api(`${at('rack', site.rack)}/tags`)).toEqual({ tags: [] });
    const remainingTags = await api<{ tags: Tag[] }>(`${at('item', site.item)}/tags`);
    expect(remainingTags.tags).toHaveLength(1);
  });

  it('accepts colored tags on all six node kinds and rejects unrelated tag removal', async () => {
    const { drop } = await api<{ drop: { id: string } }>(
      `/api/rooms/${site.room}/drops`,
      {
        method: 'POST',
        json: {
          label: 'Annotated run',
          lengthValue: null,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_plug',
          fromLocationText: '',
          fromNode: null,
        },
      },
      HTTP_STATUS.CREATED,
    );
    for (const [type, id] of [
      ['client', site.client],
      ['property', site.property],
      ['room', site.room],
      ['rack', site.rack],
      ['item', site.item],
      ['drop', drop.id],
    ] as const) {
      const { tag } = await api<{ tag: Tag }>(
        `${at(type, id)}/tags`,
        { method: 'POST', json: { name: 'EveryKind', color: 'blue' } },
        HTTP_STATUS.CREATED,
      );
      const listed = await api<{ tags: Tag[] }>(`${at(type, id)}/tags`);
      expect(listed.tags).toContainEqual(tag);
      await api(
        `${at('item', other.item)}/tags/${tag.id}`,
        { method: 'DELETE' },
        HTTP_STATUS.NOT_FOUND,
      );
    }
  });

  it('filters unplaced devices and their ports by the owning device tags and responsible person', async () => {
    const { item } = await api<{ item: Item }>(
      `/api/properties/${site.property}/items`,
      {
        method: 'POST',
        json: {
          ...DEVICE,
          type: 'switch',
          name: 'Tagged unplaced switch',
          details: {
            portCount: 2,
            ports: [
              { number: 1, label: 'Uplink', vlan: '10', connectedTo: '', poe: false },
              { number: 2, label: 'Access', vlan: '20', connectedTo: '', poe: true },
            ],
          },
        },
      },
      HTTP_STATUS.CREATED,
    );
    const { tag } = await api<{ tag: Tag }>(
      `${at('item', item.id)}/tags`,
      { method: 'POST', json: { name: 'UnplacedUnique', color: 'amber' } },
      HTTP_STATUS.CREATED,
    );
    const { contact } = await api<{ contact: { id: string } }>(
      `/api/clients/${site.client}/contacts`,
      { method: 'POST', json: { name: 'Inventory owner', role: '', phone: '', email: '' } },
      HTTP_STATUS.CREATED,
    );
    await api(`${at('item', item.id)}/responsible`, {
      method: 'PUT',
      json: { kind: 'contact', id: contact.id },
    });
    const filter = encodeURIComponent(
      JSON.stringify({ tags: 'unplacedunique', responsible: 'inventory owner' }),
    );
    const devices = await api<ResourcePage>(`/api/resources/devices?filters=${filter}`);
    expect(
      devices.rows.map((row) => row.id),
      'tag filters must include unplaced devices',
    ).toEqual([item.id]);
    expect(devices.rows[0]?.tags).toEqual([tag]);
    expect(devices.rows[0]?.cells['room']).toBe('');
    const ports = await api<ResourcePage>(`/api/resources/ports?filters=${filter}`);
    expect(
      ports.rows.map((row) => row.nodeId),
      'port annotations must use the owning device ID',
    ).toEqual([item.id, item.id]);
    expect(ports.rows.map((row) => row.cells['number'])).toEqual(['1', '2']);
    expect(ports.rows[0]?.tags).toEqual([tag]);
    expect(ports.rows[0]?.cells['responsible']).toBe('Inventory owner');
    expect(ports.rows[0]?.id).not.toBe(item.id);
    const foreign = await api<ResourcePage>(
      `/api/resources/ports?scope=property:${other.property}&filters=${filter}`,
    );
    expect(foreign.rows).toEqual([]);
    const missing = await api<ResourcePage>(
      `/api/resources/devices?filters=${encodeURIComponent(JSON.stringify({ tags: 'UnplacedUnique', responsible: 'No such person' }))}`,
    );
    expect(missing.rows).toEqual([]);
  });

  it('renders unplaced inventory annotations in internal reports and omits foreign and client-share inventory', async () => {
    const local = await createSite(api, { client: 'Inventory reports' });
    const { item } = await api<{ item: Item }>(
      `/api/properties/${local.property}/items`,
      {
        method: 'POST',
        json: { ...DEVICE, type: 'switch', name: 'Unplaced <inventory>', details: {} },
      },
      HTTP_STATUS.CREATED,
    );
    await api(
      `${at('item', item.id)}/tags`,
      { method: 'POST', json: { name: 'Inventory <tag>', color: 'green' } },
      HTTP_STATUS.CREATED,
    );
    const report = await loadReport(env.DB, env.PHOTOS, 'property', local.property, 'Test map');
    if (report === null) throw new Error('Inventory report must exist');
    expect(report.inventory?.get(local.property)?.map((entry) => entry.id)).toEqual([item.id]);
    const html = buildReportHtml(report);
    expect(html, 'internal reports must render unplaced inventory annotations').toContain(
      'Inventory &lt;tag&gt;',
    );
    expect(html).toContain('Unplaced &lt;inventory&gt;');
    expect(html).toContain('Devices &amp; parts <strong>2</strong>');
    expect(html).not.toContain('Unplaced <inventory>');
    expect(html).not.toContain('Tagged unplaced switch');
    expect(html).not.toContain('Foreign switch');
    expect(buildReportHtml({ ...report, audience: 'client' })).not.toContain(
      'Unplaced &lt;inventory&gt;',
    );
    expect(buildReportHtml({ ...report, audience: 'client' })).toContain(
      'Devices &amp; parts <strong>1</strong>',
    );
    const shared = await loadReport(env.DB, env.PHOTOS, 'property', local.property, 'Test map', {
      audience: 'client',
      banner: '',
    });
    if (shared === null) throw new Error('Shared report must exist');
    expect(shared.inventory?.size).toBe(0);
    expect(buildReportHtml(shared)).not.toContain('Inventory &lt;tag&gt;');
  });

  it('assigns real contacts and accounts, follows renamed people, and rejects foreign references', async () => {
    const { contact } = await api<{ contact: { id: string } }>(
      `/api/clients/${site.client}/contacts`,
      { method: 'POST', json: { name: 'ResponsibleUnique', role: '', phone: '', email: '' } },
      HTTP_STATUS.CREATED,
    );
    const result = await api<{ responsible: ResponsiblePerson }>(
      `${at('item', site.item)}/responsible`,
      { method: 'PUT', json: { kind: 'contact', id: contact.id } },
    );
    expect(result.responsible).toEqual({
      kind: 'contact',
      id: contact.id,
      name: 'ResponsibleUnique',
    });
    const savedContact = await api(`${at('item', site.item)}/responsible`);
    expect(savedContact, 'stored responsibility must retain the contact reference').toEqual({
      responsible: { kind: 'contact', id: contact.id, name: 'ResponsibleUnique' },
    });
    await api(
      `${at('item', other.item)}/responsible`,
      { method: 'PUT', json: { kind: 'contact', id: contact.id } },
      HTTP_STATUS.NOT_FOUND,
    );
    await api(`/api/contacts/${contact.id}`, {
      method: 'PATCH',
      json: { name: 'RenamedResponsibleUnique' },
    });
    const renamed = await api<{ responsible: ResponsiblePerson }>(
      `${at('item', site.item)}/responsible`,
    );
    expect(renamed.responsible.name).toBe('RenamedResponsibleUnique');
    const resources = await api<{ rows: { id: string }[] }>(
      `/api/resources/devices?filters=${encodeURIComponent(JSON.stringify({ responsible: 'RenamedResponsibleUnique' }))}`,
    );
    expect(resources.rows.map((entry) => entry.id)).toEqual([site.item]);
    const user = await addAccount(api, 'responsibleaccount', 'long-test-account-phrase', 'user');
    await api(`${at('room', site.room)}/responsible`, {
      method: 'PUT',
      json: { kind: 'account', id: user.id },
    });
    const assigned = await api<{ responsible: ResponsiblePerson }>(
      `${at('room', site.room)}/responsible`,
    );
    expect(assigned.responsible.id).toBe(user.id);
    await api(`${at('room', site.room)}/responsible`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await api(`${at('room', site.room)}/responsible`)).toEqual({ responsible: null });
    await api(`/api/contacts/${contact.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await api(`${at('item', site.item)}/responsible`)).toEqual({ responsible: null });
  });

  it('shows directed relationships from both ends and rejects self, duplicate, and unauthorized links', async () => {
    const { relationship } = await api<{ relationship: RelationshipView }>(
      `${at('item', site.item)}/relationships`,
      {
        method: 'POST',
        json: { kind: 'depends_on', toType: 'rack', toId: site.rack, note: 'Power dependency' },
      },
      HTTP_STATUS.CREATED,
    );
    expect(relationship).toMatchObject({
      direction: 'out',
      other: { id: site.rack },
      note: 'Power dependency',
    });
    const reverse = await api<{ relationships: RelationshipView[] }>(
      `${at('rack', site.rack)}/relationships`,
    );
    expect(reverse.relationships, 'incoming relationships must use the inverse direction').toEqual([
      expect.objectContaining({
        id: relationship.id,
        direction: 'in',
        other: expect.objectContaining({ id: site.item }),
      }),
    ]);
    await api(
      `${at('item', site.item)}/relationships`,
      { method: 'POST', json: { kind: 'depends_on', toType: 'rack', toId: site.rack } },
      HTTP_STATUS.CONFLICT,
    );
    await api(
      `${at('item', site.item)}/relationships`,
      { method: 'POST', json: { kind: 'depends_on', toType: 'item', toId: site.item } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await api(
      `${at('item', site.item)}/relationships`,
      { method: 'POST', json: { kind: 'depends_on', toType: 'item', toId: other.item } },
      HTTP_STATUS.CREATED,
    );
    await api(
      `${at('room', site.room)}/relationships/${relationship.id}`,
      { method: 'DELETE' },
      HTTP_STATUS.NOT_FOUND,
    );
    await api(
      `${at('rack', site.rack)}/relationships/${relationship.id}`,
      { method: 'DELETE' },
      HTTP_STATUS.NO_CONTENT,
    );
    const remainingLinks = await api<{ relationships: RelationshipView[] }>(
      `${at('item', site.item)}/relationships`,
    );
    expect(remainingLinks.relationships.map((entry) => entry.other.id)).toEqual([other.item]);
  });

  it('resolves records, files, articles and credential metadata without selecting a secret', async () => {
    const record = crypto.randomUUID();
    const article = crypto.randomUUID();
    const vault = crypto.randomUUID();
    const attachment = crypto.randomUUID();
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO records (id, client_id, kind, name, identifier, expires_on, renewal_notes, created_at, updated_at) VALUES (?1, ?2, 'domain', 'Safe record', '', '2030-01-01', '', ?3, ?3)",
      ).bind(record, site.client, now),
      env.DB.prepare(
        "INSERT INTO articles (id, client_id, property_id, title, body, created_at, updated_at) VALUES (?1, ?2, NULL, 'Safe article', '', ?3, ?3)",
      ).bind(article, site.client, now),
      env.DB.prepare(
        "INSERT INTO item_credentials (item_id, sealed, updated_at, updated_by) SELECT ?1, 'never-return-this-secret', ?2, id FROM users LIMIT 1",
      ).bind(site.item, now),
      env.DB.prepare(
        "INSERT INTO client_credentials (id, client_id, label, category, username, sealed, updated_at, updated_by) SELECT ?1, ?2, 'Safe vault', 'other', 'never-return-this-username', 'never-return-this-secret', ?3, id FROM users LIMIT 1",
      ).bind(vault, site.client, now),
      env.DB.prepare(
        "INSERT INTO attachments (id, node_type, node_id, kind, title, filename, content_type, size_bytes, r2_key, user_id, username, created_at) SELECT ?1, 'item', ?2, 'other', 'Safe file', 'safe.txt', 'text/plain', 1, 'safe-file-test', id, username, ?3 FROM users LIMIT 1",
      ).bind(attachment, site.item, now),
    ]);
    // Each opens on the part of its owner's page that lists it.
    for (const [type, id, href] of [
      ['record', record, `/clients/${site.client}/files`],
      ['article', article, `/articles/${article}`],
      ['vault', vault, `/clients/${site.client}/credentials`],
      ['attachment', attachment, `/items/${site.item}/files`],
      ['credential', site.item, `/items/${site.item}`],
    ] as const) {
      const endpoint = await resolveEndpoint(env.DB, type, id);
      expect(endpoint?.clientId).toBe(site.client);
      expect(endpoint?.href).toBe(href);
      expect(JSON.stringify(endpoint)).not.toContain('never-return');
      await api(
        `${at(type, id)}/relationships`,
        { method: 'POST', json: { kind: 'documents', toType: 'item', toId: site.item } },
        HTTP_STATUS.CREATED,
      );
      const links = await api<{ relationships: RelationshipView[] }>(
        `${at(type, id)}/relationships`,
      );
      expect(links.relationships).toHaveLength(1);
    }
    const candidates = await api<{ endpoints: { id: string }[] }>(
      `${at('item', site.item)}/candidates?q=Safe`,
    );
    expect(candidates.endpoints.map((entry) => entry.id)).toEqual(
      expect.arrayContaining([record, article, vault, attachment]),
    );
    expect(JSON.stringify(candidates)).not.toContain('never-return');
    const long = await api<{ endpoints: unknown[] }>(
      `${at('item', site.item)}/candidates?q=${'Safe'.repeat(20)}`,
    );
    expect(long.endpoints).toEqual([]);
    await env.DB.prepare('DELETE FROM records WHERE id = ?1').bind(record).run();
    await env.DB.prepare('UPDATE attachments SET archived_at = ?1 WHERE id = ?2')
      .bind(now, attachment)
      .run();
    const after = await api<{ relationships: RelationshipView[] }>(
      `${at('item', site.item)}/relationships`,
    );
    expect(after.relationships.map((entry) => entry.other.id)).not.toContain(record);
    expect(after.relationships.map((entry) => entry.other.id)).not.toContain(attachment);
    expect(after.relationships.map((entry) => entry.other.id)).toContain(vault);
  });

  it('reports the links inside one client or property alone, all in one statement', async () => {
    const mine = await createSite(api, {
      client: 'Linked client',
      property: 'Linked HQ',
      room: 'Closet',
      rack: 'Rack A',
      item: 'Core',
    });
    const branch = await addProperty(api, mine.client, 'Branch');
    const ids = {
      vault: crypto.randomUUID(),
      guide: crypto.randomUUID(),
      draft: crypto.randomUUID(),
    };
    const now = new Date().toISOString();
    const article = (id: string, propertyId: string | null, title: string, draft: number) =>
      env.DB.prepare(
        "INSERT INTO articles (id, client_id, property_id, title, body, draft, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, '', ?5, ?6, ?6)",
      ).bind(id, mine.client, propertyId, title, draft, now);
    let made = 0;
    const link = (
      from: readonly [string, string],
      kind: string,
      to: readonly [string, string],
      note = '',
    ) => {
      made += 1;
      return env.DB.prepare(
        'INSERT INTO relationships (id, kind, from_node_type, from_node_id, to_node_type, to_node_id, note, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)',
      ).bind(
        crypto.randomUUID(),
        kind,
        ...from,
        ...to,
        note,
        `2026-01-01T00:00:${String(made).padStart(2, '0')}.000Z`,
      );
    };
    await env.DB.batch([
      article(ids.guide, mine.property, 'Guide', 0),
      article(ids.draft, mine.property, 'Unfinished', 1),
      env.DB.prepare(
        "INSERT INTO client_credentials (id, client_id, label, category, username, sealed, updated_at, updated_by) SELECT ?1, ?2, 'Portal login', 'other', '', 'sealed', ?3, id FROM users LIMIT 1",
      ).bind(ids.vault, mine.client, now),
      link(['item', mine.item], 'part_of', ['rack', mine.rack], 'top'),
      link(['article', ids.guide], 'documents', ['room', mine.room]),
      link(['article', ids.draft], 'documents', ['room', mine.room]),
      link(['vault', ids.vault], 'controls', ['item', mine.item]),
      link(['property', branch.id], 'depends_on', ['item', mine.item]),
      link(['item', mine.item], 'connected_to', ['item', other.item]),
      link(['item', other.item], 'part_of', ['rack', other.rack]),
    ]);
    const asked: string[] = [];
    const prepare = env.DB.prepare.bind(env.DB);
    const spy = vi.spyOn(env.DB, 'prepare').mockImplementation((sql) => {
      asked.push(sql);
      return prepare(sql);
    });
    const whole = await relationshipReport(env.DB, mine.client, null);
    expect(Object.fromEntries(whole)).toEqual({
      [mine.item]: [
        'Core part of Rack A: top',
        'Core controlled by Portal login',
        'Core depended on by Branch',
      ],
      [mine.rack]: ['Rack A contains Core: top'],
      [mine.property]: ['Guide documents Closet'],
      [mine.room]: ['Closet documented by Guide'],
      [mine.client]: ['Portal login controls Core'],
      [branch.id]: ['Branch depends on Core'],
    });
    const one = await relationshipReport(env.DB, mine.client, mine.property);
    expect(Object.fromEntries(one)).toEqual({
      [mine.item]: ['Core part of Rack A: top'],
      [mine.rack]: ['Rack A contains Core: top'],
      [mine.property]: ['Guide documents Closet'],
      [mine.room]: ['Closet documented by Guide'],
    });
    spy.mockRestore();
    expect(asked).toHaveLength(2);
  });

  it('places an annotation route under its node’s client in the tenant guard, before any route reads it', async () => {
    // The guard is the first of two checks (each annotation route also asks
    // whether the account reaches the client), so it is proved on its own:
    // the kind-then-id address is read as a record, not passed as a route.
    const placed = await placeOfRequest(env.DB, `${at('item', site.item)}/tags`);
    expect(placed).toMatchObject({ kind: 'placed', place: { clientId: site.client } });
  });

  it('filters indexes and candidate metadata before returning them to scoped accounts', async () => {
    const user = await addAccount(api, 'annotation-scoped', 'scoped-annotation-phrase', 'user');
    await env.DB.prepare('UPDATE memberships SET client_scope = ?1 WHERE user_id = ?2')
      .bind(site.client, user.id)
      .run();
    const scoped = apiClient(await signInAs('annotation-scoped', 'scoped-annotation-phrase'));
    await scoped(`${at('item', other.item)}/tags`, {}, HTTP_STATUS.NOT_FOUND);
    await scoped(`${at('item', other.item)}/relationships`, {}, HTTP_STATUS.NOT_FOUND);
    const visible = await scoped<{ relationships: RelationshipView[] }>(
      `${at('item', site.item)}/relationships`,
    );
    expect(visible.relationships.map((entry) => entry.other.id)).not.toContain(other.item);
    const history = await scoped<{ changes: { summary: string }[] }>(
      `/api/items/${site.item}/history`,
    );
    const relationshipSummaries = history.changes
      .map((entry) => entry.summary)
      .filter((summary) => summary.startsWith('Relationship'));
    expect(relationshipSummaries, 'scoped history must omit foreign endpoint metadata').toContain(
      'Relationship added',
    );
    for (const summary of relationshipSummaries)
      expect(['Relationship added', 'Relationship removed']).toContain(summary);
    await scoped(
      `${at('item', site.item)}/relationships`,
      { method: 'POST', json: { kind: 'controls', toType: 'item', toId: other.item } },
      HTTP_STATUS.NOT_FOUND,
    );
    const index = await scoped<{ nodes: { id: string }[] }>('/api/annotations');
    expect(index.nodes.map((entry) => entry.id)).toContain(site.item);
    expect(index.nodes.map((entry) => entry.id)).not.toContain(other.item);
    const candidates = await scoped<{ endpoints: { id: string }[] }>(
      `${at('item', site.item)}/candidates?q=Foreign`,
    );
    expect(candidates.endpoints).toEqual([]);
    await scoped(
      `${at('item', site.item)}/candidates?q=Foreign&clientId=${other.client}`,
      {},
      HTTP_STATUS.NOT_FOUND,
    );
    const crossClientChoices = await api<{ endpoints: { id: string }[] }>(
      `${at('item', site.item)}/candidates?q=Foreign&clientId=${other.client}`,
    );
    expect(crossClientChoices.endpoints.map((entry) => entry.id)).toContain(other.item);
    expect(crossClientChoices.endpoints.map((entry) => entry.id)).not.toContain(site.item);
    const cards = await scoped<{ locations: { id: string }[] }>('/api/location-cards');
    expect(cards.locations.map((entry) => entry.id)).toContain(site.property);
    expect(cards.locations.map((entry) => entry.id)).not.toContain(other.property);
  });

  it('counts real descendants and notes, and cleans annotation rows on subtree deletion', async () => {
    const local = await createSite(api, { client: 'Cards cleanup' });
    await api(
      `${at('item', local.item)}/tags`,
      { method: 'POST', json: { name: 'Disposable' } },
      HTTP_STATUS.CREATED,
    );
    await api(`/api/properties/${local.property}`, {
      method: 'PATCH',
      json: {
        addressLine1: '100 Main Street',
        addressLine2: 'Suite 2',
        city: '',
        region: 'OR',
        postalCode: '97000',
      },
    });
    const before = await locationCards(env.DB, {
      organizationId: DEFAULT_ORGANIZATION_ID,
      clientId: local.client,
    });
    expect(before.find((entry) => entry.id === local.property)).toMatchObject({
      floors: 0,
      rooms: 1,
      devices: 1,
      hasNotes: false,
      address: '100 Main Street, Suite 2, OR 97000',
    });
    await api(
      `/api/properties/${local.property}/floors`,
      { method: 'POST', json: { name: 'Ground', level: 0 } },
      HTTP_STATUS.CREATED,
    );
    const withFloor = await locationCards(env.DB, {
      organizationId: DEFAULT_ORGANIZATION_ID,
      clientId: local.client,
    });
    expect(withFloor.find((entry) => entry.id === local.property)?.floors).toBe(1);
    expect(withFloor.find((entry) => entry.id === local.client)?.floors).toBe(1);
    await api(
      `/api/properties/${local.property}/notes`,
      { method: 'POST', json: { body: 'Location note' } },
      HTTP_STATUS.CREATED,
    );
    const afterNotes = await locationCards(env.DB, {
      organizationId: DEFAULT_ORGANIZATION_ID,
      clientId: local.client,
    });
    expect(afterNotes.find((entry) => entry.id === local.property)?.hasNotes).toBe(true);
    await api(`/api/clients/${local.client}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(
      await annotationIndex(env.DB, {
        organizationId: DEFAULT_ORGANIZATION_ID,
        clientId: local.client,
      }),
    ).toEqual([]);
    const stored = await env.DB.prepare('SELECT count(*) AS n FROM node_tags WHERE node_id = ?1')
      .bind(local.item)
      .first<{ n: number }>();
    expect(stored?.n).toBe(0);
  });
  it('exports real annotation references and escapes internal reports while omitting client-share metadata', async () => {
    const { tag } = await api<{ tag: Tag }>(
      `${at('client', site.client)}/tags`,
      { method: 'POST', json: { name: '<script>Annotation</script>', color: 'pink' } },
      HTTP_STATUS.CREATED,
    );
    const exported = await loadExport(env.DB, 'Test map', {
      organizationId: DEFAULT_ORGANIZATION_ID,
      clientId: null,
    });
    expect(exported.tables.tags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: tag.id, name: tag.name, clientId: site.client }),
      ]),
    );
    expect(exported.tables.node_tags).toEqual(
      expect.arrayContaining([expect.objectContaining({ tagId: tag.id, nodeId: site.client })]),
    );
    expect(exported.tables.relationships.length).toBeGreaterThan(0);
    expect(JSON.stringify(exported)).not.toContain('never-return-this-secret');
    const report = await loadReport(env.DB, env.PHOTOS, 'client', site.client, 'Test map');
    if (report === null) throw new Error('Report must exist');
    const html = buildReportHtml(report);
    expect(html).toContain('&lt;script&gt;Annotation&lt;/script&gt;');
    expect(html).not.toContain('<script>Annotation</script>');
    expect(html).not.toContain('Foreign switch');
    expect(html).not.toContain('never-return');
    expect(buildReportHtml({ ...report, audience: 'client' })).not.toContain(
      'Annotation&lt;/script&gt;',
    );
  });
});
