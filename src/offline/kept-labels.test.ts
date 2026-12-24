// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clientPath,
  drop,
  IDS,
  panel,
  rack,
  rackPath,
  room,
  roomPath,
  switchItem,
} from '../test-utils/fixtures.ts';
import { keptLabelCandidates } from './kept-labels.ts';
import { dropCopy, openCopyFor, putEntity } from './store.ts';
import type { PathEntry } from '../../shared/schemas/common.ts';

// The label reader's candidates with no signal: every device, run, room, and
// rack the device keeps, named the way a label can name them, and nothing else
// the copy holds.

const ACCOUNT = 'acc0acc0-acc0-4acc-8acc-acc0acc0acc0';
const AT = '2026-11-10T09:00:00.000Z';
const OFF_SITE = 'aaaa0000-aaaa-4aaa-8aaa-aaaa00000000';

async function keep(key: string, body: unknown): Promise<void> {
  await putEntity({ key, body, updatedAt: null, keptAt: AT });
}

const inRack: PathEntry[] = [...rackPath, { type: 'item', id: IDS.switchItem, name: 'Core' }];

beforeEach(async () => {
  await openCopyFor(ACCOUNT);
});

afterEach(async () => {
  await dropCopy();
});

describe('keptLabelCandidates', () => {
  it('names a kept device by its short ID, serial, and every MAC, placed by its path', async () => {
    await keep(`items/${IDS.switchItem}`, {
      item: {
        ...switchItem,
        identifier: 'SW01',
        serial: 'FDO2134X0AB',
        macAddress: '02:a0:00:00:00:01',
        extraMacs: [{ mac: '02:a0:00:00:00:02', label: 'Management' }],
      },
      path: inRack,
    });
    const [candidate] = await keptLabelCandidates();
    expect(candidate).toMatchObject({
      type: 'item',
      id: IDS.switchItem,
      identifier: 'SW01',
      serial: 'FDO2134X0AB',
      macs: ['02:a0:00:00:00:01', '02:a0:00:00:00:02'],
      cableId: '',
      detail: '',
      clientId: IDS.client,
      propertyId: IDS.property,
    });
    // The place is the path above the node, never the node itself.
    expect(candidate?.path).toContain(rack.name);
    expect(candidate?.path).not.toContain('Core');
  });

  it('leaves out a device’s empty main MAC rather than offering a blank one', async () => {
    await keep(`items/${IDS.panel}`, {
      item: { ...panel, macAddress: '', extraMacs: [{ mac: '02:a0:00:00:00:09', label: '' }] },
      path: rackPath,
    });
    const [candidate] = await keptLabelCandidates();
    expect(candidate?.macs).toEqual(['02:a0:00:00:00:09']);
  });

  it('names a run by its cable ID and says where it goes once the far end is kept', async () => {
    await keep(`items/${IDS.switchItem}`, { item: switchItem, path: inRack });
    await keep(`drops/${IDS.drop}`, {
      drop: { ...drop, toNode: { type: 'item', id: IDS.switchItem, port: 3 } },
      path: [...roomPath, { type: 'drop', id: IDS.drop, name: drop.label }],
    });
    const candidates = await keptLabelCandidates();
    const run = candidates.find((candidate) => candidate.type === 'drop');
    expect(run).toMatchObject({
      name: 'D-01',
      cableId: 'CBL-0001',
      detail: `→ ${switchItem.name} port 3`,
    });
  });

  it('says where a run goes without a port, and nothing when the far end is not kept or not set', async () => {
    await keep(`items/${IDS.switchItem}`, { item: switchItem, path: inRack });
    const runPath = [...roomPath, { type: 'drop' as const, id: IDS.drop, name: drop.label }];
    await keep(`drops/${IDS.drop}`, {
      drop: { ...drop, toNode: { type: 'item', id: IDS.switchItem, port: null } },
      path: runPath,
    });
    await keep(`drops/${IDS.ap}`, {
      drop: { ...drop, id: IDS.ap, label: 'D-02', toNode: { type: 'item', id: OFF_SITE, port: 1 } },
      path: runPath,
    });
    await keep(`drops/${IDS.subRoom}`, {
      drop: { ...drop, id: IDS.subRoom, label: 'D-03', toNode: null },
      path: runPath,
    });
    const candidates = await keptLabelCandidates();
    const runs = candidates
      .filter((candidate) => candidate.type === 'drop')
      .map((candidate) => [candidate.name, candidate.detail]);
    expect(runs.toSorted()).toEqual([
      ['D-01', `→ ${switchItem.name}`],
      ['D-02', ''],
      ['D-03', ''],
    ]);
  });

  it('names rooms and racks, with no property when the path stops at the client', async () => {
    await keep(`rooms/${IDS.room}`, { room: { ...room, identifier: 'RM01' }, path: roomPath });
    await keep(`racks/${IDS.rack}`, {
      rack: { ...rack, identifier: 'RK01' },
      path: [...clientPath, { type: 'rack', id: IDS.rack, name: rack.name }],
    });
    const candidates = await keptLabelCandidates();
    const byType = new Map(candidates.map((candidate) => [candidate.type, candidate]));
    expect(byType.get('room')).toMatchObject({ identifier: 'RM01', propertyId: IDS.property });
    expect(byType.get('rack')).toMatchObject({ identifier: 'RK01', propertyId: null });
  });

  it('skips what is not a whole node read: lists, sub-reads, other kinds, and broken bodies', async () => {
    await keep('items', { items: [switchItem] });
    await keep(`items/${IDS.switchItem}/photos`, { photos: [] });
    await keep(`notes/${IDS.room}`, { notes: [] });
    await keep(`items/${IDS.panel}`, null);
    await keep(`rooms/${IDS.room}`, [room]);
    await keep(`racks/${IDS.rack}`, { rack: { name: 'Half a rack' }, path: rackPath });
    await keep(`drops/${IDS.drop}`, { drop, path: 'not a path' });
    expect(await keptLabelCandidates()).toEqual([]);
  });
});
