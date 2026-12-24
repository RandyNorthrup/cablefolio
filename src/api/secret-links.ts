// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  secretLinkCreatedSchema,
  type SecretLinkInput,
  secretLinkListSchema,
  type SecretLinkSource,
} from '../../shared/schemas/secret-link.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// One-time secret links. Managers only: the Worker refuses all of this to a
// plain user, and the pages hide it from one. A create answers with the full
// URL, secret and all; it goes straight to the screen that shows it once and is
// never cached. Online-only (shared/offline-policy.ts).

const secretLinkKeys = {
  list: (clientId: string) => ['secret-links', clientId] as const,
};

/** What a link reveals, which decides the route that makes it. */
export interface SecretLinkTarget {
  readonly type: SecretLinkSource;
  readonly id: string;
}

const SOURCE_GROUP: Readonly<Record<SecretLinkSource, string>> = { vault: 'vault', item: 'items' };

/** The route a one-time link to `target` is made at; the page asks it whether to offer Send once. */
export function secretLinkPath(target: SecretLinkTarget): string {
  return `/api/${SOURCE_GROUP[target.type]}/${target.id}/secret-links`;
}

export function useSecretLinks(clientId: string, enabled: boolean) {
  return useQuery({
    queryKey: secretLinkKeys.list(clientId),
    enabled,
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/clients/${clientId}/secret-links`, secretLinkListSchema, { signal }),
  });
}

export function useCreateSecretLink(target: SecretLinkTarget) {
  return useInvalidatingMutation(
    async (input: SecretLinkInput) =>
      await apiRequest(secretLinkPath(target), secretLinkCreatedSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'One-time link made' },
  );
}

export function useRevokeSecretLink() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/secret-links/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'One-time link revoked' },
  );
}
