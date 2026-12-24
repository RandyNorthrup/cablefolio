// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import { annotationIndexSchema, locationCardsSchema } from '../../shared/schemas/annotations.ts';
import {
  relationshipCandidatesSchema,
  relationshipListSchema,
  relationshipViewEnvelopeSchema,
  type RelationshipInput,
  type RelationshipNodeType,
} from '../../shared/schemas/relationship.ts';
import {
  responsibilitySchema,
  responsibleChoicesSchema,
  type ResponsibilityInput,
} from '../../shared/schemas/responsibility.ts';
import {
  nodeTagsSchema,
  tagEnvelopeSchema,
  type TagInput,
  type TagPatch,
} from '../../shared/schemas/tag.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';
import type { NodeType } from '../../shared/schemas/common.ts';

export function useAnnotationIndex() {
  return useQuery({
    queryKey: ['annotations'],
    queryFn: async ({ signal }) =>
      await apiRequest('/api/annotations', annotationIndexSchema, { signal }),
  });
}

export function useLocationCards() {
  return useQuery({
    queryKey: ['location-cards'],
    queryFn: async ({ signal }) =>
      await apiRequest('/api/location-cards', locationCardsSchema, { signal }),
  });
}

function path(type: RelationshipNodeType, id: string) {
  return `/api/annotations/${type}/${id}`;
}

export function useNodeTags(type: NodeType, id: string) {
  return useQuery({
    queryKey: ['node-tags', type, id],
    queryFn: async ({ signal }) =>
      await apiRequest(`${path(type, id)}/tags`, nodeTagsSchema, { signal }),
  });
}
/** Put a tag on one node: the request the tag field and the bulk edit share. */
export async function addTag(type: NodeType, id: string, input: TagInput) {
  return await apiRequest(`${path(type, id)}/tags`, tagEnvelopeSchema, {
    method: 'POST',
    body: input,
  });
}

export function useAddTag(type: NodeType, id: string) {
  return useInvalidatingMutation(async (input: TagInput) => await addTag(type, id, input), {
    done: 'Tag added',
  });
}
export function useTagColor(type: NodeType, id: string, tagId: string) {
  return useInvalidatingMutation(
    async (input: TagPatch) =>
      await apiRequest(`${path(type, id)}/tags/${tagId}`, nodeTagsSchema, {
        method: 'PATCH',
        body: input,
      }),
    { done: 'Tag color saved' },
  );
}
export function useRemoveTag(type: NodeType, id: string) {
  return useInvalidatingMutation(
    async (tagId: string) => {
      await apiRequest(`${path(type, id)}/tags/${tagId}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Tag removed' },
  );
}
export function useResponsible(type: NodeType, id: string) {
  return useQuery({
    queryKey: ['responsible', type, id],
    queryFn: async ({ signal }) =>
      await apiRequest(`${path(type, id)}/responsible`, responsibilitySchema, { signal }),
  });
}
/** The people a node can name as responsible; `id` null (no node chosen yet) asks nothing. */
export function useResponsibleChoices(type: NodeType, id: string | null) {
  return useQuery({
    queryKey: ['responsible-choices', type, id ?? ''],
    queryFn: async ({ signal }) =>
      await apiRequest(`${path(type, id ?? '')}/people`, responsibleChoicesSchema, { signal }),
    enabled: id !== null,
  });
}
/** Name one node's responsible person: the request the picker and the bulk edit share. */
export async function setResponsible(type: NodeType, id: string, input: ResponsibilityInput) {
  return await apiRequest(`${path(type, id)}/responsible`, responsibilitySchema, {
    method: 'PUT',
    body: input,
  });
}
/** Clear one node's responsible person: the request the picker and the bulk edit share. */
export async function clearResponsible(type: NodeType, id: string): Promise<void> {
  await apiRequest(`${path(type, id)}/responsible`, NO_CONTENT, { method: 'DELETE' });
}
export function useSetResponsible(type: NodeType, id: string) {
  return useInvalidatingMutation(
    async (input: ResponsibilityInput) => await setResponsible(type, id, input),
    { done: 'Responsible person saved' },
  );
}
export function useClearResponsible(type: NodeType, id: string) {
  return useInvalidatingMutation(
    async (_id: string) => {
      await clearResponsible(type, id);
    },
    { done: 'Responsible person cleared' },
  );
}
export function useRelationships(type: RelationshipNodeType, id: string) {
  return useQuery({
    queryKey: ['relationships', type, id],
    queryFn: async ({ signal }) =>
      await apiRequest(`${path(type, id)}/relationships`, relationshipListSchema, { signal }),
  });
}
export function useRelationshipCandidates(
  type: RelationshipNodeType,
  id: string,
  query: string,
  enabled: boolean,
  clientId: string,
) {
  return useQuery({
    queryKey: ['relationship-candidates', type, id, query, clientId],
    enabled,
    queryFn: async ({ signal }) =>
      await apiRequest(
        `${path(type, id)}/candidates?q=${encodeURIComponent(query)}${clientId === '' ? '' : `&clientId=${encodeURIComponent(clientId)}`}`,
        relationshipCandidatesSchema,
        { signal },
      ),
  });
}
export function useAddRelationship(type: RelationshipNodeType, id: string) {
  return useInvalidatingMutation(
    async (input: RelationshipInput) =>
      await apiRequest(`${path(type, id)}/relationships`, relationshipViewEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Relationship added' },
  );
}
export function useRemoveRelationship(type: RelationshipNodeType, id: string) {
  return useInvalidatingMutation(
    async (relationshipId: string) => {
      await apiRequest(`${path(type, id)}/relationships/${relationshipId}`, NO_CONTENT, {
        method: 'DELETE',
      });
    },
    { done: 'Relationship removed' },
  );
}
