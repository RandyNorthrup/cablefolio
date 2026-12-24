// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  switchStackEnvelopeSchema,
  type SwitchStackInput,
} from '../../shared/schemas/switch-stack.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// Switch stacks are read as part of the client tree, like the LAG and mirror
// groups, and written like them: online, then refetch everything, so the
// switch's page, the rack's badges, and the topology follow without a query of
// their own. A stack is set up from a desk, not patched on site, so it is not
// queued offline.

export function useCreateStack(clientId: string) {
  return useInvalidatingMutation(
    async (input: SwitchStackInput) =>
      await apiRequest(`/api/clients/${clientId}/stacks`, switchStackEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Stack made' },
  );
}

export function useUpdateStack(id: string) {
  return useInvalidatingMutation(
    async (input: SwitchStackInput) =>
      await apiRequest(`/api/stacks/${id}`, switchStackEnvelopeSchema, {
        method: 'PUT',
        body: input,
      }),
    { done: 'Stack saved' },
  );
}

export function useDeleteStack() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/stacks/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Stack removed', toastFailure: true },
  );
}
