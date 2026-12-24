// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  auditEnvelopeSchema,
  type AuditNode,
  auditNodeEnvelopeSchema,
  auditStateSchema,
} from '../../shared/schemas/audit-walk.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest } from './http.ts';

// The audit walk of a property. Every write is made for a basement with no
// signal: it carries the moment it happened on the device, and with no
// connection it is queued and shown at once in the walk's own kept read — a
// check moves the node out of "not yet seen" there and then, and the start and
// the finish change the walk's state the same way.

const auditKey = (propertyId: string) => ['audit-walk', propertyId] as const;

function walkPath(propertyId: string): string {
  return `/api/properties/${propertyId}/audit-walk`;
}

/** The walk's store key: the walk read itself, which each queued write updates. */
function walkEntity(propertyId: string): string {
  return `properties/${propertyId}/audit-walk`;
}

export function useAuditWalk(propertyId: string) {
  return useQuery({
    queryKey: auditKey(propertyId),
    queryFn: async ({ signal }) =>
      await apiRequest(walkPath(propertyId), auditStateSchema, { signal }),
  });
}

export function useStartAudit(propertyId: string) {
  return useInvalidatingMutation(
    async () => {
      const at = new Date().toISOString();
      return await apiRequest(walkPath(propertyId), auditEnvelopeSchema, {
        method: 'POST',
        body: { at },
        offline: {
          effect: 'update',
          entity: walkEntity(propertyId),
          holder: 'audit',
          // Who started it is the Worker's to say once it lands.
          row: { startedAt: at, startedBy: '' },
        },
      });
    },
    { done: 'Audit started' },
  );
}

/** Stamp one node seen on site, now. */
export function useVerifyNode(propertyId: string) {
  return useInvalidatingMutation(
    async (node: Pick<AuditNode, 'type' | 'id'>) => {
      const at = new Date().toISOString();
      return await apiRequest(`${walkPath(propertyId)}/verify`, auditNodeEnvelopeSchema, {
        method: 'POST',
        body: { nodeType: node.type, nodeId: node.id, at },
        offline: {
          effect: 'update',
          entity: `${walkEntity(propertyId)}/${node.id}`,
          holder: 'node',
          row: { verifiedAt: at, verifiedBy: '' },
          list: { entity: walkEntity(propertyId), key: 'nodes' },
        },
      });
    },
    // The node leaving the list is the confirmation; a toast per check would bury the page.
    { done: null },
  );
}

export function useFinishAudit(propertyId: string) {
  return useInvalidatingMutation(
    async () =>
      await apiRequest(`${walkPath(propertyId)}/finish`, auditEnvelopeSchema, {
        method: 'POST',
        offline: {
          effect: 'update',
          entity: walkEntity(propertyId),
          holder: 'audit',
          row: { finishedAt: new Date().toISOString() },
        },
      }),
    { done: 'Audit finished' },
  );
}
