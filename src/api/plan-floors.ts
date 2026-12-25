// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { type PlanLengthEstimate, planRunLengths } from '../../shared/plan-lines.ts';
import {
  type FloorInput,
  floorEnvelopeSchema,
  floorListSchema,
  type FloorOrder,
  type FloorPatch,
  planShapeEnvelopeSchema,
  type PlanShapeInput,
  type PlanShapeList,
  planShapeListSchema,
  type PlanShapePatch,
} from '../../shared/schemas/plan-floor.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';
import type { CableDrop } from '../../shared/schemas/cable-drop.ts';

// Floors of a property and the shapes drawn on them. A drawing edit — a wall
// dragged, a marker moved — happens on release and confirms itself by the
// shape landing where it was put rather than by a toast, so these mutations
// carry no success message; a failure is still announced, because a shape that
// did not save must never look as though it did. Every write invalidates the
// cache, like the rest of the app, so the floor list and the shape list come
// back fresh.

const planFloorKeys = {
  floors: (propertyId: string) => ['floors', propertyId] as const,
  shapes: (floorId: string) => ['plan-shapes', floorId] as const,
};

/** Every floor of a property, ground-up. */
export function useFloors(propertyId: string) {
  return useQuery({
    queryKey: planFloorKeys.floors(propertyId),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/properties/${propertyId}/floors`, floorListSchema, { signal }),
    enabled: propertyId !== '',
  });
}

/** Add a floor to a property. */
export function useCreateFloor(propertyId: string) {
  return useInvalidatingMutation(
    async (input: FloorInput) =>
      await apiRequest(`/api/properties/${propertyId}/floors`, floorEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Floor added', toastFailure: true },
  );
}

/** Rename, re-level, set the underlay or scale of one floor. */
export function useUpdateFloor(floorId: string) {
  return useInvalidatingMutation(
    async (patch: FloorPatch) =>
      await apiRequest(`/api/floors/${floorId}`, floorEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
      }),
    { done: null, toastFailure: true },
  );
}

/** Put a property's floors in a new order. */
export function useReorderFloors(propertyId: string) {
  return useInvalidatingMutation(
    async (order: FloorOrder) =>
      await apiRequest(`/api/properties/${propertyId}/floors/order`, floorListSchema, {
        method: 'PUT',
        body: order,
      }),
    { done: null, toastFailure: true },
  );
}

/** Remove a floor and its shapes. */
export function useDeleteFloor() {
  return useInvalidatingMutation(
    async ({ floorId }: { floorId: string }) => {
      await apiRequest(`/api/floors/${floorId}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Floor removed', toastFailure: true },
  );
}

/** Every shape on one floor, in draw order. */
export function useShapes(floorId: string) {
  return useQuery({
    queryKey: planFloorKeys.shapes(floorId),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/floors/${floorId}/shapes`, planShapeListSchema, { signal }),
    enabled: floorId !== '',
  });
}

/** Draw a shape on a floor. */
export function useCreateShape(floorId: string) {
  return useInvalidatingMutation(
    async (input: PlanShapeInput) =>
      await apiRequest(`/api/floors/${floorId}/shapes`, planShapeEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: null, toastFailure: true },
  );
}

/**
 * Move, relabel, reorder, or relink one shape. The answer goes into the floor's
 * list at once, so a moved shape is drawn where it was put, not where the list
 * still has it, until the refetch lands.
 */
export function useUpdateShape(floorId: string) {
  const queryClient = useQueryClient();
  return useInvalidatingMutation(
    async ({ id, patch }: { id: string; patch: PlanShapePatch }) => {
      const answer = await apiRequest(`/api/shapes/${id}`, planShapeEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
      });
      queryClient.setQueryData<PlanShapeList>(planFloorKeys.shapes(floorId), (list) =>
        list === undefined
          ? list
          : { shapes: list.shapes.map((shape) => (shape.id === id ? answer.shape : shape)) },
      );
      return answer;
    },
    { done: null, toastFailure: true },
  );
}

/** Erase one shape. */
export function useDeleteShape() {
  return useInvalidatingMutation(
    async ({ id }: { id: string }) => {
      await apiRequest(`/api/shapes/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: null, toastFailure: true },
  );
}

/**
 * The length the property's own plans can offer for one run: the straight line
 * between its two pinned ends, on the first scaled floor that carries both of
 * them. Null when no floor can say — no scale, an end that is not pinned, or no
 * run to measure — which is the honest answer rather than a number with nothing
 * behind it.
 *
 * Only scaled floors are read, so an unscaled floor costs no request.
 */
export function usePlanRunLength(
  propertyId: string,
  drop: CableDrop | null,
): PlanLengthEstimate | null {
  const floorsQuery = useFloors(propertyId);
  const scaled = (floorsQuery.data?.floors ?? []).filter((floor) => floor.scale !== null);
  const shapeQueries = useQueries({
    queries: scaled.map((floor) => ({
      queryKey: planFloorKeys.shapes(floor.id),
      queryFn: async ({ signal }: { signal: AbortSignal }) =>
        await apiRequest(`/api/floors/${floor.id}/shapes`, planShapeListSchema, { signal }),
    })),
  });
  if (drop === null) {
    return null;
  }
  for (const [index, floor] of scaled.entries()) {
    const shapes = shapeQueries[index]?.data?.shapes ?? [];
    const found = planRunLengths(shapes, floor.scale, [drop]).get(drop.id);
    if (found !== undefined) {
      return found;
    }
  }
  return null;
}
