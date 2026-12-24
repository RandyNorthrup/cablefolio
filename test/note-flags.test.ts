// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../shared/constants.ts';
import { addAccount, type ApiClient, apiClient, login, signInAs } from './helpers.ts';
import { createPanelSite, nodeHistory, type PanelSite } from './site.ts';
import type { Attention } from '../shared/schemas/attention.ts';
import type { Change } from '../shared/schemas/history.ts';
import type { Note } from '../shared/schemas/note.ts';
import type { Overview } from '../shared/schemas/overview.ts';

// Pinned flags on notes against the real Worker: a note is written with a level
// and a pin, the pinned ones come back as the flags of their node and of every
// node below it (and of nothing beside it), the level and pin change after the
// fact as field-level history while the words never do, and an open danger flag
// is a "Needs attention" row until it is unpinned.

let owner: ApiClient;
let member: ApiClient;
let site: PanelSite;

async function addNote(
  api: ApiClient,
  path: string,
  json: { body: string; level?: string; pinned?: boolean },
): Promise<Note> {
  const { note } = await api<{ note: Note }>(
    `${path}/notes`,
    { method: 'POST', json },
    HTTP_STATUS.CREATED,
  );
  return note;
}

async function flagsOf(path: string): Promise<string[]> {
  const { flags } = await owner<{ flags: Note[] }>(`${path}/flags`);
  return flags.map((note) => note.body);
}

beforeAll(async () => {
  owner = apiClient(await login());
  await addAccount(owner, 'flagger', 'flags-phrase-one-1');
  member = apiClient(await signInAs('flagger', 'flags-phrase-one-1'));
  site = await createPanelSite(owner, {
    client: 'Flag Co',
    property: 'Depot',
    room: 'Closet',
    item: 'Core switch',
  });
});

