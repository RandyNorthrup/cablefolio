// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { itemFixture } from '../../shared/test-fixtures.ts';
import { bundleReads } from './bundle.ts';
import { OFFLINE_BLOB_MAX_BYTES } from './constants.ts';
import { forgetProperty, keepProperty, refreshKept } from './keep.ts';
import { resetOfflineState } from './state.ts';
import { blobsOf, dropCopy, getEntity, openCopyFor, readMeta, writeMeta } from './store.ts';
import type { OfflineBundle } from '../../shared/schemas/sync.ts';

// Keeping a property on the device: the bundle taken apart into the reads
// its pages ask for, the pictures fetched up to their ceilings, and the
// manifest deciding what has to be read again.

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const AT = '2026-09-07T09:00:00.000Z';
const LATER = '2026-09-07T10:00:00.000Z';
const IDS = {
  client: '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c',
  property: '0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d',
  room: '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a',
  rack: '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b',
  item: '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e',
  drop: '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f',
  photo: '1a1a1a1a-1a1a-4a1a-8a1a-1a1a1a1a1a1a',
  file: '1b1b1b1b-1b1b-4b1b-8b1b-1b1b1b1b1b1b',
  note: '1c1c1c1c-1c1c-4c1c-8c1c-1c1c1c1c1c1c',
  elsewhere: '1d1d1d1d-1d1d-4d1d-8d1d-1d1d1d1d1d1d',
} as const;

function stamps(): { createdAt: string; updatedAt: string; sortOrder: number } {
  return { createdAt: AT, updatedAt: AT, sortOrder: 0 };
}

function bundle(overrides: Partial<OfflineBundle> = {}): OfflineBundle {
  return {
    at: AT,
    property: {
      identifier: '',
      id: IDS.property,
      clientId: IDS.client,
      name: 'Depot',
      kind: 'business',
      addressLine1: '',
      addressLine2: '',
      city: '',
      region: '',
      postalCode: '',
      latitude: null,
      longitude: null,
      placedAt: null,
      parking: '',
      entry: '',
      hours: '',
      ...stamps(),
    },
    path: [{ type: 'client', id: IDS.client, name: 'Acme' }],
    rooms: [
      {
        room: {
          identifier: '',
          id: IDS.room,
          propertyId: IDS.property,
          parentRoomId: null,
          name: 'Plant room',
          spaceType: 'interior',
          floorId: null,
          floor: '1',
          ...stamps(),
        },
        rooms: [],
        racks: [
          {
            rack: {
              identifier: '',
              id: IDS.rack,
              roomId: IDS.room,
              name: 'Rack A',
              depth: '',
              mountType: '',
              kind: '',
              role: '',
              units: null,
              numbering: 'bottom' as const,
              ...stamps(),
            },
            items: [item()],
          },
        ],
        items: [],
        drops: [
          {
            identifier: '',
            id: IDS.drop,
            roomId: IDS.room,
            cableId: 'CBL-0001',
            label: 'D-01',
            lengthValue: null,
            lengthUnit: 'ft',
            cableType: 'cat6',
            terminationType: 'rj45_keystone',
            fromLocationText: '',
            fromNode: null,
            toNode: null,
            color: 'blue',
            status: 'active',
            testedOn: null,
            testResult: '',
            measuredLength: null,
            ...stamps(),
          },
        ],
      },
    ],
    vlans: [],
    contacts: [],
    checklists: [],
    notes: [
      {
        id: IDS.note,
        nodeType: 'room',
        nodeId: IDS.room,
        userId: null,
        username: 'randy',
        displayName: '',
        body: 'Key in the lockbox',
        level: 'info',
        pinned: false,
        ticketRef: '',
        ticketUrl: '',
        createdAt: AT,
      },
    ],
    clientFlags: [],
    connections: [],
    power: [],
    photos: [photo()],
    attachments: [attachment()],
    sealed: [{ itemId: IDS.item, updatedAt: AT }],
    access: { stored: true, updatedAt: AT },
    truncated: false,
    ...overrides,
  };
}

