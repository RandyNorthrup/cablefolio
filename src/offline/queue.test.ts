// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import 'fake-indexeddb/auto';
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  API_ERROR,
  HTTP_STATUS,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
} from '../../shared/constants.ts';
import {
  OFFLINE_QUEUE_LOCK,
  OFFLINE_RETRY_BASE_DELAY_MS,
  OFFLINE_RETRY_MAX_ATTEMPTS,
} from './constants.ts';
import {
  backoffMs,
  discardQueued,
  drainQueue,
  entityKeyFor,
  keepMine,
  newClientId,
  queuedUpload,
  queueWrite,
  retryQueued,
  splitForm,
  takeTheirs,
} from './queue.ts';
import { offlineState, resetOfflineState } from './state.ts';
import { dropCopy, getEntity, listQueue, openCopyFor, putEntity, updateQueued } from './store.ts';
import type { OfflineWrite } from './queue.ts';

// What happens to an edit made with no signal: it goes in the queue, the
// page shows it at once, and it is sent — once — when the signal is back.

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const AT = '2026-09-07T09:00:00.000Z';
const LATER = '2026-09-07T10:00:00.000Z';

const RENAME: OfflineWrite = {
  effect: 'update',
  entity: 'rooms/r1',
  holder: 'room',
  row: { name: 'Plant room' },
};

/** The room's own read, as `apiRequest` would have kept it. */
async function keepRoom(): Promise<void> {
  await putEntity({
    key: 'rooms/r1',
    body: {
      room: { id: 'r1', name: 'Closet', floor: '1', updatedAt: AT },
      items: [{ id: 'i1', name: 'Old' }],
      path: [],
    },
    updatedAt: AT,
    keptAt: AT,
  });
}

/** The office's own read, kept beside the closet's; a write to it waits on nothing. */
async function keepOffice(): Promise<void> {
  await putEntity({
    key: 'rooms/r2',
    body: { room: { id: 'r2', name: 'Office', floor: '1', updatedAt: AT }, items: [], path: [] },
    updatedAt: AT,
    keptAt: AT,
  });
}

function reply(status: number, body: unknown): Response {
  return body === undefined ? new Response(null, { status }) : Response.json(body, { status });
}

/**
 * A signal on which the closet's own route fails and everything else lands.
 * The array it returns fills with the paths that were tried, in order.
 */
function closetFails(): string[] {
  const seen: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      seen.push(url);
      return Promise.resolve(
        url === '/api/rooms/r1'
          ? reply(HTTP_STATUS.SERVICE_UNAVAILABLE, { error: 'internal_error' })
          : reply(HTTP_STATUS.OK, {}),
      );
    }),
  );
  return seen;
}

/** A signal on which everything lands. The array it returns fills with what was sent. */
function everythingLands(): { url: string; init: RequestInit }[] {
  const sent: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit) => {
      sent.push({ url, init });
      return Promise.resolve(reply(HTTP_STATUS.OK, { room: {} }));
    }),
  );
  return sent;
}

/** One rename of the closet, waiting to be sent. */
async function queueRename(): Promise<void> {
  await queueWrite(
    { method: 'PATCH', path: '/api/rooms/r1', body: { name: 'A' }, form: undefined },
    RENAME,
  );
}

/** A rename followed by a device added to the same room: two writes, in order. */
async function queueTwo(): Promise<void> {
  await queueRename();
  await queueWrite(
    { method: 'POST', path: '/api/rooms/r1/items', body: { id: 'i2' }, form: undefined },
    { effect: 'create', entity: 'items/i2', holder: 'item', row: { id: 'i2' } },
  );
}

beforeEach(async () => {
  resetOfflineState();
  await openCopyFor(USER);
});

afterEach(async () => {
  await dropCopy();
  vi.unstubAllGlobals();
});

describe('entityKeyFor', () => {
  it('names a node by its type and id, and drops the query string', () => {
    expect(entityKeyFor('/api/rooms/r1')).toBe('rooms/r1');
    expect(entityKeyFor('/api/rooms/r1/photos?archived=1')).toBe('rooms/r1/photos');
    expect(entityKeyFor('/api/clients')).toBe('clients');
  });
});

describe('newClientId', () => {
  it('makes ids of the shape the Worker generates, and no two the same', () => {
    const id = newClientId();
    expect(id).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/u);
    expect(newClientId()).not.toBe(id);
  });
});

