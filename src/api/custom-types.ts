// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  customTypeListSchema,
  customTypeEnvelopeSchema,
  type CustomTypeInput,
  type CustomTypePatch,
} from '../../shared/schemas/custom-type.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest } from './http.ts';
export function useCustomTypes() {
  return useQuery({
    queryKey: ['custom-types'],
    queryFn: async ({ signal }) =>
      await apiRequest('/api/custom-types', customTypeListSchema, { signal }),
  });
}
export function useCreateCustomType() {
  return useInvalidatingMutation(
    async (input: CustomTypeInput) =>
      await apiRequest('/api/custom-types', customTypeEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Custom asset type added' },
  );
}
export function useUpdateCustomType() {
  return useInvalidatingMutation(
    async ({ id, patch }: { id: string; patch: CustomTypePatch }) =>
      await apiRequest(`/api/custom-types/${id}`, customTypeEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
      }),
    { done: 'Custom asset type saved' },
  );
}