/** The one device of the fixture property, mounted in its rack. */
function item(): OfflineBundle['rooms'][number]['racks'][number]['items'][number] {
  return itemFixture(IDS.item, 'switch', {
    rackId: IDS.rack,
    name: 'Core',
    createdAt: AT,
    updatedAt: AT,
  });
}

function photo(): OfflineBundle['photos'][number] {
  return {
    id: IDS.photo,
    nodeType: 'item',
    nodeId: IDS.item,
    contentType: 'image/jpeg',
    sizeBytes: 100,
    width: 10,
    height: 10,
    caption: 'Front',
    takenAt: null,
    tags: [],
    point: null,
    createdAt: AT,
    archivedAt: null,
    archivedBy: null,
    archivedByUsername: '',
    archivedByDisplayName: '',
    archiveReason: '',
    nodeName: '',
    path: [],
  };
}

function attachment(): OfflineBundle['attachments'][number] {
  return {
    id: IDS.file,
    nodeType: 'room',
    nodeId: IDS.room,
    kind: 'manual',
    title: 'Switch manual',
    filename: 'manual.pdf',
    contentType: 'application/pdf',
    sizeBytes: 200,
    durationSeconds: null,
    supersedesAttachmentId: null,
    userId: null,
    username: '',
    displayName: '',
    createdAt: AT,
    archivedAt: null,
    archivedBy: null,
    archivedByUsername: '',
    archivedByDisplayName: '',
    archiveReason: '',
    nodeName: '',
    path: [],
  };
}

/** A fetch that answers the bundle, the manifest, and any bytes asked for. */
function serve(
  routes: Readonly<Record<string, unknown>>,
  bytes: Readonly<Record<string, number>> = {},
): string[] {
  const asked: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      asked.push(url);
      const [path = ''] = url.split('?');
      if (Object.hasOwn(routes, path)) {
        return Promise.resolve(Response.json(routes[path], { status: HTTP_STATUS.OK }));
      }
      const size = bytes[path];
      if (size !== undefined) {
        return Promise.resolve(new Response('x'.repeat(size)));
      }
      return Promise.resolve(new Response(null, { status: HTTP_STATUS.NOT_FOUND }));
    }),
  );
  return asked;
}

beforeEach(async () => {
  resetOfflineState();
  await openCopyFor(USER);
});

afterEach(async () => {
  await dropCopy();
  vi.unstubAllGlobals();
});

