// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { OFFLINE_DB_PREFIX, OFFLINE_META_KEY, OFFLINE_STORES } from './constants.ts';
import { openOfflineDb, withStore, writeOne } from './db.ts';
import {
  allEntities,
  blobsOf,
  dequeue,
  dropBlobsOf,
  dropCopy,
  dropEntitiesUnder,
  dropEntity,
  enqueue,
  forgetKept,
  getBlob,
  getEntity,
  listQueue,
  openCopyFor,
  openFor,
  putBlob,
  putEntity,
  readMeta,
  rememberKept,
  updateQueued,
  writeMeta,
} from './store.ts';
import type { KeptProperty, QueuedWrite } from './db.ts';

// The copy on the device: one database per account, deleted when the account
// changes or signs out. jsdom has no IndexedDB, so these run against
// fake-indexeddb, which is the same API over the same key ranges.

const ALICE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BOB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const AT = '2026-09-07T09:00:00.000Z';

function write(overrides: Partial<QueuedWrite> = {}): QueuedWrite {
  return {
    method: 'PATCH',
    path: '/api/rooms/r1',
    body: { name: 'Closet' },
    form: null,
    files: [],
    idempotencyKey: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    ifMatch: AT,
    entity: 'rooms/r1',
    createdIds: [],
    createdAt: AT,
    attempts: 0,
    nextAttemptAt: '',
    lastError: '',
    status: 'queued',
    serverCurrent: null,
    mine: { name: 'Closet' },
    ...overrides,
  };
}

function kept(overrides: Partial<KeptProperty> = {}): KeptProperty {
  return {
    propertyId: 'p1',
    name: 'Depot',
    keptAt: AT,
    bytes: 10,
    skipped: [],
    nodeIds: ['p1', 'r1'],
    ...overrides,
  };
}

afterEach(async () => {
  await dropCopy();
});

describe('which copy is open', () => {
  it('removes legacy secret reads when opening a copy and preserves map data and queued edits', async () => {
    const db = await openOfflineDb(ALICE);
    try {
      await withStore(db, OFFLINE_STORES.entities, 'readwrite', async (store) => {
        for (const key of [
          'items/device/credentials',
          'properties/property/access',
          'vault/entry/reveal',
        ]) {
          await writeOne(store, {
            key,
            body: { secret: 'legacy-synthetic-secret' },
            updatedAt: null,
            keptAt: AT,
          });
        }
        await writeOne(store, {
          key: 'rooms/r1',
          body: { name: 'Closet' },
          updatedAt: AT,
          keptAt: AT,
        });
      });
      await withStore(db, OFFLINE_STORES.queue, 'readwrite', async (store) => {
        await writeOne(store, write());
      });
    } finally {
      db.close();
    }
    await openCopyFor(ALICE);
    const entities = await allEntities();
    const room = await getEntity('rooms/r1');
    expect(entities.map((entity) => entity.key)).toEqual(['rooms/r1']);
    expect(room?.body).toEqual({ name: 'Closet' });
    expect(await listQueue()).toEqual([expect.objectContaining(write())]);
  });

  it('opens the account’s own and says whose it is', async () => {
    expect(openFor()).toBeNull();
    await openCopyFor(ALICE);
    expect(openFor()).toBe(ALICE);
  });

  it('refuses a direct attempt to store a secret reveal', async () => {
    await openCopyFor(ALICE);
    await expect(
      putEntity({
        key: 'items/device/credentials',
        body: { secret: 'synthetic' },
        updatedAt: null,
        keptAt: AT,
      }),
    ).rejects.toThrow('This route cannot be kept offline');
    expect(await getEntity('items/device/credentials')).toBeNull();
    expect(await allEntities()).toEqual([]);
  });

  it('deletes what one account kept before opening another’s', async () => {
    await openCopyFor(ALICE);
    await putEntity({
      key: 'rooms/r1',
      body: { room: { name: 'Closet' } },
      updatedAt: AT,
      keptAt: AT,
    });
    await openCopyFor(BOB);
    expect(openFor()).toBe(BOB);
    expect(await getEntity('rooms/r1')).toBeNull();
    // Alice's copy is gone rather than merely closed: opening hers again finds nothing.
    await openCopyFor(ALICE);
    expect(await getEntity('rooms/r1')).toBeNull();
  });

  it('removes a copy another account left on the device, whether or not this page saw it go', async () => {
    // Alice's copy exists on disk, but this page never opened it: the
    // browser was closed, or her session ended while the phone was away.
    const left = await openOfflineDb(ALICE);
    try {
      await withStore(left, OFFLINE_STORES.entities, 'readwrite', async (store) => {
        await writeOne(store, {
          key: 'rooms/r1',
          body: { name: 'Hers' },
          updatedAt: AT,
          keptAt: AT,
        });
      });
    } finally {
      left.close();
    }
    await openCopyFor(BOB);
    const listed = await indexedDB.databases();
    const names = listed.map((info) => info.name);
    expect(names).not.toContain(`${OFFLINE_DB_PREFIX}${ALICE}`);
    expect(names).toContain(`${OFFLINE_DB_PREFIX}${BOB}`);
    expect(await getEntity('rooms/r1')).toBeNull();
  });

  it('leaves the copy alone when the same account opens it again', async () => {
    await openCopyFor(ALICE);
    await putEntity({ key: 'rooms/r1', body: { room: {} }, updatedAt: AT, keptAt: AT });
    await openCopyFor(ALICE);
    expect(await getEntity('rooms/r1')).not.toBeNull();
  });

  it('answers "nothing kept" with no copy open, rather than failing', async () => {
    expect(await getEntity('rooms/r1')).toBeNull();
    expect(await allEntities()).toEqual([]);
    expect(await listQueue()).toEqual([]);
    expect(await blobsOf('p1')).toEqual([]);
    expect(await getBlob('photos/x/thumb')).toBeNull();
    const meta = await readMeta();
    expect(meta.kept).toEqual([]);
    // A write with nowhere to go changes nothing and says nothing.
    await putEntity({ key: 'rooms/r1', body: {}, updatedAt: null, keptAt: AT });
    expect(await getEntity('rooms/r1')).toBeNull();
  });

  it('refuses to queue a change when there is nowhere to keep it', async () => {
    await expect(enqueue(write())).rejects.toThrow(/no offline copy/u);
  });
});

