// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  CHECKLIST_ITEM_MAX_LENGTH,
  CHECKLIST_NAME_MAX_LENGTH,
  HTTP_STATUS,
} from '../shared/constants.ts';
import { TEST_USERNAME } from './fixtures.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { createSite, nodeHistory, type Site } from './site.ts';
import type {
  Checklist,
  ChecklistDetail,
  ChecklistItem,
  ChecklistSummary,
  ChecklistTemplate,
} from '../shared/schemas/checklist.ts';
import type { CascadeCounts } from '../shared/schemas/responses.ts';
import type { SearchResponse } from '../shared/schemas/search.ts';
import type { User } from '../shared/schemas/user.ts';
import type { ExportBody } from '../worker/db/export.ts';

// Checklists against the real Worker: a list made from a template carries
// the template's steps, a check records who and when and completes the list
// on the last step, an uncheck reopens it, the property's history keeps
// every check, the list goes with its property, and whoever made a list or
// a manager may remove it.

const USER_PASSWORD = 'checklist-phrase-one-1';

let owner: ApiClient;
let member: ApiClient;
let memberRecord: User;
let site: Site;

async function listsOf(propertyId: string): Promise<ChecklistSummary[]> {
  const { checklists } = await owner<{ checklists: ChecklistSummary[] }>(
    `/api/properties/${propertyId}/checklists`,
  );
  return checklists;
}

async function createList(
  api: ApiClient,
  propertyId: string,
  name: string,
  template: string,
): Promise<Checklist> {
  const { checklist } = await api<{ checklist: Checklist }>(
    `/api/properties/${propertyId}/checklists`,
    { method: 'POST', json: { name, template } },
    HTTP_STATUS.CREATED,
  );
  return checklist;
}

/** One of the three templates migration 0094 seeded, by its old key. */
async function seeded(key: string): Promise<ChecklistTemplate> {
  const { templates } = await owner<{ templates: ChecklistTemplate[] }>('/api/checklist-templates');
  const template = templates.find((entry) => entry.key === key);
  if (template === undefined) {
    throw new Error(`no seeded template ${key}`);
  }
  return template;
}

/** How many steps a seeded template copies onto a list. */
async function stepsIn(key: string): Promise<number> {
  const { steps } = await seeded(key);
  return steps.length;
}

async function detailOf(id: string): Promise<ChecklistDetail> {
  return await owner<ChecklistDetail>(`/api/checklists/${id}`);
}

/** The list's steps in order. */
async function stepsOf(id: string): Promise<ChecklistItem[]> {
  const { items } = await detailOf(id);
  return items;
}

/** When the list was completed, or null while a step is open. */
async function completedAtOf(id: string): Promise<string | null> {
  const { checklist } = await detailOf(id);
  return checklist.completedAt;
}

/** The step at a place in the list, or a failure naming the place. */
function stepAt(items: readonly ChecklistItem[], index: number): ChecklistItem {
  const item = items[index];
  if (item === undefined) {
    throw new Error(`no step at ${String(index)}`);
  }
  return item;
}

async function addStep(api: ApiClient, checklistId: string, text: string): Promise<ChecklistItem> {
  const { item } = await api<{ item: ChecklistItem }>(
    `/api/checklists/${checklistId}/items`,
    { method: 'POST', json: { text } },
    HTTP_STATUS.CREATED,
  );
  return item;
}

async function tick(api: ApiClient, itemId: string, done: boolean): Promise<ChecklistItem> {
  const { item } = await api<{ item: ChecklistItem }>(`/api/checklist-items/${itemId}`, {
    method: 'PATCH',
    json: { done },
  });
  return item;
}

/** "action: summary" of the newest change on the property. */
async function latestChange(): Promise<string | undefined> {
  const history = await nodeHistory(owner, 'properties', site.property);
  return history[0];
}

async function count(table: 'checklists' | 'checklist_items'): Promise<number> {
  const row = await env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>();
  return row?.n ?? 0;
}

