// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import { type DigestInput, digestSettingsSchema } from '../../shared/schemas/digest.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest } from './http.ts';

// The expiry digest's setting: how often it comes to the signed-in account,
// whether mail is set up, and the address it goes to.

export const digestKeys = { settings: ['digest'] as const };

export function useDigestSettings() {
  return useQuery({
    queryKey: digestKeys.settings,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/users/me/digest', digestSettingsSchema, { signal }),
  });
}

export function useSetDigest() {
  return useInvalidatingMutation(
    async (input: DigestInput) =>
      await apiRequest('/api/users/me/digest', digestSettingsSchema, {
        method: 'PUT',
        body: input,
      }),
    { done: 'Digest setting saved', toastFailure: true },
  );
}
