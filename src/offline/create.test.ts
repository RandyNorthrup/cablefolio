// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { nodeSegment } from '../../shared/navigation.ts';
import {
  clientDetailSchema,
  propertyDetailSchema,
  roomDetailSchema,
  rackDetailSchema,
  itemDetailSchema,
  dropDetailSchema,
} from '../../shared/schemas/responses.ts';
import { apiRequest } from '../api/http.ts';
import { client, property, room, rack, switchItem, drop } from '../test-utils/fixtures.ts';
import { failingFetch, withOfflineCopy } from '../test-utils/offline.ts';
import { queueWrite } from './queue.ts';
import { dropEntity, getEntity, listQueue, putEntity } from './store.ts';
import type { NodeType, PathEntry } from '../../shared/schemas/common.ts';

const NEW_ID = 'abababab-abab-4bab-8bab-abababababab';
const OTHER_ID = 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd';
const AT = '2026-09-08T00:00:00.000Z';
const clientPath: PathEntry[] = [
  { type: 'client', id: client.id, name: client.name, identifier: 'CL01' },
];
const propertyPath: PathEntry[] = [
  ...clientPath,
  { type: 'property', id: property.id, name: property.name, identifier: 'PR01' },
];
const roomPath: PathEntry[] = [
  ...propertyPath,
  { type: 'room', id: room.id, name: room.name, identifier: 'RM01' },
];
const rackPath: PathEntry[] = [
  ...roomPath,
  { type: 'rack', id: rack.id, name: rack.name, identifier: 'RK01' },
];

async function keep(key: string, body: unknown) {
  await putEntity({ key, body, updatedAt: AT, keptAt: AT });
}

async function keepParents() {
  await keep(`clients/${client.id}`, { client, properties: [property], path: clientPath });
  await keep(`properties/${property.id}`, { property, rooms: [room], path: propertyPath });
  await keep(`rooms/${room.id}`, {
    room,
    rooms: [],
    racks: [rack],
    items: [],
    drops: [],
    path: roomPath,
  });
  await keep(`racks/${rack.id}`, {
    rack,
    items: [{ ...switchItem, identifier: 'SW01' }],
    path: rackPath,
  });
}

async function create(type: NodeType, row: Record<string, unknown>, parent?: string) {
  return await queueWrite(
    {
      method: 'POST',
      path: parent === undefined ? '/api/clients' : `/api/${parent}/${nodeSegment(type)}`,
      body: row,
      form: undefined,
    },
    {
      effect: 'create',
      entity: `${nodeSegment(type)}/${NEW_ID}`,
      holder: type,
      row,
      ...(parent === undefined ? {} : { list: { entity: parent, key: nodeSegment(type) } }),
    },
  );
}

withOfflineCopy();

describe('offline creates with readable detail paths', () => {
  it.each([
    { type: 'client' as const, row: client, parent: undefined, schema: clientDetailSchema },
    {
      type: 'property' as const,
      row: property,
      parent: `clients/${client.id}`,
      schema: propertyDetailSchema,
    },
    {
      type: 'room' as const,
      row: room,
      parent: `properties/${property.id}`,
      schema: roomDetailSchema,
    },
    { type: 'rack' as const, row: rack, parent: `rooms/${room.id}`, schema: rackDetailSchema },
    {
      type: 'item' as const,
      row: switchItem,
      parent: `racks/${rack.id}`,
      schema: itemDetailSchema,
    },
    {
      type: 'drop' as const,
      row: { ...drop, roomId: room.id, fromNode: null, toNode: null },
      parent: `rooms/${room.id}`,
      schema: dropDetailSchema,
    },
  ])(
    'opens a new $type detail offline with a pending ID and real ancestry',
    async ({ type, row, parent, schema }) => {
      await keepParents();
      await create(type, { ...row, id: NEW_ID, identifier: '' }, parent);
      vi.stubGlobal('fetch', failingFetch());
      const detail = await apiRequest(`/api/${nodeSegment(type)}/${NEW_ID}`, {
        parse: (value) => schema.parse(value),
      });
      expect(detail.path.at(-1)).toMatchObject({ type, id: NEW_ID, identifier: '' });
      expect(detail.path[0]?.type).toBe('client');
      const queued = await listQueue();
      expect(queued).toHaveLength(1);
      expect(queued[0]?.createdIds).toEqual([NEW_ID]);
      expect(detail.path.some((entry) => entry.id === OTHER_ID)).toBe(false);
    },
  );

  it('derives a sub-room property from its cached parent rather than storing an empty property ID', async () => {
    await keepParents();
    await create(
      'room',
      {
        ...room,
        id: NEW_ID,
        propertyId: '',
        parentRoomId: room.id,
        name: 'Inner',
        identifier: 'INNER',
      },
      `rooms/${room.id}`,
    );
    const kept = await getEntity(`rooms/${NEW_ID}`);
    const detail = roomDetailSchema.parse(kept?.body);
    expect(detail.room.propertyId).toBe(property.id);
    expect(detail.path.slice(-2).map((entry) => entry.id)).toEqual([room.id, NEW_ID]);
  });

  it('uses the canonical port ancestry when adding a device behind a cached switch', async () => {
    await keepParents();
    await create(
      'item',
      {
        ...switchItem,
        id: NEW_ID,
        type: 'phone',
        identifier: 'PH01',
        portParentItemId: switchItem.id,
        portParentPort: 13,
      },
      `racks/${rack.id}`,
    );
    const kept = await getEntity(`items/${NEW_ID}`);
    const detail = itemDetailSchema.parse(kept?.body);
    expect(detail.path.slice(-2)).toEqual([
      { type: 'item', id: switchItem.id, name: switchItem.name, identifier: 'SW01', port: 13 },
      { type: 'item', id: NEW_ID, name: switchItem.name, identifier: 'PH01' },
    ]);
  });

  it.each(['missing', 'wrong-node', 'foreign-client', 'wrong-container', 'missing-property'])(
    'rejects %s parent metadata before queuing or creating a readable row',
    async (defect) => {
      await keepParents();
      let row = { ...switchItem, id: NEW_ID };
      if (defect === 'missing') {
        await dropEntity(`racks/${rack.id}`);
      }
      if (defect === 'wrong-node') {
        await keep(`racks/${rack.id}`, {
          rack,
          items: [],
          path: [...roomPath, { type: 'rack', id: OTHER_ID, name: 'Foreign' }],
        });
      }
      if (defect === 'foreign-client') {
        await keep(`racks/${rack.id}`, {
          rack,
          items: [],
          path: [{ ...clientPath[0], id: OTHER_ID }, ...rackPath.slice(1)],
        });
      }
      if (defect === 'wrong-container') {
        row = { ...row, rackId: OTHER_ID };
      }
      if (defect === 'missing-property') {
        await dropEntity(`properties/${property.id}`);
      }
      await expect(create('item', row, `racks/${rack.id}`)).rejects.toThrow(
        /parent|property|node/iu,
      );
      expect(await listQueue()).toHaveLength(0);
      expect(await getEntity(`items/${NEW_ID}`)).toBeNull();
    },
  );
});