describe('splitForm', () => {
  it('separates the text parts from the files, keeping each file’s name', () => {
    const form = new FormData();
    form.set('caption', 'Front');
    form.set('file', new Blob(['x']), 'photo.jpg');
    const { text, files } = splitForm(form);
    expect(text).toEqual({ caption: 'Front' });
    expect(files).toHaveLength(1);
    expect(files[0]?.field).toBe('file');
    expect(files[0]?.filename).toBe('photo.jpg');
  });
});

describe('backoffMs', () => {
  it('doubles from the first wait and stops at the ceiling', () => {
    expect(backoffMs(1)).toBe(OFFLINE_RETRY_BASE_DELAY_MS);
    expect(backoffMs(2)).toBe(OFFLINE_RETRY_BASE_DELAY_MS * 2);
    expect(backoffMs(3)).toBe(OFFLINE_RETRY_BASE_DELAY_MS * 4);
    // Far enough out, the wait stops growing rather than reaching for days.
    expect(backoffMs(50)).toBe(backoffMs(60));
    expect(backoffMs(50)).toBeLessThan(OFFLINE_RETRY_BASE_DELAY_MS * 2 ** 49);
  });
});

describe('queueWrite', () => {
  it('shows an edit in the kept copy at once and answers what it will become', async () => {
    await keepRoom();
    const answer = (await queueWrite(
      { method: 'PATCH', path: '/api/rooms/r1', body: { name: 'Plant room' }, form: undefined },
      RENAME,
    )) as { room: { id: string; name: string; floor: string; updatedAt: string } };
    // The reply is the row as it was, with the edit over it and a new stamp.
    expect(answer.room.name).toBe('Plant room');
    expect(answer.room.floor).toBe('1');
    expect(answer.room.updatedAt).not.toBe(AT);
    // The page reads the same thing from the copy.
    const kept = await getEntity('rooms/r1');
    const body = kept?.body as { room: { name: string }; items: unknown[] };
    expect(body.room.name).toBe('Plant room');
    // Everything else the read carried is still there.
    expect(body.items).toHaveLength(1);
    expect(offlineState().queued).toBe(1);
    expect(offlineState().queuedEver).toBe(1);
  });

  it('sends the version the edit was made against, so a stale replay is refused', async () => {
    await keepRoom();
    await queueWrite(
      { method: 'PATCH', path: '/api/rooms/r1', body: { name: 'Plant room' }, form: undefined },
      RENAME,
    );
    const [queued] = await listQueue();
    expect(queued?.ifMatch).toBe(AT);
    expect(queued?.idempotencyKey).toMatch(/^[\da-f-]{36}$/u);
    expect(queued?.status).toBe('queued');
  });

  it('appends a create to the list it belongs to and files it under its own id', async () => {
    await keepRoom();
    const answer = (await queueWrite(
      { method: 'POST', path: '/api/rooms/r1/items', body: { id: 'i2' }, form: undefined },
      {
        effect: 'create',
        entity: 'items/i2',
        holder: 'item',
        row: { id: 'i2', name: 'New switch', updatedAt: LATER },
        list: { entity: 'rooms/r1', key: 'items' },
      },
    )) as { item: { id: string } };
    expect(answer.item.id).toBe('i2');
    const parent = await getEntity('rooms/r1');
    const room = parent?.body as { items: { id: string }[] };
    expect(room.items.map((item) => item.id)).toEqual(['i1', 'i2']);
    const made = await getEntity('items/i2');
    expect(made?.body).toEqual({ item: { id: 'i2', name: 'New switch', updatedAt: LATER } });
    // The queued write names what it created, so a later edit of it replays after.
    const [queued] = await listQueue();
    expect(queued?.createdIds).toEqual(['i2']);
  });

  it('removes a delete from the copy and from its parent’s list, and answers nothing', async () => {
    await keepRoom();
    await putEntity({ key: 'items/i1', body: { item: { id: 'i1' } }, updatedAt: AT, keptAt: AT });
    const answer = await queueWrite(
      { method: 'DELETE', path: '/api/items/i1', body: undefined, form: undefined },
      {
        effect: 'delete',
        entity: 'items/i1',
        holder: 'item',
        row: {},
        list: { entity: 'rooms/r1', key: 'items' },
      },
    );
    expect(answer).toBeUndefined();
    expect(await getEntity('items/i1')).toBeNull();
    const parent = await getEntity('rooms/r1');
    const room = parent?.body as { items: unknown[] };
    expect(room.items).toEqual([]);
  });

  it('keeps an upload’s bytes so it survives a reload', async () => {
    const form = new FormData();
    form.set('caption', 'Front');
    form.set('file', new Blob(['bytes']), 'photo.jpg');
    await queueWrite(
      { method: 'POST', path: '/api/rooms/r1/photos', body: undefined, form },
      { effect: 'create', entity: 'photos/p1', holder: 'photo', row: { id: 'p1' } },
    );
    const [queued] = await listQueue();
    expect(queued?.form).toEqual({ caption: 'Front' });
    expect(queued?.files).toHaveLength(1);
    expect(queued?.files[0]?.field).toBe('file');
    expect(queued?.files[0]?.filename).toBe('photo.jpg');
    // The bytes go into the store with the rest of the write, so the upload
    // is replayed from there rather than from a page long since closed.
    // jsdom's structured clone does not reproduce a Blob the way a browser
    // does, so what comes back is checked for shape here and the bytes
    // themselves are proved end to end in e2e/offline.spec.ts.
    expect(queued?.files[0]?.blob).toBeDefined();
  });
});

