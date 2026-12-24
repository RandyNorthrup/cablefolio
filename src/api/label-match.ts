// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  type LabelCandidate,
  type LabelMatch,
  type LabelScope,
  matchLabel,
  readLabel,
} from '../../shared/label-match.ts';
import { labelMatchResponseSchema } from '../../shared/schemas/search.ts';
import { keptLabelCandidates } from '../offline/kept-labels.ts';
import { ApiError, apiRequest } from './http.ts';
import type { NodeType } from '../../shared/schemas/common.ts';

// The records a label read with the camera names. With a signal the Worker
// answers from the whole estate (GET /api/label-match); with none, the same
// rules run here against the copy this device keeps of its offline properties.
// Either way the answer is one match, a pick list, or none, and nothing is
// opened until the technician chooses.

/** The page the reader was opened on, which decides what is asked first. */
export interface NodeRef {
  readonly type: NodeType;
  readonly id: string;
}

/** Where `at` is, read off the kept records: its property and its client. */
function keptScope(at: NodeRef | null, candidates: readonly LabelCandidate[]): LabelScope {
  if (at === null) {
    return { propertyId: null, clientId: null };
  }
  if (at.type === 'client') {
    return { propertyId: null, clientId: at.id };
  }
  const node =
    at.type === 'property'
      ? candidates.find((candidate) => candidate.propertyId === at.id)
      : candidates.find((candidate) => candidate.id === at.id);
  return {
    propertyId: at.type === 'property' ? at.id : (node?.propertyId ?? null),
    clientId: node?.clientId ?? null,
  };
}

/** Where the answer came from, so the reader can say it matched the kept copy only. */
export type LabelMatchSource = 'estate' | 'kept';

export async function findLabelMatches(
  text: string,
  at: NodeRef | null,
  confidence: number,
): Promise<{ readonly matches: readonly LabelMatch[]; readonly source: LabelMatchSource }> {
  const query = new URLSearchParams({ q: text, confidence: String(Math.round(confidence)) });
  if (at !== null) {
    query.set('at', `${at.type}:${at.id}`);
  }
  try {
    const { matches } = await apiRequest(
      `/api/label-match?${query.toString()}`,
      labelMatchResponseSchema,
    );
    return { matches, source: 'estate' };
  } catch (error) {
    // The server answered and refused: that is the answer, not a lost signal.
    if (error instanceof ApiError) {
      throw error;
    }
  }
  const candidates = await keptLabelCandidates();
  const verdict = matchLabel(readLabel(text), candidates, keptScope(at, candidates), confidence);
  const matches =
    verdict.kind === 'one' ? [verdict.match] : verdict.kind === 'several' ? verdict.matches : [];
  return { matches, source: 'kept' };
}
