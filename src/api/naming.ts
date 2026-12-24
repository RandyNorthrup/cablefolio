// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import { type NamingSchemeInput, namingSchemeSchema } from '../../shared/naming.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest } from './http.ts';

export function useNamingScheme() {
  return useQuery({
    queryKey: ['naming'],
    queryFn: async ({ signal }) => await apiRequest('/api/naming', namingSchemeSchema, { signal }),
  });
}

export function useSaveNamingScheme() {
  return useInvalidatingMutation(
    async (input: NamingSchemeInput) =>
      await apiRequest('/api/naming', namingSchemeSchema, { method: 'PUT', body: input }),
    { done: 'Naming scheme saved' },
  );
}
