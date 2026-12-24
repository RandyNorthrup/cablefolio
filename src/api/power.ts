// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import { powerFeedEnvelopeSchema, powerListSchema } from '../../shared/schemas/power.ts';
import { keys, useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';
import type { PowerFeedInput } from '../../shared/schemas/power.ts';

// Power feeds are read per client, like links: the rules that decide what
// may be plugged in need the whole tree anyway, and a write refetches
// everything (see hooks.ts).

export function usePowerFeeds(clientId: string | null) {
  return useQuery({
    queryKey: keys.power(clientId ?? ''),
    enabled: clientId !== null,
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/clients/${clientId ?? ''}/power`, powerListSchema, { signal }),
  });
}

export function useCreatePowerFeed(clientId: string) {
  return useInvalidatingMutation(
    async (input: PowerFeedInput) =>
      await apiRequest(`/api/clients/${clientId}/power`, powerFeedEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Power connected' },
  );
}

export function useDeletePowerFeed() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/power/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    // The disconnect confirm closes as soon as it is answered.
    { done: 'Power disconnected', toastFailure: true },
  );
}
