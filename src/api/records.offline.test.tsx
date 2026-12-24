// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import 'fake-indexeddb/auto';
import { QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { recordInputSchema, recordListSchema, recordSchema } from '../../shared/schemas/record.ts';
import { createQueryClient } from '../App.tsx';
import { ToastProvider } from '../components/Toast.tsx';
import { forgetProperty } from '../offline/keep.ts';
import {
  dropEntitiesUnder,
  getEntity,
  listQueue,
  putEntity,
  rememberKept,
} from '../offline/store.ts';
import { IDS } from '../test-utils/fixtures.ts';
import { failingFetch, withOfflineCopy } from '../test-utils/offline.ts';
import { apiRequest } from './http.ts';
import { useAddRecord, useDeleteRecord, useUpdateRecord } from './records.ts';
import type { ReactNode } from 'react';

const FIRST = 'f1175331-175b-49ce-bffb-4d5ee8e14e17';
const SECOND = '2562b8a0-0745-4fdf-a941-c5cbe5b619fb';
const OTHER_PROPERTY = 'b3f0b3b0-0436-443d-a44c-096a581bdcbb';
const AT = '2026-09-08T00:00:00.000Z';
const LIST = `properties/${IDS.property}/records`;
const record = recordSchema.parse({
  id: FIRST,
  clientId: IDS.client,
  propertyId: IDS.property,
  kind: 'other',
  name: 'Primary WAN',
  identifier: '',
  expiresOn: '',
  renewalNotes: '',
  createdAt: AT,
  updatedAt: AT,
});

function hooks() {
  const client = createQueryClient();
  return renderHook(
    () => ({
      add: useAddRecord(IDS.client, IDS.property),
      update: useUpdateRecord(FIRST, IDS.client, IDS.property),
      remove: useDeleteRecord(IDS.client, IDS.property),
    }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>
          <ToastProvider>{children}</ToastProvider>
        </QueryClientProvider>
      ),
    },
  ).result;
}
async function seed() {
  await putEntity({ key: `records/${FIRST}`, body: { record }, updatedAt: AT, keptAt: AT });
  await putEntity({
    key: LIST,
    body: { records: [record, { ...record, id: SECOND, name: 'Spare WAN' }] },
    updatedAt: null,
    keptAt: AT,
  });
  vi.stubGlobal('fetch', failingFetch());
}
withOfflineCopy();
describe('property records offline', () => {
  it('shows edits and removals in the list while preserving other records', async () => {
    await seed();
    const result = hooks();
    await result.current.update.mutateAsync({ name: 'Renamed WAN' });
    const edited = await apiRequest(`/api/${LIST}`, recordListSchema);
    expect(
      edited.records.map((entry) => entry.name),
      'Offline record edits must replace the list row',
    ).toEqual(['Renamed WAN', 'Spare WAN']);
    await result.current.remove.mutateAsync(FIRST);
    const removed = await apiRequest(`/api/${LIST}`, recordListSchema);
    expect(removed.records.map((entry) => entry.id)).toEqual([SECOND]);
    expect(await getEntity(`records/${FIRST}`)).toBeNull();
    const queue = await listQueue();
    expect(queue.map((entry) => entry.method)).toEqual(['PATCH', 'DELETE']);
  });
  it('edits a list-only cached record without losing its identity or version', async () => {
    await seed();
    await dropEntitiesUnder(`records/${FIRST}`);
    const result = hooks();
    const changed = await result.current.update.mutateAsync({ renewalNotes: 'Changed offline' });
    expect(changed).toMatchObject({
      id: FIRST,
      clientId: IDS.client,
      propertyId: IDS.property,
      name: 'Primary WAN',
      renewalNotes: 'Changed offline',
    });
    const queue = await listQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0]?.ifMatch).toBe(AT);
    const list = await apiRequest(`/api/${LIST}`, recordListSchema);
    expect(list.records.map((entry) => entry.name)).toEqual(['Primary WAN', 'Spare WAN']);
  });
  it('queues a new record with its owning property and exposes it on the list', async () => {
    await seed();
    const result = hooks();
    const created = await result.current.add.mutateAsync(
      recordInputSchema.parse({ kind: 'other', name: 'Site summary', expiresOn: '' }),
    );
    expect(created.propertyId).toBe(IDS.property);
    expect(created.clientId).toBe(IDS.client);
    const list = await apiRequest(`/api/${LIST}`, recordListSchema);
    expect(list.records.map((entry) => entry.name)).toEqual([
      'Primary WAN',
      'Spare WAN',
      'Site summary',
    ]);
    expect(created.id).not.toBe(FIRST);
  });
  it('forgets kept record envelopes when the owning property is forgotten', async () => {
    await seed();
    await putEntity({ key: LIST, body: { records: [record] }, updatedAt: null, keptAt: AT });
    await putEntity({
      key: `records/${SECOND}`,
      body: { record: { ...record, id: SECOND, propertyId: OTHER_PROPERTY } },
      updatedAt: AT,
      keptAt: AT,
    });
    await rememberKept({
      propertyId: IDS.property,
      name: 'Site',
      keptAt: AT,
      bytes: 0,
      skipped: [],
      nodeIds: [IDS.property, FIRST],
    });
    await forgetProperty(IDS.property);
    expect(await getEntity(`records/${FIRST}`)).toBeNull();
    expect(await getEntity(LIST)).toBeNull();
    expect(await getEntity(`records/${SECOND}`)).not.toBeNull();
  });
});
