// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  topologyViewEnvelopeSchema,
  type TopologyViewInput,
  topologyViewListSchema,
  type TopologyViewPatch,
} from '../../shared/schemas/topology-view.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// Saved topology views of a client: read by the map page, written from it.
// Writes invalidate everything, like every other mutation.

export const viewKeys = {
  list: (clientId: string) => ['views', clientId] as const,
};

export function useTopologyViews(clientId: string) {
  return useQuery({
    queryKey: viewKeys.list(clientId),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/clients/${clientId}/views`, topologyViewListSchema, { signal }),
  });
}

export function useCreateView(clientId: string) {
  return useInvalidatingMutation(
    async (input: TopologyViewInput) =>
      await apiRequest(`/api/clients/${clientId}/views`, topologyViewEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'View saved' },
  );
}

export function useUpdateView() {
  return useInvalidatingMutation(
    async ({ id, patch }: { readonly id: string; readonly patch: TopologyViewPatch }) =>
      await apiRequest(`/api/views/${id}`, topologyViewEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
      }),
    { done: 'View updated' },
  );
}

export function useDeleteView() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/views/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'View deleted' },
  );
}
