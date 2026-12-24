// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  type VaultEntryInput,
  vaultEntryEnvelopeSchema,
  vaultListSchema,
  vaultRevealSchema,
} from '../../shared/schemas/vault.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// The client credential vault. The list is metadata only and is cached like any
// read; the reveal is a mutation so its plaintext and live code never sit in
// the query cache, exactly as the device-credential reveal
// (src/components/Credentials.tsx). Writes invalidate the whole cache through
// useInvalidatingMutation, so the list refreshes after a change.

const vaultKey = (clientId: string) => ['vault', clientId] as const;

/** Every vault entry of a client, metadata only. */
export function useVault(clientId: string) {
  return useQuery({
    queryKey: vaultKey(clientId),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/clients/${clientId}/vault`, vaultListSchema, { signal }),
  });
}

export function useCreateVaultEntry(clientId: string) {
  return useInvalidatingMutation(
    async (input: VaultEntryInput) =>
      await apiRequest(`/api/clients/${clientId}/vault`, vaultEntryEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Vault entry added' },
  );
}

export function useUpdateVaultEntry(id: string) {
  return useInvalidatingMutation(
    async (input: VaultEntryInput) =>
      await apiRequest(`/api/vault/${id}`, vaultEntryEnvelopeSchema, {
        method: 'PUT',
        body: input,
      }),
    { done: 'Vault entry saved' },
  );
}

/** Reveal an entry; a mutation, so the plaintext and code never sit in the cache. */
export function useRevealVaultEntry(id: string) {
  return useInvalidatingMutation(
    async () => await apiRequest(`/api/vault/${id}/reveal`, vaultRevealSchema),
    { done: null },
  );
}

export function useDeleteVaultEntry(id: string) {
  return useInvalidatingMutation(
    async () => {
      await apiRequest(`/api/vault/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Vault entry removed' },
  );
}
