// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS, IF_MATCH_HEADER } from '../shared/constants.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { jpegHeader } from './images.ts';
import { createSite, nodeHistory, photoForm, type Site } from './site.ts';
import type { AuditEvent } from '../shared/schemas/audit.ts';
import type {
  Checklist,
  ChecklistDetail,
  ChecklistItem,
  ChecklistSummary,
  ChecklistTemplate,
  TemplateStep,
} from '../shared/schemas/checklist.ts';
import type { Photo } from '../shared/schemas/photo.ts';

// The account's checklist templates against the real Worker: the three seeded
// procedures, a manager's edits (and nobody else's), a list that copies a
// template's steps and rules and keeps them when the template moves on, and
// every rule a step can carry — a photo before the check, an N/A where allowed,
// an answer of the right kind before the check — refused or recorded exactly as
// the step says.

const PASSWORD = 'template-phrase-one-1';
const WIDTH = 64;
const HEIGHT = 48;
const THUMB = 32;

let owner: ApiClient;
let member: ApiClient;
let site: Site;
let elsewhere: Site;

/** A step as the editor sends it: the words, and any rules over the plain ones. */
function step(text: string, rules: Partial<TemplateStep> = {}): TemplateStep {
  return {
    text,
    requiresPhoto: false,
    allowNa: false,
    answerKind: 'none',
    unit: '',
    hint: '',
    ...rules,
  };
}

async function templates(): Promise<ChecklistTemplate[]> {
  const reply = await owner<{ templates: ChecklistTemplate[] }>('/api/checklist-templates');
  return reply.templates;
}

async function addTemplate(name: string, steps: TemplateStep[]): Promise<ChecklistTemplate> {
  const { template } = await owner<{ template: ChecklistTemplate }>(
    '/api/checklist-templates',
    { method: 'POST', json: { name, steps } },
    HTTP_STATUS.CREATED,
  );
  return template;
}

async function makeList(template: string, name = 'Survey'): Promise<ChecklistDetail> {
  const { checklist } = await owner<{ checklist: Checklist }>(
    `/api/properties/${site.property}/checklists`,
    { method: 'POST', json: { name, template } },
    HTTP_STATUS.CREATED,
  );
  return await owner<ChecklistDetail>(`/api/checklists/${checklist.id}`);
}

async function patchStep(id: string, json: Record<string, unknown>): Promise<ChecklistItem> {
  const { item } = await owner<{ item: ChecklistItem }>(`/api/checklist-items/${id}`, {
    method: 'PATCH',
    json,
  });
  return item;
}

/** The message a refused step change answers with. */
async function refusal(
  id: string,
  json: Record<string, unknown>,
  expected: number,
): Promise<string> {
  const { message } = await owner<{ error: string; message: string }>(
    `/api/checklist-items/${id}`,
    { method: 'PATCH', json },
    expected,
  );
  return message;
}

/** "action: summary" of the newest change on the site's property. */
async function latestOnProperty(): Promise<string | undefined> {
  const [newest] = await nodeHistory(owner, 'properties', site.property);
  return newest;
}

/** One list's summary as the property page lists it. */
async function summaryOf(checklistId: string): Promise<ChecklistSummary | undefined> {
  const { checklists } = await owner<{ checklists: ChecklistSummary[] }>(
    `/api/properties/${site.property}/checklists`,
  );
  return checklists.find((entry) => entry.id === checklistId);
}

async function photoOn(segment: string, id: string): Promise<Photo> {
  const { photo } = await owner<{ photo: Photo }>(
    `/api/${segment}/${id}/photos`,
    {
      method: 'POST',
      body: photoForm(jpegHeader(WIDTH, HEIGHT), jpegHeader(THUMB, THUMB), 'Rack front'),
    },
    HTTP_STATUS.CREATED,
  );
  return photo;
}