describe('queuedUpload', () => {
  it('answers the bytes still waiting for a node, and nothing for anything else', async () => {
    const form = new FormData();
    form.set('caption', 'Front');
    form.set('thumb', new Blob(['small']), 'thumb.jpg');
    form.set('file', new Blob(['whole']), 'photo.jpg');
    await queueWrite(
      { method: 'POST', path: '/api/rooms/r1/photos', body: undefined, form },
      { effect: 'create', entity: 'photos/p1', holder: 'photo', row: { id: 'p1' } },
    );
    const waiting = await queuedUpload('photos/p1');
    expect(waiting?.map((file) => file.field).toSorted()).toEqual(['file', 'thumb']);
    // A photo nobody queued, and a queued write that carries no bytes at
    // all, both answer "nothing waiting" rather than an empty list that
    // would read as an upload with no picture in it.
    expect(await queuedUpload('photos/p2')).toBeNull();
    await queueWrite(
      { method: 'PATCH', path: '/api/rooms/r1', body: { name: 'A' }, form: undefined },
      RENAME,
    );
    expect(await queuedUpload('rooms/r1')).toBeNull();
  });
});

describe('drainQueue', () => {
  it('sends the queue in order, with the headers that make a replay safe', async () => {
    await keepRoom();
    const sent = everythingLands();
    await queueTwo();
    expect(await drainQueue()).toBe(2);
    expect(sent.map((entry) => entry.url)).toEqual(['/api/rooms/r1', '/api/rooms/r1/items']);
    const headers = new Headers(sent[0]?.init.headers);
    expect(headers.get(IF_MATCH_HEADER)).toBe(`"${AT}"`);
    expect(headers.get(IDEMPOTENCY_KEY_HEADER)).toMatch(/^[\da-f-]{36}$/u);
    expect(await listQueue()).toEqual([]);
    expect(offlineState().queued).toBe(0);
    expect(offlineState().syncedAt).not.toBeNull();
  });

  it('holds a write behind one it depends on that did not land, so the order is kept', async () => {
    await keepRoom();
    const seen = closetFails();
    await queueTwo();
    expect(await drainQueue()).toBe(0);
    // The item goes into the room the rename is about: it waits.
    expect(seen).toEqual(['/api/rooms/r1']);
    const queue = await listQueue();
    expect(queue).toHaveLength(2);
    expect(queue[0]?.status).toBe('queued');
    expect(queue[0]?.attempts).toBe(1);
    expect(queue[0]?.nextAttemptAt).not.toBe('');
    expect(queue[1]?.attempts).toBe(0);
  });

  it('sends a write that depends on nothing waiting, past a failed, a conflicting, and a backing-off one', async () => {
    await keepRoom();
    await keepOffice();
    const seen = closetFails();
    // A rename of r1 (will back off), a device made in r1 (depends on it), a
    // note on r2 (depends on nothing), then a second edit of r1 (depends on
    // the first), a device made in the new device (depends on its create).
    await queueTwo();
    await queueWrite(
      { method: 'POST', path: '/api/rooms/r2/notes', body: { body: 'Fine' }, form: undefined },
      { effect: 'create', entity: 'notes/n1', holder: 'note', row: { id: 'n1' } },
    );
    await queueWrite(
      { method: 'PATCH', path: '/api/rooms/r1', body: { floor: '2' }, form: undefined },
      { ...RENAME, row: { floor: '2' } },
    );
    await queueWrite(
      { method: 'POST', path: '/api/items/i2/children', body: { id: 'i3' }, form: undefined },
      { effect: 'create', entity: 'items/i3', holder: 'item', row: { id: 'i3' } },
    );
    expect(await drainQueue()).toBe(1);
    expect(seen).toEqual(['/api/rooms/r1', '/api/rooms/r2/notes']);
    const queue = await listQueue();
    expect(queue.map((write) => write.path)).toEqual([
      '/api/rooms/r1',
      '/api/rooms/r1/items',
      '/api/rooms/r1',
      '/api/items/i2/children',
    ]);
    // Only the write that was tried spent an attempt.
    expect(queue.map((write) => write.attempts)).toEqual([1, 0, 0, 0]);
  });

  it('ends the round when the connection is gone, spending nobody’s attempts', async () => {
    await keepRoom();
    await keepOffice();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    await queueWrite(
      { method: 'PATCH', path: '/api/rooms/r1', body: { name: 'A' }, form: undefined },
      RENAME,
    );
    await queueWrite(
      { method: 'PATCH', path: '/api/rooms/r2', body: { name: 'B' }, form: undefined },
      { ...RENAME, entity: 'rooms/r2', row: { name: 'B' } },
    );
    expect(await drainQueue()).toBe(0);
    expect((globalThis.fetch as unknown as { mock: { calls: unknown[] } }).mock.calls).toHaveLength(
      1,
    );
    const queue = await listQueue();
    expect(queue.map((write) => write.attempts)).toEqual([0, 0]);
    expect(queue.map((write) => write.status)).toEqual(['queued', 'queued']);
    expect(queue[0]?.lastError).toBe('Failed to fetch');
    // However long the connection stays away, the change is still waiting for it.
    for (let round = 0; round < OFFLINE_RETRY_MAX_ATTEMPTS; round += 1) {
      expect(await drainQueue()).toBe(0);
    }
    expect(offlineState().queued).toBe(2);
    expect(offlineState().failed).toBe(0);
  });

  it('sends again a change left half sent by an app that was closed', async () => {
    await keepRoom();
    const sent = everythingLands();
    await queueRename();
    const [write] = await listQueue();
    assert(write !== undefined);
    await updateQueued({ ...write, status: 'sending' });
    expect(await drainQueue()).toBe(1);
    // Under the key it had, so a first send that did arrive is not repeated.
    expect(new Headers(sent[0]?.init.headers).get(IDEMPOTENCY_KEY_HEADER)).toBe(
      write.idempotencyKey,
    );
    expect(await listQueue()).toEqual([]);
  });

  it('leaves the queue to another tab that is already sending it', async () => {
    await keepRoom();
    const sent = everythingLands();
    await queueRename();
    let held = true;
    const request = vi.fn(
      async (_name: string, _options: LockOptions, work: (lock: object | null) => unknown) =>
        await work(held ? null : {}),
    );
    vi.stubGlobal('navigator', { onLine: true, locks: { request } });
    expect(await drainQueue()).toBe(0);
    expect(sent).toEqual([]);
    expect(offlineState().queued).toBe(1);
    held = false;
    expect(await drainQueue()).toBe(1);
    expect(request).toHaveBeenCalledWith(
      OFFLINE_QUEUE_LOCK,
      { ifAvailable: true },
      expect.any(Function),
    );
  });

  it('waits longer each time the server turns it away, then gives up and says why', async () => {
    await keepRoom();
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(reply(HTTP_STATUS.SERVICE_UNAVAILABLE, { message: 'Try again shortly' })),
      ),
    );
    await queueWrite(
      { method: 'PATCH', path: '/api/rooms/r1', body: { name: 'A' }, form: undefined },
      RENAME,
    );
    // Only the clock is faked: fake-indexeddb runs its own transactions on
    // real timers, and freezing those would stop the store answering at all.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      for (let attempt = 1; attempt < OFFLINE_RETRY_MAX_ATTEMPTS; attempt += 1) {
        expect(await drainQueue()).toBe(0);
        const [waiting] = await listQueue();
        expect(waiting?.status, `attempt ${String(attempt)}`).toBe('queued');
        expect(waiting?.attempts).toBe(attempt);
        // Until its wait is up, another drain does not even try it.
        const tries = (globalThis.fetch as unknown as { mock: { calls: unknown[] } }).mock.calls
          .length;
        expect(await drainQueue()).toBe(0);
        expect(
          (globalThis.fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length,
        ).toBe(tries);
        vi.setSystemTime(Date.now() + backoffMs(attempt) + 1);
      }
      await drainQueue();
    } finally {
      vi.useRealTimers();
    }
    const [failed] = await listQueue();
    expect(failed?.status).toBe('failed');
    expect(failed?.attempts).toBe(OFFLINE_RETRY_MAX_ATTEMPTS);
    expect(failed?.lastError).toBe('Try again shortly');
    expect(offlineState().failed).toBe(1);
    expect(offlineState().queued).toBe(0);
  });

  it('marks a refusal the server will repeat as failed at once', async () => {
    await keepRoom();
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          reply(HTTP_STATUS.BAD_REQUEST, {
            error: API_ERROR.VALIDATION,
            message: 'VLAN 10 is already on this property',
          }),
        ),
      ),
    );
    await queueWrite(
      { method: 'PATCH', path: '/api/rooms/r1', body: { name: 'A' }, form: undefined },
      RENAME,
    );
    await drainQueue();
    const [failed] = await listQueue();
    expect(failed?.status).toBe('failed');
    expect(failed?.attempts).toBe(0);
    expect(failed?.lastError).toBe('VLAN 10 is already on this property');
  });

  it('keeps the server’s copy beside a write the row moved under', async () => {
    await keepRoom();
    const current = { id: 'r1', name: 'Somebody else’s name', updatedAt: LATER };
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          reply(HTTP_STATUS.PRECONDITION_FAILED, {
            error: API_ERROR.STALE,
            message: 'This was changed elsewhere since you last read it',
            current,
          }),
        ),
      ),
    );
    await queueWrite(
      { method: 'PATCH', path: '/api/rooms/r1', body: { name: 'Plant room' }, form: undefined },
      RENAME,
    );
    await drainQueue();
    const [conflict] = await listQueue();
    expect(conflict?.status).toBe('conflict');
    expect(conflict?.serverCurrent).toEqual(current);
    expect(conflict?.mine).toEqual({ name: 'Plant room' });
    expect(offlineState().conflicts).toBe(1);
    // A conflict is not retried on its own: only a person settles it.
    await drainQueue();
    const still = await listQueue();
    expect(still[0]?.status).toBe('conflict');
  });
});

