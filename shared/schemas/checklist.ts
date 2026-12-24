// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  BUILT_IN_TEMPLATE_KEYS,
  CHECKLIST_ANSWER_KINDS,
  CUSTOM_TEMPLATE,
  type StepCounts,
} from '../checklists.ts';
import {
  CHECKLIST_ANSWER_HINT_MAX_LENGTH,
  CHECKLIST_ANSWER_MAX_LENGTH,
  CHECKLIST_ANSWER_UNIT_MAX_LENGTH,
  CHECKLIST_ITEM_MAX_LENGTH,
  CHECKLIST_ITEM_NOTE_MAX_LENGTH,
  CHECKLIST_NAME_MAX_LENGTH,
  CHECKLIST_TEMPLATE_STEPS_MAX,
} from '../constants.ts';
import { dateSchema, idSchema, pathSchema, sortOrderSchema, timestampSchema } from './common.ts';
import { signoffSchema } from './signoff.ts';
import { shownName } from './user.ts';

// A checklist is a named list of steps on a property — a commissioning
// procedure, a handover, the annual service — and the record of who resolved
// each step and when. Steps are checked one at a time from a phone, so every
// write is small: one step's check, N/A, answer, photo, note, text, or
// position. The maker and each ticker are copied onto the rows by username
// and display name so the record still reads once the account is gone.
//
// The steps come from the account's templates (migration 0094), each step
// carrying its rules (shared/checklists.ts): a photo it needs, an N/A it
// allows, an answer it asks for. A step's `done` means resolved — checked, or
// marked N/A — so a list is complete when every step is done; `na` says which
// of the resolved steps were marked not applicable, and they drop out of the
// list's percentage.

export const checklistAnswerKindSchema = z.enum(CHECKLIST_ANSWER_KINDS);

export const checklistNameSchema = z
  .string()
  .check(z.trim(), z.minLength(1, 'Required'), z.maxLength(CHECKLIST_NAME_MAX_LENGTH));

export const checklistItemTextSchema = z
  .string()
  .check(z.trim(), z.minLength(1, 'Write the step first'), z.maxLength(CHECKLIST_ITEM_MAX_LENGTH));

export const checklistItemNoteSchema = z
  .string()
  .check(z.trim(), z.maxLength(CHECKLIST_ITEM_NOTE_MAX_LENGTH));

/** A step's answer as sent: trimmed and bounded here, checked against the step's kind by the Worker. */
export const checklistAnswerSchema = z
  .string()
  .check(z.trim(), z.maxLength(CHECKLIST_ANSWER_MAX_LENGTH));

const unitSchema = z.string().check(z.trim(), z.maxLength(CHECKLIST_ANSWER_UNIT_MAX_LENGTH));
const hintSchema = z.string().check(z.trim(), z.maxLength(CHECKLIST_ANSWER_HINT_MAX_LENGTH));