beforeAll(async () => {
  owner = apiClient(await login());
  memberRecord = await addAccount(owner, 'ticker', USER_PASSWORD);
  member = apiClient(await signInAs('ticker', USER_PASSWORD));
  await member('/api/users/me', { method: 'PATCH', json: { displayName: 'Tess Tech' } });
  site = await createSite(owner, {
    client: 'Checklist Co',
    property: 'Depot',
    room: 'Closet',
    item: 'Core switch',
  });
});

describe('checklists', () => {
  it('needs a session and a property that exists, and refuses a bad name or template', async () => {
    const anonymous = await call(`/api/properties/${site.property}/checklists`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    await owner(`/api/properties/${site.room}/checklists`, {}, HTTP_STATUS.NOT_FOUND);
    await owner(
      `/api/properties/${site.room}/checklists`,
      { method: 'POST', json: { name: 'Orphan', template: 'handover' } },
      HTTP_STATUS.NOT_FOUND,
    );
    for (const json of [
      { name: '', template: 'handover' },
      { name: 'x'.repeat(CHECKLIST_NAME_MAX_LENGTH + 1), template: 'handover' },
      { name: 'Fine', template: 'no_such_template' },
      { name: 'Fine', template: 'handover', extra: true },
    ]) {
      const refused = await owner<{ error: string }>(
        `/api/properties/${site.property}/checklists`,
        { method: 'POST', json },
        HTTP_STATUS.BAD_REQUEST,
      );
      expect(refused.error).toBe(API_ERROR.VALIDATION);
    }
    expect(await listsOf(site.property)).toEqual([]);
    await owner('/api/checklists/00000000-0000-4000-8000-000000000000', {}, HTTP_STATUS.NOT_FOUND);
  });

  it('copies the template’s steps in order, all open, and records who made the list', async () => {
    const template = await seeded('commissioning');
    const list = await createList(member, site.property, '  Commissioning  ', 'commissioning');
    expect(list).toMatchObject({
      propertyId: site.property,
      name: 'Commissioning',
      template: template.id,
      templateName: 'Commissioning',
      userId: memberRecord.id,
      username: 'ticker',
      displayName: 'Tess Tech',
      completedAt: null,
    });
    const detail = await detailOf(list.id);
    expect(detail.checklist).toEqual(list);
    expect(detail.items.map((item) => item.text)).toEqual(template.steps.map((step) => step.text));
    expect(detail.items.map((item) => item.position)).toEqual(
      template.steps.map((_, index) => index),
    );
    // The rules came with the steps: the rack photo is needed before its check.
    expect(detail.items.map((item) => item.requiresPhoto)).toEqual(
      template.steps.map((step) => step.requiresPhoto),
    );
    expect(detail.items.filter((item) => item.requiresPhoto).map((item) => item.text)).toEqual([
      'Photograph the rack front and rear',
    ]);
    expect(detail.items.every((item) => !item.done && item.doneBy === null)).toBe(true);
    expect(detail.path.map((entry) => entry.name)).toEqual(['Checklist Co', 'Depot']);
    const [summary] = await listsOf(site.property);
    expect(summary).toMatchObject({
      id: list.id,
      done: 0,
      total: template.steps.length,
    });
    expect(await nodeHistory(owner, 'properties', site.property)).toContain(
      'checklist_added: Commissioning',
    );
  });

  it('stores a custom list with no template and no steps, then takes steps at the end', async () => {
    const list = await createList(owner, site.property, 'Punch list', 'custom');
    expect(list.template).toBe('');
    expect(await stepsOf(list.id)).toEqual([]);
    const first = await addStep(owner, list.id, '  Replace the faceplate in reception  ');
    expect(first).toMatchObject({
      checklistId: list.id,
      position: 0,
      text: 'Replace the faceplate in reception',
      done: false,
      note: '',
    });
    const second = await addStep(owner, list.id, 'Label the spare runs');
    expect(second.position).toBe(1);
    for (const text of ['', ' '.repeat(3), 'x'.repeat(CHECKLIST_ITEM_MAX_LENGTH + 1)]) {
      await owner(
        `/api/checklists/${list.id}/items`,
        { method: 'POST', json: { text } },
        HTTP_STATUS.BAD_REQUEST,
      );
    }
    await owner(
      '/api/checklists/00000000-0000-4000-8000-000000000000/items',
      { method: 'POST', json: { text: 'Nowhere' } },
      HTTP_STATUS.NOT_FOUND,
    );
    const steps = await stepsOf(list.id);
    expect(steps.map((item) => item.text)).toEqual([
      'Replace the faceplate in reception',
      'Label the spare runs',
    ]);
  });

  it('checks a step with who and when, completes the list on the last one, and reopens it on an uncheck', async () => {
    const list = await createList(owner, site.property, 'Handover', 'handover');
    const items = await stepsOf(list.id);
    const first = stepAt(items, 0);
    const rest = items.slice(1);
    const ticked = await tick(member, first.id, true);
    expect(ticked).toMatchObject({
      done: true,
      doneBy: memberRecord.id,
      doneByUsername: 'ticker',
      doneByDisplayName: 'Tess Tech',
    });
    expect(ticked.doneAt).not.toBeNull();
    // Checking an already-checked step changes nothing: the first record stands.
    const again = await tick(owner, first.id, true);
    expect(again).toEqual(ticked);
    expect(await completedAtOf(list.id)).toBeNull();
    const summaries = await listsOf(site.property);
    expect(summaries.find((entry) => entry.id === list.id)).toMatchObject({
      done: 1,
      total: items.length,
    });

    for (const item of rest) {
      await tick(owner, item.id, true);
    }
    const complete = await detailOf(list.id);
    expect(complete.checklist.completedAt).not.toBeNull();
    expect(complete.items.every((item) => item.done)).toBe(true);
    const history = await nodeHistory(owner, 'properties', site.property);
    expect(history.slice(0, 2)).toEqual([
      'checklist_completed: Handover',
      `checklist_item_done: ${rest.at(-1)?.text ?? ''}`,
    ]);
    expect(history.filter((entry) => entry.startsWith('checklist_item_done:'))).toHaveLength(
      items.length,
    );

    const reopened = await tick(owner, first.id, false);
    expect(reopened).toMatchObject({
      done: false,
      doneBy: null,
      doneByUsername: '',
      doneByDisplayName: '',
      doneAt: null,
    });
    expect(await completedAtOf(list.id)).toBeNull();
    expect(await latestChange()).toBe(`checklist_item_undone: ${first.text}`);
    // Checking it again completes the list a second time, and says so again.
    await tick(owner, first.id, true);
    expect(await latestChange()).toBe('checklist_completed: Handover');
    // The client above sees the same entries.
    expect(await nodeHistory(owner, 'clients', site.client)).toContain(
      'checklist_completed: Handover',
    );
  });

  it('changes a step’s text, note, and place, refuses what is out of shape, and 404s a missing one', async () => {
    const list = await createList(owner, site.property, 'Annual', 'handover');
    const items = await stepsOf(list.id);
    const first = stepAt(items, 0);
    const second = stepAt(items, 1);
    const third = stepAt(items, 2);
    const { item } = await owner<{ item: ChecklistItem }>(`/api/checklist-items/${first.id}`, {
      method: 'PATCH',
      json: { text: '  Check UPS runtime  ', note: '  Battery dated 2024-03  ' },
    });
    expect(item).toMatchObject({ text: 'Check UPS runtime', note: 'Battery dated 2024-03' });
    // A note alone leaves the check as it was; a check alone leaves the note.
    await tick(owner, first.id, true);
    const noted = await owner<{ item: ChecklistItem }>(`/api/checklist-items/${first.id}`, {
      method: 'PATCH',
      json: { note: '' },
    });
    expect(noted.item).toMatchObject({ done: true, note: '' });
    expect(await latestChange()).toBe('checklist_item_done: Check UPS runtime');

    // Moving the third step to the front renumbers the rest.
    await owner(`/api/checklist-items/${third.id}`, { method: 'PATCH', json: { position: 0 } });
    let order = await stepsOf(list.id);
    expect(order.slice(0, 3).map((entry) => entry.id)).toEqual([third.id, first.id, second.id]);
    expect(order.map((entry) => entry.position)).toEqual(order.map((_, index) => index));
    // Past the end means last.
    await owner(`/api/checklist-items/${third.id}`, {
      method: 'PATCH',
      json: { position: items.length + 10 },
    });
    order = await stepsOf(list.id);
    expect(order.at(-1)?.id).toBe(third.id);

    for (const json of [{ text: '' }, { position: -1 }, { done: 'yes' }, { colour: 'red' }]) {
      await owner(
        `/api/checklist-items/${first.id}`,
        { method: 'PATCH', json },
        HTTP_STATUS.BAD_REQUEST,
      );
    }
    await owner(
      '/api/checklist-items/00000000-0000-4000-8000-000000000000',
      { method: 'PATCH', json: { done: true } },
      HTTP_STATUS.NOT_FOUND,
    );
  });

  it('removes a step, which can complete the list, and renames the list', async () => {
    const list = await createList(owner, site.property, 'Two steps', 'custom');
    const keep = await addStep(owner, list.id, 'Keep');
    const drop = await addStep(owner, list.id, 'Drop');
    await tick(owner, keep.id, true);
    expect(await completedAtOf(list.id)).toBeNull();
    await owner(`/api/checklist-items/${drop.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const afterwards = await detailOf(list.id);
    expect(afterwards.items.map((item) => item.id)).toEqual([keep.id]);
    expect(afterwards.checklist.completedAt).not.toBeNull();
    expect(await latestChange()).toBe('checklist_completed: Two steps');
    await owner(`/api/checklist-items/${drop.id}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
    // Adding an open step reopens a complete list.
    await addStep(owner, list.id, 'Later');
    expect(await completedAtOf(list.id)).toBeNull();

    const renamed = await owner<{ checklist: Checklist }>(`/api/checklists/${list.id}`, {
      method: 'PATCH',
      json: { name: '  Two steps, revised  ' },
    });
    expect(renamed.checklist.name).toBe('Two steps, revised');
    expect(renamed.checklist.updatedAt >= list.updatedAt).toBe(true);
    await owner(
      `/api/checklists/${list.id}`,
      { method: 'PATCH', json: { name: '', template: 'custom' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await owner(
      '/api/checklists/00000000-0000-4000-8000-000000000000',
      { method: 'PATCH', json: { name: 'Nowhere' } },
      HTTP_STATUS.NOT_FOUND,
    );
  });

  it('lets whoever made a list or a manager remove it, and nobody else', async () => {
    const mine = await createList(member, site.property, 'Mine', 'custom');
    const theirs = await createList(owner, site.property, 'Theirs', 'handover');
    const refused = await member<{ error: string }>(
      `/api/checklists/${theirs.id}`,
      { method: 'DELETE' },
      HTTP_STATUS.FORBIDDEN,
    );
    expect(refused.error).toBe(API_ERROR.FORBIDDEN);
    await member(`/api/checklists/${mine.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const stepsBefore = await count('checklist_items');
    await owner(`/api/checklists/${theirs.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    // The steps went with the list.
    expect(await count('checklist_items')).toBe(stepsBefore - (await stepsIn('handover')));
    await owner(`/api/checklists/${theirs.id}`, {}, HTTP_STATUS.NOT_FOUND);
    await owner(`/api/checklists/${theirs.id}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
    const history = await nodeHistory(owner, 'properties', site.property);
    expect(history.slice(0, 2)).toEqual(['checklist_removed: Theirs', 'checklist_removed: Mine']);
    const remaining = await listsOf(site.property);
    expect(remaining.map((entry) => entry.name)).not.toContain('Theirs');
  });

  it('finds a property by a checklist name or a step, once', async () => {
    const list = await createList(owner, site.property, 'Rooftop survey', 'custom');
    await addStep(owner, list.id, 'Photograph the mast base');
    const byName = await owner<SearchResponse>('/api/search?q=rooftop');
    expect(byName.results).toEqual([
      expect.objectContaining({
        type: 'property',
        id: site.property,
        name: 'Depot',
        matched: 'Checklist Rooftop survey',
      }),
    ]);
    const byStep = await owner<SearchResponse>('/api/search?q=mast%20base');
    expect(byStep.results.map((result) => [result.type, result.matched])).toEqual([
      ['property', 'Checklist Rooftop survey: Photograph the mast base'],
    ]);
    // A property found by its own name is not listed again for its checklist.
    await owner(`/api/checklists/${list.id}`, { method: 'PATCH', json: { name: 'Depot walk' } });
    const both = await owner<SearchResponse>('/api/search?q=depot');
    expect(both.results.filter((result) => result.id === site.property)).toHaveLength(1);
    expect(both.results.find((result) => result.id === site.property)?.matched).toBe('Name Depot');
  });

  it('exports both tables', async () => {
    const list = await createList(owner, site.property, 'Exported', 'handover');
    const first = stepAt(await stepsOf(list.id), 0);
    await tick(owner, first.id, true);
    const response = await call('/api/export', { cookie: await login() });
    expect(response.status).toBe(HTTP_STATUS.OK);
    const body = await response.json<ExportBody>();
    expect(Object.keys(body.tables)).toContain('checklists');
    const handover = await seeded('handover');
    expect(body.tables.checklists.find((row) => row['id'] === list.id)).toEqual({
      id: list.id,
      propertyId: site.property,
      name: 'Exported',
      template: handover.id,
      templateName: 'Handover',
      userId: list.userId,
      username: TEST_USERNAME,
      displayName: '',
      createdAt: list.createdAt,
      updatedAt: expect.any(String) as string,
      completedAt: null,
      dueOn: null,
    });
    const step = body.tables.checklist_items.find((row) => row['id'] === first.id);
    expect(step).toMatchObject({
      checklistId: list.id,
      position: 0,
      text: first.text,
      done: 1,
      doneByUsername: TEST_USERNAME,
      note: '',
      // A step's rules, answer, and photo travel with it.
      na: 0,
      requiresPhoto: 0,
      allowNa: 0,
      answerKind: 'none',
      unit: '',
      hint: '',
      answer: '',
      photoId: null,
    });
    expect(step?.['doneAt']).toEqual(expect.any(String));
    // The templates go too, their steps as plain JSON rather than JSON text.
    expect(body.tables.checklist_templates.find((row) => row['id'] === handover.id)).toEqual({
      id: handover.id,
      key: 'handover',
      name: 'Handover',
      steps: handover.steps,
      sortOrder: handover.sortOrder,
      userId: null,
      username: '',
      createdAt: handover.createdAt,
      updatedAt: handover.updatedAt,
    });
  });

  it('counts checklists in what a delete removes, and takes them with the property', async () => {
    const other = await createSite(owner, { client: 'Cascade Co', property: 'Annex' });
    await createList(owner, other.property, 'Goes', 'handover');
    await createList(owner, other.property, 'Goes too', 'custom');
    expect(await owner<CascadeCounts>(`/api/properties/${other.property}/counts`)).toMatchObject({
      checklists: 2,
    });
    expect(await owner<CascadeCounts>(`/api/clients/${other.client}/counts`)).toMatchObject({
      properties: 1,
      checklists: 2,
    });
    expect(await owner<CascadeCounts>(`/api/rooms/${other.room}/counts`)).toMatchObject({
      checklists: 0,
    });
    const listsBefore = await count('checklists');
    const stepsBefore = await count('checklist_items');
    await owner(`/api/properties/${other.property}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await count('checklists')).toBe(listsBefore - 2);
    expect(await count('checklist_items')).toBe(stepsBefore - (await stepsIn('handover')));
    // A client delete reaches the lists on its properties too.
    const third = await createSite(owner, { client: 'Cascade Two', property: 'Barn' });
    await createList(owner, third.property, 'With the client', 'handover');
    await owner(`/api/clients/${third.client}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await count('checklists')).toBe(listsBefore - 2);
  });
});
