// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  answerMissing,
  answerProblem,
  answerText,
  BUILT_IN_TEMPLATE_KEYS,
  CHECKLIST_ANSWER_KINDS,
  checklistPercent,
  clientCopyOfSteps,
  isBuiltInTemplateKey,
  isYesNoAnswer,
  stepCounts,
  stepRulesText,
  templateLabel,
} from './checklists.ts';
import {
  CHECKLIST_ITEM_MAX_LENGTH,
  CHECKLIST_ITEM_NOTE_MAX_LENGTH,
  CHECKLIST_NUMBER_ANSWER_MAX_LENGTH,
} from './constants.ts';

describe('checklist step rules', () => {
  it('lists the answer kinds and the seeded template keys once each', () => {
    expect(CHECKLIST_ANSWER_KINDS).toEqual(['none', 'yes-no', 'number', 'text']);
    expect(BUILT_IN_TEMPLATE_KEYS).toEqual(['commissioning', 'handover', 'annual_service']);
    expect(isBuiltInTemplateKey('handover')).toBe(true);
    expect(isBuiltInTemplateKey('custom')).toBe(false);
    expect(isBuiltInTemplateKey('Handover')).toBe(false);
    expect(isYesNoAnswer('yes')).toBe(true);
    expect(isYesNoAnswer('Yes')).toBe(false);
  });

  it('fits an answer to its kind, and lets an empty answer through to the check', () => {
    for (const kind of CHECKLIST_ANSWER_KINDS) {
      expect(answerProblem(kind, '')).toBeNull();
    }
    expect(answerProblem('none', 'anything')).toBe('This step takes no answer');
    expect(answerProblem('yes-no', 'yes')).toBeNull();
    expect(answerProblem('yes-no', 'no')).toBeNull();
    expect(answerProblem('yes-no', 'maybe')).toBe('Answer this step yes or no');
    for (const number of ['42', '-3', '3.5', '0']) {
      expect(answerProblem('number', number)).toBeNull();
    }
    for (const notNumber of ['4o', '3.', '.5', '1e3', '1,5', ' 4']) {
      expect(answerProblem('number', notNumber)).toMatch(/with a number/u);
    }
    expect(
      answerProblem('number', '1'.repeat(CHECKLIST_NUMBER_ANSWER_MAX_LENGTH + 1)),
    ).not.toBeNull();
    expect(answerProblem('text', 'Battery dated 2024-03')).toBeNull();
  });

  it('holds back the check of a step that asks for an answer and has none', () => {
    expect(answerMissing({ answerKind: 'number', answer: '' })).toBe(true);
    expect(answerMissing({ answerKind: 'number', answer: '45' })).toBe(false);
    expect(answerMissing({ answerKind: 'none', answer: '' })).toBe(false);
  });

  it('reads an answer as a person would, with its unit and its yes or no', () => {
    expect(answerText({ answerKind: 'yes-no', answer: 'yes', unit: '' })).toBe('Yes');
    expect(answerText({ answerKind: 'yes-no', answer: 'no', unit: '' })).toBe('No');
    expect(answerText({ answerKind: 'number', answer: '45', unit: 'min' })).toBe('45 min');
    expect(answerText({ answerKind: 'number', answer: '45', unit: '' })).toBe('45');
    expect(answerText({ answerKind: 'text', answer: 'Dated 2024', unit: '' })).toBe('Dated 2024');
    expect(answerText({ answerKind: 'number', answer: '', unit: 'min' })).toBe('');
  });

  it('gives a client each step without its note, and everything else as it was', () => {
    const steps = [
      { text: 'Label the rack', done: true, answer: '42', note: 'Key under the mat' },
      { text: 'Test the runs', done: false, answer: '', note: '' },
    ];
    expect(clientCopyOfSteps(steps)).toEqual([
      { text: 'Label the rack', done: true, answer: '42', note: '' },
      { text: 'Test the runs', done: false, answer: '', note: '' },
    ]);
    // The team's own copy is untouched.
    expect(steps[0]?.note).toBe('Key under the mat');
  });

  it('says what a step asks for beyond the check, and nothing for a plain one', () => {
    expect(
      stepRulesText({ requiresPhoto: true, allowNa: true, answerKind: 'number', unit: 'min' }),
    ).toBe('needs a photo · N/A allowed · a number (min)');
    expect(
      stepRulesText({ requiresPhoto: false, allowNa: false, answerKind: 'yes-no', unit: '' }),
    ).toBe('yes or no');
    expect(
      stepRulesText({ requiresPhoto: false, allowNa: false, answerKind: 'none', unit: '' }),
    ).toBe('');
  });

  it('labels a list by the template name it kept, and a custom list as custom', () => {
    expect(templateLabel('Commissioning')).toBe('Commissioning');
    expect(templateLabel('')).toBe('Custom');
  });

  it('keeps a note within the ceiling a step’s note column enforces', () => {
    expect(CHECKLIST_ITEM_NOTE_MAX_LENGTH).toBeGreaterThan(CHECKLIST_ITEM_MAX_LENGTH);
  });
});

describe('checklist progress', () => {
  it('counts resolved steps with the N/A ones among them', () => {
    expect(
      stepCounts([
        { done: true, na: false },
        { done: true, na: true },
        { done: false, na: false },
      ]),
    ).toEqual({ done: 2, na: 1, total: 3 });
    expect(stepCounts([])).toEqual({ done: 0, na: 0, total: 0 });
  });

  it('leaves N/A steps out of the percentage and reads 100 only when nothing is left', () => {
    expect(checklistPercent({ done: 2, na: 1, total: 3 })).toBe(50);
    expect(checklistPercent({ done: 3, na: 1, total: 3 })).toBe(100);
    // Rounded down: two of three is 66, never 67, and 199 of 200 is not 100.
    expect(checklistPercent({ done: 2, na: 0, total: 3 })).toBe(66);
    expect(checklistPercent({ done: 199, na: 0, total: 200 })).toBe(99);
    // Every step N/A is complete; no steps at all is nothing done.
    expect(checklistPercent({ done: 2, na: 2, total: 2 })).toBe(100);
    expect(checklistPercent({ done: 0, na: 0, total: 0 })).toBe(0);
  });
});
