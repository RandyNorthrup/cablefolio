// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  planPinEnvelopeSchema,
  type PlanPinInput,
  planPinListSchema,
  type PlanPinNodeType,
} from '../../shared/schemas/plan.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// Pins on one floor plan, keyed by the plan's attachment id. Placing,
// moving, and removing a pin all write the pinned node's change history, so
// every one of them refetches the app the way the other writes do. A move
// happens on every drag release and on every arrow key, so it confirms
// itself by the pin landing where it was put rather than by a toast; a
// failure is still announced, because a pin that did not save must never
// look as though it did.

const planKeys = {
  pins: (attachmentId: string) => ['plan-pins', attachmentId] as const,
};

/** Every pin on one plan, with each pinned node's name and path. */
export function usePlanPins(attachmentId: string) {
  return useQuery({
    queryKey: planKeys.pins(attachmentId),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/attachments/${attachmentId}/pins`, planPinListSchema, { signal }),
  });
}

/** What a place-or-move names: which node goes where on the plan. */
export interface PlanPinPlacement extends PlanPinInput {
  readonly nodeType: PlanPinNodeType;
  readonly nodeId: string;
}

/** Place a node's pin on the plan, or move the one it already has. */
export function useSavePin(attachmentId: string) {
  return useInvalidatingMutation(
    async ({ nodeType, nodeId, x, y }: PlanPinPlacement) =>
      await apiRequest(
        `/api/attachments/${attachmentId}/pins/${nodeType}/${nodeId}`,
        planPinEnvelopeSchema,
        { method: 'PUT', body: { x, y } },
      ),
    { done: null, toastFailure: true },
  );
}

/** Which node's pin to take off the plan. */
export interface PlanPinTarget {
  readonly nodeType: PlanPinNodeType;
  readonly nodeId: string;
}

export function useRemovePin(attachmentId: string) {
  return useInvalidatingMutation(
    async ({ nodeType, nodeId }: PlanPinTarget) => {
      await apiRequest(`/api/attachments/${attachmentId}/pins/${nodeType}/${nodeId}`, NO_CONTENT, {
        method: 'DELETE',
      });
    },
    { done: 'Pin removed', toastFailure: true },
  );
}