describe('note flags', () => {
  it('writes a note as info and unpinned unless told otherwise, and refuses an unknown level', async () => {
    const plain = await addNote(owner, `/api/rooms/${site.site.room}`, { body: 'Plain entry' });
    expect(plain).toMatchObject({ level: 'info', pinned: false });
    const refused = await owner<{ error: string; issues: { path: string }[] }>(
      `/api/rooms/${site.site.room}/notes`,
      { method: 'POST', json: { body: 'Odd', level: 'critical' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(refused.issues.map((issue) => issue.path)).toEqual(['level']);
    expect(await flagsOf(`/api/rooms/${site.site.room}`)).toEqual([]);
  });

  it('shows a pinned note on its node and every page below it, most serious first, and nowhere else', async () => {
    await addNote(owner, `/api/properties/${site.site.property}`, {
      body: 'Gate code changed',
      level: 'warning',
      pinned: true,
    });
    await addNote(owner, `/api/racks/${site.site.rack}`, {
      body: 'Do not power-cycle the NVR',
      level: 'danger',
      pinned: true,
    });
    await addNote(owner, `/api/clients/${site.site.client}`, {
      body: 'Call the office first',
      pinned: true,
    });
    // The device in the rack sees all three, danger first, then warning, then info.
    expect(await flagsOf(`/api/items/${site.site.item}`)).toEqual([
      'Do not power-cycle the NVR',
      'Gate code changed',
      'Call the office first',
    ]);
    // The room above the rack sees the property's and the client's, not the rack's.
    expect(await flagsOf(`/api/rooms/${site.site.room}`)).toEqual([
      'Gate code changed',
      'Call the office first',
    ]);
    // The office's access point is beside the rack, not below it.
    expect(await flagsOf(`/api/items/${site.ap.id}`)).toEqual([
      'Gate code changed',
      'Call the office first',
    ]);
    expect(await flagsOf(`/api/clients/${site.site.client}`)).toEqual(['Call the office first']);
  });

  it('changes a level and a pin after the fact as field-level history, never the words', async () => {
    const note = await addNote(member, `/api/items/${site.panel.id}`, {
      body: 'Port 7 is dead\nUse port 8',
    });
    const { note: flagged } = await member<{ note: Note }>(`/api/notes/${note.id}`, {
      method: 'PATCH',
      json: { level: 'danger', pinned: true },
    });
    expect(flagged).toMatchObject({ id: note.id, level: 'danger', pinned: true, body: note.body });
    const { changes } = await owner<{ changes: Change[] }>(`/api/items/${site.panel.id}/history`);
    const change = changes.find((entry) => entry.action === 'note_flagged');
    expect(change?.summary).toBe('Port 7 is dead');
    expect(change?.fields).toEqual([
      { label: 'Level', before: 'Info', after: 'Danger' },
      { label: 'Pinned', before: 'No', after: 'Yes' },
    ]);
    // The words are not a field of the patch at all.
    const refused = await member<{ error: string }>(
      `/api/notes/${note.id}`,
      { method: 'PATCH', json: { body: 'Rewritten' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(refused.error).toBe(API_ERROR.VALIDATION);
    // A patch that moves nothing records nothing.
    await member(`/api/notes/${note.id}`, { method: 'PATCH', json: { pinned: true } });
    const after = await nodeHistory(owner, 'items', site.panel.id);
    expect(after.filter((line) => line.startsWith('note_flagged:'))).toHaveLength(1);
    await owner(
      `/api/notes/${crypto.randomUUID()}`,
      { method: 'PATCH', json: { pinned: false } },
      HTTP_STATUS.NOT_FOUND,
    );
  });

  it('names the type of the device a danger flag is on, and none for a rack', async () => {
    const note = await addNote(owner, `/api/items/${site.panel.id}`, {
      body: 'Live mains behind this panel',
      level: 'danger',
      pinned: true,
    });
    await addNote(owner, `/api/racks/${site.site.rack}`, {
      body: 'Rack door sticks',
      level: 'danger',
      pinned: true,
    });
    const { dangerFlags } = await owner<Attention>('/api/attention');
    const onPanel = dangerFlags.rows.find((entry) => entry.id === note.nodeId);
    expect(onPanel).toMatchObject({ type: 'item', name: 'Panel A', itemType: 'patch_panel' });
    const onRack = dangerFlags.rows.find((entry) => entry.id === site.site.rack);
    expect(onRack?.type).toBe('rack');
    expect(onRack?.itemType).toBeUndefined();
  });

  it('lists an open danger flag as needing attention until it is unpinned', async () => {
    const note = await addNote(owner, `/api/drops/${await addDrop()}`, {
      body: 'Asbestos above this ceiling tile',
      level: 'danger',
      pinned: true,
    });
    const before = await owner<Attention>('/api/attention');
    const row = before.dangerFlags.rows.find((entry) => entry.id === note.nodeId);
    expect(row).toMatchObject({
      type: 'drop',
      name: 'D-77',
      detail: 'Danger · Asbestos above this ceiling tile',
    });
    expect(row?.path.map((entry) => entry.name)).toEqual(['Flag Co', 'Depot', 'Office']);
    // A run is not a device, so its row names no device type.
    expect(row?.itemType).toBeUndefined();
    const overview = await owner<Overview>('/api/overview');
    expect(overview.gaps.dangerFlags).toBe(before.dangerFlags.total);
    // A pinned warning is a banner, not an attention row.
    expect(before.dangerFlags.rows.map((entry) => entry.detail)).not.toContain(
      'Danger · Gate code changed',
    );
    await owner(`/api/notes/${note.id}`, { method: 'PATCH', json: { pinned: false } });
    const after = await owner<Attention>('/api/attention');
    expect(after.dangerFlags.rows.map((entry) => entry.id)).not.toContain(note.nodeId);
    expect(after.dangerFlags.total).toBe(before.dangerFlags.total - 1);
  });
});

async function addDrop(): Promise<string> {
  const { drop } = await owner<{ drop: { id: string } }>(
    `/api/rooms/${site.office.id}/drops`,
    {
      method: 'POST',
      json: {
        label: 'D-77',
        lengthValue: null,
        lengthUnit: 'ft',
        cableType: 'cat6',
        terminationType: 'rj45_keystone',
        fromLocationText: '',
        fromNode: null,
      },
    },
    HTTP_STATUS.CREATED,
  );
  return drop.id;
}
