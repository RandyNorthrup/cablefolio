// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  apiTokenCreatedSchema,
  type ApiTokenInput,
  apiTokenListSchema,
} from '../../shared/schemas/api-token.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// Personal API tokens: one's own (the API page) and, for managers,
// someone else's (the Accounts page). The secret arrives in the create
// reply and nowhere else; the page shows it once and the cache never
// holds it, since the list query carries only names and prefixes.

export const tokenKeys = {
  mine: ['tokens', 'me'] as const,
  of: (userId: string) => ['tokens', userId] as const,
};

export function useMyTokens() {
  return useQuery({
    queryKey: tokenKeys.mine,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/users/me/tokens', apiTokenListSchema, { signal }),
  });
}

/** Mint a token; the reply carries the secret this once. */
export function useCreateToken() {
  return useInvalidatingMutation(
    async (input: ApiTokenInput) =>
      await apiRequest('/api/users/me/tokens', apiTokenCreatedSchema, {
        method: 'POST',
        body: input,
      }),
    // The secret is shown in place; the toast would only draw the eye away.
    { done: null },
  );
}

export function useRevokeToken() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/users/me/tokens/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Token revoked' },
  );
}

/** Someone else's tokens, for a manager; `enabled` false leaves them unfetched. */
export function useUserTokens(userId: string, enabled: boolean) {
  return useQuery({
    queryKey: tokenKeys.of(userId),
    enabled,
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/users/${userId}/tokens`, apiTokenListSchema, { signal }),
  });
}

export function useRevokeUserToken(userId: string) {
  return useInvalidatingMutation(
    async (tokenId: string) => {
      await apiRequest(`/api/users/${userId}/tokens/${tokenId}`, NO_CONTENT, {
        method: 'DELETE',
      });
    },
    { done: 'Token revoked' },
  );
}
