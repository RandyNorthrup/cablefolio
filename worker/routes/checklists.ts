// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import {
  answerMissing,
  answerProblem,
  answerText,
  clientCopyOfSteps,
  CUSTOM_TEMPLATE,
  isBuiltInTemplateKey,
} from '../../shared/checklists.ts';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { showValue } from '../../shared/history.ts';
import { canRemoveChecklist, isPortalAccount } from '../../shared/roles.ts';
import {
  type Checklist,
  type ChecklistDetail,
  type ChecklistItem,
  type ChecklistItemPatch,
  checklistInputSchema,
  checklistItemInputSchema,
  checklistItemPatchSchema,
  checklistPatchSchema,
  type ChecklistTemplate,
} from '../../shared/schemas/checklist.ts';
import { getChecklistTemplate, getChecklistTemplateByKey } from '../db/checklist-templates.ts';
import {
  addChecklistItem,
  type ChecklistActor,
  createChecklist,
  deleteChecklist,
  deleteChecklistItem,
  getChecklist,
  getChecklistItem,
  type ItemChange,
  listChecklistItems,
  listChecklists,
  updateChecklist,
  stepState,
  targetState,
  updateChecklistItem,
} from '../db/checklists.ts';
import { pathFor, pathForProperty } from '../db/paths.ts';
import { getPhoto } from '../db/photos.ts';
import { getProperty } from '../db/properties.ts';
import { listSignoffs, signatureKeysOf } from '../db/signoffs.ts';
import { conflict, forbidden, invalid, notFound } from '../http/errors.ts';
import { clientCopyOfSignoffs } from '../http/portal.ts';
import { assertFresh, ifMatch, orStale, replayedCreate, setEtag } from '../http/preconditions.ts';
import { parseCreateBody, parseJsonBody } from '../http/validate.ts';
import { logChange } from './history.ts';
import { assertUnsigned } from './signoffs.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Checklists on a property and their steps:
//   GET    /api/properties/:id/checklists   each with done/N/A/total counts
//   POST   /api/properties/:id/checklists   { name, template } → 201 { checklist }
//   GET    /api/checklists/:id              { checklist, items, path }
//   PATCH  /api/checklists/:id              { name }
//   DELETE /api/checklists/:id              by its maker or a manager
//   POST   /api/checklists/:id/items        { text } → 201 { item }
//   PATCH  /api/checklist-items/:id         { text?, done?, na?, answer?, photoId?, note?, position? }
//   DELETE /api/checklist-items/:id
// `template` is one of the account's templates by id, `custom` for a list
// written from scratch, or a seeded template's old key. A check or an N/A
// records who and when; reopening clears them; the list's completed_at follows
// its steps. Each step's rules are checked here before anything is written: a
// step that needs a photo is checked only with one attached (a current photo
// filed under the list's own property), an N/A only where the step allows it,
// and an answer must fit the step's kind and be given before the check. The
// property's history gets an entry for a list added or removed, every check,
// N/A, and uncheck, and the moment a list is completed, so the record outlives
// the list. A list the customer signed off (worker/routes/signoffs.ts) is
// locked: every write below is refused until a manager re-opens it, and its
// detail carries its sign-offs.

export const checklistRoutes = new Hono<AppEnv>();

function actorOf(c: Context<AppEnv>): ChecklistActor {
  const user = c.get('user');
  return { userId: user.id, username: user.username, displayName: user.displayName };
}

async function checklistOrThrow(c: Context<AppEnv>, id: string): Promise<Checklist> {
  const checklist = await getChecklist(c.env.DB, id);
  if (checklist === null) {
    throw notFound('Checklist');
  }
  return checklist;
}

/** History on the property, in the list's name: "checklist_completed · Commissioning". */
async function logOnProperty(
  c: Context<AppEnv>,
  checklist: Checklist,
  action: 'checklist_added' | 'checklist_removed' | 'checklist_completed',
): Promise<void> {
  await logChange(c, {
    action,
    type: 'property',
    id: checklist.propertyId,
    summary: showValue(checklist.name),
  });
}

/** What a resolved step reads as in the history: its text, and its answer when it has one. */
function stepSummary(item: ChecklistItem): string {
  const answer = answerText(item);
  return showValue(answer === '' ? item.text : `${item.text}: ${answer}`);
}

/** The history action for a step that moved: checked, marked N/A, or reopened. */
const STEP_ACTIONS = {
  done: 'checklist_item_done',
  na: 'checklist_item_na',
  open: 'checklist_item_undone',
} as const;

