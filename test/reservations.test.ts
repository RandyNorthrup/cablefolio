// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, login } from './helpers.ts';
import { createSite, type Site } from './site.ts';
import type { Attention } from '../shared/schemas/attention.ts';
import type { History } from '../shared/schemas/history.ts';
import type { Overview } from '../shared/schemas/overview.ts';
import type { RackReservation } from '../shared/schemas/rack-reservation.ts';
import type { RackDetail } from '../shared/schemas/responses.ts';

// Rack reservations, a rack's type and role, and the unused-ports report,
// against the real Worker (migration 0046).

let api: ApiClient;
let site: Site;

const DEVICE = {
  make: '',
  model: '',
  serial: '',
  ipAddress: '',
  macAddress: '',
  firmware: '',
  locationNote: '',
  extras: [],
};

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Reservation Co', rack: 'Rack A', item: 'Core switch' });
  await api(`/api/racks/${site.rack}`, { method: 'PATCH', json: { units: 24 } });
  await api(`/api/items/${site.item}`, {
    method: 'PATCH',
    json: { details: { portCount: 8 }, units: 1 },
  });
});

describe('rack type and role', () => {
  it('records a rack kind and role, and reads them back', async () => {
    const { rack } = await api<{ rack: { kind: string; role: string } }>(
      `/api/racks/${site.rack}`,
      {
        method: 'PATCH',
        json: { kind: 'cabinet', role: 'MDF' },
      },
    );
    expect([rack.kind, rack.role]).toEqual(['cabinet', 'MDF']);
    const detail = await api<RackDetail>(`/api/racks/${site.rack}`);
    expect([detail.rack.kind, detail.rack.role]).toEqual(['cabinet', 'MDF']);
  });

  it('refuses a kind outside the vocabulary', async () => {
    const refused = await api<{ message: string }>(
      `/api/racks/${site.rack}`,
      { method: 'PATCH', json: { kind: 'server' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(refused.message).toBeTruthy();
  });
});

describe('rack reservations', () => {
  it('reserves a range, lists it on the rack, edits it, and releases it', async () => {
    const { reservation } = await api<{ reservation: RackReservation }>(
      `/api/racks/${site.rack}/reservations`,
      {
        method: 'POST',
        json: { startUnit: 5, endUnit: 7, label: 'Future switch', owner: 'Ana' },
      },
      HTTP_STATUS.CREATED,
    );
    expect([reservation.startUnit, reservation.endUnit, reservation.owner]).toEqual([5, 7, 'Ana']);

    const detail = await api<RackDetail>(`/api/racks/${site.rack}`);
    expect(detail.reservations.map((entry) => entry.label)).toContain('Future switch');

    const { reservation: edited } = await api<{ reservation: RackReservation }>(
      `/api/reservations/${reservation.id}`,
      { method: 'PATCH', json: { label: 'Spare gear' } },
    );
    expect(edited.label).toBe('Spare gear');

    await api(`/api/reservations/${reservation.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const after = await api<RackDetail>(`/api/racks/${site.rack}`);
    expect(after.reservations).toHaveLength(0);
  });

  it('refuses a backwards range and a unit out of range', async () => {
    const backwards = await api<{ message: string }>(
      `/api/racks/${site.rack}/reservations`,
      { method: 'POST', json: { startUnit: 7, endUnit: 5, label: 'Backwards' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(backwards.message).toContain('below');
    const tooTall = await api<{ message: string }>(
      `/api/racks/${site.rack}/reservations`,
      { method: 'POST', json: { startUnit: 1, endUnit: 999, label: 'Too tall' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(tooTall.message).toBeTruthy();
  });
});

describe('top-down U numbering', () => {
  it('stores a rack choice of numbering, keeps the range stored from the bottom, and logs it as printed', async () => {
    const { rack } = await api<{ rack: { id: string; numbering: string } }>(
      `/api/rooms/${site.room}/racks`,
      { method: 'POST', json: { name: 'Rack T', depth: '', mountType: '', units: 42 } },
      HTTP_STATUS.CREATED,
    );
    // A new rack counts from the bottom unless told otherwise.
    expect(rack.numbering).toBe('bottom');
    const { rack: turned } = await api<{ rack: { numbering: string } }>(`/api/racks/${rack.id}`, {
      method: 'PATCH',
      json: { numbering: 'top' },
    });
    expect(turned.numbering).toBe('top');
    const detail = await api<RackDetail>(`/api/racks/${rack.id}`);
    expect(detail.rack.numbering).toBe('top');
    // The range is stored as every range is: 1-based from the bottom.
    const { reservation } = await api<{ reservation: RackReservation }>(
      `/api/racks/${rack.id}/reservations`,
      { method: 'POST', json: { startUnit: 5, endUnit: 7, label: 'Future switch' } },
      HTTP_STATUS.CREATED,
    );
    expect([reservation.startUnit, reservation.endUnit]).toEqual([5, 7]);
    // The history says it the way the rack's rails do: U36–38 from the top of 42U.
    const history = await api<History>(`/api/racks/${rack.id}/history`);
    const summaries = history.changes.map((change) => change.summary);
    expect(summaries).toContain('Reserved U36–38 for Future switch');
    expect(summaries).not.toContain('Reserved U7–5 for Future switch');
  });

  it('refuses a numbering outside the vocabulary', async () => {
    const refused = await api<{ message: string }>(
      `/api/racks/${site.rack}`,
      { method: 'PATCH', json: { numbering: 'middle' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(refused.message).toBeTruthy();
  });
});

describe('a device may not land on a reserved span without an override', () => {
  it('refuses the placement, then accepts it with a clear override', async () => {
    const { rack } = await api<{ rack: { id: string } }>(
      `/api/rooms/${site.room}/racks`,
      { method: 'POST', json: { name: 'Rack B', depth: '', mountType: '', units: 6 } },
      HTTP_STATUS.CREATED,
    );
    // An empty 6U rack: the first 1U device would land on U6, which we reserve.
    await api(
      `/api/racks/${rack.id}/reservations`,
      { method: 'POST', json: { startUnit: 6, endUnit: 6, label: 'Held' } },
      HTTP_STATUS.CREATED,
    );
    const body = {
      ...DEVICE,
      type: 'blank_panel',
      name: 'Filler',
      details: {},
      units: 1,
    };
    const clash = await api<{ message: string }>(
      `/api/racks/${rack.id}/items`,
      { method: 'POST', json: body },
      HTTP_STATUS.CONFLICT,
    );
    expect(clash.message).toContain('reserved');
    const placed = await api<{ item: { id: string } }>(
      `/api/racks/${rack.id}/items?allowReserved=true`,
      { method: 'POST', json: { ...body, name: 'Filler 2' } },
      HTTP_STATUS.CREATED,
    );
    expect(placed.item.id).toBeTruthy();
  });
});

describe('unused-ports report', () => {
  it('counts a fresh switch as all free and never used, and lists it', async () => {
    const overview = await api<Overview>('/api/overview');
    expect(overview.gaps.portsFree).toBeGreaterThanOrEqual(8);
    expect(overview.gaps.portsNeverUsed).toBeGreaterThanOrEqual(8);

    const attention = await api<Attention>('/api/attention');
    const free = attention.portsFree.rows.find((row) => row.id === site.item);
    expect(free?.detail).toContain('ports free');
    expect(attention.portsNeverUsed.rows.some((row) => row.id === site.item)).toBe(true);
  });

  it('counts a run landed on a port as landed-not-linked, not never-used', async () => {
    const before = await api<Overview>('/api/overview');
    await api(
      `/api/rooms/${site.room}/drops`,
      {
        method: 'POST',
        json: {
          label: 'R-1',
          lengthValue: null,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: '',
          fromNode: { type: 'item', id: site.item, port: 2 },
          toNode: null,
        },
      },
      HTTP_STATUS.CREATED,
    );
    const after = await api<Overview>('/api/overview');
    expect(after.gaps.portsLandedNotLinked).toBe(before.gaps.portsLandedNotLinked + 1);
    expect(after.gaps.portsNeverUsed).toBe(before.gaps.portsNeverUsed - 1);

    const attention = await api<Attention>('/api/attention');
    const landed = attention.portsLandedNotLinked.rows.find((row) => row.id === site.item);
    expect(landed?.detail).toContain('run landed');
  });
});
