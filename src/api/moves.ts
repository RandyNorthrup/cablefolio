// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  MOVE_TARGET_PARAM,
  type MoveInput,
  type MoveKind,
  movePreviewSchema,
  moveResultSchema,
} from '../../shared/schemas/move.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest } from './http.ts';

// Moving a room to another property or a property to another client: the
// preview of a chosen destination, then the move itself.

/** The route that moves a room or a property; the page asks it whether to offer Move. */
export function movePath(kind: MoveKind, id: string): string {
  return `/api/${kind === 'room' ? 'rooms' : 'properties'}/${id}/move`;
}

/** What the move would do, once a destination is chosen; nothing is asked until then. */
export function useMovePreview(kind: MoveKind, id: string, targetId: string | null) {
  return useQuery({
    queryKey: ['move-preview', kind, id, targetId ?? ''],
    queryFn: async ({ signal }) =>
      await apiRequest(
        `${movePath(kind, id)}?${MOVE_TARGET_PARAM[kind]}=${encodeURIComponent(targetId ?? '')}`,
        movePreviewSchema,
        { signal },
      ),
    enabled: targetId !== null,
  });
}

export function useMoveNode(kind: MoveKind, id: string) {
  return useInvalidatingMutation(
    async (input: MoveInput) =>
      await apiRequest(movePath(kind, id), moveResultSchema, { method: 'POST', body: input }),
    { done: 'Moved' },
  );
}