describe('kept reads', () => {
  it('keeps a read and reads it back with its version', async () => {
    await openCopyFor(ALICE);
    await putEntity({
      key: 'rooms/r1',
      body: { room: { name: 'Closet' } },
      updatedAt: AT,
      keptAt: AT,
    });
    expect(await getEntity('rooms/r1')).toEqual({
      key: 'rooms/r1',
      body: { room: { name: 'Closet' } },
      updatedAt: AT,
      keptAt: AT,
    });
    expect(await getEntity('rooms/other')).toBeNull();
  });

  it('drops one read, and everything beneath a node', async () => {
    await openCopyFor(ALICE);
    for (const key of ['rooms/r1', 'rooms/r1/notes', 'rooms/r1/photos', 'rooms/r2']) {
      await putEntity({ key, body: {}, updatedAt: null, keptAt: AT });
    }
    await dropEntity('rooms/r2');
    expect(await getEntity('rooms/r2')).toBeNull();
    await dropEntitiesUnder('rooms/r1');
    expect(await getEntity('rooms/r1')).toBeNull();
    expect(await getEntity('rooms/r1/notes')).toBeNull();
    // The negative: a key that merely starts with the same letters stays.
    await putEntity({ key: 'rooms/r10', body: {}, updatedAt: null, keptAt: AT });
    await dropEntitiesUnder('rooms/r1');
    expect(await getEntity('rooms/r10')).not.toBeNull();
  });
});

describe('the queue', () => {
  it('numbers writes in the order they were made and gives them back that way', async () => {
    await openCopyFor(ALICE);
    const first = await enqueue(write({ path: '/api/rooms/r1' }));
    const second = await enqueue(write({ path: '/api/rooms/r2' }));
    expect(second).toBeGreaterThan(first);
    const queue = await listQueue();
    expect(queue.map((entry) => entry.path)).toEqual(['/api/rooms/r1', '/api/rooms/r2']);
  });

  it('replaces a write in place and takes one out', async () => {
    await openCopyFor(ALICE);
    const id = await enqueue(write());
    await updateQueued({ ...write(), id, status: 'failed', lastError: 'Refused' });
    const [stored] = await listQueue();
    expect(stored?.status).toBe('failed');
    expect(stored?.lastError).toBe('Refused');
    await dequeue(id);
    expect(await listQueue()).toEqual([]);
  });
});

describe('blobs', () => {
  it('keeps pictures per property and drops them per property', async () => {
    await openCopyFor(ALICE);
    await putBlob({
      key: 'photos/a/thumb',
      blob: new Blob(['a']),
      propertyId: 'p1',
      sizeBytes: 1,
    });
    await putBlob({
      key: 'photos/b/thumb',
      blob: new Blob(['bb']),
      propertyId: 'p2',
      sizeBytes: 2,
    });
    const held = await blobsOf('p1');
    expect(held.map((entry) => entry.key)).toEqual(['photos/a/thumb']);
    expect(await getBlob('photos/a/thumb')).not.toBeNull();
    await dropBlobsOf('p1');
    expect(await getBlob('photos/a/thumb')).toBeNull();
    // The other property's pictures are untouched.
    expect(await getBlob('photos/b/thumb')).not.toBeNull();
  });
});

describe('what the copy knows about itself', () => {
  it('starts empty and remembers what is kept, newest first', async () => {
    await openCopyFor(ALICE);
    expect(await readMeta()).toEqual({ key: OFFLINE_META_KEY, kept: [], syncedAt: null });
    await rememberKept(kept({ propertyId: 'p1' }));
    await rememberKept(kept({ propertyId: 'p2', name: 'Yard' }));
    const both = await readMeta();
    expect(both.kept.map((entry) => entry.propertyId)).toEqual(['p2', 'p1']);
    // Keeping one again replaces it rather than listing it twice.
    await rememberKept(kept({ propertyId: 'p1', name: 'Depot 2' }));
    const meta = await readMeta();
    expect(meta.kept).toHaveLength(2);
    expect(meta.kept[0]?.name).toBe('Depot 2');
    await forgetKept('p1');
    const left = await readMeta();
    expect(left.kept.map((entry) => entry.propertyId)).toEqual(['p2']);
  });

  it('records when the manifest last ran', async () => {
    await openCopyFor(ALICE);
    await writeMeta({ key: OFFLINE_META_KEY, kept: [], syncedAt: AT });
    const stored = await readMeta();
    expect(stored.syncedAt).toBe(AT);
  });
});
