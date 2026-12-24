// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import {
  CHECKLIST_ANSWER_MAX_LENGTH,
  CHECKLIST_ANSWER_UNIT_MAX_LENGTH,
  CHECKLIST_ITEM_MAX_LENGTH,
  CHECKLIST_ITEM_NOTE_MAX_LENGTH,
  CHECKLIST_NAME_MAX_LENGTH,
  CHECKLIST_TEMPLATE_STEPS_MAX,
} from '../constants.ts';
import {
  type ChecklistItem,
  checklistDetailSchema,
  checklistInputSchema,
  checklistItemInputSchema,
  checklistItemPatchSchema,
  checklistItemSchema,
  checklistPatchSchema,
  checklistProgress,
  checklistSummarySchema,
  checklistTemplateInputSchema,
  checklistTemplatePatchSchema,
  doneByName,
  openChecklistItem,
  templateStepSchema,
} from './checklist.ts';

const AT = '2026-09-06T10:00:00.000Z';
const ID = '00000000-0000-4000-8000-000000000001';

function item(overrides: Partial<ChecklistItem> = {}): ChecklistItem {
  return {
    ...openChecklistItem({
      id: ID,
      checklistId: ID,
      position: 0,
      text: 'Label every run at both ends',
      createdAt: AT,
    }),
    ...overrides,
  };
}

describe('checklist patches', () => {
  it('takes a name, a due date or none, or both, and refuses an empty patch', () => {
    expect(z.parse(checklistPatchSchema, { dueOn: null })).toEqual({ dueOn: null });
    expect(z.parse(checklistPatchSchema, { name: ' Survey ', dueOn: '2026-12-01' })).toEqual({
      name: 'Survey',
      dueOn: '2026-12-01',
    });
    expect(z.safeParse(checklistPatchSchema, {}).success).toBe(false);
    expect(z.safeParse(checklistPatchSchema, { dueOn: '2026-13-40' }).success).toBe(false);
  });
});

