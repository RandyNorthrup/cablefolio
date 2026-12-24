// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { clientEnvelopeSchema, propertyEnvelopeSchema } from '../../shared/schemas/responses.ts';
import { nodeSegment } from '../navigation.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest } from './http.ts';

// Archiving a client or a property, and bringing it back. A manager's decision
// made with a signal: it is not queued for later, because the Worker refuses
// every write under an archived record, and a technician must not find that out
// from a queue that failed overnight. Every list, count, and banner reads again
// afterwards.

export type ArchivableType = 'client' | 'property';

export function useSetArchived(type: ArchivableType, id: string) {
  return useInvalidatingMutation(
    async (archive: boolean) => {
      const path = `/api/${nodeSegment(type)}/${id}/${archive ? 'archive' : 'unarchive'}`;
      await (type === 'client'
        ? apiRequest(path, clientEnvelopeSchema, { method: 'POST' })
        : apiRequest(path, propertyEnvelopeSchema, { method: 'POST' }));
      return archive;
    },
    { done: null },
  );
}
