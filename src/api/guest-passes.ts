// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  guestPassCreatedSchema,
  type GuestPassInput,
  guestPassListSchema,
} from '../../shared/schemas/guest-pass.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// Time-limited guest contributor passes on one property (Business). Managers
// only; the create response carries the raw URL once and is never cached.

const guestPassKeys = {
  list: (propertyId: string) => ['guest-passes', propertyId] as const,
};

export function useGuestPasses(propertyId: string, enabled: boolean) {
  return useQuery({
    queryKey: guestPassKeys.list(propertyId),
    enabled,
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/properties/${propertyId}/guests`, guestPassListSchema, { signal }),
  });
}

export function useCreateGuestPass(propertyId: string) {
  return useInvalidatingMutation(
    async (input: GuestPassInput) =>
      await apiRequest(`/api/properties/${propertyId}/guests`, guestPassCreatedSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Guest pass created' },
  );
}

export function useRevokeGuestPass() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/guest-passes/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Guest pass revoked' },
  );
}
