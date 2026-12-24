// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  HISTORY_VALUE_MAX_LENGTH,
  HTTP_STATUS,
  NOTE_MAX_LENGTH,
} from '../shared/constants.ts';
import { deleteNotesUnder } from '../worker/db/notes.ts';
import { TEST_USERNAME } from './fixtures.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { createPanelSite, type PanelSite } from './site.ts';
import type { Change } from '../shared/schemas/history.ts';
import type { Note } from '../shared/schemas/note.ts';
import type { User } from '../shared/schemas/user.ts';

// The notes log against the real Worker: anyone signed in adds a note to
// any node, the list comes back newest first with the author, the author
// or a manager removes one, every write is a change-history entry, and the
// notes go with their node.

const USER_PASSWORD = 'notes-phrase-one-1';

let owner: ApiClient;
let member: ApiClient;
let memberRecord: User;
let site: PanelSite;

async function notesOf(path: string): Promise<Note[]> {
  const { notes } = await owner<{ notes: Note[] }>(`${path}/notes`);
  return notes;
}

/** The ids of a node's notes, newest first. */
async function noteIdsOf(path: string): Promise<string[]> {
  const notes = await notesOf(path);
  return notes.map((note) => note.id);
}

async function addNote(api: ApiClient, path: string, body: string): Promise<Note> {
  const { note } = await api<{ note: Note }>(
    `${path}/notes`,
    { method: 'POST', json: { body } },
    HTTP_STATUS.CREATED,
  );
  return note;
}

/** "action: summary" for the newest changes under a node. */
async function historyOf(path: string): Promise<string[]> {
  const { changes } = await owner<{ changes: Change[] }>(`${path}/history`);
  return changes.map((change) => `${change.action}: ${change.summary}`);
}

async function noteCount(): Promise<number> {
  const row = await env.DB.prepare('SELECT count(*) AS n FROM notes').first<{ n: number }>();
  return row?.n ?? 0;
}

beforeAll(async () => {
  owner = apiClient(await login());
  memberRecord = await addAccount(owner, 'notetaker', USER_PASSWORD);
  member = apiClient(await signInAs('notetaker', USER_PASSWORD));
  await member('/api/users/me', { method: 'PATCH', json: { displayName: 'Nora Tech' } });
  site = await createPanelSite(owner, {
    client: 'Notes Co',
    property: 'Annex',
    room: 'Closet',
    item: 'Core switch',
  });
});

