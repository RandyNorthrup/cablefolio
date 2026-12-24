// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  contactEnvelopeSchema,
  type ContactInput,
  contactListSchema,
  type ContactNodeType,
  type ContactPatch,
} from '../../shared/schemas/contact.ts';
import { nodeSegment } from '../navigation.ts';
import { newClientId } from '../offline/queue.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// Contacts follow the node hooks: the list is keyed by the client or
// property it belongs to, and every write invalidates everything (a
// contact change is also a change-history entry on the node).

const contactKeys = {
  list: (nodeType: ContactNodeType, nodeId: string) => ['contacts', nodeType, nodeId] as const,
};

/**
 * A client's or property's contacts. `nodeId` is null while the node is not
 * known yet — a device page before its path names the client — and nothing is
 * asked until it is, rather than `GET /api/clients//contacts`.
 */
export function useContacts(nodeType: ContactNodeType, nodeId: string | null) {
  return useQuery({
    queryKey: contactKeys.list(nodeType, nodeId ?? ''),
    queryFn: async ({ signal }) =>
      await apiRequest(
        `/api/${nodeSegment(nodeType)}/${nodeId ?? ''}/contacts`,
        contactListSchema,
        { signal },
      ),
    enabled: nodeId !== null,
  });
}

export function useAddContact(nodeType: ContactNodeType, nodeId: string) {
  return useInvalidatingMutation(
    async (input: ContactInput) => {
      const id = newClientId();
      const now = new Date().toISOString();
      return await apiRequest(
        `/api/${nodeSegment(nodeType)}/${nodeId}/contacts`,
        contactEnvelopeSchema,
        {
          method: 'POST',
          body: { ...input, id },
          offline: {
            effect: 'create',
            entity: `contacts/${id}`,
            holder: 'contact',
            row: { id, nodeType, nodeId, ...input, sortOrder: 0, createdAt: now, updatedAt: now },
            list: { entity: `${nodeSegment(nodeType)}/${nodeId}/contacts`, key: 'contacts' },
          },
        },
      );
    },
    { done: 'Contact added' },
  );
}

export function useUpdateContact(id: string) {
  return useInvalidatingMutation(
    async (patch: ContactPatch) =>
      await apiRequest(`/api/contacts/${id}`, contactEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
        offline: { effect: 'update', entity: `contacts/${id}`, holder: 'contact', row: patch },
      }),
    { done: 'Saved' },
  );
}

export function useDeleteContact() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/contacts/${id}`, NO_CONTENT, {
        method: 'DELETE',
        offline: { effect: 'delete', entity: `contacts/${id}`, holder: 'contact', row: {} },
      });
    },
    // The confirm shows the failure itself.
    { done: 'Contact removed' },
  );
}