describe('bundleReads', () => {
  it('answers every read the property’s pages make, under the paths they ask for', () => {
    const reads = new Map(bundleReads(bundle(), LATER).map((read) => [read.key, read]));
    for (const key of [
      `properties/${IDS.property}`,
      `properties/${IDS.property}/vlans`,
      `properties/${IDS.property}/checklists`,
      `properties/${IDS.property}/inventory`,
      `properties/${IDS.property}/notes`,
      `rooms/${IDS.room}`,
      `rooms/${IDS.room}/notes`,
      `rooms/${IDS.room}/photos`,
      `rooms/${IDS.room}/attachments`,
      `racks/${IDS.rack}`,
      `items/${IDS.item}`,
      `drops/${IDS.drop}`,
    ]) {
      expect(reads.has(key)).toBe(true);
    }
    expect(reads.get(`rooms/${IDS.room}`)?.updatedAt).toBe(AT);
    expect(reads.get(`rooms/${IDS.room}`)?.keptAt).toBe(LATER);
  });

  it('shapes each read exactly as its route does', () => {
    const reads = new Map(bundleReads(bundle(), LATER).map((read) => [read.key, read.body]));
    const room = reads.get(`rooms/${IDS.room}`) as {
      room: { name: string };
      rooms: unknown[];
      racks: { id: string }[];
      items: unknown[];
      drops: { id: string }[];
      path: unknown[];
    };
    expect(room.room.name).toBe('Plant room');
    expect(room.racks.map((rack) => rack.id)).toEqual([IDS.rack]);
    expect(room.drops.map((drop) => drop.id)).toEqual([IDS.drop]);
    expect(room.path.at(-1)).toEqual({
      type: 'room',
      id: IDS.room,
      name: 'Plant room',
      identifier: '',
    });
    const rack = reads.get(`racks/${IDS.rack}`) as { items: { id: string }[] };
    expect(rack.items.map((entry) => entry.id)).toEqual([IDS.item]);
    const inventory = reads.get(`properties/${IDS.property}/inventory`) as {
      items: { id: string }[];
    };
    expect(inventory.items.map((entry) => entry.id)).toEqual([IDS.item]);
  });

  it('says which devices have credentials and which have none, and never a value', () => {
    const reads = new Map(bundleReads(bundle(), LATER).map((read) => [read.key, read.body]));
    expect((reads.get(`items/${IDS.item}`) as { credentials: unknown }).credentials).toEqual({
      stored: true,
      updatedAt: AT,
    });
    const none = new Map(
      bundleReads(bundle({ sealed: [] }), LATER).map((read) => [read.key, read.body]),
    );
    expect((none.get(`items/${IDS.item}`) as { credentials: unknown }).credentials).toEqual({
      stored: false,
      updatedAt: null,
    });
    // The property says the same of its access codes, from the bundle rather
    // than from a guess.
    expect((reads.get(`properties/${IDS.property}`) as { access: unknown }).access).toEqual({
      stored: true,
      updatedAt: AT,
    });
  });

  it('files each node’s notes, photos and files against that node alone', () => {
    const reads = new Map(bundleReads(bundle(), LATER).map((read) => [read.key, read.body]));
    expect((reads.get(`rooms/${IDS.room}/notes`) as { notes: unknown[] }).notes).toHaveLength(1);
    expect(
      (reads.get(`properties/${IDS.property}/notes`) as { notes: unknown[] }).notes,
    ).toHaveLength(0);
    expect((reads.get(`items/${IDS.item}/photos`) as { photos: unknown[] }).photos).toHaveLength(1);
    expect((reads.get(`rooms/${IDS.room}/photos`) as { photos: unknown[] }).photos).toHaveLength(0);
    expect(
      (reads.get(`rooms/${IDS.room}/attachments`) as { attachments: unknown[] }).attachments,
    ).toHaveLength(1);
  });
});

/** A pinned note on a node of the fixture property: a danger on the rack, a warning elsewhere. */
function pinned(
  id: string,
  nodeType: 'client' | 'room' | 'rack',
  nodeId: string,
): OfflineBundle['notes'][number] {
  return {
    id,
    nodeType,
    nodeId,
    userId: null,
    username: 'randy',
    displayName: '',
    body: `On the ${nodeType}`,
    level: nodeType === 'rack' ? 'danger' : 'warning',
    pinned: true,
    ticketRef: '',
    ticketUrl: '',
    createdAt: AT,
  };
}

describe('bundleReads flags', () => {
  it('gives every kept node the flags pinned on it and above it, and none from beside it', () => {
    const reads = new Map(
      bundleReads(
        bundle({
          clientFlags: [pinned(IDS.photo, 'client', IDS.client)],
          notes: [
            pinned(IDS.note, 'room', IDS.room),
            pinned(IDS.file, 'rack', IDS.rack),
            // Unpinned: a note, not a flag.
            { ...pinned(IDS.elsewhere, 'room', IDS.room), pinned: false },
          ],
        }),
        LATER,
      ).map((read) => [read.key, read.body]),
    );
    const flagsOf = (key: string) =>
      (reads.get(`${key}/flags`) as { flags: { body: string }[] } | undefined)?.flags.map(
        (note) => note.body,
      );
    expect(flagsOf(`items/${IDS.item}`)).toEqual(['On the rack', 'On the room', 'On the client']);
    expect(flagsOf(`rooms/${IDS.room}`)).toEqual(['On the room', 'On the client']);
    // The run hangs off the room, not the rack.
    expect(flagsOf(`drops/${IDS.drop}`)).toEqual(['On the room', 'On the client']);
    expect(flagsOf(`properties/${IDS.property}`)).toEqual(['On the client']);
    // Only a node's own read carries flags: a list hanging off it does not.
    expect(reads.has(`rooms/${IDS.room}/notes/flags`)).toBe(false);
  });

  it('names the archived property on every kept page of it, and nothing when it is live', () => {
    const live = new Map(bundleReads(bundle(), LATER).map((read) => [read.key, read.body]));
    expect((live.get(`items/${IDS.item}/flags`) as { archived: unknown }).archived).toBeNull();
    const base = bundle();
    const archived = new Map(
      bundleReads(
        bundle({
          property: { ...base.property, archivedAt: AT, archivedBy: 'Randy' },
        }),
        LATER,
      ).map((read) => [read.key, read.body]),
    );
    expect((archived.get(`drops/${IDS.drop}/flags`) as { archived: unknown }).archived).toEqual({
      type: 'property',
      id: IDS.property,
      name: 'Depot',
      archivedAt: AT,
      archivedBy: 'Randy',
    });
  });
});

