// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import { PHOTO_FORM_FIELDS } from '../../shared/schemas/photo.ts';
import { type ProfilePatch, userEnvelopeSchema } from '../../shared/schemas/user.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest } from './http.ts';

// One's own profile: the account record, the fields anyone may change
// about themselves, and the picture. Every write refetches everything, so
// the shell's name and picture and the accounts list follow at once.

export const profileKeys = { me: ['users', 'me'] as const };

export function useMe() {
  return useQuery({
    queryKey: profileKeys.me,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/users/me', userEnvelopeSchema, { signal }),
  });
}

export function useUpdateProfile() {
  return useInvalidatingMutation(
    async (patch: ProfilePatch) =>
      await apiRequest('/api/users/me', userEnvelopeSchema, { method: 'PATCH', body: patch }),
    { done: 'Profile saved' },
  );
}

export function useUploadAvatar() {
  return useInvalidatingMutation(
    async (picture: Blob) => {
      const form = new FormData();
      form.set(PHOTO_FORM_FIELDS.file, picture, 'avatar.jpg');
      return await apiRequest('/api/users/me/avatar', userEnvelopeSchema, { method: 'PUT', form });
    },
    { done: 'Picture saved' },
  );
}

export function useRemoveAvatar() {
  return useInvalidatingMutation(
    async () => await apiRequest('/api/users/me/avatar', userEnvelopeSchema, { method: 'DELETE' }),
    { done: 'Picture removed' },
  );
}
