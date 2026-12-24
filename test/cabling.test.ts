// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { TEST_USERNAME } from './fixtures.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { createSite, nodeHistory, type Site } from './site.ts';
import type { Attention } from '../shared/schemas/attention.ts';
import type { CableDrop } from '../shared/schemas/cable-drop.ts';
import type { CableReading } from '../shared/schemas/cable-reading.ts';
import type { Change } from '../shared/schemas/history.ts';
import type { Overview } from '../shared/schemas/overview.ts';
import type { PathwayView } from '../shared/schemas/pathway.ts';
import type { DropDetail } from '../shared/schemas/responses.ts';

// Cable IDs, tester readings, and pathways against the real Worker: every run
// gets an ID unique in its property, a reading rolls up into the run's verdict,
// and a pathway over its capacity is raised on the dashboard.

let api: ApiClient;
let site: Site;

async function addDrop(roomId: string, body: Record<string, unknown>): Promise<CableDrop> {
  const { drop } = await api<{ drop: CableDrop }>(
    `/api/rooms/${roomId}/drops`,
    {
      method: 'POST',
      json: {
        label: 'D',
        lengthValue: null,
        lengthUnit: 'ft',
        cableType: 'cat6',
        terminationType: 'rj45_keystone',
        fromLocationText: '',
        fromNode: null,
        ...body,
      },
    },
    HTTP_STATUS.CREATED,
  );
  return drop;
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Cabling Co', property: 'HQ', room: 'MDF' });
});

describe('cable IDs everywhere', () => {
  it('generates a running ID per property, keeps a typed one, and refuses a clash', async () => {
    const first = await addDrop(site.room, { label: 'D-01' });
    const second = await addDrop(site.room, { label: 'D-02' });
    expect(first.cableId).toBe('CBL-0001');
    expect(second.cableId).toBe('CBL-0002');

    const typed = await addDrop(site.room, { label: 'D-03', cableId: 'JACK-9' });
    expect(typed.cableId).toBe('JACK-9');

    // The same ID again in the property is a 409, making nothing.
    const clash = await api<{ error: string; message: string }>(
      `/api/rooms/${site.room}/drops`,
      {
        method: 'POST',
        json: {
          label: 'D-04',
          cableId: 'JACK-9',
          lengthValue: null,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: '',
          fromNode: null,
        },
      },
      HTTP_STATUS.CONFLICT,
    );
    expect(clash.message).toContain('JACK-9');
  });

  it('regenerates a blanked ID on edit and refuses a duplicate on edit', async () => {
    const drop = await addDrop(site.room, { label: 'D-edit' });
    const blanked = await api<{ drop: CableDrop }>(`/api/drops/${drop.id}`, {
      method: 'PATCH',
      json: { cableId: '' },
    });
    expect(blanked.drop.cableId).not.toBe('');
    // Editing to an ID another run holds is refused.
    const other = await addDrop(site.room, { label: 'D-other' });
    const refused = await api<{ error: string }>(
      `/api/drops/${drop.id}`,
      { method: 'PATCH', json: { cableId: other.cableId } },
      HTTP_STATUS.CONFLICT,
    );
    expect(refused.error).toBe('conflict');
  });

  it('lets two properties share the same generated ID', async () => {
    const second = await createSite(api, { client: 'Cabling Co', property: 'Annex', room: 'IDF' });
    const drop = await addDrop(second.room, { label: 'D-01' });
    expect(drop.cableId).toBe('CBL-0001');
  });
});

