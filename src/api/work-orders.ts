// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type WorkOrderCompleteInput,
  workOrderCompletionSchema,
  workOrderDetailSchema,
  workOrderEnvelopeSchema,
  type WorkOrderInput,
  type WorkOrderLineInput,
  workOrderLineEnvelopeSchema,
  type WorkOrderLinePatch,
  workOrderListSchema,
  type WorkOrderPatch,
} from '../../shared/schemas/work-order.ts';
import { useToast } from '../components/Toast.tsx';
import { refreshAll, useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// Work orders follow the checklist hooks: the property's list and one order's
// detail are each a query, and every write refetches everything (an order
// added, completed, or removed is a history entry on the property; a completion
// changes devices). An edit of the order's own fields has an offline meaning,
// as a checklist rename does; a line names a subject the Worker must check, so
// lines and completion need the server.

const workOrderKeys = {
  list: (propertyId: string) => ['work-orders', propertyId] as const,
  detail: (id: string) => ['work-order', id] as const,
};

export function useWorkOrders(propertyId: string) {
  return useQuery({
    queryKey: workOrderKeys.list(propertyId),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/properties/${propertyId}/work-orders`, workOrderListSchema, {
        signal,
      }),
  });
}

export function useWorkOrder(id: string) {
  return useQuery({
    queryKey: workOrderKeys.detail(id),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/work-orders/${id}`, workOrderDetailSchema, { signal }),
  });
}

export function useCreateWorkOrder(propertyId: string) {
  return useInvalidatingMutation(
    async (input: WorkOrderInput) =>
      await apiRequest(`/api/properties/${propertyId}/work-orders`, workOrderEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Work order added' },
  );
}

/** The order's own fields; the edit form sends them all, which the patch accepts. */
export function useUpdateWorkOrder(id: string) {
  return useInvalidatingMutation(
    async (patch: WorkOrderPatch) =>
      await apiRequest(`/api/work-orders/${id}`, workOrderEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
        offline: {
          effect: 'update',
          entity: `work-orders/${id}`,
          holder: 'workOrder',
          row: patch,
        },
      }),
    { done: 'Saved' },
  );
}

/**
 * Remove an order. `onDeleted` runs before the cache is invalidated, for the
 * same reason as useDeleteChecklist: the refetch of the deleted order
 * unmounts the page holding the button.
 */
export function useDeleteWorkOrder(id: string, onDeleted: () => void) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  return useMutation({
    mutationFn: async () => {
      await apiRequest(`/api/work-orders/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    onSuccess: async () => {
      onDeleted();
      notify('Work order removed');
      await refreshAll(queryClient);
    },
  });
}

export function useAddWorkOrderLine(workOrderId: string) {
  return useInvalidatingMutation(
    async (input: WorkOrderLineInput) =>
      await apiRequest(`/api/work-orders/${workOrderId}/lines`, workOrderLineEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Added to the work order' },
  );
}

export interface WorkOrderLineWrite {
  readonly id: string;
  readonly patch: WorkOrderLinePatch;
}

/** A check, an uncheck, a note, or a move of one line; a check has no form, so a refusal is a toast. */
export function useUpdateWorkOrderLine() {
  return useInvalidatingMutation(
    async ({ id, patch }: WorkOrderLineWrite) =>
      await apiRequest(`/api/work-order-lines/${id}`, workOrderLineEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
      }),
    { done: null, toastFailure: true },
  );
}

export function useDeleteWorkOrderLine() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/work-order-lines/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    // The confirm shows the failure itself.
    { done: 'Removed from the work order' },
  );
}

/** Complete the order from the app: verify listed records or pass a close reason. */
export function useCompleteWorkOrder(id: string) {
  return useInvalidatingMutation(
    async (input?: Partial<WorkOrderCompleteInput>) =>
      await apiRequest(`/api/work-orders/${id}/complete`, workOrderCompletionSchema, {
        method: 'POST',
        ...(input === undefined ? {} : { body: input }),
      }),
    { done: 'Work order completed', toastFailure: true },
  );
}