/** What a bundle's reads take as the copy stores them, the way the Offline page counts them. */
function readsSize(of: OfflineBundle): number {
  const encoder = new TextEncoder();
  return bundleReads(of, AT).reduce(
    (sum, read) => sum + encoder.encode(JSON.stringify(read.body)).length,
    0,
  );
}

describe('keepProperty', () => {
  it('keeps the reads and the pictures, and records what it holds', async () => {
    serve(
      { [`/api/properties/${IDS.property}/offline`]: bundle() },
      { [`/api/photos/${IDS.photo}/thumb`]: 40, [`/api/attachments/${IDS.file}/file`]: 60 },
    );
    const kept = await keepProperty(IDS.property);
    expect(kept.name).toBe('Depot');
    // The size is everything held: the reads, then the picture and the file.
    expect(kept.bytes).toBe(readsSize(bundle()) + 100);
    expect(kept.skipped).toEqual([]);
    expect(kept.nodeIds).toContain(IDS.room);
    expect(kept.nodeIds).toContain(IDS.item);
    expect(await getEntity(`rooms/${IDS.room}`)).not.toBeNull();
    const held = await blobsOf(IDS.property);
    expect(held.map((entry) => entry.key).toSorted()).toEqual([
      `attachments/${IDS.file}/file`,
      `photos/${IDS.photo}/thumb`,
    ]);
    const meta = await readMeta();
    expect(meta.kept.map((entry) => entry.propertyId)).toEqual([IDS.property]);
    expect(meta.syncedAt).toBe(AT);
  });

  it('names apart what the server would not send, which is not too large', async () => {
    serve(
      { [`/api/properties/${IDS.property}/offline`]: bundle() },
      { [`/api/attachments/${IDS.file}/file`]: 40 },
    );
    const kept = await keepProperty(IDS.property);
    expect(kept.skipped).toEqual([]);
    expect(kept.failed).toHaveLength(1);
  });

  it('names what it could not keep rather than leaving it missing in silence', async () => {
    const huge = attachment();
    serve(
      {
        [`/api/properties/${IDS.property}/offline`]: bundle({
          attachments: [{ ...huge, sizeBytes: OFFLINE_BLOB_MAX_BYTES + 1 }],
        }),
      },
      { [`/api/photos/${IDS.photo}/thumb`]: 40 },
    );
    const kept = await keepProperty(IDS.property);
    expect(kept.skipped).toEqual(['Switch manual']);
    expect(kept.bytes).toBe(
      readsSize(bundle({ attachments: [{ ...huge, sizeBytes: OFFLINE_BLOB_MAX_BYTES + 1 }] })) + 40,
    );
    expect(kept.failed).toEqual([]);
    // The record of it is still kept; only the bytes were left behind.
    const reads = await getEntity(`rooms/${IDS.room}/attachments`);
    expect((reads?.body as { attachments: unknown[] }).attachments).toHaveLength(1);
  });

  it('counts the reads in its size, so a site with no photos or files is not "0.0 MB"', async () => {
    serve({ [`/api/properties/${IDS.property}/offline`]: bundle({ photos: [], attachments: [] }) });
    const kept = await keepProperty(IDS.property);
    expect(kept.bytes).toBeGreaterThan(0);
    expect(kept.bytes).toBe(readsSize(bundle({ photos: [], attachments: [] })));
  });

  it('says so when the property could not be read at all', async () => {
    serve({});
    await expect(keepProperty(IDS.property)).rejects.toThrow(/could not be read/u);
  });
});