describe('notes', () => {
  it('needs a session and a node that exists, and refuses an empty or oversized body', async () => {
    const anonymous = await call(`/api/rooms/${site.site.room}/notes`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const missing = await call(`/api/racks/${site.site.room}/notes`, {
      cookie: await login(),
    });
    expect(missing.status).toBe(HTTP_STATUS.NOT_FOUND);
    for (const body of ['', '   \n ', 'x'.repeat(NOTE_MAX_LENGTH + 1)]) {
      const refused = await owner<{ error: string; issues: { path: string }[] }>(
        `/api/rooms/${site.site.room}/notes`,
        { method: 'POST', json: { body } },
        HTTP_STATUS.BAD_REQUEST,
      );
      expect(refused.error).toBe(API_ERROR.VALIDATION);
      expect(refused.issues.map((issue) => issue.path)).toEqual(['body']);
    }
    expect(await notesOf(`/api/rooms/${site.site.room}`)).toEqual([]);
  });

  it('records who wrote each note and lists them newest first on every kind of node', async () => {
    const first = await addNote(owner, `/api/rooms/${site.site.room}`, '  Key in the lockbox  ');
    expect(first).toMatchObject({
      nodeType: 'room',
      nodeId: site.site.room,
      username: TEST_USERNAME,
      body: 'Key in the lockbox',
    });
    expect(first.userId).not.toBeNull();
    const second = await addNote(member, `/api/rooms/${site.site.room}`, 'Swapped the PDU\nport 3');
    expect(second).toMatchObject({
      userId: memberRecord.id,
      username: 'notetaker',
      displayName: 'Nora Tech',
      body: 'Swapped the PDU\nport 3',
    });
    const listed = await notesOf(`/api/rooms/${site.site.room}`);
    expect(listed.map((note) => note.id)).toEqual([second.id, first.id]);
    expect((listed[0]?.createdAt ?? '') >= (listed[1]?.createdAt ?? '')).toBe(true);

    const paths = [
      `/api/clients/${site.site.client}`,
      `/api/properties/${site.site.property}`,
      `/api/racks/${site.site.rack}`,
      `/api/items/${site.site.item}`,
    ];
    for (const path of paths) {
      const note = await addNote(owner, path, `About ${path}`);
      expect(await noteIdsOf(path)).toEqual([note.id]);
    }
    // A note on one node never shows on another.
    expect(await notesOf(`/api/items/${site.panel.id}`)).toEqual([]);
  });

  it('keeps every note in the change history of the node and its ancestors, cut to one line', async () => {
    const long = `${'Long note '.repeat(HISTORY_VALUE_MAX_LENGTH)}end`;
    await addNote(owner, `/api/items/${site.panel.id}`, long);
    const item = await historyOf(`/api/items/${site.panel.id}`);
    expect(item[0]).toBe(`note_added: ${long.slice(0, HISTORY_VALUE_MAX_LENGTH - 1)}…`);
    const client = await historyOf(`/api/clients/${site.site.client}`);
    expect(client[0]).toBe(item[0]);
    expect(client).toContain('note_added: Key in the lockbox');
  });

  it('lets the author or a manager remove a note, and nobody else', async () => {
    const mine = await addNote(member, `/api/items/${site.ap.id}`, 'Mine to remove');
    const theirs = await addNote(owner, `/api/items/${site.ap.id}`, 'The owner wrote this');
    const refused = await member<{ error: string }>(
      `/api/notes/${theirs.id}`,
      { method: 'DELETE' },
      HTTP_STATUS.FORBIDDEN,
    );
    expect(refused.error).toBe(API_ERROR.FORBIDDEN);
    await member(`/api/notes/${mine.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await owner(`/api/notes/${theirs.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await notesOf(`/api/items/${site.ap.id}`)).toEqual([]);
    const gone = await owner<{ error: string }>(
      `/api/notes/${theirs.id}`,
      { method: 'DELETE' },
      HTTP_STATUS.NOT_FOUND,
    );
    expect(gone.error).toBe(API_ERROR.NOT_FOUND);
    const history = await historyOf(`/api/items/${site.ap.id}`);
    expect(history.slice(0, 2)).toEqual([
      'note_removed: The owner wrote this',
      'note_removed: Mine to remove',
    ]);
  });

  it('only a manager removes an imported note, which has no author', async () => {
    const id = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO notes (id, node_type, node_id, user_id, username, display_name, body, created_at) VALUES (?1, 'room', ?2, NULL, '', '', 'From the old field', ?3)",
    )
      .bind(id, site.office.id, '2026-01-01T00:00:00.000Z')
      .run();
    const listed = await notesOf(`/api/rooms/${site.office.id}`);
    expect(listed.map((note) => [note.id, note.userId, note.username])).toEqual([[id, null, '']]);
    await member(`/api/notes/${id}`, { method: 'DELETE' }, HTTP_STATUS.FORBIDDEN);
    await owner(`/api/notes/${id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await notesOf(`/api/rooms/${site.office.id}`)).toEqual([]);
  });

  it('removes a drop’s notes with the drop, and the history keeps what was said', async () => {
    const { drop } = await owner<{ drop: { id: string } }>(
      `/api/rooms/${site.office.id}/drops`,
      {
        method: 'POST',
        json: {
          label: 'D-09',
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
    await addNote(owner, `/api/drops/${drop.id}`, 'Runs above the ceiling');
    const before = await noteCount();
    await owner(`/api/drops/${drop.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await noteCount()).toBe(before - 1);
    expect(await historyOf(`/api/rooms/${site.office.id}`)).toContain(
      'note_added: Runs above the ceiling',
    );
  });

  it('deleteNotesUnder takes every note in a subtree, and nothing outside it', async () => {
    // The panel and switch sit in the rack; the office AP and the client do not.
    const keep = await addNote(owner, `/api/items/${site.ap.id}`, 'Stays');
    await addNote(owner, `/api/items/${site.panel.id}`, 'Goes with the rack');
    await addNote(owner, `/api/racks/${site.site.rack}`, 'Goes too');
    const inRack = [
      `/api/racks/${site.site.rack}`,
      `/api/items/${site.panel.id}`,
      `/api/items/${site.site.item}`,
    ];
    let underRack = 0;
    for (const path of inRack) {
      const there = await notesOf(path);
      underRack += there.length;
    }
    expect(underRack).toBeGreaterThan(2);
    const before = await noteCount();
    const [result] = await env.DB.batch([deleteNotesUnder(env.DB, 'rack', site.site.rack)]);
    expect(result?.meta.changes).toBe(underRack);
    expect(await noteCount()).toBe(before - underRack);
    for (const path of inRack) {
      expect(await notesOf(path)).toEqual([]);
    }
    expect(await noteIdsOf(`/api/items/${site.ap.id}`)).toEqual([keep.id]);
    // A client scope reaches the client's own notes and everything beneath.
    await env.DB.batch([deleteNotesUnder(env.DB, 'client', site.site.client)]);
    expect(await noteCount()).toBe(0);
  });

  it('stores PSA ticket references on notes and rejects unsafe ticket URLs', async () => {
    await owner(
      `/api/items/${site.ap.id}/notes`,
      {
        method: 'POST',
        json: { body: 'Bad URL', ticketRef: 'INC-1', ticketUrl: 'javascript:alert(1)' },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    const created = await owner<{ note: { id: string; ticketRef: string; ticketUrl: string } }>(
      `/api/items/${site.ap.id}/notes`,
      {
        method: 'POST',
        json: {
          body: 'Replaced PoE injector',
          ticketRef: 'INC-5150',
          ticketUrl: 'https://psa.example/tickets/5150',
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(created.note.ticketRef).toBe('INC-5150');
    expect(created.note.ticketUrl).toBe('https://psa.example/tickets/5150');
    const listed = await notesOf(`/api/items/${site.ap.id}`);
    expect(listed[0]?.ticketRef).toBe('INC-5150');
    expect(listed[0]?.ticketUrl).toBe('https://psa.example/tickets/5150');
    await owner(`/api/notes/${created.note.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });
});
