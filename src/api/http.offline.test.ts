// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { allEntities, getEntity, listQueue, putEntity } from '../offline/store.ts';
import { failingFetch, withOfflineCopy } from '../test-utils/offline.ts';
import { apiRequest, NO_CONTENT } from './http.ts';
import type { OfflineWrite } from '../offline/queue.ts';

// What `apiRequest` does when there is no connection: answer a read from the
// copy this device kept, and put a write in the queue — but only a write
// whose caller said what it means offline. Everything else still fails, and
// says so, because a report or a token really does need the server.
//
// It lives beside http.test.ts rather than in it: these need IndexedDB, and
// loading fake-indexeddb into the file that tests the plain fetch wrapper
// would put a store under tests that are about not having one.

const AT = '2026-09-07T09:00:00.000Z';
const roomSchema = z.object({ room: z.object({ id: z.string(), name: z.string() }) });

/** What renaming the fixture room means to the copy on the device. */
const RENAME: OfflineWrite = {
  effect: 'update',
  entity: 'rooms/r1',
  holder: 'room',
  row: { name: 'Plant room' },
};

/** A browser that knows it has no connection. */
function pretendOffline(): void {
  vi.stubGlobal('navigator', { onLine: false });
}

withOfflineCopy();

describe('reads with no connection', () => {
  it.each([
    '/api/items/device/credentials',
    '/api/properties/property/access',
    '/api/vault/entry/reveal',
  ])('reveals %s online without keeping its plaintext', async (path) => {
    const body = { secret: 'synthetic-reveal-must-not-persist' };
    const parser = z.object({ secret: z.string() });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(Response.json(body))),
    );
    await expect(apiRequest(path, parser)).resolves.toEqual(body);
    expect(await allEntities()).toEqual([]);
    vi.stubGlobal('fetch', failingFetch());
    await expect(apiRequest(path, parser)).rejects.toThrow('Failed to fetch');
  });

  it('keeps a read that succeeds, with the version its next write will quote', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          Response.json(
            { room: { id: 'r1', name: 'Closet' } },
            { status: HTTP_STATUS.OK, headers: { ETag: `"${AT}"` } },
          ),
        ),
      ),
    );
    await apiRequest('/api/rooms/r1', roomSchema);
    // The copy is written after the caller has its answer, so it is awaited here.
    await vi.waitFor(async () => {
      expect(await getEntity('rooms/r1')).toEqual({
        key: 'rooms/r1',
        body: { room: { id: 'r1', name: 'Closet' } },
        updatedAt: AT,
        keptAt: expect.any(String),
      });
    });
  });

  it('answers from the copy when the request cannot be sent', async () => {
    await putEntity({
      key: 'rooms/r1',
      body: { room: { id: 'r1', name: 'Closet' } },
      updatedAt: AT,
      keptAt: AT,
    });
    const fetchMock = failingFetch();
    vi.stubGlobal('fetch', fetchMock);
    await expect(apiRequest('/api/rooms/r1', roomSchema)).resolves.toEqual({
      room: { id: 'r1', name: 'Closet' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not even try when the browser says there is no connection', async () => {
    await putEntity({
      key: 'rooms/r1',
      body: { room: { id: 'r1', name: 'Closet' } },
      updatedAt: AT,
      keptAt: AT,
    });
    pretendOffline();
    const fetchMock = failingFetch();
    vi.stubGlobal('fetch', fetchMock);
    await expect(apiRequest('/api/rooms/r1', roomSchema)).resolves.toEqual({
      room: { id: 'r1', name: 'Closet' },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails as it always did when nothing of it was kept', async () => {
    vi.stubGlobal('fetch', failingFetch());
    await expect(apiRequest('/api/rooms/never-visited', roomSchema)).rejects.toThrow(
      'Failed to fetch',
    );
  });

  it('lets an abort be an abort rather than answering from the copy', async () => {
    await putEntity({ key: 'rooms/r1', body: { room: {} }, updatedAt: null, keptAt: AT });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new DOMException('The user aborted a request.', 'AbortError'))),
    );
    await expect(apiRequest('/api/rooms/r1', roomSchema)).rejects.toThrow(/aborted/u);
  });
});

describe('writes with no connection', () => {
  it('queues a write that says what it means offline, and answers with what it becomes', async () => {
    await putEntity({
      key: 'rooms/r1',
      body: { room: { id: 'r1', name: 'Closet' } },
      updatedAt: AT,
      keptAt: AT,
    });
    vi.stubGlobal('fetch', failingFetch());
    const answer = await apiRequest('/api/rooms/r1', roomSchema, {
      method: 'PATCH',
      body: { name: 'Plant room' },
      offline: RENAME,
    });
    expect(answer.room.name).toBe('Plant room');
    const [queued] = await listQueue();
    expect(queued?.method).toBe('PATCH');
    expect(queued?.path).toBe('/api/rooms/r1');
    expect(queued?.ifMatch).toBe(AT);
  });

  it('answers a queued delete with nothing, as the route does', async () => {
    await putEntity({ key: 'rooms/r1', body: { room: {} }, updatedAt: AT, keptAt: AT });
    vi.stubGlobal('fetch', failingFetch());
    await expect(
      apiRequest('/api/rooms/r1', NO_CONTENT, {
        method: 'DELETE',
        offline: { effect: 'delete', entity: 'rooms/r1', holder: 'room', row: {} },
      }),
    ).resolves.toBeUndefined();
    expect(await listQueue()).toHaveLength(1);
  });

  it('refuses a write that has no offline meaning, and queues nothing', async () => {
    vi.stubGlobal('fetch', failingFetch());
    await expect(
      apiRequest('/api/reports/x', NO_CONTENT, { method: 'POST', body: {} }),
    ).rejects.toThrow('Failed to fetch');
    expect(await listQueue()).toEqual([]);
  });

  it('sends a write normally when the connection is there', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(Response.json({ room: { id: 'r1', name: 'Plant room' } })),
    );
    vi.stubGlobal('fetch', fetchMock);
    const answer = await apiRequest('/api/rooms/r1', roomSchema, {
      method: 'PATCH',
      body: { name: 'Plant room' },
      offline: RENAME,
    });
    expect(answer.room.name).toBe('Plant room');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await listQueue()).toEqual([]);
  });
});