describe('tester readings', () => {
  it('records readings, rolls the latest up into the run, and lists them on the run', async () => {
    const drop = await addDrop(site.room, { label: 'D-read' });
    const failed = await api<{ readings: CableReading[]; drop: CableDrop }>(
      `/api/drops/${drop.id}/readings`,
      {
        method: 'POST',
        json: {
          testedOn: '2026-09-01',
          result: 'fail',
          wiremap: 'fail',
          lengthValue: 42,
          lengthUnit: 'ft',
          tester: 'Fluke DSX',
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(failed.readings).toHaveLength(1);
    expect(failed.drop.testResult).toBe('fail');
    expect(failed.drop.testedOn).toBe('2026-09-01');
    expect(failed.drop.measuredLength).toBe(42);

    // A newer, passing reading rolls the run up to pass.
    const passed = await api<{ drop: CableDrop }>(
      `/api/drops/${drop.id}/readings`,
      { method: 'POST', json: { testedOn: '2026-09-05', result: 'pass', nextDb: 4.2 } },
      HTTP_STATUS.CREATED,
    );
    expect(passed.drop.testResult).toBe('pass');

    // The run detail carries its readings, newest first.
    const detail = await api<DropDetail>(`/api/drops/${drop.id}`);
    expect(detail.readings.map((reading) => reading.result)).toEqual(['pass', 'fail']);

    // Removing the pass reading rolls back to the fail.
    const passId = detail.readings[0]?.id ?? '';
    const afterDelete = await api<{ readings: CableReading[]; drop: CableDrop }>(
      `/api/drops/${drop.id}/readings/${passId}`,
      { method: 'DELETE' },
    );
    expect(afterDelete.readings).toHaveLength(1);
    expect(afterDelete.drop.testResult).toBe('fail');
  });

  it('records a typed reading and a removed one in the history of the run and every node above it', async () => {
    const drop = await addDrop(site.room, { label: 'D-logged' });
    const kept = 'reading_added: Pass · no date · no tester named';
    const failed = 'Fail · 2026-09-01 · Fluke DSX · wiremap fail · NEXT -1.5 dB';
    const before = await nodeHistory(api, 'drops', drop.id);
    // A reading the run refuses, and one on a reading the run does not have, record nothing.
    await api(
      `/api/drops/${drop.id}/readings`,
      { method: 'POST', json: { result: 'maybe' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await api(
      `/api/drops/${drop.id}/readings/${crypto.randomUUID()}`,
      { method: 'DELETE' },
      HTTP_STATUS.NOT_FOUND,
    );
    expect(await nodeHistory(api, 'drops', drop.id)).toEqual(before);

    const { readings } = await api<{ readings: CableReading[] }>(
      `/api/drops/${drop.id}/readings`,
      {
        method: 'POST',
        json: {
          testedOn: '2026-09-01',
          result: 'fail',
          wiremap: 'fail',
          nextDb: -1.5,
          tester: 'Fluke DSX',
        },
      },
      HTTP_STATUS.CREATED,
    );
    await api(
      `/api/drops/${drop.id}/readings`,
      { method: 'POST', json: { result: 'pass' } },
      HTTP_STATUS.CREATED,
    );
    const failedId = readings[0]?.id ?? '';
    await api(`/api/drops/${drop.id}/readings/${failedId}`, { method: 'DELETE' });

    // Newest first: the removal, the reading without a date or tester, the first one.
    const logged = await nodeHistory(api, 'drops', drop.id);
    expect(logged.slice(0, 3)).toEqual([
      `reading_removed: ${failed}`,
      kept,
      `reading_added: ${failed}`,
    ]);
    // Filed under the run's room, property, and client too, as every run edit is.
    const three = expect.arrayContaining([
      `reading_removed: ${failed}`,
      kept,
      `reading_added: ${failed}`,
    ]);
    expect({
      room: await nodeHistory(api, 'rooms', site.room),
      property: await nodeHistory(api, 'properties', site.property),
      client: await nodeHistory(api, 'clients', site.client),
    }).toEqual({ room: three, property: three, client: three });
    // The removal is on the run itself, by the account that made it.
    const { changes } = await api<{ changes: Change[] }>(`/api/drops/${drop.id}/history`);
    expect(changes[0]).toMatchObject({
      action: 'reading_removed',
      nodeType: 'drop',
      nodeId: drop.id,
      nodeName: 'D-logged',
      username: TEST_USERNAME,
    });
    // Another run's history holds none of it.
    const other = await addDrop(site.room, { label: 'D-quiet' });
    expect(await nodeHistory(api, 'drops', other.id)).not.toContainEqual(
      expect.stringMatching(/^reading_/u),
    );
  });

  it('flags a marginal run on the dashboard and the attention list', async () => {
    const drop = await addDrop(site.room, { label: 'D-marginal' });
    await api(
      `/api/drops/${drop.id}/readings`,
      { method: 'POST', json: { testedOn: '2026-09-02', result: 'marginal' } },
      HTTP_STATUS.CREATED,
    );
    const overview = await api<Overview>('/api/overview');
    expect(overview.gaps.dropsMarginalTest).toBeGreaterThanOrEqual(1);
    const attention = await api<Attention>('/api/attention');
    expect(attention.dropsMarginalTest.rows.some((row) => row.id === drop.id)).toBe(true);
  });

  it('404s a reading on an unknown run and needs a session', async () => {
    await api(
      `/api/drops/${crypto.randomUUID()}/readings`,
      { method: 'POST', json: { result: 'pass' } },
      HTTP_STATUS.NOT_FOUND,
    );
    const anonymous = await call(`/api/drops/${crypto.randomUUID()}/readings`, {
      method: 'POST',
      json: { result: 'pass' },
    });
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
  });
});

describe('pathways', () => {
  it('holds runs, reports its fill, and raises an attention row when over capacity', async () => {
    const pathway = await api<{ pathway: PathwayView }>(
      `/api/properties/${site.property}/pathways`,
      { method: 'POST', json: { name: 'Riser A', kind: 'conduit', capacity: 1 } },
      HTTP_STATUS.CREATED,
    );
    expect(pathway.pathway.runs).toEqual([]);

    const runA = await addDrop(site.room, { label: 'D-pa' });
    const runB = await addDrop(site.room, { label: 'D-pb' });
    const withOne = await api<{ pathway: PathwayView }>(
      `/api/pathways/${pathway.pathway.id}/runs`,
      { method: 'POST', json: { dropId: runA.id } },
    );
    expect(withOne.pathway.runs).toHaveLength(1);

    const withTwo = await api<{ pathway: PathwayView }>(
      `/api/pathways/${pathway.pathway.id}/runs`,
      { method: 'POST', json: { dropId: runB.id } },
    );
    expect(withTwo.pathway.runs).toHaveLength(2);

    // Two cables in a one-cable conduit is over capacity.
    const overview = await api<Overview>('/api/overview');
    expect(overview.gaps.pathwaysOverCapacity).toBeGreaterThanOrEqual(1);
    const attention = await api<Attention>('/api/attention');
    expect(attention.pathwaysOverCapacity.rows.some((row) => row.name === 'Riser A')).toBe(true);

    // Raising the capacity clears it; the list shows the pathway on the property.
    await api(`/api/pathways/${pathway.pathway.id}`, { method: 'PATCH', json: { capacity: 4 } });
    const list = await api<{ pathways: PathwayView[] }>(
      `/api/properties/${site.property}/pathways`,
    );
    const found = list.pathways.find((entry) => entry.id === pathway.pathway.id);
    expect(found?.capacity).toBe(4);
    expect(found?.runs).toHaveLength(2);

    // Taking a run out drops the fill; the run itself stays.
    await api(`/api/pathways/${pathway.pathway.id}/runs/${runA.id}`, { method: 'DELETE' });
    const after = await api<{ pathway: PathwayView }>(`/api/pathways/${pathway.pathway.id}`);
    expect(after.pathway.runs).toHaveLength(1);
    const runADetail = await api<DropDetail>(`/api/drops/${runA.id}`);
    expect(runADetail.drop.label).toBe('D-pa');
  });

  it('refuses a run from another property, and 404s unknown pathways', async () => {
    const other = await createSite(api, {
      client: 'Cabling Co',
      property: 'Warehouse',
      room: 'Wall',
    });
    const pathway = await api<{ pathway: PathwayView }>(
      `/api/properties/${site.property}/pathways`,
      { method: 'POST', json: { name: 'Tray B', kind: 'tray' } },
      HTTP_STATUS.CREATED,
    );
    const foreign = await addDrop(other.room, { label: 'D-foreign' });
    const refused = await api<{ error: string; message: string }>(
      `/api/pathways/${pathway.pathway.id}/runs`,
      { method: 'POST', json: { dropId: foreign.id } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(refused.message).toContain('own property');
    await api(`/api/pathways/${crypto.randomUUID()}`, {}, HTTP_STATUS.NOT_FOUND);
  });

  it('removes a pathway without touching its runs', async () => {
    const pathway = await api<{ pathway: PathwayView }>(
      `/api/properties/${site.property}/pathways`,
      { method: 'POST', json: { name: 'Sleeve C', kind: 'sleeve' } },
      HTTP_STATUS.CREATED,
    );
    const run = await addDrop(site.room, { label: 'D-sleeve' });
    await api(`/api/pathways/${pathway.pathway.id}/runs`, {
      method: 'POST',
      json: { dropId: run.id },
    });
    await api(`/api/pathways/${pathway.pathway.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    // The run outlives the pathway it threaded.
    const detail = await api<DropDetail>(`/api/drops/${run.id}`);
    expect(detail.drop.id).toBe(run.id);
  });
});

describe('a run’s verdict once it has readings', () => {
  it('takes a typed verdict until a reading is recorded, then keeps the readings’ own', async () => {
    const drop = await addDrop(site.room, { label: 'D-locked' });
    const typed = await api<{ drop: CableDrop }>(`/api/drops/${drop.id}`, {
      method: 'PATCH',
      json: { testedOn: '2026-09-01', testResult: 'marginal' },
    });
    expect(typed.drop.testResult).toBe('marginal');
    await api(
      `/api/drops/${drop.id}/readings`,
      { method: 'POST', json: { testedOn: '2026-09-03', result: 'pass' } },
      HTTP_STATUS.CREATED,
    );
    // A different verdict typed by hand is refused; the same one saved again
    // (as the run form does) changes nothing and goes through.
    const refused = await api<{ message: string }>(
      `/api/drops/${drop.id}`,
      { method: 'PATCH', json: { testResult: 'fail' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(refused.message).toBe(
      'This run’s verdict comes from its tester readings; record a reading to change it',
    );
    const same = await api<{ drop: CableDrop }>(`/api/drops/${drop.id}`, {
      method: 'PATCH',
      json: {
        testedOn: '2026-09-03',
        testResult: 'pass',
        measuredLength: null,
        label: 'D-locked-2',
      },
    });
    expect(same.drop).toMatchObject({ label: 'D-locked-2', testResult: 'pass' });
  });
});
