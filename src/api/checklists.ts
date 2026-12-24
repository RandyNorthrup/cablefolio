// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type ChecklistDetail,
  checklistDetailSchema,
  checklistEnvelopeSchema,
  type ChecklistInput,
  type ChecklistItem,
  checklistItemEnvelopeSchema,
  type ChecklistItemInput,
  type ChecklistItemPatch,
  checklistListSchema,
  type ChecklistPatch,
  openChecklistItem,
} from '../../shared/schemas/checklist.ts';
import { useToast } from '../components/Toast.tsx';
import { newClientId } from '../offline/queue.ts';
import { refreshAll, useInvalidatingMutation } from './hooks.ts';
import { apiRequest, describeApiFailure, NO_CONTENT } from './http.ts';

// Checklists follow the node hooks: the property's list and one list's
// steps are each a query, and every write refetches everything (a check is
// also a change-history entry on the property and its client). A step
// change is written into the cached list before the request leaves, so a
// tap on a phone checks the box at once rather than after the round trip;
// a refusal puts the list back and, for a check, an N/A, an answer, or a
// photo (which have no form to show it in), says why in a toast. With no
// signal a step change is queued like any other site write and replayed in
// order, so a photo filed offline lands before the step that names it.

const checklistKeys = {
  list: (propertyId: string) => ['checklists', propertyId] as const,
  detail: (id: string) => ['checklist', id] as const,
};

export function useChecklists(propertyId: string) {
  return useQuery({
    queryKey: checklistKeys.list(propertyId),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/properties/${propertyId}/checklists`, checklistListSchema, {
        signal,
      }),
  });
}

export function useChecklist(id: string) {
  return useQuery({
    queryKey: checklistKeys.detail(id),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/checklists/${id}`, checklistDetailSchema, { signal }),
  });
}

