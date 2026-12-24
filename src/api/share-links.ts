// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  shareLinkCreatedSchema,
  type ShareLinkInput,
  shareLinkListSchema,
  sharesRevokedSchema,
} from '../../shared/schemas/share-link.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// Read-only share links to one property's report. Managers only: the
// Worker refuses everything here for a `user` account, and the property
// page hides the section for one. A create answers with the full URL,
// secret and all; it is handed straight to the caller and never cached, so
// the only place it survives is the screen it is shown on.

export const shareKeys = {
  list: (propertyId: string) => ['shares', propertyId] as const,
};

export function useShareLinks(propertyId: string, enabled: boolean) {
  return useQuery({
    queryKey: shareKeys.list(propertyId),
    enabled,
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/properties/${propertyId}/shares`, shareLinkListSchema, { signal }),
  });
}

export function useCreateShareLink(propertyId: string) {
  return useInvalidatingMutation(
    async (input: ShareLinkInput) =>
      await apiRequest(`/api/properties/${propertyId}/shares`, shareLinkCreatedSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Share link created' },
  );
}

export function useRevokeShareLink() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/shares/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Share link revoked' },
  );
}

/** Every live link, everywhere, closed at once: the runbook's button. */
export function useRevokeAllShareLinks() {
  return useInvalidatingMutation(
    async () => {
      const reply = await apiRequest('/api/shares/revoke-all', sharesRevokedSchema, {
        method: 'POST',
      });
      return reply.revoked;
    },
    { done: 'Share links revoked', toastFailure: true },
  );
}