export const checklistSchema = z.object({
  id: idSchema,
  propertyId: idSchema,
  name: z.string(),
  /** The id of the template the steps were copied from; '' for a custom list. */
  template: z.string(),
  /**
   * The template's name when the list was made (migration 0094), so the list
   * still says which procedure it followed after the template is renamed or
   * removed; '' for a custom list.
   */
  templateName: z._default(z.string(), ''),
  /** Who made the list; null once their account is removed. */
  userId: z.nullable(idSchema),
  username: z.string(),
  displayName: z.string(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  /** Set the moment the last step was resolved; null while any step is open. */
  completedAt: z.nullable(timestampSchema),
  /**
   * The day the list should be finished by (migration 0122), or null for none.
   * Past it and not complete, the list is on the attention list and in the
   * expiry digest; defaulted so a reply kept from before reads.
   */
  dueOn: z._default(z.nullable(dateSchema), null),
});
export type Checklist = z.infer<typeof checklistSchema>;

export const checklistItemSchema = z.object({
  id: idSchema,
  checklistId: idSchema,
  /** 0-based order within the list. */
  position: z.int(),
  text: z.string(),
  /** Resolved: checked, or marked not applicable (see `na`). */
  done: z.boolean(),
  /** Marked not applicable; always resolved as well. */
  na: z._default(z.boolean(), false),
  /** Who resolved it; null while open, or once their account is removed. */
  doneBy: z.nullable(idSchema),
  doneByUsername: z.string(),
  doneByDisplayName: z.string(),
  doneAt: z.nullable(timestampSchema),
  /** What was found or done at the step; '' when nothing was written. */
  note: z.string(),
  /** The step cannot be checked until a photo is attached to it. */
  requiresPhoto: z._default(z.boolean(), false),
  /** The step may be marked not applicable. */
  allowNa: z._default(z.boolean(), false),
  /** What the step asks for beside the check. */
  answerKind: z._default(checklistAnswerKindSchema, 'none'),
  /** The unit a number answer is in ("min"); '' for none. */
  unit: z._default(z.string(), ''),
  /** A line under the answer saying what to record; '' for none. */
  hint: z._default(z.string(), ''),
  /** The answer as recorded: 'yes'/'no', a number as typed, or text; '' while unanswered. */
  answer: z._default(z.string(), ''),
  /** The photo attached to the step, filed on the property; null while there is none. */
  photoId: z._default(z.nullable(idSchema), null),
  createdAt: timestampSchema,
});
export type ChecklistItem = z.infer<typeof checklistItemSchema>;

/**
 * A step as it is written on the list itself: open and unchecked, with no rules
 * — no photo to attach, no N/A, no answer. Who resolves it, and when, is
 * recorded by the Worker when that is sent.
 */
export function openChecklistItem(
  step: Pick<ChecklistItem, 'id' | 'checklistId' | 'position' | 'text' | 'createdAt'>,
): ChecklistItem {
  return {
    id: step.id,
    checklistId: step.checklistId,
    position: step.position,
    text: step.text,
    done: false,
    na: false,
    doneBy: null,
    doneByUsername: '',
    doneByDisplayName: '',
    doneAt: null,
    note: '',
    requiresPhoto: false,
    allowNa: false,
    answerKind: 'none',
    unit: '',
    hint: '',
    answer: '',
    photoId: null,
    createdAt: step.createdAt,
  };
}

/** A list as the property page shows it: the row plus how far along it is. */
export const checklistSummarySchema = z.object({
  ...checklistSchema.shape,
  /** Steps resolved, N/A ones included. */
  done: z.int(),
  /** Steps marked not applicable. */
  na: z._default(z.int(), 0),
  total: z.int(),
  /** When the standing customer sign-off was given; null while the list is unsigned. */
  signedOffAt: z._default(z.nullable(timestampSchema), null),
});
export type ChecklistSummary = z.infer<typeof checklistSummarySchema>;

export const checklistListSchema = z.object({
  /** Oldest first, the order they were made in. */
  checklists: z.array(checklistSummarySchema),
});

/**
 * The checklist page: the list, its steps in order, every customer sign-off it
 * has had (the standing one first, then the re-opened ones newest first), and
 * the property's path for the breadcrumb.
 */
export const checklistDetailSchema = z.object({
  checklist: checklistSchema,
  items: z.array(checklistItemSchema),
  signoffs: z._default(z.array(signoffSchema), []),
  path: pathSchema,
});
export type ChecklistDetail = z.infer<typeof checklistDetailSchema>;

export const checklistEnvelopeSchema = z.object({ checklist: checklistSchema });
export const checklistItemEnvelopeSchema = z.object({ item: checklistItemSchema });

/**
 * Which template a new list starts from: a template's id, `custom` for none,
 * or the key of a seeded template (what an older copy of the app sends).
 */
export const checklistTemplateChoiceSchema = z.union([
  z.literal(CUSTOM_TEMPLATE),
  z.enum(BUILT_IN_TEMPLATE_KEYS),
  idSchema,
]);

export const checklistInputSchema = z.strictObject({
  name: checklistNameSchema,
  template: checklistTemplateChoiceSchema,
  /** The day it should be done by; left out by an older copy of the app, which means none. */
  dueOn: z._default(z.nullable(dateSchema), null),
});
export type ChecklistInput = z.input<typeof checklistInputSchema>;

/** A rename, a new due date (null clears it), or both. */
export const checklistPatchSchema = z
  .strictObject({
    name: z.optional(checklistNameSchema),
    dueOn: z.optional(z.nullable(dateSchema)),
  })
  .check(
    z.refine((patch) => patch.name !== undefined || patch.dueOn !== undefined, {
      error: 'Send a name, a due date, or both',
    }),
  );
export type ChecklistPatch = z.infer<typeof checklistPatchSchema>;

export const checklistItemInputSchema = z.strictObject({ text: checklistItemTextSchema });
export type ChecklistItemInput = z.infer<typeof checklistItemInputSchema>;

export const checklistItemPatchSchema = z
  .strictObject({
    text: z.optional(checklistItemTextSchema),
    /** Check (true) or reopen (false); reopening also clears an N/A. */
    done: z.optional(z.boolean()),
    /** Mark not applicable (true), or take the N/A back (false). */
    na: z.optional(z.boolean()),
    note: z.optional(checklistItemNoteSchema),
    answer: z.optional(checklistAnswerSchema),
    /** Attach a photo filed under the list's property, or take it off (null). */
    photoId: z.optional(z.nullable(idSchema)),
    /** Move the step to this 0-based place; past the end means last. */
    position: z.optional(z.int().check(z.gte(0))),
  })
  .check(
    z.refine(
      (patch) => patch.done === undefined || patch.na === undefined,
      'Check a step or mark it N/A, not both at once',
    ),
  );
export type ChecklistItemPatch = z.infer<typeof checklistItemPatchSchema>;

// --- Account templates (migration 0094) -----------------------

/** One step of a template: its text and the rules every list made from it copies. */
export const templateStepSchema = z
  .strictObject({
    text: checklistItemTextSchema,
    requiresPhoto: z._default(z.boolean(), false),
    allowNa: z._default(z.boolean(), false),
    answerKind: z._default(checklistAnswerKindSchema, 'none'),
    unit: z._default(unitSchema, ''),
    hint: z._default(hintSchema, ''),
  })
  .check(
    z.refine(
      (step) => step.answerKind === 'number' || step.unit === '',
      'Only a number answer has a unit',
    ),
  );
export type TemplateStep = z.infer<typeof templateStepSchema>;
/** A step as it is written, its rules left out where they are the defaults (the template gallery, V6). */
export type TemplateStepInput = z.input<typeof templateStepSchema>;

export const templateStepsSchema = z.array(templateStepSchema).check(
  z.minLength(1, 'A template needs at least one step'),
  z.maxLength(CHECKLIST_TEMPLATE_STEPS_MAX),
  z.refine(
    (steps) => new Set(steps.map((step) => step.text.toLowerCase())).size === steps.length,
    'Two steps say the same thing; reword or remove one',
  ),
);

export const checklistTemplateSchema = z.object({
  id: idSchema,
  /** The seeded template's key ('commissioning', …); '' for one the account wrote. */
  key: z.string(),
  name: z.string(),
  steps: z.array(templateStepSchema),
  sortOrder: sortOrderSchema,
  /** Who wrote or last changed it; null for a seeded one or once the account is removed. */
  userId: z.nullable(idSchema),
  username: z.string(),
  /**
   * That account's display name as it is now ('' when none, or the account is
   * gone): name the person with `shownName`. Defaulted so a reply kept from
   * before it existed still reads.
   */
  displayName: z._default(z.string(), ''),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type ChecklistTemplate = z.infer<typeof checklistTemplateSchema>;

export const checklistTemplateListSchema = z.object({
  /** In the order the account keeps them: the seeded ones first, then by name. */
  templates: z.array(checklistTemplateSchema),
});
export const checklistTemplateEnvelopeSchema = z.object({ template: checklistTemplateSchema });

const templateFields = { name: checklistNameSchema, steps: templateStepsSchema };
export const checklistTemplateInputSchema = z.strictObject(templateFields);
export type ChecklistTemplateInput = z.infer<typeof checklistTemplateInputSchema>;
export const checklistTemplatePatchSchema = z.partial(z.strictObject(templateFields));
export type ChecklistTemplatePatch = z.infer<typeof checklistTemplatePatchSchema>;

/**
 * "7 of 9 done · 1 N/A", or that there is nothing to check yet. `done` counts
 * every resolved step and `na` the N/A ones among them (none when absent), so
 * an N/A step drops out of both sides of the figure.
 */
export function checklistProgress(
  list: Pick<StepCounts, 'done' | 'total'> & { readonly na?: number },
): string {
  if (list.total === 0) {
    return 'No steps yet';
  }
  const na = list.na ?? 0;
  const progress = `${String(list.done - na)} of ${String(list.total - na)} done`;
  return na === 0 ? progress : `${progress} · ${String(na)} N/A`;
}

/** The name of whoever resolved a step (display name, else username); '' while it is open. */
export function doneByName(
  item: Pick<ChecklistItem, 'doneByUsername' | 'doneByDisplayName'>,
): string {
  return shownName({ username: item.doneByUsername, displayName: item.doneByDisplayName });
}
