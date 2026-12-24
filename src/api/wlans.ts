// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  wlanEnvelopeSchema,
  type WlanInput,
  wlanListSchema,
  type WlanPatch,
} from '../../shared/schemas/wlan.ts';
import { newClientId } from '../offline/queue.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// A client's WLAN table, keyed by the client it belongs to. Every write
// invalidates everything: a WLAN change is a change-history entry on the
// client, the access-point form offers what the table now says, and removing a
// WLAN takes it off the devices that named it.

const wlanKeys = {
  list: (clientId: string) => ['wlans', clientId] as const,
};

/** The client's WLANs, by SSID; null while the client is not known yet. */
export function useWlans(clientId: string | null) {
  return useQuery({
    queryKey: wlanKeys.list(clientId ?? ''),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/clients/${clientId ?? ''}/wlans`, wlanListSchema, { signal }),
    enabled: clientId !== null,
  });
}

export function useAddWlan(clientId: string) {
  const path = `/api/clients/${clientId}/wlans`;
  return useInvalidatingMutation(
    async (input: WlanInput) => {
      const id = newClientId();
      const now = new Date().toISOString();
      return await apiRequest(path, wlanEnvelopeSchema, {
        method: 'POST',
        body: { ...input, id },
        offline: {
          effect: 'create',
          entity: `wlans/${id}`,
          holder: 'wlan',
          row: { id, clientId, ...input, sortOrder: 0, createdAt: now, updatedAt: now },
          list: { entity: `clients/${clientId}/wlans`, key: 'wlans' },
        },
      });
    },
    { done: 'WLAN added' },
  );
}

export function useUpdateWlan(id: string) {
  return useInvalidatingMutation(
    async (patch: WlanPatch) =>
      await apiRequest(`/api/wlans/${id}`, wlanEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
        offline: { effect: 'update', entity: `wlans/${id}`, holder: 'wlan', row: patch },
      }),
    { done: 'Saved' },
  );
}

export function useDeleteWlan() {
  return useInvalidatingMutation(
    async (id: string) => {
      // The confirm sheet shows the failure itself.
      await apiRequest(`/api/wlans/${id}`, NO_CONTENT, {
        method: 'DELETE',
        offline: { effect: 'delete', entity: `wlans/${id}`, holder: 'wlan', row: {} },
      });
    },
    { done: 'WLAN removed' },
  );
}
