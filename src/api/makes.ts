// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import * as z from 'zod/mini';
import { apiRequest } from './http.ts';

// The manufacturers already used across the account, for the make field's
// suggestions. One shared query key, so every device form that asks for it
// costs one request; a make the list lacks is still saved.

const makesSchema = z.object({ makes: z.array(z.string()) });

export function useMakes() {
  return useQuery({
    queryKey: ['makes'],
    queryFn: async ({ signal }) => await apiRequest('/api/items/makes', makesSchema, { signal }),
  });
}

/** The suggested makes, or none while they load. */
export function useMakeOptions(): readonly string[] {
  return useMakes().data?.makes ?? [];
}
