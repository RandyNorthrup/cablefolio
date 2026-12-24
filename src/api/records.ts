// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  type ExpiringRecord,
  recordEnvelopeSchema,
  type RecordInput,
  recordListSchema,
  type RecordPatch,
} from '../../shared/schemas/record.ts';
import { newClientId } from '../offline/queue.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// Expiring records follow the node hooks: the list is keyed by its client, and
// every write invalidates everything (a record change is a change on the client
// and moves the "Needs attention" counts). Property records participate in
// the kept bundle and the same queued writes as devices.

const recordKeys = {
  list: (clientId: string, propertyId?: string) => ['records', clientId, propertyId ?? ''] as const,
};

function recordListPath(clientId: string, propertyId?: string | null): string {
  return propertyId == null ? `clients/${clientId}/records` : `properties/${propertyId}/records`;
}

export function useRecords(clientId: string, propertyId?: string) {
  return useQuery({
    queryKey: recordKeys.list(clientId, propertyId),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/${recordListPath(clientId, propertyId)}`, recordListSchema, {
        signal,
      }),
  });
}

export function useAddRecord(clientId: string, propertyId?: string) {
  return useInvalidatingMutation<RecordInput, ExpiringRecord>(
    async (input) => {
      const id = newClientId();
      const listPath = recordListPath(clientId, propertyId);
      const now = new Date().toISOString();
      const { record } = await apiRequest(`/api/${listPath}`, recordEnvelopeSchema, {
        method: 'POST',
        body: { ...input, id },
        offline: {
          effect: 'create',
          entity: `records/${id}`,
          holder: 'record',
          row: {
            ...input,
            id,
            clientId,
            propertyId: propertyId ?? null,
            createdAt: now,
            updatedAt: now,
          },
          list: { entity: listPath, key: 'records' },
        },
      });
      return record;
    },
    { done: 'Record added' },
  );
}

export function useUpdateRecord(id: string, clientId: string, propertyId?: string | null) {
  return useInvalidatingMutation<RecordPatch, ExpiringRecord>(
    async (patch) => {
      const { record } = await apiRequest(`/api/records/${id}`, recordEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
        offline: {
          effect: 'update',
          entity: `records/${id}`,
          holder: 'record',
          row: patch,
          list: { entity: recordListPath(clientId, propertyId), key: 'records' },
        },
      });
      return record;
    },
    { done: 'Saved' },
  );
}

export function useDeleteRecord(clientId: string, propertyId?: string) {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/records/${id}`, NO_CONTENT, {
        method: 'DELETE',
        offline: {
          effect: 'delete',
          entity: `records/${id}`,
          holder: 'record',
          row: {},
          list: { entity: recordListPath(clientId, propertyId), key: 'records' },
        },
      });
    },
    { done: 'Record removed' },
  );
}
