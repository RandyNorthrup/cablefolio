// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  checklistTemplateEnvelopeSchema,
  type ChecklistTemplateInput,
  checklistTemplateListSchema,
} from '../../shared/schemas/checklist.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// The account's checklist templates. One list the whole account shares, so
// there is a single query key and every write refetches everything, the way the
// stock places and the presets do. It is not kept offline
// (shared/offline-policy.ts says why): a checklist copies its template's steps
// when it is made, and the list is what a technician keeps.

const templateKeys = { list: ['checklist-templates'] as const };

/** Every template of the account, in the order the picker offers them. */
export function useChecklistTemplates() {
  return useQuery({
    queryKey: templateKeys.list,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/checklist-templates', checklistTemplateListSchema, { signal }),
  });
}

export function useCreateChecklistTemplate() {
  return useInvalidatingMutation(
    async (input: ChecklistTemplateInput) =>
      await apiRequest('/api/checklist-templates', checklistTemplateEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Template added' },
  );
}

/** The editor sends the whole template: its name and every step, in order. */
export function useUpdateChecklistTemplate(id: string) {
  return useInvalidatingMutation(
    async (input: ChecklistTemplateInput) =>
      await apiRequest(`/api/checklist-templates/${id}`, checklistTemplateEnvelopeSchema, {
        method: 'PATCH',
        body: input,
      }),
    { done: 'Template saved' },
  );
}

export function useDeleteChecklistTemplate() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/checklist-templates/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    // The confirm shows the refusal itself.
    { done: 'Template removed' },
  );
}
