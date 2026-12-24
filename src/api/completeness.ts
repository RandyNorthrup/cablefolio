// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import { completenessEnvelopeSchema } from '../../shared/completeness.ts';
import { apiRequest } from './http.ts';

// A property's documentation score. It is a read like any other: every write
// refetches everything (src/api/hooks.ts), so the score follows the serials,
// photos, and runs as they are filled in, and a kept copy answers it with no
// signal.

export function useCompleteness(propertyId: string) {
  return useQuery({
    queryKey: ['completeness', propertyId] as const,
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/properties/${propertyId}/completeness`, completenessEnvelopeSchema, {
        signal,
      }),
  });
}
