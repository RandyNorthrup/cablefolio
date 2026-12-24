// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  ipReservationEnvelopeSchema,
  type IpReservationInput,
  type IpReservationPatch,
  subnetUsageResponseSchema,
} from '../../shared/schemas/ip.ts';
import { newClientId } from '../offline/queue.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// A subnet's addresses: what is in use, what is free, and the reservations
// behind it. The list is derived by the Worker from the devices and the
// reservations, so every write invalidates it along with everything else.

const ipKeys = {
  addresses: (vlanId: string) => ['vlan-addresses', vlanId] as const,
};

/** A VLAN's address space and its reservations; null while the VLAN is not known. */
export function useVlanAddresses(vlanId: string | null) {
  return useQuery({
    queryKey: ipKeys.addresses(vlanId ?? ''),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/vlans/${vlanId ?? ''}/addresses`, subnetUsageResponseSchema, {
        signal,
      }),
    enabled: vlanId !== null,
  });
}

export function useAddReservation(vlanId: string) {
  const path = `/api/vlans/${vlanId}/reservations`;
  return useInvalidatingMutation(
    async (input: IpReservationInput) => {
      const id = newClientId();
      const now = new Date().toISOString();
      return await apiRequest(path, ipReservationEnvelopeSchema, {
        method: 'POST',
        body: { ...input, id },
        offline: {
          effect: 'create',
          entity: `ip-reservations/${id}`,
          holder: 'reservation',
          row: { id, vlanId, ...input, createdAt: now, updatedAt: now },
          list: { entity: `vlans/${vlanId}/reservations`, key: 'reservations' },
        },
      });
    },
    { done: 'Address reserved' },
  );
}

export function useUpdateReservation(id: string) {
  return useInvalidatingMutation(
    async (patch: IpReservationPatch) =>
      await apiRequest(`/api/ip-reservations/${id}`, ipReservationEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
        offline: {
          effect: 'update',
          entity: `ip-reservations/${id}`,
          holder: 'reservation',
          row: patch,
        },
      }),
    { done: 'Saved' },
  );
}

export function useDeleteReservation() {
  return useInvalidatingMutation(
    async (id: string) => {
      // The confirm sheet shows the failure itself.
      await apiRequest(`/api/ip-reservations/${id}`, NO_CONTENT, {
        method: 'DELETE',
        offline: {
          effect: 'delete',
          entity: `ip-reservations/${id}`,
          holder: 'reservation',
          row: {},
        },
      });
    },
    { done: 'Reservation removed' },
  );
}