/** A queue holding one write the server refused as stale. */
async function withConflict(): Promise<number> {
  await keepRoom();
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(
        reply(HTTP_STATUS.PRECONDITION_FAILED, {
          error: API_ERROR.STALE,
          message: 'stale',
          current: { id: 'r1', name: 'Theirs', updatedAt: LATER },
        }),
      ),
    ),
  );
  await queueWrite(
    { method: 'PATCH', path: '/api/rooms/r1', body: { name: 'Mine' }, form: undefined },
    RENAME,
  );
  await drainQueue();
  const queue = await listQueue();
  return queue[0]?.id ?? 0;
}

describe('settling a conflict', () => {
  it('"Keep mine" sends the edit again against the version the server has now', async () => {
    const id = await withConflict();
    const sent: RequestInit[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => {
        sent.push(init);
        return Promise.resolve(reply(HTTP_STATUS.OK, { room: {} }));
      }),
    );
    await keepMine(id);
    expect(new Headers(sent[0]?.headers).get(IF_MATCH_HEADER)).toBe(`"${LATER}"`);
    expect(await listQueue()).toEqual([]);
    expect(offlineState().conflicts).toBe(0);
  });

  it('"Take theirs" drops the edit and the copy showing it', async () => {
    const id = await withConflict();
    await takeTheirs(id);
    expect(await listQueue()).toEqual([]);
    // The copy that was showing the edit goes with it, so the next read is the server's.
    expect(await getEntity('rooms/r1')).toBeNull();
    expect(offlineState().conflicts).toBe(0);
  });

  it('discards a write by number, and does nothing for a number that is not there', async () => {
    const id = await withConflict();
    await discardQueued(id + 1000);
    expect(await listQueue()).toHaveLength(1);
    await discardQueued(id);
    expect(await listQueue()).toEqual([]);
    await expect(keepMine(id)).resolves.toBeUndefined();
    await expect(retryQueued(id)).resolves.toBeUndefined();
  });
});

