// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
  MILLISECONDS_PER_SECOND,
} from '../shared/constants.ts';
import { BLANK_LINK_DETAILS } from '../shared/schemas/connection.ts';
import { loadExport } from '../worker/db/export.ts';
import { addAccount, type ApiClient, apiClient, login, objectKeys, signInAs } from './helpers.ts';
import { jpegHeader, pngHeader } from './images.ts';
import {
  addItem,
  addRoom,
  attachmentForm,
  createPanelSite,
  createSite,
  listLinks,
  nodeHistory,
  type PanelSite,
  photoForm,
  type Site,
} from './site.ts';
import { buildEstate, type Estate } from './tenancy.ts';
import type { CableDrop } from '../shared/schemas/cable-drop.ts';
import type { Connection } from '../shared/schemas/connection.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { Note } from '../shared/schemas/note.ts';
import type { Photo } from '../shared/schemas/photo.ts';
import type { RecycleBinEntry, RestoreResult } from '../shared/schemas/recycle-bin.ts';
import type { RoomDetail } from '../shared/schemas/responses.ts';
import type { Room } from '../shared/schemas/room.ts';
import type { PropertySnapshot } from '../shared/schemas/snapshot.ts';

// The recycle bin against the real Worker: a delete keeps everything it took —
// the subtree the foreign keys cascade through, the notes it removed, the
// photos it archived, the links between its devices — and a restore puts all of
// it back where it was, in one history row. A restore whose parent is gone says
// what to restore first; a row whose far end is gone for good is left out and
// counted; a scoped account sees only its client's entries; a manager can purge
// an entry for good.

const USER_PASSWORD = 'binned-phrase-one-1';
/** A photo and its thumbnail, at the sizes the upload accepts (as test/photos.test.ts sends them). */
const PHOTO_WIDTH = 640;
const PHOTO_HEIGHT = 480;
const THUMB_EDGE = 160;

let api: ApiClient;
let site: Site;
let ap: Item;

async function bin(): Promise<RecycleBinEntry[]> {
  const { entries } = await api<{ entries: RecycleBinEntry[] }>('/api/recycle-bin');
  return entries;
}

async function entryFor(nodeId: string): Promise<RecycleBinEntry> {
  const entries = await bin();
  const entry = entries.find((candidate) => candidate.nodeId === nodeId);
  if (entry === undefined) {
    throw new Error(`no recycle bin entry for ${nodeId}`);
  }
  return entry;
}

async function restore(entryId: string, expected: number = HTTP_STATUS.OK) {
  return await api<RestoreResult & { message?: string }>(
    `/api/recycle-bin/${entryId}/restore`,
    { method: 'POST' },
    expected,
  );
}

