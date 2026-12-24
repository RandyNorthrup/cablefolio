// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  vlanEnvelopeSchema,
  type VlanInput,
  vlanListSchema,
  type VlanPatch,
} from '../../shared/schemas/vlan.ts';
import { newClientId } from '../offline/queue.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// A client's VLAN table, keyed by the node the list was asked for: a client
// (every row it holds) or a property (the client's shared rows and that
// property's own). Every write invalidates everything: a VLAN change is a
// change-history entry on its node, and the tag pickers on every device of
// that client offer what the table now says.

const vlanKeys = {
  /** A property's effective table and a client's whole table are two lists. */
  list: (scope: 'client' | 'property', nodeId: string) => ['vlans', scope, nodeId] as const,
  one: (id: string) => ['vlan', id] as const,
};

/** The VLANs that apply to a property, client-wide rows first; null while it is not known yet. */
export function useVlans(propertyId: string | null) {
  return useQuery({
    queryKey: vlanKeys.list('property', propertyId ?? ''),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/properties/${propertyId ?? ''}/vlans`, vlanListSchema, { signal }),
    enabled: propertyId !== null,
  });
}

/** Every VLAN of a client, its shared rows first, then each property's own. */
export function useClientVlans(clientId: string | null) {
  return useQuery({
    queryKey: vlanKeys.list('client', clientId ?? ''),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/clients/${clientId ?? ''}/vlans`, vlanListSchema, { signal }),
    enabled: clientId !== null,
  });
}

/** One VLAN by its own id, for the page that shows what is on it. */
export function useVlan(id: string) {
  return useQuery({
    queryKey: vlanKeys.one(id),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/vlans/${id}`, vlanEnvelopeSchema, { signal }),
  });
}

/**
 * Add a VLAN to a property (its own) or to a client (shared by every
 * property under it). Queued offline like every other node write: the row the
 * device generated is the row the server keeps when the write is replayed.
 */
function useAddVlanTo(clientId: string, propertyId: string | null) {
  const segment = propertyId === null ? `clients/${clientId}` : `properties/${propertyId}`;
  const path = `/api/${segment}/vlans`;
  return useInvalidatingMutation(
    async (input: VlanInput) => {
      const id = newClientId();
      const now = new Date().toISOString();
      return await apiRequest(path, vlanEnvelopeSchema, {
        method: 'POST',
        body: { ...input, id },
        offline: {
          effect: 'create',
          entity: `vlans/${id}`,
          holder: 'vlan',
          row: { id, clientId, propertyId, ...input, sortOrder: 0, createdAt: now, updatedAt: now },
          list: { entity: `${segment}/vlans`, key: 'vlans' },
        },
      });
    },
    { done: 'VLAN added' },
  );
}

/** A VLAN of one property alone. */
export function useAddVlan(clientId: string, propertyId: string) {
  return useAddVlanTo(clientId, propertyId);
}

/** A VLAN the whole client shares, offered on every property under it. */
export function useAddClientVlan(clientId: string) {
  return useAddVlanTo(clientId, null);
}

export function useUpdateVlan(id: string) {
  return useInvalidatingMutation(
    async (patch: VlanPatch) =>
      await apiRequest(`/api/vlans/${id}`, vlanEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
        offline: { effect: 'update', entity: `vlans/${id}`, holder: 'vlan', row: patch },
      }),
    { done: 'Saved' },
  );
}

export function useDeleteVlan() {
  return useInvalidatingMutation(
    async (id: string) => {
      // The confirm sheet shows the failure itself.
      await apiRequest(`/api/vlans/${id}`, NO_CONTENT, {
        method: 'DELETE',
        offline: { effect: 'delete', entity: `vlans/${id}`, holder: 'vlan', row: {} },
      });
    },
    { done: 'VLAN removed' },
  );
}