describe('offline naming paths', () => {
  it('updates IDs and names in descendant paths while preserving unrelated entries and versions', async () => {
    const roomId = '11111111-1111-4111-8111-111111111111';
    const itemId = '22222222-2222-4222-8222-222222222222';
    const roomPath = { type: 'room', id: roomId, name: 'Old room', identifier: 'RM01' };
    const itemPath = { type: 'item', id: itemId, name: 'Switch', identifier: 'SW01', port: 13 };
    await putEntity({
      key: `rooms/${roomId}`,
      body: {
        room: { id: roomId, name: 'Old room', identifier: 'RM01', updatedAt: AT },
        path: [roomPath],
      },
      updatedAt: AT,
      keptAt: AT,
    });
    await putEntity({
      key: `items/${itemId}`,
      body: { path: [roomPath, itemPath] },
      updatedAt: AT,
      keptAt: AT,
    });
    const unrelated = { ...roomPath, type: 'property' };
    await putEntity({ key: 'unrelated', body: { path: [unrelated] }, updatedAt: AT, keptAt: AT });
    const row = { name: 'New room', identifier: 'ROOM-X' };
    await queueWrite(
      { method: 'PATCH', path: `/api/rooms/${roomId}`, body: row, form: undefined },
      { effect: 'update', entity: `rooms/${roomId}`, holder: 'room', row },
    );
    const descendant = await getEntity(`items/${itemId}`);
    expect(descendant).toMatchObject({
      updatedAt: AT,
      body: { path: [{ ...roomPath, ...row }, itemPath] },
    });
    expect(await getEntity('unrelated')).toMatchObject({ body: { path: [unrelated] } });
    const queued = await listQueue();
    expect(queued[0]?.body).toEqual(row);
    expect(queued[0]?.ifMatch).toBe(AT);
  });
});