/** The step's move (when there was one), then the completion it caused, so the two read in order. */
async function logStepChange(
  c: Context<AppEnv>,
  checklist: Checklist,
  change: ItemChange,
  moved?: keyof typeof STEP_ACTIONS,
): Promise<void> {
  if (moved !== undefined) {
    await logChange(c, {
      action: STEP_ACTIONS[moved],
      type: 'property',
      id: checklist.propertyId,
      summary: stepSummary(change.item),
    });
  }
  if (change.completion === 'completed') {
    await logOnProperty(c, checklist, 'checklist_completed');
  }
}

/**
 * The template a new list names: one of the organization's by id, a seeded one
 * by its old key, or none for a custom list. A template that is no longer there
 * — or is another organization's — is refused rather than quietly making an
 * empty list.
 */
async function templateFor(c: Context<AppEnv>, choice: string): Promise<ChecklistTemplate | null> {
  if (choice === CUSTOM_TEMPLATE) {
    return null;
  }
  const template = isBuiltInTemplateKey(choice)
    ? await getChecklistTemplateByKey(c.env.DB, c.get('organizationId'), choice)
    : await getChecklistTemplate(c.env.DB, c.get('organizationId'), choice);
  if (template === null) {
    throw invalid('That checklist template no longer exists; pick another');
  }
  return template;
}

/**
 * The photo a step is given must be a current photo filed somewhere under the
 * list's own property (the property itself, or a room, rack, device, or run
 * in it): the step's evidence is a picture of this site, not of another one.
 */
async function assertStepPhoto(
  c: Context<AppEnv>,
  propertyId: string,
  photoId: string,
): Promise<void> {
  const stored = await getPhoto(c.env.DB, photoId);
  if (stored === null) {
    throw invalid('That photo does not exist');
  }
  if (stored.photo.archivedAt !== null) {
    throw invalid('That photo is archived; attach a current one');
  }
  const path = await pathFor(c.env.DB, stored.photo.nodeType, stored.photo.nodeId);
  if (path?.some((entry) => entry.type === 'property' && entry.id === propertyId) !== true) {
    throw invalid('A step takes a photo filed on its own property');
  }
}

/**
 * The step's rules against what the patch would leave: an answer must fit
 * the step's kind; N/A only where the step allows it; a checked step needs its
 * photo and its answer, both to be checked and to stay checked.
 */
async function assertStepRules(
  c: Context<AppEnv>,
  checklist: Checklist,
  existing: ChecklistItem,
  patch: ChecklistItemPatch,
): Promise<void> {
  if (patch.answer !== undefined) {
    const problem = answerProblem(existing.answerKind, patch.answer);
    if (problem !== null) {
      throw invalid(problem);
    }
  }
  if (patch.photoId !== undefined && patch.photoId !== null) {
    await assertStepPhoto(c, checklist.propertyId, patch.photoId);
  }
  const before = stepState(existing);
  const after = targetState(before, patch);
  if (after === 'na' && before !== 'na' && !existing.allowNa) {
    throw invalid('This step cannot be marked N/A');
  }
  if (after !== 'done') {
    return;
  }
  const checking = before !== 'done';
  const photoId = patch.photoId === undefined ? existing.photoId : patch.photoId;
  if (existing.requiresPhoto && photoId === null) {
    throw conflict(
      checking
        ? 'Attach a photo to this step before checking it off'
        : 'Uncheck this step before taking its photo off',
    );
  }
  const answer = patch.answer ?? existing.answer;
  if (answerMissing({ answerKind: existing.answerKind, answer })) {
    throw conflict(
      checking
        ? 'Answer this step before checking it off'
        : 'Uncheck this step before clearing its answer',
    );
  }
}

checklistRoutes.get('/properties/:id/checklists', async (c) => {
  const id = c.req.param('id');
  if ((await getProperty(c.env.DB, id)) === null) {
    throw notFound('Property');
  }
  return c.json({ checklists: await listChecklists(c.env.DB, id) });
});

checklistRoutes.post('/properties/:id/checklists', async (c) => {
  const id = c.req.param('id');
  const { input, id: given } = await parseCreateBody(c, checklistInputSchema);
  if ((await getProperty(c.env.DB, id)) === null) {
    throw notFound('Property');
  }
  const template = await templateFor(c, input.template);
  const stored = template?.id ?? '';
  const replay = await replayedCreate(
    given,
    { name: input.name, template: stored },
    async (at) => await getChecklist(c.env.DB, at),
    { propertyId: id, userId: c.get('user').id, template: stored },
  );
  if (replay !== null) {
    return c.json({ checklist: replay });
  }
  const checklist = await createChecklist(
    c.env.DB,
    { ...actorOf(c), propertyId: id, name: input.name, template, dueOn: input.dueOn },
    given ?? undefined,
  );
  await logOnProperty(c, checklist, 'checklist_added');
  return c.json({ checklist }, HTTP_STATUS.CREATED);
});