describe('forgetProperty', () => {
  it('takes the reads, the pictures, and the record of it', async () => {
    serve(
      { [`/api/properties/${IDS.property}/offline`]: bundle() },
      { [`/api/photos/${IDS.photo}/thumb`]: 40, [`/api/attachments/${IDS.file}/file`]: 60 },
    );
    await keepProperty(IDS.property);
    await forgetProperty(IDS.property);
    expect(await getEntity(`properties/${IDS.property}`)).toBeNull();
    expect(await getEntity(`rooms/${IDS.room}`)).toBeNull();
    expect(await blobsOf(IDS.property)).toEqual([]);
    const meta = await readMeta();
    expect(meta.kept).toEqual([]);
  });
});

describe('refreshKept', () => {
  it('does nothing when nothing is kept', async () => {
    const asked = serve({});
    expect(await refreshKept()).toBe(0);
    expect(asked).toEqual([]);
  });

  it('reads a kept property again only when the manifest names something it holds', async () => {
    serve({ [`/api/properties/${IDS.property}/offline`]: bundle() }, {});
    await keepProperty(IDS.property);
    await writeMeta({ ...(await readMeta()), syncedAt: AT });

    // A change somewhere this device does not keep costs one request.
    const quiet = serve({
      '/api/sync/manifest': {
        at: LATER,
        changed: [{ type: 'room', id: IDS.elsewhere, updatedAt: LATER }],
        deleted: [],
        touched: [],
        truncated: false,
      },
      [`/api/properties/${IDS.property}/offline`]: bundle(),
    });
    expect(await refreshKept()).toBe(0);
    expect(quiet.filter((url) => url.includes('/offline'))).toEqual([]);
    const synced = await readMeta();
    expect(synced.syncedAt).toBe(LATER);

    // A change to something it holds reads the property again.
    const busy = serve({
      '/api/sync/manifest': {
        at: LATER,
        changed: [{ type: 'room', id: IDS.room, updatedAt: LATER }],
        deleted: [],
        touched: [],
        truncated: false,
      },
      [`/api/properties/${IDS.property}/offline`]: bundle(),
    });
    expect(await refreshKept()).toBe(1);
    expect(busy.some((url) => url.includes('/offline'))).toBe(true);
  });

  it('reads everything again when the manifest could not say everything', async () => {
    serve({ [`/api/properties/${IDS.property}/offline`]: bundle() }, {});
    await keepProperty(IDS.property);
    await writeMeta({ ...(await readMeta()), syncedAt: AT });
    serve({
      '/api/sync/manifest': {
        at: LATER,
        changed: [],
        deleted: [],
        touched: [],
        truncated: true,
      },
      [`/api/properties/${IDS.property}/offline`]: bundle(),
    });
    expect(await refreshKept()).toBe(1);
  });

  it('says so when the list of changes could not be read', async () => {
    serve({ [`/api/properties/${IDS.property}/offline`]: bundle() }, {});
    await keepProperty(IDS.property);
    await writeMeta({ ...(await readMeta()), syncedAt: AT });
    serve({});
    await expect(refreshKept()).rejects.toThrow(/could not be read/u);
  });

  it('reads a property in full when it has never synced', async () => {
    serve({ [`/api/properties/${IDS.property}/offline`]: bundle() }, {});
    await keepProperty(IDS.property);
    await writeMeta({ ...(await readMeta()), syncedAt: null });
    const asked = serve({ [`/api/properties/${IDS.property}/offline`]: bundle() });
    expect(await refreshKept()).toBe(1);
    expect(asked.some((url) => url.includes('/sync/manifest'))).toBe(false);
  });
});