describe('offline list edits', () => {
  it('uses the prior list row and its version when no detail was cached', async () => {
    const before = { id: 'rec-list', name: 'Contract', value: 'old', updatedAt: AT };
    await putEntity({
      key: 'properties/p1/records',
      body: { records: [before] },
      updatedAt: null,
      keptAt: AT,
    });
    await queueWrite(
      { method: 'PATCH', path: '/api/records/rec-list', body: { value: 'new' }, form: undefined },
      {
        effect: 'update',
        entity: 'records/rec-list',
        holder: 'record',
        row: { value: 'new' },
        list: { entity: 'properties/p1/records', key: 'records' },
      },
    );
    expect(await getEntity('records/rec-list')).toMatchObject({
      body: { record: { id: before.id, name: before.name, value: 'new' } },
    });
    const queued = await listQueue();
    expect(queued).toHaveLength(1);
    expect(queued[0]?.ifMatch).toBe(AT);
    expect(queued[0]?.body).toEqual({ value: 'new' });
    expect(await getEntity('properties/p1/records')).toMatchObject({
      body: { records: [{ id: before.id, name: before.name, value: 'new' }] },
    });
  });

  it('replaces one edited row and only removes it on delete, preserving unrelated rows', async () => {
    const before = { id: 'rec-1', name: 'Contract', value: 'old', updatedAt: AT };
    const other = { id: 'rec-2', name: 'Unrelated', value: 'keep', updatedAt: AT };
    await putEntity({ key: 'records/rec-1', body: { record: before }, updatedAt: AT, keptAt: AT });
    await putEntity({
      key: 'properties/p1/records',
      body: { records: [before, other] },
      updatedAt: null,
      keptAt: AT,
    });
    const list = { entity: 'properties/p1/records', key: 'records' };
    await queueWrite(
      { method: 'PATCH', path: '/api/records/rec-1', body: { value: 'new' }, form: undefined },
      { effect: 'update', entity: 'records/rec-1', holder: 'record', row: { value: 'new' }, list },
    );
    const edited = await getEntity('properties/p1/records');
    expect(edited?.body).toEqual({
      records: [{ ...before, value: 'new', updatedAt: expect.any(String) }, other],
    });
    await queueWrite(
      { method: 'DELETE', path: '/api/records/rec-1', body: undefined, form: undefined },
      { effect: 'delete', entity: 'records/rec-1', holder: 'record', row: {}, list },
    );
    expect(await getEntity('properties/p1/records')).toMatchObject({ body: { records: [other] } });
    expect(await getEntity('records/rec-1')).toBeNull();
  });
});