checklistRoutes.get('/checklists/:id', async (c) => {
  const checklist = await checklistOrThrow(c, c.req.param('id'));
  const path = await pathForProperty(c.env.DB, checklist.propertyId);
  if (path === null) {
    throw notFound('Checklist');
  }
  const items = await listChecklistItems(c.env.DB, checklist.id);
  const signoffs = await listSignoffs(c.env.DB, { kind: 'checklist', id: checklist.id });
  // A client's portal account reads the steps without their notes, as the
  // client's copy of the report would (shared/checklists.ts), and the
  // sign-offs without why one was re-opened.
  const portal = isPortalAccount(c.get('user').role);
  const body: ChecklistDetail = {
    checklist,
    items: portal ? clientCopyOfSteps(items) : items,
    signoffs: portal ? clientCopyOfSignoffs(signoffs) : signoffs,
    path,
  };
  setEtag(c, checklist.updatedAt);
  return c.json(body);
});

checklistRoutes.patch('/checklists/:id', async (c) => {
  const id = c.req.param('id');
  const patch = await parseJsonBody(c, checklistPatchSchema);
  await checklistOrThrow(c, id);
  await assertUnsigned(c, { kind: 'checklist', id });
  const checklist = await orStale(
    await updateChecklist(c.env.DB, id, patch, ifMatch(c)),
    async () => await getChecklist(c.env.DB, id),
  );
  return c.json({ checklist });
});

checklistRoutes.delete('/checklists/:id', async (c) => {
  const checklist = await checklistOrThrow(c, c.req.param('id'));
  assertFresh(ifMatch(c), checklist);
  if (!canRemoveChecklist(c.get('user'), checklist.userId)) {
    throw forbidden('Only whoever made the checklist or an admin can remove it');
  }
  const subject = { kind: 'checklist', id: checklist.id } as const;
  await assertUnsigned(c, subject);
  // The signatures of sign-offs since re-opened go with the list, bytes and all.
  const signatures = await signatureKeysOf(c.env.DB, subject);
  // The entry is written first so it carries the property's path while the list is still there.
  await logOnProperty(c, checklist, 'checklist_removed');
  if (!(await deleteChecklist(c.env.DB, checklist.id))) {
    throw notFound('Checklist');
  }
  if (signatures.length > 0) {
    await c.env.PHOTOS.delete(signatures);
  }
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

checklistRoutes.post('/checklists/:id/items', async (c) => {
  const id = c.req.param('id');
  const { input, id: given } = await parseCreateBody(c, checklistItemInputSchema);
  await checklistOrThrow(c, id);
  const replay = await replayedCreate(
    given,
    input,
    async (at) => await getChecklistItem(c.env.DB, at),
    { checklistId: id },
  );
  if (replay !== null) {
    return c.json({ item: replay });
  }
  await assertUnsigned(c, { kind: 'checklist', id });
  const change = await addChecklistItem(c.env.DB, id, input.text, given ?? undefined);
  return c.json({ item: change.item }, HTTP_STATUS.CREATED);
});

checklistRoutes.patch('/checklist-items/:id', async (c) => {
  const id = c.req.param('id');
  const patch = await parseJsonBody(c, checklistItemPatchSchema);
  const existing = await getChecklistItem(c.env.DB, id);
  if (existing === null) {
    throw notFound('Checklist step');
  }
  const checklist = await checklistOrThrow(c, existing.checklistId);
  await assertUnsigned(c, { kind: 'checklist', id: checklist.id });
  await assertStepRules(c, checklist, existing, patch);
  const change = await updateChecklistItem(c.env.DB, id, patch, actorOf(c));
  if (change === null) {
    throw notFound('Checklist step');
  }
  // A check that matches what is recorded changes nothing and records nothing.
  const before = stepState(existing);
  const after = targetState(before, patch);
  await logStepChange(c, checklist, change, after === before ? undefined : after);
  return c.json({ item: change.item });
});

checklistRoutes.delete('/checklist-items/:id', async (c) => {
  const id = c.req.param('id');
  const existing = await getChecklistItem(c.env.DB, id);
  if (existing === null) {
    throw notFound('Checklist step');
  }
  const checklist = await checklistOrThrow(c, existing.checklistId);
  await assertUnsigned(c, { kind: 'checklist', id: checklist.id });
  const change = await deleteChecklistItem(c.env.DB, id);
  if (change === null) {
    throw notFound('Checklist step');
  }
  await logStepChange(c, checklist, change);
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
