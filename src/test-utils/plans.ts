// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { HTTP_STATUS } from '../../shared/constants.ts';
import { IDS } from './fixtures.ts';
import type { Attachment } from '../../shared/schemas/attachment.ts';
import type { PlanPin } from '../../shared/schemas/plan.ts';
import type { FakeReply } from './fake-api.ts';

// The floor plan every room and property page now carries: one plan image
// with its pins, as the API answers for it. Shared by the PlanView tests
// and the page tests so a plan means the same thing in both.

export const PLAN_IDS = {
  ground: 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaa1111',
  other: 'bbbb2222-bbbb-4bbb-8bbb-bbbbbbbb2222',
  second: 'cccc3333-cccc-4ccc-8ccc-cccccccc3333',
  pin: 'dddd4444-dddd-4ddd-8ddd-dddddddd4444',
  secondPin: 'eeee5555-eeee-4eee-8eee-eeeeeeee5555',
} as const;

const AT = '2026-09-06T00:00:00.000Z';

/** A plan image on the fixture room, unless the overrides move it. */
export function planAttachment(overrides: Partial<Attachment> = {}): Attachment {
  return {
    id: PLAN_IDS.ground,
    nodeType: 'room',
    nodeId: IDS.room,
    kind: 'plan',
    title: 'Ground floor',
    filename: 'ground.png',
    contentType: 'image/png',
    sizeBytes: 4096,
    durationSeconds: null,
    supersedesAttachmentId: null,
    userId: IDS.owner,
    username: 'randy',
    displayName: 'Randy N',
    createdAt: AT,
    archivedAt: null,
    archivedBy: null,
    archivedByUsername: '',
    archivedByDisplayName: '',
    archiveReason: '',
    nodeName: '',
    path: [],
    ...overrides,
  };
}

/** The core switch pinned a quarter across and halfway down the ground-floor plan. */
export function planPin(overrides: Partial<PlanPin> = {}): PlanPin {
  return {
    id: PLAN_IDS.pin,
    attachmentId: PLAN_IDS.ground,
    nodeType: 'item',
    nodeId: IDS.switchItem,
    x: 0.25,
    y: 0.5,
    name: 'Core switch',
    path: [],
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

/**
 * A node whose files are the given plan and whose plan carries the given
 * pins; every other fixture node keeps the empty answers.
 */
export function planRoutes(
  nodeSegment: 'properties' | 'rooms',
  nodeId: string,
  plans: readonly Attachment[],
  pins: readonly PlanPin[] = [],
): Record<string, FakeReply> {
  return {
    [`GET /api/${nodeSegment}/${nodeId}/attachments`]: {
      status: HTTP_STATUS.OK,
      body: { attachments: plans },
    },
    ...Object.fromEntries(
      plans.map((plan) => [
        `GET /api/attachments/${plan.id}/pins`,
        {
          status: HTTP_STATUS.OK,
          body: { pins: pins.filter((pin) => pin.attachmentId === plan.id) },
        },
      ]),
    ),
  };
}
