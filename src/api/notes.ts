// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  nodeFlagsSchema,
  type Note,
  noteEnvelopeSchema,
  type NoteInput,
  noteListSchema,
  type NoteNodeType,
  type NotePatch,
} from '../../shared/schemas/note.ts';
import { nodeSegment } from '../navigation.ts';
import { newClientId } from '../offline/queue.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// The notes log follows the node hooks: the list is keyed by the node it
// belongs to, and every write invalidates everything (a note is also a
// change-history entry on the node and every ancestor, and a pinned note is a
// flag on every page below its node).

const noteKeys = {
  list: (nodeType: NoteNodeType, nodeId: string) => ['notes', nodeType, nodeId] as const,
  flags: (nodeType: NoteNodeType, nodeId: string) => ['notes', 'flags', nodeType, nodeId] as const,
};

export function useNotes(nodeType: NoteNodeType, nodeId: string) {
  return useQuery({
    queryKey: noteKeys.list(nodeType, nodeId),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/${nodeSegment(nodeType)}/${nodeId}/notes`, noteListSchema, {
        signal,
      }),
  });
}

/** The flags a node's page shows: the pinned notes on the node and every node above it. */
export function useNodeFlags(nodeType: NoteNodeType, nodeId: string) {
  return useQuery({
    queryKey: noteKeys.flags(nodeType, nodeId),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/${nodeSegment(nodeType)}/${nodeId}/flags`, nodeFlagsSchema, {
        signal,
      }),
  });
}

export function useAddNote(nodeType: NoteNodeType, nodeId: string) {
  return useInvalidatingMutation(
    async (input: NoteInput) => {
      const id = newClientId();
      return await apiRequest(`/api/${nodeSegment(nodeType)}/${nodeId}/notes`, noteEnvelopeSchema, {
        method: 'POST',
        body: { ...input, id },
        offline: {
          effect: 'create',
          entity: `notes/${id}`,
          holder: 'note',
          // A note made with no signal is not attributed until it lands: the
          // author is whoever the Worker sees, and this device must not put a
          // name to it on the Worker's behalf.
          row: {
            id,
            nodeType,
            nodeId,
            userId: null,
            username: '',
            displayName: '',
            body: input.body,
            level: input.level,
            pinned: input.pinned,
            ticketRef: input.ticketRef,
            ticketUrl: input.ticketUrl,
            createdAt: new Date().toISOString(),
          },
          list: { entity: `${nodeSegment(nodeType)}/${nodeId}/notes`, key: 'notes' },
        },
      });
    },
    { done: 'Note added' },
  );
}

/**
 * Change a note's level or pin. With no signal the change is queued and shown
 * at once in the node's notes log; the banners on the pages below it catch up
 * when the copy is next refreshed.
 */
export function useFlagNote(note: Pick<Note, 'id' | 'nodeType' | 'nodeId'>) {
  return useInvalidatingMutation(
    async (patch: NotePatch) =>
      await apiRequest(`/api/notes/${note.id}`, noteEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
        offline: {
          effect: 'update',
          entity: `notes/${note.id}`,
          holder: 'note',
          row: patch,
          list: { entity: `${nodeSegment(note.nodeType)}/${note.nodeId}/notes`, key: 'notes' },
        },
      }),
    { done: 'Flag saved' },
  );
}

export function useDeleteNote() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/notes/${id}`, NO_CONTENT, {
        method: 'DELETE',
        offline: { effect: 'delete', entity: `notes/${id}`, holder: 'note', row: {} },
      });
    },
    // The confirm shows the failure itself.
    { done: 'Note removed' },
  );
}
