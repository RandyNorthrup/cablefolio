// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { putEntity } from '../offline/store.ts';
import { fakeApi } from '../test-utils/fake-api.ts';
import { IDS, property, rackPath, room, switchItem } from '../test-utils/fixtures.ts';
import { failingFetch, withOfflineCopy } from '../test-utils/offline.ts';
import { findLabelMatches } from './label-match.ts';

// The label reader with and without a signal: online the Worker answers from
// the estate; with no signal the same rules run against the copy this device
// keeps, and a refusal from the server is never mistaken for a lost signal.

withOfflineCopy();

const KEPT_AT = '2026-11-10T00:00:00.000Z';

async function keepSwitch(): Promise<void> {
  await putEntity({
    key: `items/${switchItem.id}`,
    body: {
      item: { ...switchItem, serial: 'FDO2134X0AB', identifier: 'SW01' },
      path: [...rackPath, { type: 'item', id: switchItem.id, name: switchItem.name }],
      credentials: { stored: false, updatedAt: null },
    },
    updatedAt: switchItem.updatedAt,
    keptAt: KEPT_AT,
  });
}

describe('findLabelMatches', () => {
  it('asks the Worker with a signal, naming the page the reader was opened on', async () => {
    const asked = `/api/label-match?q=S%2FN+FDO2134X0AB&confidence=88&at=room%3A${IDS.room}`;
    const api = fakeApi({ [`GET ${asked}`]: { status: HTTP_STATUS.OK, body: { matches: [] } } });
    const found = await findLabelMatches('S/N FDO2134X0AB', { type: 'room', id: IDS.room }, 87.6);
    expect(found).toEqual({ matches: [], source: 'estate' });
    expect(api.calls.map((call) => call.path)).toEqual([asked]);
  });

  it('matches the kept copy with no signal, misread characters and all', async () => {
    vi.stubGlobal('fetch', failingFetch());
    await keepSwitch();
    const found = await findLabelMatches('S/N FD02134XOAB', { type: 'room', id: room.id }, 60);
    expect(found.source).toBe('kept');
    expect(found.matches).toHaveLength(1);
    expect(found.matches[0]).toMatchObject({
      candidate: { id: switchItem.id, name: switchItem.name, propertyId: property.id },
      field: 'serial',
      strength: 'skeleton',
    });
    expect(await findLabelMatches('S/N NOTHING-LIKE-IT', null, 60)).toEqual({
      matches: [],
      source: 'kept',
    });
  });

  it('passes a server refusal on rather than answering from the kept copy', async () => {
    fakeApi({
      'GET /api/label-match?q=S%2FN+FDO2134X0AB&confidence=90': {
        status: HTTP_STATUS.BAD_REQUEST,
        body: { error: 'validation_failed', message: 'Send the text read off the label' },
      },
    });
    await keepSwitch();
    await expect(findLabelMatches('S/N FDO2134X0AB', null, 90)).rejects.toThrow(
      'Send the text read off the label',
    );
  });
});
