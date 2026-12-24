// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { DROP_BATCH_MAX, HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { createPanelSite, nodeHistory, type PanelSite } from './site.ts';
import type { CableDrop } from '../shared/schemas/cable-drop.ts';

// Runs from a pattern against the real Worker: one request makes a numbered
// set through the same path as "Add run", each with its own history entry
// and, when the origin has a port, landing one port further along; a
// label already in the room or a pattern with nothing that counts makes
// nothing at all.

let api: ApiClient;
let built: PanelSite;

const batch = {
  pattern: 'PP1-{n}',
  count: 4,
  cableType: 'cat6',
  terminationType: 'rj45_keystone',
  lengthUnit: 'ft',
};

async function roomDrops(roomId: string): Promise<CableDrop[]> {
  const { drops } = await api<{ drops: CableDrop[] }>(`/api/rooms/${roomId}`);
  return drops;
}

beforeAll(async () => {
  api = apiClient(await login());
  built = await createPanelSite(api, { client: 'Batch Co', property: 'Annex', room: 'Closet' });
});

describe('POST /api/rooms/:id/drops/batch', () => {
  it('makes the runs in order, one history entry each, landing on successive panel ports', async () => {
    const { drops } = await api<{ drops: CableDrop[] }>(
      `/api/rooms/${built.office.id}/drops/batch`,
      {
        method: 'POST',
        json: {
          ...batch,
          padding: 2,
          fromNode: { type: 'item', id: built.panel.id, port: 5 },
          color: 'orange',
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(drops.map((drop) => drop.label)).toEqual(['PP1-01', 'PP1-02', 'PP1-03', 'PP1-04']);
    expect(drops.map((drop) => drop.fromNode?.port)).toEqual([5, 6, 7, 8]);
    expect(drops.every((drop) => drop.roomId === built.office.id && drop.color === 'orange')).toBe(
      true,
    );
    expect(drops.every((drop) => drop.toNode === null && drop.lengthValue === null)).toBe(true);
    const saved = await roomDrops(built.office.id);
    expect(saved.map((drop) => drop.label)).toEqual(['PP1-01', 'PP1-02', 'PP1-03', 'PP1-04']);
    const history = await nodeHistory(api, 'rooms', built.office.id);
    expect(history.filter((entry) => entry === 'created: Cable run added')).toHaveLength(4);
  });

  it('refuses a label already in the room with 409, making nothing', async () => {
    const refused = await api<{ error: string; message: string }>(
      `/api/rooms/${built.office.id}/drops/batch`,
      { method: 'POST', json: { ...batch, padding: 2, start: 3, count: 2 } },
      HTTP_STATUS.CONFLICT,
    );
    expect(refused.error).toBe('conflict');
    expect(refused.message).toContain('PP1-03');
    expect(await roomDrops(built.office.id)).toHaveLength(4);
    // The same labels in another room are fine: labels are per room.
    const { drops } = await api<{ drops: CableDrop[] }>(
      `/api/rooms/${built.site.room}/drops/batch`,
      { method: 'POST', json: { ...batch, padding: 2, start: 3, count: 2 } },
      HTTP_STATUS.CREATED,
    );
    expect(drops.map((drop) => drop.label)).toEqual(['PP1-03', 'PP1-04']);
  });

  it('refuses a pattern with nothing that counts, one that repeats a label, and a bad count', async () => {
    const before = await roomDrops(built.office.id);
    const still = await api<{ issues: { path: string }[] }>(
      `/api/rooms/${built.office.id}/drops/batch`,
      { method: 'POST', json: { ...batch, pattern: 'PP1-09' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(still.issues.map((issue) => issue.path)).toContain('pattern');
    // {port} alone with an origin that has no port writes the same label every time.
    const same = await api<{ message: string }>(
      `/api/rooms/${built.office.id}/drops/batch`,
      {
        method: 'POST',
        json: {
          ...batch,
          pattern: 'R-{port}',
          fromNode: { type: 'rack', id: built.site.rack, port: null },
        },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(same.message).toContain('more than once');
    await api(
      `/api/rooms/${built.office.id}/drops/batch`,
      { method: 'POST', json: { ...batch, count: DROP_BATCH_MAX + 1 } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(await roomDrops(built.office.id)).toHaveLength(before.length);
  });

  it('judges every run before saving any: a port already taken refuses the whole batch', async () => {
    const before = await roomDrops(built.office.id);
    // Ports 5–8 are held by the first batch; starting at 3 reaches them on the third run.
    const taken = await api<{ message: string }>(
      `/api/rooms/${built.office.id}/drops/batch`,
      {
        method: 'POST',
        json: {
          ...batch,
          pattern: 'X-{n}',
          count: 3,
          fromNode: { type: 'item', id: built.panel.id, port: 3 },
        },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(taken.message).toContain('already in use');
    expect(await roomDrops(built.office.id)).toHaveLength(before.length);
  });

  it('404s an unknown room and needs a session', async () => {
    const unknown = await api<{ error: string }>(
      `/api/rooms/${crypto.randomUUID()}/drops/batch`,
      { method: 'POST', json: batch },
      HTTP_STATUS.NOT_FOUND,
    );
    expect(unknown.error).toBe('not_found');
    const anonymous = await call(`/api/rooms/${built.office.id}/drops/batch`, {
      method: 'POST',
      json: batch,
    });
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
  });
});
