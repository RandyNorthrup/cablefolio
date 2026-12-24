// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  circuitEnvelopeSchema,
  type CircuitInput,
  circuitListSchema,
  type CircuitPatch,
} from '../../shared/schemas/circuit.ts';
import { newClientId } from '../offline/queue.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// A client's ISP circuits, keyed by the client. Every write invalidates
// everything: a circuit change is a change-history entry on the client, the
// WAN-link editor offers what the table now says, and a contract end moves the
// dashboard's expiring-records counts.

const circuitKeys = {
  list: (clientId: string) => ['circuits', clientId] as const,
};

/** The client's circuits, by provider; null while the client is not known yet. */
export function useCircuits(clientId: string | null) {
  return useQuery({
    queryKey: circuitKeys.list(clientId ?? ''),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/clients/${clientId ?? ''}/circuits`, circuitListSchema, { signal }),
    enabled: clientId !== null,
  });
}

export function useAddCircuit(clientId: string) {
  const path = `/api/clients/${clientId}/circuits`;
  return useInvalidatingMutation(
    async (input: CircuitInput) => {
      const id = newClientId();
      const now = new Date().toISOString();
      return await apiRequest(path, circuitEnvelopeSchema, {
        method: 'POST',
        body: { ...input, id },
        offline: {
          effect: 'create',
          entity: `circuits/${id}`,
          holder: 'circuit',
          row: { id, clientId, ...input, sortOrder: 0, createdAt: now, updatedAt: now },
          list: { entity: `clients/${clientId}/circuits`, key: 'circuits' },
        },
      });
    },
    { done: 'Circuit added' },
  );
}

export function useUpdateCircuit(id: string) {
  return useInvalidatingMutation(
    async (patch: CircuitPatch) =>
      await apiRequest(`/api/circuits/${id}`, circuitEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
        offline: { effect: 'update', entity: `circuits/${id}`, holder: 'circuit', row: patch },
      }),
    { done: 'Saved' },
  );
}

export function useDeleteCircuit() {
  return useInvalidatingMutation(
    async (id: string) => {
      // The confirm sheet shows the failure itself.
      await apiRequest(`/api/circuits/${id}`, NO_CONTENT, {
        method: 'DELETE',
        offline: { effect: 'delete', entity: `circuits/${id}`, holder: 'circuit', row: {} },
      });
    },
    { done: 'Circuit removed' },
  );
}