function at(items: readonly ChecklistItem[], index: number): ChecklistItem {
  const item = items[index];
  if (item === undefined) {
    throw new Error(`no step at ${String(index)}`);
  }
  return item;
}

async function newestAudit(): Promise<AuditEvent | undefined> {
  const { events } = await owner<{ events: AuditEvent[] }>('/api/audit');
  return events[0];
}

beforeAll(async () => {
  owner = apiClient(await login());
  await addAccount(owner, 'templateuser', PASSWORD);
  member = apiClient(await signInAs('templateuser', PASSWORD));
  site = await createSite(owner, { client: 'Template Co', property: 'Plant' });
  elsewhere = await createSite(owner, { client: 'Other Co', property: 'Annex' });
});

describe('checklist templates', () => {
  it('starts with the three seeded procedures, their steps, and their rules, readable by anyone', async () => {
    const seeded = await member<{ templates: ChecklistTemplate[] }>('/api/checklist-templates');
    expect(seeded.templates.slice(0, 3).map((template) => [template.key, template.name])).toEqual([
      ['commissioning', 'Commissioning'],
      ['handover', 'Handover'],
      ['annual_service', 'Annual service'],
    ]);
    const [commissioning, handover, annual] = seeded.templates;
    expect(commissioning?.steps).toHaveLength(10);
    expect(handover?.steps).toHaveLength(4);
    expect(annual?.steps).toHaveLength(6);
    expect(annual?.steps[0]).toEqual(
      step('Check UPS runtime and battery date', {
        allowNa: true,
        answerKind: 'number',
        unit: 'min',
        hint: 'The runtime the UPS reports at its present load',
      }),
    );
    expect(
      commissioning?.steps.filter((entry) => entry.requiresPhoto).map((entry) => entry.text),
    ).toEqual(['Photograph the rack front and rear']);
    expect(commissioning?.steps[8]?.text).toBe("Confirm every access point's SSIDs and channels");
  });

  it('lets a manager add, change, and remove a template, each an audit event, and nobody else', async () => {
    const refused = await member<{ error: string }>(
      '/api/checklist-templates',
      { method: 'POST', json: { name: 'Mine', steps: [step('Do it')] } },
      HTTP_STATUS.FORBIDDEN,
    );
    expect(refused.error).toBe(API_ERROR.FORBIDDEN);

    const survey = await addTemplate('  Site survey  ', [
      step('Photograph the comms room', { requiresPhoto: true }),
      step('Is there a UPS?', { answerKind: 'yes-no', allowNa: true }),
    ]);
    expect(survey).toMatchObject({ key: '', name: 'Site survey', username: 'tester' });
    expect(survey.steps[1]).toEqual(
      step('Is there a UPS?', { answerKind: 'yes-no', allowNa: true }),
    );
    expect(await newestAudit()).toMatchObject({
      action: 'checklist_template_created',
      detail: 'Site survey',
    });
    const listed = await templates();
    expect(listed.map((template) => template.name)).toContain('Site survey');

    // The same name in another case is the same name.
    await owner(
      '/api/checklist-templates',
      { method: 'POST', json: { name: 'SITE SURVEY', steps: [step('Again')] } },
      HTTP_STATUS.CONFLICT,
    );
    for (const json of [
      { name: 'Empty', steps: [] },
      { name: 'Twice', steps: [step('Same'), step('same')] },
      { name: 'Unit', steps: [step('Words', { answerKind: 'text', unit: 'min' })] },
      { name: '', steps: [step('Nameless')] },
    ]) {
      await owner('/api/checklist-templates', { method: 'POST', json }, HTTP_STATUS.BAD_REQUEST);
    }

    await member(
      `/api/checklist-templates/${survey.id}`,
      { method: 'PATCH', json: { name: 'Mine now' } },
      HTTP_STATUS.FORBIDDEN,
    );
    const { template: renamed } = await owner<{ template: ChecklistTemplate }>(
      `/api/checklist-templates/${survey.id}`,
      { method: 'PATCH', json: { name: 'Site survey v2' } },
    );
    expect(renamed.name).toBe('Site survey v2');
    expect(renamed.steps).toEqual(survey.steps);
    expect(await newestAudit()).toMatchObject({ action: 'checklist_template_edited' });
    // A write against a version that has moved on is refused, and says what is there now.
    const stale = await call(`/api/checklist-templates/${survey.id}`, {
      method: 'PATCH',
      cookie: await login(),
      headers: { [IF_MATCH_HEADER]: `"${survey.updatedAt}"` },
      json: { name: 'Stale' },
    });
    expect(stale.status).toBe(HTTP_STATUS.PRECONDITION_FAILED);

    await member(
      `/api/checklist-templates/${survey.id}`,
      { method: 'DELETE' },
      HTTP_STATUS.FORBIDDEN,
    );
    await owner(
      `/api/checklist-templates/${survey.id}`,
      { method: 'DELETE' },
      HTTP_STATUS.NO_CONTENT,
    );
    expect(await newestAudit()).toMatchObject({
      action: 'checklist_template_removed',
      detail: 'Site survey v2',
    });
    await owner(`/api/checklist-templates/${survey.id}`, {}, HTTP_STATUS.NOT_FOUND);
  });

  it('copies a template’s steps and rules onto a list, which keeps them when the template changes or goes', async () => {
    const template = await addTemplate('Rooftop', [
      step('Photograph the mast', { requiresPhoto: true }),
      step('Signal at the mast', { answerKind: 'number', unit: 'dBm', hint: 'From the meter' }),
    ]);
    const list = await makeList(template.id, 'Rooftop walk');
    expect(list.checklist).toMatchObject({ template: template.id, templateName: 'Rooftop' });
    expect(
      list.items.map((item) => [item.text, item.requiresPhoto, item.answerKind, item.unit]),
    ).toEqual([
      ['Photograph the mast', true, 'none', ''],
      ['Signal at the mast', false, 'number', 'dBm'],
    ]);
    expect(at(list.items, 1).hint).toBe('From the meter');

    await owner(`/api/checklist-templates/${template.id}`, {
      method: 'PATCH',
      json: { name: 'Rooftop, revised', steps: [step('Something else')] },
    });
    await owner(
      `/api/checklist-templates/${template.id}`,
      { method: 'DELETE' },
      HTTP_STATUS.NO_CONTENT,
    );
    const after = await owner<ChecklistDetail>(`/api/checklists/${list.checklist.id}`);
    expect(after.checklist.templateName).toBe('Rooftop');
    expect(after.items.map((item) => item.text)).toEqual([
      'Photograph the mast',
      'Signal at the mast',
    ]);
    // A template that is gone cannot start a new list.
    const gone = await owner<{ error: string; message: string }>(
      `/api/properties/${site.property}/checklists`,
      { method: 'POST', json: { name: 'Late', template: template.id } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(gone.message).toBe('That checklist template no longer exists; pick another');
  });

  it('starts a list from a seeded template by its old key, the way an older app asks', async () => {
    const all = await templates();
    const handover = all.find((template) => template.key === 'handover');
    const list = await makeList('handover', 'Handover by key');
    expect(list.checklist.template).toBe(handover?.id);
    expect(list.items).toHaveLength(handover?.steps.length ?? 0);
  });

  it('lets an account limited to one client read the templates and change none of them', async () => {
    const scopedUser = await addAccount(owner, 'templatescoped', PASSWORD, 'admin');
    await env.DB.prepare('UPDATE memberships SET client_scope = ?2 WHERE user_id = ?1')
      .bind(scopedUser.id, site.client)
      .run();
    const scoped = apiClient(await signInAs('templatescoped', PASSWORD));
    const { templates: seen } = await scoped<{ templates: ChecklistTemplate[] }>(
      '/api/checklist-templates',
    );
    expect(seen.length).toBeGreaterThanOrEqual(3);
    await scoped(
      '/api/checklist-templates',
      { method: 'POST', json: { name: 'Scoped', steps: [step('No')] } },
      HTTP_STATUS.FORBIDDEN,
    );
    await scoped(
      `/api/checklist-templates/${seen[0]?.id ?? ''}`,
      { method: 'DELETE' },
      HTTP_STATUS.FORBIDDEN,
    );
  });
});

describe('checklist step rules', () => {
  let ruled: ChecklistTemplate;

  beforeAll(async () => {
    ruled = await addTemplate('Ruled', [
      step('Photograph the rack', { requiresPhoto: true }),
      step('Is the UPS on mains?', { answerKind: 'yes-no' }),
      step('UPS runtime', { answerKind: 'number', unit: 'min', allowNa: true }),
      step('Anything else', { answerKind: 'text' }),
      step('Plain step'),
    ]);
  });

  it('holds a photo step’s check until a current photo of this property is attached', async () => {
    const { items } = await makeList(ruled.id, 'Photo rule');
    const photoStep = at(items, 0);
    const held = await refusal(photoStep.id, { done: true }, HTTP_STATUS.CONFLICT);
    expect(held).toBe('Attach a photo to this step before checking it off');

    const foreign = await photoOn('properties', elsewhere.property);
    const away = await refusal(photoStep.id, { photoId: foreign.id }, HTTP_STATUS.BAD_REQUEST);
    expect(away).toBe('A step takes a photo filed on its own property');
    await refusal(
      photoStep.id,
      { photoId: '00000000-0000-4000-8000-000000000000' },
      HTTP_STATUS.BAD_REQUEST,
    );
    const archived = await photoOn('rooms', site.room);
    await owner(`/api/photos/${archived.id}/archive`, {
      method: 'POST',
      json: { reason: 'Blurred' },
    });
    const old = await refusal(photoStep.id, { photoId: archived.id }, HTTP_STATUS.BAD_REQUEST);
    expect(old).toBe('That photo is archived; attach a current one');

    // A photo filed on a room of this property is this site's evidence.
    const rack = await photoOn('rooms', site.room);
    const attached = await patchStep(photoStep.id, { photoId: rack.id });
    expect(attached).toMatchObject({ photoId: rack.id, done: false });
    const ticked = await patchStep(photoStep.id, { done: true });
    expect(ticked).toMatchObject({ done: true, na: false, photoId: rack.id });
    const keep = await refusal(photoStep.id, { photoId: null }, HTTP_STATUS.CONFLICT);
    expect(keep).toBe('Uncheck this step before taking its photo off');
    // Unchecked, the photo can come off; a photo and a check in one patch is fine too.
    await patchStep(photoStep.id, { done: false });
    expect(await patchStep(photoStep.id, { photoId: null })).toMatchObject({ photoId: null });
    expect(await patchStep(photoStep.id, { photoId: rack.id, done: true })).toMatchObject({
      done: true,
    });
    // The team's report prints the step with its photo's thumbnail beside it.
    const report = await call(`/api/properties/${site.property}/report`, { cookie: await login() });
    const html = await report.text();
    expect(html).toContain('alt="Taken for: Photograph the rack"');
    expect(html).toMatch(/<img class="step-photo" src="data:image\/jpeg;base64,[^"]+"/u);
  });

  it('checks an answer against its kind and wants one before the check', async () => {
    const { items, checklist } = await makeList(ruled.id, 'Answer rule');
    const yesNo = at(items, 1);
    const runtime = at(items, 2);
    const text = at(items, 3);
    const plain = at(items, 4);
    expect(await refusal(yesNo.id, { answer: 'maybe' }, HTTP_STATUS.BAD_REQUEST)).toBe(
      'Answer this step yes or no',
    );
    expect(await refusal(runtime.id, { answer: '4o' }, HTTP_STATUS.BAD_REQUEST)).toBe(
      'Answer this step with a number, such as 42 or 3.5',
    );
    expect(await refusal(plain.id, { answer: 'x' }, HTTP_STATUS.BAD_REQUEST)).toBe(
      'This step takes no answer',
    );
    expect(await refusal(runtime.id, { done: true }, HTTP_STATUS.CONFLICT)).toBe(
      'Answer this step before checking it off',
    );
    expect(await patchStep(yesNo.id, { answer: 'yes' })).toMatchObject({
      answer: 'yes',
      done: false,
    });
    expect(await patchStep(runtime.id, { answer: ' 42.5 ', done: true })).toMatchObject({
      answer: '42.5',
      done: true,
    });
    expect(await refusal(runtime.id, { answer: '' }, HTTP_STATUS.CONFLICT)).toBe(
      'Uncheck this step before clearing its answer',
    );
    await patchStep(text.id, { answer: 'Battery dated 2024-03', done: true });
    const history = await nodeHistory(owner, 'properties', site.property);
    expect(history[0]).toBe('checklist_item_done: Anything else: Battery dated 2024-03');
    expect(history[1]).toBe('checklist_item_done: UPS runtime: 42.5 min');
    expect(await summaryOf(checklist.id)).toMatchObject({ done: 2, na: 0, total: 5 });
  });

  it('marks a step N/A only where allowed, resolves it, and drops it out of the count', async () => {
    const { items, checklist } = await makeList(ruled.id, 'N/A rule');
    const runtime = at(items, 2);
    const plain = at(items, 4);
    expect(await refusal(plain.id, { na: true }, HTTP_STATUS.BAD_REQUEST)).toBe(
      'This step cannot be marked N/A',
    );
    await refusal(runtime.id, { na: true, done: true }, HTTP_STATUS.BAD_REQUEST);
    const set = await patchStep(runtime.id, { na: true });
    expect(set).toMatchObject({ done: true, na: true, doneByUsername: 'tester' });
    expect(set.doneAt).not.toBeNull();
    expect(await latestOnProperty()).toBe('checklist_item_na: UPS runtime');
    expect(await summaryOf(checklist.id)).toMatchObject({ done: 1, na: 1, total: 5 });
    // Taking the N/A back reopens it; a check on an N/A step makes it checked instead.
    expect(await patchStep(runtime.id, { na: false })).toMatchObject({
      done: false,
      na: false,
      doneBy: null,
    });
    expect(await latestOnProperty()).toBe('checklist_item_undone: UPS runtime');
    await patchStep(runtime.id, { na: true });
    expect(await patchStep(runtime.id, { answer: '30', done: true })).toMatchObject({
      done: true,
      na: false,
    });
  });

  it('completes a list whose open steps are all N/A or checked', async () => {
    const template = await addTemplate('Short', [
      step('Tick me'),
      step('Skip me', { allowNa: true }),
    ]);
    const { items, checklist } = await makeList(template.id, 'Short list');
    await patchStep(at(items, 0).id, { done: true });
    await patchStep(at(items, 1).id, { na: true });
    const detail = await owner<ChecklistDetail>(`/api/checklists/${checklist.id}`);
    expect(detail.checklist.completedAt).not.toBeNull();
    expect(await latestOnProperty()).toBe('checklist_completed: Short list');
  });

  it('lets go of a step’s photo when the photo is deleted for good', async () => {
    const { items } = await makeList(ruled.id, 'Photo gone');
    const photo = await photoOn('properties', site.property);
    await patchStep(at(items, 0).id, { photoId: photo.id });
    await owner(`/api/photos/${photo.id}/archive`, { method: 'POST', json: { reason: 'Wrong' } });
    await owner(`/api/photos/${photo.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const { item } = await owner<{ item: ChecklistItem }>(
      `/api/checklist-items/${at(items, 0).id}`,
      {
        method: 'PATCH',
        json: {},
      },
    );
    expect(item.photoId).toBeNull();
  });
});
