// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import 'fake-indexeddb/auto';
import { QueryClientProvider } from '@tanstack/react-query';
import { renderHook, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { itemInputSchema } from '../../shared/schemas/item.ts';
import { itemDetailSchema } from '../../shared/schemas/responses.ts';
import { createQueryClient } from '../App.tsx';
import { ToastProvider, ToastRegion } from '../components/Toast.tsx';
import { getEntity, listQueue, putEntity } from '../offline/store.ts';
import { client, property, room } from '../test-utils/fixtures.ts';
import { failingFetch, withOfflineCopy } from '../test-utils/offline.ts';
import { useCreateDropBatch, useCreateItem } from './hooks.ts';
import type { DropBatchInput } from '../../shared/schemas/drop-batch.ts';
import type { ItemInput } from '../../shared/schemas/item.ts';

// Runs from a pattern with no signal. The batch route needs a connection
// only to name and number the runs, which `dropBatchRows` already does on
// the device; so with no signal the one request becomes one queued "Add
// run" per row. Online, nothing changes: the route is still what is called.
//
// It lives beside hooks.ts rather than in a component test because what is
// under test is the expansion — how many writes, in what order, with which
// ids — which a rendered form would only show second hand.

const ROOM = '33333333-3333-4333-8333-333333333333';
const AT = '2026-09-07T09:00:00.000Z';

const BATCH: DropBatchInput = {
  pattern: 'PP1-{n}',
  start: 1,
  count: 3,
  padding: 2,
  cableType: 'cat6',
  terminationType: 'rj45_keystone',
  lengthUnit: 'ft',
  fromNode: null,
  color: null,
  status: 'active',
};

/** The room's own read, as `apiRequest` kept it, holding the runs named. */
async function keepRoom(labels: readonly string[]): Promise<void> {
  await putEntity({
    key: `properties/${property.id}`,
    body: {
      property,
      rooms: [],
      path: [
        { type: 'client', id: client.id, name: client.name },
        { type: 'property', id: property.id, name: property.name },
      ],
    },
    updatedAt: AT,
    keptAt: AT,
  });
  await putEntity({
    key: `rooms/${ROOM}`,
    body: {
      room: { ...room, id: ROOM },
      rooms: [],
      racks: [],
      items: [],
      drops: labels.map((label, index) => ({ id: `d${String(index)}`, label })),
      path: [
        { type: 'client', id: client.id, name: client.name, identifier: client.identifier },
        { type: 'property', id: property.id, name: property.name, identifier: property.identifier },
        { type: 'room', id: ROOM, name: room.name, identifier: room.identifier },
      ],
    },
    updatedAt: AT,
    keptAt: AT,
  });
}

function wrapper({ children }: { readonly children: ReactNode }) {
  return createElement(
    QueryClientProvider,
    { client: createQueryClient() },
    // The region as well as the provider: what a write says about itself is
    // half of what is under test here.
    createElement(ToastProvider, null, children, createElement(ToastRegion)),
  );
}

function renderBatch() {
  return renderHook(() => useCreateDropBatch(ROOM), { wrapper }).result;
}

withOfflineCopy();

describe('runs from a pattern with no signal', () => {
  it('queues one create per run, in order, each naming its own id', async () => {
    await keepRoom([]);
    vi.stubGlobal('fetch', failingFetch());
    const batch = renderBatch();

    const answer = await batch.current.mutateAsync(BATCH);

    // The reply is the batch route's own shape, so the caller cannot tell.
    expect(answer.drops.map((made) => made.label)).toEqual(['PP1-01', 'PP1-02', 'PP1-03']);
    const queue = await listQueue();
    expect(queue).toHaveLength(BATCH.count);
    expect(queue.map((write) => write.path)).toEqual([
      `/api/rooms/${ROOM}/drops`,
      `/api/rooms/${ROOM}/drops`,
      `/api/rooms/${ROOM}/drops`,
    ]);
    // The single-run route, never the batch one: the server has no batch to
    // replay, and each run carries the id this device gave it.
    expect(queue.some((write) => write.path.endsWith('/batch'))).toBe(false);
    expect(queue.map((write) => (write.body as { label: string }).label)).toEqual([
      'PP1-01',
      'PP1-02',
      'PP1-03',
    ]);
    const ids = queue.map((write) => (write.body as { id: string }).id);
    expect(new Set(ids).size).toBe(BATCH.count);
    expect(new Set(queue.map((write) => write.idempotencyKey)).size).toBe(BATCH.count);
    expect(queue.map((write) => write.createdIds)).toEqual(ids.map((id) => [id]));
    expect(answer.drops.map((made) => made.id)).toEqual(ids);
  });

  it('shows the runs in the copy at once, on the room they were made in', async () => {
    await keepRoom([]);
    vi.stubGlobal('fetch', failingFetch());
    const batch = renderBatch();

    const answer = await batch.current.mutateAsync(BATCH);

    const kept = await getEntity(`rooms/${ROOM}`);
    const body = kept?.body as { drops: { label: string; roomId: string }[] };
    expect(body.drops.map((made) => made.label)).toEqual(['PP1-01', 'PP1-02', 'PP1-03']);
    expect(body.drops.every((made) => made.roomId === ROOM)).toBe(true);
    // Each run is also filed under its own id, the way "Add run" files one.
    for (const made of answer.drops) {
      await expect(getEntity(`drops/${made.id}`)).resolves.not.toBeNull();
    }
    await expect(getEntity('drops/never-made')).resolves.toBeNull();
  });

  it('refuses a label the room already has, in the route’s words, and queues nothing', async () => {
    await keepRoom(['PP1-02']);
    vi.stubGlobal('fetch', failingFetch());
    const batch = renderBatch();

    await expect(batch.current.mutateAsync(BATCH)).rejects.toThrow(
      'A run labeled PP1-02 already exists in this room',
    );
    expect(await listQueue()).toEqual([]);
    // The room's copy is untouched: nothing was shown that will never be sent.
    const kept = await getEntity(`rooms/${ROOM}`);
    expect((kept?.body as { drops: unknown[] }).drops).toHaveLength(1);
  });

  it('refuses an unknown parent before queuing any run', async () => {
    vi.stubGlobal('fetch', failingFetch());
    const batch = renderBatch();

    await expect(batch.current.mutateAsync(BATCH)).rejects.toThrow(
      'Keep the parent on this device',
    );

    expect(await listQueue()).toHaveLength(0);
  });

  it('says how many runs are waiting, in one notice rather than three', async () => {
    await keepRoom([]);
    vi.stubGlobal('fetch', failingFetch());
    const batch = renderBatch();

    await batch.current.mutateAsync(BATCH);

    const notice = await screen.findByText('Saved offline; will sync (3 runs)');
    expect(notice).toBeInTheDocument();
    expect(screen.queryAllByText(/will sync/u)).toHaveLength(1);
    // Not the online notice, and not the bare offline one either.
    expect(screen.queryByText('Runs added')).not.toBeInTheDocument();
    expect(screen.queryByText('Saved offline; will sync')).not.toBeInTheDocument();
  });

  it('says one run, not "1 runs", when the pattern makes a single one', async () => {
    await keepRoom([]);
    vi.stubGlobal('fetch', failingFetch());
    const batch = renderBatch();

    await batch.current.mutateAsync({ ...BATCH, count: 1 });

    expect(await screen.findByText('Saved offline; will sync (1 run)')).toBeInTheDocument();
  });

  it('still sends the one batch request when the connection is there', async () => {
    await keepRoom(['PP1-01']);
    const made = {
      id: '99999999-9999-4999-8999-999999999999',
      roomId: ROOM,
      cableId: 'CBL-0001',
      label: 'PP1-01',
      lengthValue: null,
      lengthUnit: 'ft',
      cableType: 'cat6',
      terminationType: 'rj45_keystone',
      fromLocationText: '',
      fromNode: null,
      toNode: null,
      color: null,
      status: 'active',
      testedOn: null,
      testResult: '',
      measuredLength: null,
      sortOrder: 0,
      createdAt: AT,
      updatedAt: AT,
    };
    const fetchMock = vi.fn((_url: string) =>
      Promise.resolve(Response.json({ drops: [made] }, { status: HTTP_STATUS.CREATED })),
    );
    vi.stubGlobal('fetch', fetchMock);
    const batch = renderBatch();

    // A label the copy already holds is no refusal online: only the server
    // decides then, and it may hold something this device has not read.
    const answer = await batch.current.mutateAsync({ ...BATCH, count: 1 });

    expect(answer.drops).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/rooms/${ROOM}/drops/batch`);
    expect(await listQueue()).toEqual([]);
  });
});

// A device added with no signal. What is under test is the row the queue shows
// before the server answers: it has to be a whole `Item`, because the copy on
// the device is read back through the same schema the route's reply goes
// through. An input carries neither the purchase fields (optional on create)
// nor the stock place (J2, set through its own route), so the row the create
// builds has to fill both in.

const DEVICE: ItemInput = itemInputSchema.parse({
  type: 'access_point',
  name: 'Offline AP',
  make: '',
  model: '',
  serial: '',
  ipAddress: '',
  macAddress: '',
  firmware: '',
  locationNote: '',
  details: {},
  extras: [],
});

describe('a device added with no signal', () => {
  it('keeps a whole device in the copy, readable on its own page', async () => {
    await keepRoom([]);
    vi.stubGlobal('fetch', failingFetch());
    const create = renderHook(() => useCreateItem({ roomId: ROOM }), { wrapper }).result;

    const answer = await create.current.mutateAsync(DEVICE);

    expect(answer.item.name).toBe('Offline AP');
    // Both gaps closed: a device is created on site, never in stock, and its
    // purchase is blank rather than absent.
    expect(answer.item).toMatchObject({ stockPlaceId: null, costCents: null, poNumber: '' });
    const kept = await getEntity(`items/${answer.item.id}`);
    const detail = itemDetailSchema.parse(kept?.body);
    expect(detail.item.roomId).toBe(ROOM);
    expect(detail.path.at(-1)).toMatchObject({ type: 'item', identifier: '' });
    expect(await listQueue()).toHaveLength(1);
  });
});