describe('checklist inputs', () => {
  it('needs a trimmed name within the limit and a template by id, by seeded key, or custom', () => {
    expect(z.parse(checklistInputSchema, { name: '  Handover  ', template: 'handover' })).toEqual({
      name: 'Handover',
      template: 'handover',
      dueOn: null,
    });
    expect(
      z.parse(checklistInputSchema, { name: 'Mine', template: ID, dueOn: '2026-12-01' }),
    ).toEqual({
      name: 'Mine',
      template: ID,
      dueOn: '2026-12-01',
    });
    expect(z.parse(checklistInputSchema, { name: 'Blank', template: 'custom' }).template).toBe(
      'custom',
    );
    expect(z.safeParse(checklistInputSchema, { name: '  ', template: 'handover' }).success).toBe(
      false,
    );
    expect(
      z.safeParse(checklistInputSchema, {
        name: 'x'.repeat(CHECKLIST_NAME_MAX_LENGTH + 1),
        template: 'custom',
      }).success,
    ).toBe(false);
    expect(z.safeParse(checklistInputSchema, { name: 'Fine', template: '' }).success).toBe(false);
    expect(z.safeParse(checklistInputSchema, { name: 'Fine', template: 'other' }).success).toBe(
      false,
    );
    expect(
      z.safeParse(checklistInputSchema, { name: 'Fine', template: 'custom', extra: 1 }).success,
    ).toBe(false);
  });

  it('renames with a name alone', () => {
    expect(z.parse(checklistPatchSchema, { name: ' New ' })).toEqual({ name: 'New' });
    expect(z.safeParse(checklistPatchSchema, {}).success).toBe(false);
    expect(z.safeParse(checklistPatchSchema, { name: 'New', template: 'custom' }).success).toBe(
      false,
    );
  });

  it('takes a step as trimmed text within the limit', () => {
    expect(z.parse(checklistItemInputSchema, { text: '  Test every run  ' })).toEqual({
      text: 'Test every run',
    });
    expect(z.safeParse(checklistItemInputSchema, { text: '' }).success).toBe(false);
    expect(
      z.safeParse(checklistItemInputSchema, { text: 'x'.repeat(CHECKLIST_ITEM_MAX_LENGTH + 1) })
        .success,
    ).toBe(false);
  });

  it('patches a step by any of its parts, each checked, and nothing else', () => {
    expect(z.parse(checklistItemPatchSchema, {})).toEqual({});
    expect(z.parse(checklistItemPatchSchema, { done: true, note: ' ok ', position: 3 })).toEqual({
      done: true,
      note: 'ok',
      position: 3,
    });
    expect(z.safeParse(checklistItemPatchSchema, { done: 'yes' }).success).toBe(false);
    expect(z.safeParse(checklistItemPatchSchema, { position: -1 }).success).toBe(false);
    expect(z.safeParse(checklistItemPatchSchema, { position: 1.5 }).success).toBe(false);
    expect(z.safeParse(checklistItemPatchSchema, { text: ' '.repeat(3) }).success).toBe(false);
    expect(
      z.safeParse(checklistItemPatchSchema, {
        note: 'x'.repeat(CHECKLIST_ITEM_NOTE_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
    expect(z.safeParse(checklistItemPatchSchema, { checklistId: ID }).success).toBe(false);
  });

  it('patches an N/A, an answer, and a photo, and refuses a check and an N/A together', () => {
    expect(z.parse(checklistItemPatchSchema, { na: true })).toEqual({ na: true });
    expect(z.parse(checklistItemPatchSchema, { answer: '  45 ' })).toEqual({ answer: '45' });
    expect(z.parse(checklistItemPatchSchema, { photoId: ID })).toEqual({ photoId: ID });
    expect(z.parse(checklistItemPatchSchema, { photoId: null })).toEqual({ photoId: null });
    expect(z.safeParse(checklistItemPatchSchema, { photoId: 'not-an-id' }).success).toBe(false);
    expect(
      z.safeParse(checklistItemPatchSchema, { answer: 'x'.repeat(CHECKLIST_ANSWER_MAX_LENGTH + 1) })
        .success,
    ).toBe(false);
    expect(z.safeParse(checklistItemPatchSchema, { done: true, na: true }).success).toBe(false);
    expect(z.safeParse(checklistItemPatchSchema, { done: false, na: false }).success).toBe(false);
  });
});

describe('checklist templates', () => {
  const step = {
    text: 'Check UPS runtime',
    requiresPhoto: false,
    allowNa: true,
    answerKind: 'number',
    unit: 'min',
    hint: 'At the present load',
  };

  it('takes a step with its rules, filling in the rules a plain step leaves out', () => {
    expect(z.parse(templateStepSchema, step)).toEqual(step);
    expect(z.parse(templateStepSchema, { text: '  Walk the rack  ' })).toEqual({
      text: 'Walk the rack',
      requiresPhoto: false,
      allowNa: false,
      answerKind: 'none',
      unit: '',
      hint: '',
    });
  });

  it('refuses a unit on anything but a number, an unknown kind, and an over-long unit', () => {
    expect(z.safeParse(templateStepSchema, { ...step, answerKind: 'text' }).success).toBe(false);
    expect(z.safeParse(templateStepSchema, { ...step, answerKind: 'text', unit: '' }).success).toBe(
      true,
    );
    expect(z.safeParse(templateStepSchema, { ...step, answerKind: 'date' }).success).toBe(false);
    expect(
      z.safeParse(templateStepSchema, {
        ...step,
        unit: 'x'.repeat(CHECKLIST_ANSWER_UNIT_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
    expect(z.safeParse(templateStepSchema, { ...step, colour: 'red' }).success).toBe(false);
  });

  it('needs a name and between one and the ceiling of distinct steps', () => {
    expect(
      z.safeParse(checklistTemplateInputSchema, { name: 'Survey', steps: [step] }).success,
    ).toBe(true);
    expect(z.safeParse(checklistTemplateInputSchema, { name: 'Survey', steps: [] }).success).toBe(
      false,
    );
    expect(z.safeParse(checklistTemplateInputSchema, { name: '', steps: [step] }).success).toBe(
      false,
    );
    const twice = z.safeParse(checklistTemplateInputSchema, {
      name: 'Survey',
      steps: [step, { ...step, text: 'check ups RUNTIME' }],
    });
    expect(twice.success).toBe(false);
    expect(twice.error?.issues[0]?.message).toBe(
      'Two steps say the same thing; reword or remove one',
    );
    const many = Array.from({ length: CHECKLIST_TEMPLATE_STEPS_MAX + 1 }, (_, index) => ({
      text: `Step ${String(index)}`,
    }));
    expect(z.safeParse(checklistTemplateInputSchema, { name: 'Long', steps: many }).success).toBe(
      false,
    );
    expect(
      z.safeParse(checklistTemplateInputSchema, {
        name: 'Long',
        steps: many.slice(0, CHECKLIST_TEMPLATE_STEPS_MAX),
      }).success,
    ).toBe(true);
  });

  it('patches the name or the steps alone, and nothing else', () => {
    expect(z.parse(checklistTemplatePatchSchema, { name: ' Survey ' })).toEqual({ name: 'Survey' });
    expect(z.parse(checklistTemplatePatchSchema, {})).toEqual({});
    expect(z.safeParse(checklistTemplatePatchSchema, { key: 'handover' }).success).toBe(false);
  });
});

describe('checklist replies', () => {
  it('reads a summary with its counts and a step with its record', () => {
    const summary = {
      id: ID,
      propertyId: ID,
      name: 'Commissioning',
      template: ID,
      templateName: 'Commissioning',
      userId: null,
      username: 'randy',
      displayName: '',
      createdAt: AT,
      updatedAt: AT,
      completedAt: null,
      done: 2,
      na: 1,
      total: 10,
    };
    expect(z.safeParse(checklistSummarySchema, summary).success).toBe(true);
    expect(z.safeParse(checklistSummarySchema, { ...summary, done: 'two' }).success).toBe(false);
    expect(z.safeParse(checklistItemSchema, item()).success).toBe(true);
    expect(
      z.safeParse(checklistItemSchema, item({ done: true, doneBy: ID, doneAt: AT })).success,
    ).toBe(true);
    expect(z.safeParse(checklistItemSchema, item({ doneAt: '' })).success).toBe(false);
    expect(z.safeParse(checklistItemSchema, item({ photoId: 'x' })).success).toBe(false);
  });

  it('reads a list kept before the step rules as plain open steps with no rules', () => {
    // An offline copy kept by an older app has none of the new fields.
    const older = {
      checklist: {
        id: ID,
        propertyId: ID,
        name: 'Handover',
        template: 'handover',
        userId: null,
        username: 'randy',
        displayName: '',
        createdAt: AT,
        updatedAt: AT,
        completedAt: null,
      },
      items: [
        {
          id: ID,
          checklistId: ID,
          position: 0,
          text: 'Walk the rack',
          done: false,
          doneBy: null,
          doneByUsername: '',
          doneByDisplayName: '',
          doneAt: null,
          note: '',
          createdAt: AT,
        },
      ],
      path: [],
    };
    const parsed = z.parse(checklistDetailSchema, older);
    expect(parsed.checklist.templateName).toBe('');
    expect(parsed.items[0]).toEqual(item({ text: 'Walk the rack' }));
  });
});

describe('checklist helpers', () => {
  it('says how far along a list is, leaving N/A steps out of both sides', () => {
    expect(checklistProgress({ done: 7, total: 10 })).toBe('7 of 10 done');
    expect(checklistProgress({ done: 0, total: 1 })).toBe('0 of 1 done');
    expect(checklistProgress({ done: 0, total: 0 })).toBe('No steps yet');
    expect(checklistProgress({ done: 8, na: 1, total: 10 })).toBe('7 of 9 done · 1 N/A');
    expect(checklistProgress({ done: 2, na: 2, total: 2 })).toBe('0 of 0 done · 2 N/A');
    expect(checklistProgress({ done: 7, na: 0, total: 10 })).not.toContain('N/A');
  });

  it('names whoever checked a step by display name, else username, else nothing', () => {
    expect(doneByName(item({ doneByUsername: 'randy', doneByDisplayName: 'Randy N' }))).toBe(
      'Randy N',
    );
    expect(doneByName(item({ doneByUsername: 'randy' }))).toBe('randy');
    expect(doneByName(item())).toBe('');
  });

  it('writes a step on the list itself open, unchecked, and with no rules to meet', () => {
    const written = openChecklistItem({
      id: ID,
      checklistId: ID,
      position: 2,
      text: 'Walk the rack',
      createdAt: AT,
    });
    expect(z.parse(checklistItemSchema, written)).toEqual(written);
    expect(written).toMatchObject({
      position: 2,
      text: 'Walk the rack',
      done: false,
      na: false,
      doneBy: null,
      requiresPhoto: false,
      allowNa: false,
      answerKind: 'none',
      photoId: null,
    });
    expect(written).not.toMatchObject({ done: true });
    expect(written).not.toMatchObject({ requiresPhoto: true });
  });
});
