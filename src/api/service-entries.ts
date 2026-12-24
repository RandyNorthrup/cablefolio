// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  type ServiceEntry,
  serviceEntryEnvelopeSchema,
  type ServiceEntryInput,
  serviceEntryListSchema,
  type ServiceEntryPatch,
} from '../../shared/schemas/service-entry.ts';
import { newClientId } from '../offline/queue.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// A device's service history, following the record hooks: the list is keyed by
// its device, and every write invalidates everything, since an entry is also a
// change-history row on the device and its ancestors and an open deficiency is
// a "Needs attention" count on the dashboard.

const serviceKeys = { list: (itemId: string) => ['service', itemId] as const };

function serviceListPath(itemId: string): string {
  return `items/${itemId}/service`;
}

export function useServiceEntries(itemId: string) {
  return useQuery({
    queryKey: serviceKeys.list(itemId),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/${serviceListPath(itemId)}`, serviceEntryListSchema, { signal }),
  });
}

export function useAddServiceEntry(itemId: string) {
  return useInvalidatingMutation<ServiceEntryInput, ServiceEntry>(
    async (input) => {
      const id = newClientId();
      const now = new Date().toISOString();
      const { entry } = await apiRequest(
        `/api/${serviceListPath(itemId)}`,
        serviceEntryEnvelopeSchema,
        {
          method: 'POST',
          body: { ...input, id },
          offline: {
            effect: 'create',
            entity: `service/${id}`,
            holder: 'service entry',
            row: {
              ...input,
              id,
              itemId,
              userId: null,
              username: '',
              displayName: '',
              createdAt: now,
              updatedAt: now,
            },
            list: { entity: serviceListPath(itemId), key: 'entries' },
          },
        },
      );
      return entry;
    },
    { done: 'Service entry added' },
  );
}

export function useUpdateServiceEntry(id: string, itemId: string) {
  return useInvalidatingMutation<ServiceEntryPatch, ServiceEntry>(
    async (patch) => {
      const { entry } = await apiRequest(`/api/service/${id}`, serviceEntryEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
        offline: {
          effect: 'update',
          entity: `service/${id}`,
          holder: 'service entry',
          row: patch,
          list: { entity: serviceListPath(itemId), key: 'entries' },
        },
      });
      return entry;
    },
    { done: 'Saved' },
  );
}

export function useDeleteServiceEntry(itemId: string) {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/service/${id}`, NO_CONTENT, {
        method: 'DELETE',
        offline: {
          effect: 'delete',
          entity: `service/${id}`,
          holder: 'service entry',
          row: {},
          list: { entity: serviceListPath(itemId), key: 'entries' },
        },
      });
    },
    { done: 'Service entry removed' },
  );
}
