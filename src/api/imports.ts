// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { ATTACHMENT_ANY_MAX_BYTES } from '../../shared/schemas/attachment.ts';
import {
  type ImportBatch,
  importBatchEnvelopeSchema,
  importBatchListSchema,
  importBatchPageSchema,
  type ImportDecision,
  importDecisionResultSchema,
  importProvenanceListSchema,
  type ImportReviewFilter,
  migrationChunkResultSchema,
  migrationOutcomeSchema,
} from '../../shared/schemas/import-batch.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { ApiError, apiRequest } from './http.ts';
import type { RelationshipNodeType } from '../../shared/schemas/relationship.ts';
import type { MigrationTransport, PlanFile } from '../import/migration.ts';

// The import review queue and the migrations that fill it. Every request here
// needs a connection: none is ever queued offline (shared/offline-policy.ts),
// because a migration carries passwords on their way to be sealed and a
// decision is a person's, made against the server.

/** Every batch, newest first; an account limited to one client asks for its client's alone. */
export function useImportBatches(clientId: string | null) {
  return useQuery({
    queryKey: ['import-batches', clientId],
    queryFn: async ({ signal }) =>
      await apiRequest(
        clientId === null ? '/api/imports' : `/api/clients/${clientId}/imports`,
        importBatchListSchema,
        { signal },
      ),
  });
}

/** A batch and a page of its rows, by what the review is showing. */
export function useImportBatch(id: string, filter: ImportReviewFilter, offset: number) {
  return useQuery({
    queryKey: ['import-batch', id, filter, offset],
    queryFn: async ({ signal }) =>
      await apiRequest(
        `/api/imports/${id}?filter=${filter}&offset=${String(offset)}`,
        importBatchPageSchema,
        { signal },
      ),
  });
}

/** Start a migration's batch: account-wide, or into the client given. */
export async function startBatch(
  clientId: string | null,
  input: {
    readonly source: ImportBatch['source'];
    readonly fileName: string;
    readonly asOf: string;
  },
): Promise<ImportBatch> {
  const { batch } = await apiRequest(
    clientId === null ? '/api/imports' : `/api/clients/${clientId}/imports`,
    importBatchEnvelopeSchema,
    { method: 'POST', body: input },
  );
  return batch;
}

/** The two requests a plan is sent with, for one batch. */
export function batchTransport(batchId: string): MigrationTransport {
  return {
    sendRows: async (offset, rows) => {
      const { outcomes } = await apiRequest(
        `/api/imports/${batchId}/rows`,
        migrationChunkResultSchema,
        { method: 'POST', body: { offset, rows } },
      );
      return outcomes;
    },
    sendFile: async (file: PlanFile, position: number) => {
      const query = new URLSearchParams({
        parent: file.parent,
        name: file.name,
        position: String(position),
      });
      if (file.size > ATTACHMENT_ANY_MAX_BYTES) {
        // Past the Worker's limit the bytes are not sent; the reason is still kept.
        query.set('tooLarge', String(file.size));
        const { outcome } = await apiRequest(
          `/api/imports/${batchId}/files?${query.toString()}`,
          fileReplySchema,
          {
            method: 'POST',
            bytes: new Uint8Array(0),
          },
        );
        return outcome;
      }
      const bytes = new Uint8Array(await file.read());
      const { outcome } = await apiRequest(
        `/api/imports/${batchId}/files?${query.toString()}`,
        fileReplySchema,
        {
          method: 'POST',
          bytes,
        },
      );
      return outcome;
    },
  };
}

const fileReplySchema = z.object({ outcome: migrationOutcomeSchema });

/** A failure worth trying again: no answer at all, or the Worker's own momentary failure. */
export function isRetryable(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status >= HTTP_STATUS.INTERNAL_SERVER_ERROR;
}

/** One decision request: the rows named, or the next IMPORT_DECIDE_MAX pending rows. */
export async function decideRows(batchId: string, decision: ImportDecision) {
  return await apiRequest(`/api/imports/${batchId}/decide`, importDecisionResultSchema, {
    method: 'POST',
    body: decision,
  });
}

/** Accept or reject rows; the reply says how many were decided and how many are left. */
export function useDecideRows(batchId: string) {
  return useInvalidatingMutation(
    async (decision: ImportDecision) => await decideRows(batchId, decision),
    { done: null, toastFailure: true },
  );
}

/** The imports behind a record: what made it, and whether it is verified. */
export function useProvenance(type: RelationshipNodeType, id: string) {
  return useQuery({
    queryKey: ['provenance', type, id],
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/annotations/${type}/${id}/provenance`, importProvenanceListSchema, {
        signal,
      }),
  });
}
