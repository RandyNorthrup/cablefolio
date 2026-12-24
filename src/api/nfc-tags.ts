// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { nodeSegment } from '../../shared/navigation.ts';
import { type NfcTagInput, nfcTagEnvelopeSchema } from '../../shared/schemas/nfc-tag.ts';
import { newClientId } from '../offline/queue.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest } from './http.ts';
import type { NodeType } from '../../shared/schemas/common.ts';

// Recording an NFC tag on a node: a history row naming the tag by its serial
// number. A tag is often written in a closet with no signal, so the record
// queues like any other write made on site and lands when the phone is back
// online; the tag itself was written either way.

export function useRecordNfcTag(nodeType: NodeType, nodeId: string) {
  return useInvalidatingMutation(
    async (input: NfcTagInput) => {
      const key = newClientId();
      return await apiRequest(
        `/api/${nodeSegment(nodeType)}/${nodeId}/nfc-tags`,
        nfcTagEnvelopeSchema,
        {
          method: 'POST',
          body: input,
          offline: {
            effect: 'create',
            entity: `nfc-tags/${key}`,
            holder: 'tag',
            row: { nodeType, nodeId, ...input },
          },
        },
      );
    },
    // The sheet says what happened to the tag; a toast would say it twice.
    { done: null, toastFailure: true },
  );
}
