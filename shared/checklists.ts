// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { CHECKLIST_NUMBER_ANSWER_MAX_LENGTH } from './constants.ts';
import { commonRecord } from './i18n/index.ts';
import { midSentence } from './mid-sentence.ts';

// The rules a checklist step can carry. The procedures a site visit follows —
// commissioning, a handover, the annual service — are the account's own
// templates (migration 0094, shared/schemas/checklist.ts), edited on a settings
// page; the three every account started with were seeded there from the list
// this module used to hold. Creating a checklist from a template copies its
// steps, rules and all, onto the property, and the list is then edited like any
// other: changing a template later never rewrites a list already made from it.
//
// A step may ask for more than a check:
//   - a photo (`requiresPhoto`): it cannot be checked until a photo filed
//     through the ordinary photo path is attached to it;
//   - a "not applicable" (`allowNa`): marking it N/A resolves it, and it drops
//     out of the list's percentage rather than counting as done;
//   - an answer (`answerKind`): yes or no, a number with an optional unit, or
//     a line of text, validated by its kind and required before the check.

export const CHECKLIST_ANSWER_KINDS = ['none', 'yes-no', 'number', 'text'] as const;
export type ChecklistAnswerKind = (typeof CHECKLIST_ANSWER_KINDS)[number];

export const CHECKLIST_ANSWER_KIND_LABELS: Readonly<Record<ChecklistAnswerKind, string>> =
  commonRecord({
    none: 'label.checklist_answer_kind.none',
    'yes-no': 'label.checklist_answer_kind.yes_no',
    number: 'label.checklist_answer_kind.number',
    text: 'label.checklist_answer_kind.text',
  });

/** The two answers a yes-or-no step takes, as stored. */
export const YES_NO_ANSWERS = ['yes', 'no'] as const;
export type YesNoAnswer = (typeof YES_NO_ANSWERS)[number];
export const YES_NO_LABELS: Readonly<Record<YesNoAnswer, string>> = commonRecord({
  yes: 'label.yes_no.yes',
  no: 'label.yes_no.no',
});

/** Whether a stored answer is one of the two a yes-or-no step takes. */
export function isYesNoAnswer(value: string): value is YesNoAnswer {
  return (YES_NO_ANSWERS as readonly string[]).includes(value);
}

/**
 * The template choice that copies no steps: a list written on the property.
 * A list made this way stores '' as its template and its template name.
 */
export const CUSTOM_TEMPLATE = 'custom';

/**
 * The keys of the three templates every account started with. Migration 0094
 * seeds them as ordinary rows the account may rename, edit, or remove; the key
 * stays on the row so a create sent by an older copy of the app, which named a
 * template by key, still finds the one it meant.
 */
export const BUILT_IN_TEMPLATE_KEYS = ['commissioning', 'handover', 'annual_service'] as const;
export type BuiltInTemplateKey = (typeof BUILT_IN_TEMPLATE_KEYS)[number];

/** Whether a string names one of the seeded templates by its key. */
export function isBuiltInTemplateKey(value: string): value is BuiltInTemplateKey {
  return (BUILT_IN_TEMPLATE_KEYS as readonly string[]).includes(value);
}

/** A plain decimal number as typed: an optional sign, digits, an optional fraction. */
const NUMBER_ANSWER = /^-?\d+(?:\.\d+)?$/u;

/**
 * Why `answer` does not fit a step of this kind, or null when it does. An
 * empty answer always fits: a step is answered when it is checked, and the
 * check is where a missing answer is refused (see answerMissing).
 */
export function answerProblem(kind: ChecklistAnswerKind, answer: string): string | null {
  if (answer === '') {
    return null;
  }
  switch (kind) {
    case 'none': {
      return 'This step takes no answer';
    }
    case 'yes-no': {
      return isYesNoAnswer(answer) ? null : 'Answer this step yes or no';
    }
    case 'number': {
      return answer.length <= CHECKLIST_NUMBER_ANSWER_MAX_LENGTH && NUMBER_ANSWER.test(answer)
        ? null
        : 'Answer this step with a number, such as 42 or 3.5';
    }
    case 'text': {
      return null;
    }
  }
}

/** Whether a step that asks for an answer has none yet, so it cannot be checked. */
export function answerMissing(step: {
  readonly answerKind: ChecklistAnswerKind;
  readonly answer: string;
}): boolean {
  return step.answerKind !== 'none' && step.answer === '';
}

/** "Yes", "45 min", the typed text, or '' for a step with no answer. */
export function answerText(step: {
  readonly answerKind: ChecklistAnswerKind;
  readonly answer: string;
  readonly unit: string;
}): string {
  if (step.answer === '') {
    return '';
  }
  if (step.answerKind === 'yes-no' && isYesNoAnswer(step.answer)) {
    return YES_NO_LABELS[step.answer];
  }
  if (step.answerKind === 'number' && step.unit !== '') {
    return `${step.answer} ${step.unit}`;
  }
  return step.answer;
}

/**
 * A checklist's steps as a client's own sign-in reads them: each without its
 * note. A step's note is free text a technician wrote on site, the same kind of
 * thing as the notes log, which is why the client's copy of the report carries
 * no checklists at all (worker/report/html.ts); the portal shows the list, so
 * it shows each step, its check, its answer, and its photo, and leaves the note
 * out by the same rule.
 */
export function clientCopyOfSteps<T extends { readonly note: string }>(steps: readonly T[]): T[] {
  return steps.map((step) => ({ ...step, note: '' }));
}

/** The rules of a step as a phrase for a template row: "needs a photo · N/A allowed · a number (min)". */
export function stepRulesText(step: {
  readonly requiresPhoto: boolean;
  readonly allowNa: boolean;
  readonly answerKind: ChecklistAnswerKind;
  readonly unit: string;
}): string {
  return [
    step.requiresPhoto ? 'needs a photo' : '',
    step.allowNa ? 'N/A allowed' : '',
    step.answerKind === 'none'
      ? ''
      : `${midSentence(CHECKLIST_ANSWER_KIND_LABELS[step.answerKind])}${step.unit === '' ? '' : ` (${step.unit})`}`,
  ]
    .filter((part) => part !== '')
    .join(' · ');
}

/** The template a list was made from, as a person reads it: its name then, or "Custom". */
export function templateLabel(templateName: string): string {
  return templateName === '' ? 'Custom' : templateName;
}

/** How far along a list is: every step, the resolved ones (checked or N/A), and the N/A ones. */
export interface StepCounts {
  /** Steps resolved: checked, or marked not applicable. */
  readonly done: number;
  /** Of those, the steps marked not applicable. */
  readonly na: number;
  readonly total: number;
}

/** The counts of a list's steps as the page holds them. */
export function stepCounts(
  items: readonly { readonly done: boolean; readonly na: boolean }[],
): StepCounts {
  return {
    done: items.filter((item) => item.done).length,
    na: items.filter((item) => item.na).length,
    total: items.length,
  };
}

/**
 * The share of the steps that apply which are checked, as a whole percentage
 * rounded down, so a list reads 100 only when nothing is left. N/A steps drop
 * out of both sides; a list whose every step is N/A is complete (100), and a
 * list with no steps has done nothing (0).
 */
export function checklistPercent(counts: StepCounts): number {
  const applicable = counts.total - counts.na;
  if (applicable <= 0) {
    return counts.total > 0 ? 100 : 0;
  }
  return Math.floor(((counts.done - counts.na) / applicable) * 100);
}
