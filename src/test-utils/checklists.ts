// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { openChecklistItem } from '../../shared/schemas/checklist.ts';
import { IDS } from './fixtures.ts';
import type {
  Checklist,
  ChecklistItem,
  ChecklistSummary,
  ChecklistTemplate,
} from '../../shared/schemas/checklist.ts';

// Sample checklists for the property page and the checklist page tests: a
// commissioning list part way through, the steps behind it, and the account's
// templates the add form offers.

const AT = '2026-09-06T14:05:00.000Z';

export const CHECKLIST_IDS = {
  commissioning: 'f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1',
  handover: 'f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2',
  stepDone: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
  stepOpen: 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2',
  stepNoted: 'a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3',
  templateCommissioning: 'c0ffee00-0094-4000-8000-000000000001',
  templateHandover: 'c0ffee00-0094-4000-8000-000000000002',
} as const;

/** A commissioning list the owner made, with one of three steps checked. */
export const commissioning: Checklist = {
  id: CHECKLIST_IDS.commissioning,
  propertyId: IDS.property,
  name: 'Commissioning',
  template: CHECKLIST_IDS.templateCommissioning,
  templateName: 'Commissioning',
  userId: IDS.owner,
  username: 'randy',
  displayName: 'Randy N',
  createdAt: AT,
  updatedAt: AT,
  completedAt: null,
  dueOn: null,
};

export const commissioningSummary: ChecklistSummary = {
  ...commissioning,
  done: 1,
  na: 0,
  total: 3,
  signedOffAt: null,
};

/** A handover list someone else made and finished. */
export const handoverSummary: ChecklistSummary = {
  ...commissioning,
  id: CHECKLIST_IDS.handover,
  name: 'Handover',
  template: CHECKLIST_IDS.templateHandover,
  templateName: 'Handover',
  userId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  username: 'sam',
  displayName: '',
  completedAt: '2026-09-06T16:00:00.000Z',
  done: 4,
  na: 1,
  total: 4,
  signedOffAt: null,
};

/** An open step with no rules: what a step written on the list itself looks like. */
export function step(id: string, position: number, text: string): ChecklistItem {
  return openChecklistItem({
    id,
    checklistId: CHECKLIST_IDS.commissioning,
    position,
    text,
    createdAt: AT,
  });
}

/** The three steps: one checked by Sam, one open, one open with a note. */
export const commissioningSteps: ChecklistItem[] = [
  {
    ...step(CHECKLIST_IDS.stepDone, 0, 'Label every run at both ends'),
    done: true,
    doneBy: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    doneByUsername: 'sam',
    doneByDisplayName: 'Sam Field',
    doneAt: '2026-09-06T15:30:00.000Z',
  },
  step(CHECKLIST_IDS.stepOpen, 1, 'Test every run and record the result'),
  {
    ...step(CHECKLIST_IDS.stepNoted, 2, 'Photograph the rack front and rear'),
    note: 'Rear is tight',
  },
];

/** The account's templates as the add form and the settings page receive them. */
export const checklistTemplates: ChecklistTemplate[] = [
  {
    id: CHECKLIST_IDS.templateCommissioning,
    key: 'commissioning',
    name: 'Commissioning',
    steps: [
      {
        text: 'Label every run at both ends',
        requiresPhoto: false,
        allowNa: false,
        answerKind: 'none',
        unit: '',
        hint: '',
      },
      {
        text: 'Photograph the rack front and rear',
        requiresPhoto: true,
        allowNa: false,
        answerKind: 'none',
        unit: '',
        hint: '',
      },
    ],
    sortOrder: 0,
    userId: null,
    username: '',
    displayName: '',
    createdAt: AT,
    updatedAt: AT,
  },
  {
    id: CHECKLIST_IDS.templateHandover,
    key: 'handover',
    name: 'Handover',
    steps: [
      {
        text: 'Walk the client through the rack',
        requiresPhoto: false,
        allowNa: false,
        answerKind: 'none',
        unit: '',
        hint: '',
      },
      {
        text: 'Check UPS runtime',
        requiresPhoto: false,
        allowNa: true,
        answerKind: 'number',
        unit: 'min',
        hint: '',
      },
    ],
    sortOrder: 1,
    userId: IDS.owner,
    username: 'randy',
    // The header names this account "Randy N"; so does the templates page.
    displayName: 'Randy N',
    createdAt: AT,
    updatedAt: AT,
  },
];