export function useCreateChecklist(propertyId: string) {
  return useInvalidatingMutation(
    async (input: ChecklistInput) =>
      await apiRequest(`/api/properties/${propertyId}/checklists`, checklistEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Checklist added' },
  );
}

/**
 * Only the name and the due date travel: the form that edits a list also
 * holds a template it never sends.
 */
export function useRenameChecklist(id: string) {
  return useInvalidatingMutation(
    async (patch: ChecklistPatch) =>
      await apiRequest(`/api/checklists/${id}`, checklistEnvelopeSchema, {
        method: 'PATCH',
        body: { name: patch.name, dueOn: patch.dueOn ?? null },
        offline: {
          effect: 'update',
          entity: `checklists/${id}`,
          holder: 'checklist',
          row: { name: patch.name, dueOn: patch.dueOn ?? null },
        },
      }),
    { done: 'Saved' },
  );
}

/**
 * Remove a list. `onDeleted` runs before the cache is invalidated, for the
 * same reason as useDeleteNode: the refetch of the deleted list unmounts
 * the page holding the button, and callbacks of an unmounted `mutate` are
 * dropped, so the navigation away must be wired here.
 */
export function useDeleteChecklist(id: string, onDeleted: () => void) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  return useMutation({
    mutationFn: async () => {
      await apiRequest(`/api/checklists/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    onSuccess: async () => {
      onDeleted();
      notify('Checklist removed');
      await refreshAll(queryClient);
    },
  });
}

export function useAddChecklistItem(checklistId: string) {
  return useInvalidatingMutation(
    async (input: ChecklistItemInput) => {
      const id = newClientId();
      return await apiRequest(`/api/checklists/${checklistId}/items`, checklistItemEnvelopeSchema, {
        method: 'POST',
        body: { ...input, id },
        offline: {
          effect: 'create',
          entity: `checklist-items/${id}`,
          holder: 'item',
          // A step made with no signal is open and unchecked; who checks it, and
          // when, is recorded by the Worker when the check itself is sent.
          row: openChecklistItem({
            id,
            checklistId,
            position: 0,
            text: input.text,
            createdAt: new Date().toISOString(),
          }),
          list: { entity: `checklists/${checklistId}`, key: 'items' },
        },
      });
    },
    { done: 'Step added' },
  );
}

export interface ChecklistItemWrite {
  readonly id: string;
  readonly patch: ChecklistItemPatch;
}

/** The cached list with one step replaced. */
function withItem(detail: ChecklistDetail, replace: (item: ChecklistItem) => ChecklistItem) {
  return { ...detail, items: detail.items.map((item) => replace(item)) };
}

/**
 * Where a check or an N/A leaves a step, as the Worker settles it
 * (worker/db/checklists.ts): an N/A is resolved, a check clears an N/A, and
 * an uncheck reopens whatever it was.
 */
function resolution(
  item: ChecklistItem,
  patch: ChecklistItemPatch,
): Pick<ChecklistItem, 'done' | 'na'> {
  if (patch.na === true) {
    return { done: true, na: true };
  }
  if (patch.done !== undefined) {
    return { done: patch.done, na: false };
  }
  if (patch.na === false && item.na) {
    return { done: false, na: false };
  }
  return { done: item.done, na: item.na };
}

/** What a patch changes about a step that the page can show before the server answers. */
function applyPatch(item: ChecklistItem, patch: ChecklistItemPatch): ChecklistItem {
  return {
    ...item,
    ...resolution(item, patch),
    ...(patch.note === undefined ? {} : { note: patch.note }),
    ...(patch.text === undefined ? {} : { text: patch.text }),
    ...(patch.answer === undefined ? {} : { answer: patch.answer }),
    ...(patch.photoId === undefined ? {} : { photoId: patch.photoId }),
  };
}

/**
 * The resolved/N/A pair a queued step change leaves in the kept copy: the
 * patch alone says `na: true` without the `done` that comes with it, so the
 * pair is worked out from the step as the page holds it. Nothing when the
 * page holds no such step, or the patch moves nothing.
 */
function pendingResolution(
  detail: ChecklistDetail | undefined,
  id: string,
  patch: ChecklistItemPatch,
): Partial<Pick<ChecklistItem, 'done' | 'na'>> {
  const item = detail?.items.find((entry) => entry.id === id);
  if (item === undefined || (patch.done === undefined && patch.na === undefined)) {
    return {};
  }
  return resolution(item, patch);
}

/** A step change with no form of its own to show a refusal in: the toast says why. */
function speaksThroughToast(patch: ChecklistItemPatch): boolean {
  return (
    patch.done !== undefined ||
    patch.na !== undefined ||
    patch.answer !== undefined ||
    patch.photoId !== undefined
  );
}

/**
 * A check, an uncheck, a note, or a reworded step on one list. The cached
 * list shows the change at once; the server's answer (who checked it and
 * when) replaces it, and the refetch settles the list's standing.
 */
export function useUpdateChecklistItem(checklistId: string) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const key = checklistKeys.detail(checklistId);
  return useMutation({
    mutationFn: async ({ id, patch }: ChecklistItemWrite) =>
      await apiRequest(`/api/checklist-items/${id}`, checklistItemEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
        offline: {
          effect: 'update',
          entity: `checklist-items/${id}`,
          holder: 'item',
          // The kept list shows the change at once; who resolved the step,
          // and when, is recorded by the Worker when the write is replayed.
          row: { ...patch, ...pendingResolution(queryClient.getQueryData(key), id, patch) },
          list: { entity: `checklists/${checklistId}`, key: 'items' },
        },
      }),
    onMutate: async ({ id, patch }) => {
      const previous = queryClient.getQueryData<ChecklistDetail>(key);
      if (previous !== undefined) {
        queryClient.setQueryData<ChecklistDetail>(
          key,
          withItem(previous, (item) => (item.id === id ? applyPatch(item, patch) : item)),
        );
      }
      // A read already in flight would land on top of the change; stop it.
      await queryClient.cancelQueries({ queryKey: key });
      return { previous };
    },
    onError: (error, { patch }, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(key, context.previous);
      }
      // A note or a rewording has a form to show the refusal; a check has only the box.
      if (speaksThroughToast(patch)) {
        notify(describeApiFailure(error), 'error');
      }
    },
    onSuccess: async ({ item }) => {
      queryClient.setQueryData<ChecklistDetail>(key, (current) =>
        current === undefined
          ? current
          : withItem(current, (entry) => (entry.id === item.id ? item : entry)),
      );
      await refreshAll(queryClient);
    },
  });
}

export function useDeleteChecklistItem() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/checklist-items/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    // The confirm shows the failure itself.
    { done: 'Step removed' },
  );
}