/** How many rows of a media table match one column's value. */
async function rowsOf(
  table: 'photos' | 'attachments',
  column: 'id' | 'node_id',
  id: string,
): Promise<number> {
  const row = await env.DB.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${column} = ?1`)
    .bind(id)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Restore a node by its own id: its entry is looked up first. */
async function restoreNode(nodeId: string) {
  const entry = await entryFor(nodeId);
  return await restore(entry.id);
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, {
    client: 'Bin Co',
    property: 'Studio',
    room: 'Closet',
    item: 'Core',
  });
  await api(`/api/items/${site.item}`, { method: 'PATCH', json: { details: { portCount: 8 } } });
  ap = await addItem(api, `/api/rooms/${site.room}`, 'access_point', 'AP closet');
  await api(
    `/api/clients/${site.client}/connections`,
    {
      method: 'POST',
      json: {
        a: { itemId: site.item, port: 1 },
        b: { itemId: ap.id, port: null },
        medium: 'cable',
        fiberMode: null,
        termination: 'rj45',
        dropId: null,
        ...BLANK_LINK_DETAILS,
        notes: '',
      },
    },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/rooms/${site.room}/notes`,
    { method: 'POST', json: { body: 'Key in the lockbox' } },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/items/${ap.id}/photos`,
    {
      method: 'POST',
      body: photoForm(
        jpegHeader(PHOTO_WIDTH, PHOTO_HEIGHT),
        jpegHeader(THUMB_EDGE, THUMB_EDGE),
        'Mounted',
      ),
    },
    HTTP_STATUS.CREATED,
  );
});

describe('the recycle bin', () => {
  it('keeps a deleted room with everything in it, and puts it all back', async () => {
    await api(`/api/rooms/${site.room}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(`/api/rooms/${site.room}`, {}, HTTP_STATUS.NOT_FOUND);
    const entry = await entryFor(site.room);
    expect(entry).toMatchObject({
      nodeType: 'room',
      nodeName: 'Closet',
      clientId: site.client,
      parent: { type: 'property', id: site.property, name: 'Studio' },
      // Who removed it, as pages name them: no display name here, so the username.
      deletedByDisplayName: '',
    });
    expect(entry.summary).toBe('1 rack, 2 devices, 1 photo');
    expect(entry.path.map((step) => step.name)).toEqual(['Bin Co', 'Studio', 'Closet']);
    expect(entry.rows).toBeGreaterThan(0);
    const before = await api<{ connections: Connection[] }>(
      `/api/clients/${site.client}/connections`,
    );
    expect(before.connections).toEqual([]);

    const result = await restore(entry.id);
    expect(result.path.map((step) => step.name)).toEqual(['Bin Co', 'Studio', 'Closet']);
    expect(result.leftOut).toEqual([]);
    // Every row went back in; the one photo was made current again rather than inserted.
    expect(result.restored).toBe(entry.rows - 1);
    const room = await api<RoomDetail>(`/api/rooms/${site.room}`);
    expect(room.racks.map((rack) => rack.id)).toEqual([site.rack]);
    expect(room.items.map((item) => item.name)).toEqual(['AP closet']);
    const after = await api<{ connections: Connection[] }>(
      `/api/clients/${site.client}/connections`,
    );
    expect(after.connections).toHaveLength(1);
    const { notes } = await api<{ notes: Note[] }>(`/api/rooms/${site.room}/notes`);
    expect(notes.map((note) => note.body)).toEqual(['Key in the lockbox']);
    const { photos } = await api<{ photos: Photo[] }>(`/api/items/${ap.id}/photos`);
    expect(photos.map((photo) => photo.caption)).toEqual(['Mounted']);
    const history = await nodeHistory(api, 'rooms', site.room);
    expect(history[0]).toContain('restored: Restored with');
    expect(await bin()).toEqual([]);
  });

  it('asks for the parent first, then leaves out what points at something gone for good', async () => {
    // The rack goes, then the room around it: the rack cannot come back before the room.
    await api(`/api/racks/${site.rack}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(`/api/rooms/${site.room}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const rackEntry = await entryFor(site.rack);
    const blocked = await restore(rackEntry.id, HTTP_STATUS.CONFLICT);
    expect(blocked.message).toBe('Restore the room "Closet" first; this rack was in it');
    const roomEntry = await entryFor(site.room);
    await restore(roomEntry.id);
    // The room came back without its rack (that delete was its own); the AP's
    // link to the switch went with the rack and is in the rack's entry. Purge
    // the rack for good, and the link has nowhere to land.
    await api(`/api/recycle-bin/${rackEntry.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(`/api/recycle-bin/${rackEntry.id}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
    const room = await api<RoomDetail>(`/api/rooms/${site.room}`);
    expect(room.racks).toEqual([]);
    expect(room.items.map((item) => item.name)).toEqual(['AP closet']);
  });

  it('refuses to put a device back into a room that is in another property by now', async () => {
    const here = await createSite(api, { client: 'Relocated Co', property: 'Old wing' });
    const there = await createSite(api, { client: 'New Wing Co', property: 'New wing' });
    const camera = await addItem(api, `/api/rooms/${here.room}`, 'camera', 'Door camera');
    await api(`/api/items/${camera.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const moveTo = async (propertyId: string): Promise<void> => {
      await api(`/api/rooms/${here.room}/move`, {
        method: 'POST',
        json: { propertyId, identifier: 'RM07' },
      });
    };
    await moveTo(there.property);
    const entry = await entryFor(camera.id);
    const blocked = await restore(entry.id, HTTP_STATUS.CONFLICT);
    expect(blocked.message).toMatch(
      /has been moved since\. Move it back to "Old wing", restore this, and move it again$/u,
    );
    await moveTo(here.property);
    await restore(entry.id);
    const { room, items } = await api<RoomDetail>(`/api/rooms/${here.room}`);
    expect(room.propertyId).toBe(here.property);
    expect(items.map((item) => item.name)).toEqual(['Door camera']);
  });

  it('opens no share link or guest pass again with the property they were for', async () => {
    const shared = await createSite(api, { client: 'Shared Co', property: 'Shared site' });
    const sharesPath = `/api/properties/${shared.property}/shares`;
    const guestsPath = `/api/properties/${shared.property}/guests`;
    await api(
      sharesPath,
      { method: 'POST', json: { label: 'Landlord', expiresInDays: 7 } },
      HTTP_STATUS.CREATED,
    );
    await api(
      guestsPath,
      {
        method: 'POST',
        json: {
          guestName: 'Electrician',
          guestEmail: '',
          scopeNote: '',
          permissions: 'capture',
          expiresInDays: 1,
        },
      },
      HTTP_STATUS.CREATED,
    );
    const link = await env.DB.prepare('SELECT * FROM share_links WHERE property_id = ?1')
      .bind(shared.property)
      .first();
    await api(`/api/properties/${shared.property}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const entry = await entryFor(shared.property);
    const kept = await env.DB.prepare(
      "SELECT count(*) AS n FROM recycle_bin_rows WHERE bin_id = ?1 AND table_name IN ('share_links', 'guest_passes')",
    )
      .bind(entry.id)
      .first<{ n: number }>();
    expect(kept?.n).toBe(0);
    // An entry made before links were left out still holds one.
    await env.DB.prepare(
      `INSERT INTO recycle_bin_rows (bin_id, position, table_name, kind, row)
       SELECT ?1, max(position) + 1, 'share_links', 'row', ?2 FROM recycle_bin_rows WHERE bin_id = ?1`,
    )
      .bind(entry.id, JSON.stringify(link))
      .run();
    await restore(entry.id);
    await api(`/api/properties/${shared.property}`);
    expect(await api(sharesPath)).toEqual({ shares: [] });
    expect(await api(guestsPath)).toMatchObject({ guests: [] });
  });

  it('leaves out a restored link whose far device is gone, and counts it', async () => {
    // A fresh pair: the AP links to a new switch; the switch is deleted and purged, then the AP.
    const core = await addItem(api, `/api/rooms/${site.room}`, 'switch', 'Core 2', {
      portCount: 8,
    });
    await api(
      `/api/clients/${site.client}/connections`,
      {
        method: 'POST',
        json: {
          a: { itemId: core.id, port: 1 },
          b: { itemId: ap.id, port: null },
          medium: 'cable',
          fiberMode: null,
          termination: 'rj45',
          dropId: null,
          ...BLANK_LINK_DETAILS,
          notes: '',
        },
      },
      HTTP_STATUS.CREATED,
    );
    await api(`/api/items/${ap.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(`/api/items/${core.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const coreEntry = await entryFor(core.id);
    await api(`/api/recycle-bin/${coreEntry.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const apEntry = await entryFor(ap.id);
    const result = await restore(apEntry.id);
    expect(result.leftOut).toEqual([{ what: 'links', count: 1 }]);
    const history = await nodeHistory(api, 'items', ap.id);
    expect(history[0]).toContain('1 links left out');
    const { connections } = await api<{ connections: Connection[] }>(
      `/api/clients/${site.client}/connections`,
    );
    expect(connections).toEqual([]);
  });

  it('shows a scoped account only its client’s entries, and lets only a manager purge', async () => {
    await api(`/api/items/${ap.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const entry = await entryFor(ap.id);
    const { client: other } = await api<{ client: { id: string } }>(
      '/api/clients',
      { method: 'POST', json: { name: 'Other Co' } },
      HTTP_STATUS.CREATED,
    );
    const user = await addAccount(api, 'bin-scoped', USER_PASSWORD);
    await api(`/api/users/${user.id}`, { method: 'PATCH', json: { clientScope: other.id } });
    const scoped = apiClient(await signInAs(user.username, USER_PASSWORD));
    const { entries } = await scoped<{ entries: RecycleBinEntry[] }>('/api/recycle-bin');
    expect(entries).toEqual([]);
    await scoped(`/api/recycle-bin/${entry.id}/restore`, { method: 'POST' }, HTTP_STATUS.NOT_FOUND);
    // A plain user of the whole account may restore but not purge.
    const plain = await addAccount(api, 'bin-user', USER_PASSWORD);
    const reader = apiClient(await signInAs(plain.username, USER_PASSWORD));
    await reader(`/api/recycle-bin/${entry.id}`, { method: 'DELETE' }, HTTP_STATUS.FORBIDDEN);
    await reader<RestoreResult>(`/api/recycle-bin/${entry.id}/restore`, { method: 'POST' });
    const { item } = await api<{ item: Item }>(`/api/items/${ap.id}`);
    expect(item.name).toBe('AP closet');
  });
});

/** Every exported row, by table, as text; the log and the bin say the delete happened. */
async function everything(): Promise<Map<string, string[]>> {
  const { tables } = await loadExport(env.DB, 'test', {
    organizationId: DEFAULT_ORGANIZATION_ID,
    clientId: null,
  });
  return new Map(
    Object.entries(tables)
      .filter(([table]) => table !== 'changes')
      .map(([table, rows]) => [table, rows.map((row) => JSON.stringify(row)).toSorted()]),
  );
}

/** The tables whose rows are not what they were. */
async function changedSince(before: Map<string, string[]>): Promise<string[]> {
  const after = await everything();
  return [...before.keys()].filter(
    (table) => JSON.stringify(after.get(table)) !== JSON.stringify(before.get(table)),
  );
}

async function relate(from: string, toType: string, toId: string): Promise<void> {
  await api(
    `/api/annotations/item/${from}/relationships`,
    { method: 'POST', json: { kind: 'depends_on', toType, toId, note: '' } },
    HTTP_STATUS.CREATED,
  );
}

describe('a restore puts back everything the delete took', () => {
  const TAG = { name: 'Shared tag', color: 'blue' };
  let estate: Estate;

  beforeAll(async () => {
    estate = await buildEstate(api, 'Whole');
    await api(
      `/api/annotations/room/${estate.room}/tags`,
      { method: 'POST', json: TAG },
      HTTP_STATUS.CREATED,
    );
    // A device in another room, and a file, each named by a relationship.
    await relate(estate.ap, 'item', estate.item);
    await relate(estate.ap, 'attachment', estate.plan);
  });

  it.each([
    ['clients', 'client'],
    ['rooms', 'room'],
    ['racks', 'rack'],
    ['items', 'item'],
    ['drops', 'drop'],
  ] as const)('of %s, every table as it was', async (path, node) => {
    const before = await everything();
    await api(`/api/${path}/${estate[node]}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const result = await restoreNode(estate[node]);
    expect(result.leftOut).toEqual([]);
    expect(await changedSince(before)).toEqual([]);
  });

  it('of a property with racked devices, all but what elsewhere pointed at it', async () => {
    const before = await everything();
    await api(`/api/properties/${estate.property}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const result = await restoreNode(estate.property);
    expect(result.leftOut).toEqual([]);
    // The client's saved view outlived the property, and shows every property since.
    expect(await changedSince(before)).toEqual(['topology_views']);
  });

  it('leaves out, and counts, a relationship whose other end is gone', async () => {
    await api(`/api/items/${estate.item}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(`/api/items/${estate.ap}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    // The first took the relationship between the two with it, so it is that entry's to bring back.
    const result = await restoreNode(estate.item);
    expect(result.leftOut).toContainEqual({ what: 'relationships', count: 1 });
    const { relationships } = await api<{ relationships: unknown[] }>(
      `/api/annotations/item/${estate.item}/relationships`,
    );
    expect(relationships).toHaveLength(1);
  });
});

describe('a restore judged by the rules', () => {
  let depot: PanelSite;
  let core: Item;
  let ups: Item;

  function direct(fed: Item) {
    return {
      a: { itemId: core.id, port: 1 },
      b: { itemId: fed.id, port: null },
      medium: 'cable',
      fiberMode: null,
      termination: 'rj45',
      dropId: null,
      ...BLANK_LINK_DETAILS,
      notes: '',
    };
  }

  function feedOn(item: Item) {
    return { sourceItemId: ups.id, outlet: 1, fedItemId: item.id };
  }

  beforeAll(async () => {
    depot = await createPanelSite(api, {
      client: 'Bin Rules Co',
      property: 'Depot',
      room: 'Closet',
    });
    core = await addItem(api, `/api/racks/${depot.site.rack}`, 'switch', 'Core', { portCount: 8 });
    ups = await addItem(api, `/api/racks/${depot.site.rack}`, 'ups', 'UPS 1', { outlets: 4 });
  });

  it('makes a restored run’s link again', async () => {
    const { drop } = await api<{ drop: CableDrop }>(
      `/api/rooms/${depot.office.id}/drops`,
      {
        method: 'POST',
        json: {
          label: 'D-01',
          lengthValue: 30,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: '',
          fromNode: { type: 'item', id: depot.panel.id, port: 1 },
          toNode: { type: 'item', id: depot.ap.id, port: null },
        },
      },
      HTTP_STATUS.CREATED,
    );
    const made = await listLinks(api, depot.site.client);
    expect(made.map((link) => link.dropId)).toEqual([drop.id]);
    // The delete takes the run's link with it; the restore makes it again.
    await api(`/api/drops/${drop.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await listLinks(api, depot.site.client)).toEqual([]);
    const result = await restoreNode(drop.id);
    expect(result.leftOut).toEqual([]);
    const links = await listLinks(api, depot.site.client);
    expect(links.map((link) => [link.dropId, link.a.port, link.b.itemId])).toEqual([
      [drop.id, 1, depot.ap.id],
    ]);
    expect(await nodeHistory(api, 'items', depot.ap.id)).toContain(
      'linked: Port 1 ↔ AP over ethernet cable via D-01 (the run joins them)',
    );
  });

  it('leaves out a restored link whose port another link took meanwhile', async () => {
    // The port's place is a unique index's: the row never goes back in. (Both
    // APs exist before the delete, so the short IDs the restore brings back
    // are not ones given out again meanwhile.)
    const ap2 = await addItem(api, `/api/rooms/${depot.site.room}`, 'access_point', 'AP 2');
    const ap3 = await addItem(api, `/api/rooms/${depot.site.room}`, 'access_point', 'AP 3');
    const links = `/api/clients/${depot.site.client}/connections`;
    await api(links, { method: 'POST', json: direct(ap2) }, HTTP_STATUS.CREATED);
    await api(`/api/items/${ap2.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(links, { method: 'POST', json: direct(ap3) }, HTTP_STATUS.CREATED);
    const result = await restoreNode(ap2.id);
    expect(result.leftOut).toEqual([{ what: 'links', count: 1 }]);
    const all = await listLinks(api, depot.site.client);
    const onPortOne = all.filter((link) => link.a.itemId === core.id && link.a.port === 1);
    expect(onPortOne.map((link) => link.b.itemId)).toEqual([ap3.id]);
  });

  it('removes a restored link the rules no longer allow, and says so in the history', async () => {
    // The far switch moved to a room no run joins while the AP sat in the bin:
    // the row goes back in, the shared reach rule takes it out again.
    const edge = await addItem(api, `/api/rooms/${depot.site.room}`, 'switch', 'Edge', {
      portCount: 8,
    });
    const ap4 = await addItem(api, `/api/rooms/${depot.site.room}`, 'access_point', 'AP 4');
    await api(
      `/api/clients/${depot.site.client}/connections`,
      { method: 'POST', json: { ...direct(ap4), a: { itemId: edge.id, port: 1 } } },
      HTTP_STATUS.CREATED,
    );
    await api(`/api/items/${ap4.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const store = await addRoom(api, depot.site.property, 'Store');
    await api(`/api/items/${edge.id}/move`, { method: 'POST', json: { roomId: store.id } });
    const result = await restoreNode(ap4.id);
    expect(result.leftOut).toEqual([{ what: 'links', count: 1 }]);
    const all = await listLinks(api, depot.site.client);
    expect(all.filter((link) => link.b.itemId === ap4.id)).toEqual([]);
    const history = await nodeHistory(api, 'items', ap4.id);
    expect(
      history.some(
        (line) =>
          line.startsWith('unlinked:') &&
          line.includes('it no longer fits after its time in the recycle bin'),
      ),
    ).toBe(true);
  });

  it('leaves out a restored power feed whose outlet another device took, rather than failing', async () => {
    const power = `/api/clients/${depot.site.client}/power`;
    const nvr = await addItem(api, `/api/racks/${depot.site.rack}`, 'nvr', 'NVR', {});
    await api(power, { method: 'POST', json: feedOn(core) }, HTTP_STATUS.CREATED);
    await api(`/api/items/${core.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(power, { method: 'POST', json: feedOn(nvr) }, HTTP_STATUS.CREATED);
    const result = await restoreNode(core.id);
    expect(result.leftOut).toEqual([{ what: 'power feeds', count: 1 }]);
    const { feeds } = await api<{ feeds: { feed: { fedItemId: string } }[] }>(power);
    expect(feeds.map((view) => view.feed.fedItemId)).toEqual([nvr.id]);
  });
});

describe('a purge takes the bytes no page can reach', () => {
  // A purge is "for good". The drawn signatures of the sign-offs a delete
  // took live only in the bin, and a file is listed only under its own node,
  // so once the node is purged their bytes would sit in the bucket with no
  // page and no row: the purge removes them. A photo under a purged property
  // stays where the client lists its archived photos, unless the client
  // itself is purged, when that page is gone too.
  const PDF = new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');
  const SIGNATURE_WIDTH = 900;
  const SIGNATURE_HEIGHT = 300;
  let purgeSite: Site;
  let office: Room;
  let photo: Photo;
  let checklistId = '';

  function signatureForm(): FormData {
    const form = new FormData();
    form.set('signerName', 'Ana Ruiz');
    form.set('signerRole', 'Site manager');
    form.set('method', 'drawn');
    form.set(
      'file',
      new File([pngHeader(SIGNATURE_WIDTH, SIGNATURE_HEIGHT)], 'signature.png', {
        type: 'image/png',
      }),
    );
    return form;
  }

  async function fileOn(segment: string, id: string, name: string): Promise<void> {
    await api(
      `/api/${segment}/${id}/attachments`,
      { method: 'POST', body: attachmentForm(PDF, name, 'manual') },
      HTTP_STATUS.CREATED,
    );
  }

  beforeAll(async () => {
    purgeSite = await createSite(api, {
      client: 'Purge Co',
      property: 'Depot',
      room: 'Closet',
      item: 'Core',
    });
    ({ photo } = await api<{ photo: Photo }>(
      `/api/rooms/${purgeSite.room}/photos`,
      {
        method: 'POST',
        body: photoForm(
          jpegHeader(PHOTO_WIDTH, PHOTO_HEIGHT),
          jpegHeader(THUMB_EDGE, THUMB_EDGE),
          'Closet wall',
        ),
      },
      HTTP_STATUS.CREATED,
    ));
    await fileOn('items', purgeSite.item, 'Core manual.pdf');
    const { checklist } = await api<{ checklist: { id: string } }>(
      `/api/properties/${purgeSite.property}/checklists`,
      { method: 'POST', json: { name: 'Handover', template: 'handover' } },
      HTTP_STATUS.CREATED,
    );
    checklistId = checklist.id;
    await api(
      `/api/checklists/${checklistId}/signoff`,
      { method: 'POST', body: signatureForm() },
      HTTP_STATUS.CREATED,
    );
    // A second property of the same client keeps a live file throughout.
    const { property: kept } = await api<{ property: { id: string } }>(
      `/api/clients/${purgeSite.client}/properties`,
      {
        method: 'POST',
        json: {
          name: 'Annex',
          addressLine1: '',
          addressLine2: '',
          city: '',
          region: '',
          postalCode: '',
        },
      },
      HTTP_STATUS.CREATED,
    );
    office = await addRoom(api, kept.id, 'Office');
    await fileOn('rooms', office.id, 'Office plan.pdf');
  });

  it('takes a purged property’s files and signatures, and leaves its photos in the client’s archive', async () => {
    const signatures = `signatures/checklist/${checklistId}/`;
    const files = `attachments/item/${purgeSite.item}/`;
    const photos = `photos/room/${purgeSite.room}/`;
    await api(
      `/api/properties/${purgeSite.property}`,
      { method: 'DELETE' },
      HTTP_STATUS.NO_CONTENT,
    );
    // In the bin, everything is kept: a restore needs it.
    expect(await objectKeys(signatures)).toHaveLength(1);
    expect(await objectKeys(files)).toHaveLength(1);
    expect(await objectKeys(photos)).toHaveLength(2);

    const entry = await entryFor(purgeSite.property);
    await api(`/api/recycle-bin/${entry.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    // Purged: no row names the signature or the file any more, and their bytes are gone.
    expect(await objectKeys(signatures)).toEqual([]);
    expect(await objectKeys(files)).toEqual([]);
    expect(await rowsOf('attachments', 'node_id', purgeSite.item)).toBe(0);
    // The photo stays, archived, where the client lists it.
    expect(await objectKeys(photos)).toHaveLength(2);
    const archived = await api<{ photos: Photo[] }>(
      `/api/clients/${purgeSite.client}/photos/archived`,
    );
    expect(archived.photos.map((entryPhoto) => entryPhoto.id)).toEqual([photo.id]);
    // The client's other property and its file are untouched.
    expect(await objectKeys(`attachments/room/${office.id}/`)).toHaveLength(1);
  });

  it('takes a purged client’s archived photos too, and an expired entry purges the same way', async () => {
    const elsewhere = await createSite(api, { client: 'Kept Co', room: 'Lobby' });
    await fileOn('rooms', elsewhere.room, 'Lobby plan.pdf');
    await api(`/api/clients/${purgeSite.client}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const entry = await entryFor(purgeSite.client);
    // Thirty days pass: the next look at the bin purges it.
    await env.DB.prepare('UPDATE recycle_bin SET expires_at = ?1 WHERE id = ?2')
      .bind(new Date(Date.now() - MILLISECONDS_PER_SECOND).toISOString(), entry.id)
      .run();
    const left = await bin();
    expect(left.map((candidate) => candidate.id)).not.toContain(entry.id);
    expect(await objectKeys(`photos/room/${purgeSite.room}/`)).toEqual([]);
    expect(await rowsOf('photos', 'id', photo.id)).toBe(0);
    expect(await objectKeys(`attachments/room/${office.id}/`)).toEqual([]);
    // Another client's bytes are not touched.
    expect(await objectKeys(`attachments/room/${elsewhere.room}/`)).toHaveLength(1);
  });

  it('takes a purged property’s sealed snapshots, signed ones and their signatures too', async () => {
    const gone = await createSite(api, { client: 'Snapshot Co', property: 'Sealed depot' });
    const kept = await createSite(api, { client: 'Other snapshot Co' });
    const freeze = async (property: string): Promise<string> => {
      const { snapshot } = await api<{ snapshot: PropertySnapshot }>(
        `/api/properties/${property}/snapshots`,
        { method: 'POST', json: { label: 'Year end', purpose: 'audit', notes: '' } },
        HTTP_STATUS.CREATED,
      );
      return snapshot.id;
    };
    await freeze(gone.property);
    const signed = await freeze(gone.property);
    const form = signatureForm();
    form.set('signerEmail', 'ana@example.test');
    form.set('attestation', 'This is the site as it stood.');
    await api(`/api/snapshots/${signed}/signoff`, { method: 'POST', body: form });
    await freeze(kept.property);

    await api(`/api/properties/${gone.property}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    // In the bin the two archives and the signature are kept for a restore.
    expect(await objectKeys(`snapshots/${gone.property}/`)).toHaveLength(3);
    const entry = await entryFor(gone.property);
    await api(`/api/recycle-bin/${entry.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await objectKeys(`snapshots/${gone.property}/`)).toEqual([]);
    expect(await objectKeys(`snapshots/${kept.property}/`)).toHaveLength(1);
  });
});
