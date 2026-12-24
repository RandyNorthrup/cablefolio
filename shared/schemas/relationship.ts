// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { RELATIONSHIP_NOTE_MAX_LENGTH } from '../constants.ts';
import { idSchema, NODE_TYPES, pathSchema, timestampSchema } from './common.ts';

// A typed, directed relationship between any two records. It is stored once,
// from one node to another, and shown on both ends: the node it points from
// reads the forward phrase ("depends on Core switch"), the node it points to
// reads the inverse ("depended on by Edge router"). The vocabulary is small
// and fixed so the links stay comparable across a whole estate.

export const RELATIONSHIP_NODE_TYPES = [
  ...NODE_TYPES,
  'article',
  'record',
  'attachment',
  'credential',
  'vault',
  'access',
] as const;
export const relationshipNodeTypeSchema = z.enum(RELATIONSHIP_NODE_TYPES);
export type RelationshipNodeType = z.infer<typeof relationshipNodeTypeSchema>;

export const RELATIONSHIP_KINDS = [
  'depends_on',
  'backup_of',
  'connected_to',
  'documents',
  'controls',
  'part_of',
] as const;
export type RelationshipKind = (typeof RELATIONSHIP_KINDS)[number];
export const relationshipKindSchema = z.enum(RELATIONSHIP_KINDS);

/** How a link reads from each end: forward from the record it points from, inverse from the one it points to. */
export const RELATIONSHIP_KIND_LABELS: Readonly<
  Record<RelationshipKind, { readonly forward: string; readonly inverse: string }>
> = {
  depends_on: { forward: 'depends on', inverse: 'depended on by' },
  backup_of: { forward: 'backup of', inverse: 'backed up by' },
  connected_to: { forward: 'connected to', inverse: 'connected to' },
  documents: { forward: 'documents', inverse: 'documented by' },
  controls: { forward: 'controls', inverse: 'controlled by' },
  part_of: { forward: 'part of', inverse: 'contains' },
};

/** Which way a relationship reads from the node whose page is showing it. */
export const RELATIONSHIP_DIRECTIONS = ['out', 'in'] as const;
export type RelationshipDirection = (typeof RELATIONSHIP_DIRECTIONS)[number];
export const relationshipDirectionSchema = z.enum(RELATIONSHIP_DIRECTIONS);

/**
 * The phrase a relationship reads as from one end: the forward phrase when the
 * node is where the link points from, the inverse when it is the far end.
 */
export function relationshipPhrase(
  kind: RelationshipKind,
  direction: RelationshipDirection,
): string {
  const labels = RELATIONSHIP_KIND_LABELS[kind];
  return direction === 'out' ? labels.forward : labels.inverse;
}

const relationshipNoteSchema = z
  .string()
  .check(z.trim(), z.maxLength(RELATIONSHIP_NOTE_MAX_LENGTH));

/** Creating a link from the node in the URL to another record. */
export const relationshipInputSchema = z.object({
  kind: relationshipKindSchema,
  toType: relationshipNodeTypeSchema,
  toId: idSchema,
  note: z._default(relationshipNoteSchema, ''),
});
export type RelationshipInput = z.infer<typeof relationshipInputSchema>;

/** The far end of a link as read from one node: what it is and where it sits. */
export const relationshipEndpointSchema = z.object({
  type: relationshipNodeTypeSchema,
  id: idSchema,
  name: z.string(),
  href: z.string(),
  /** From the client down to the far node's container (not the node itself). */
  path: pathSchema,
});
export type RelationshipEndpoint = z.infer<typeof relationshipEndpointSchema>;

/** One link as it reads from a given node: which way it points, to what, and any note. */
export const relationshipViewSchema = z.object({
  id: idSchema,
  kind: relationshipKindSchema,
  direction: relationshipDirectionSchema,
  other: relationshipEndpointSchema,
  note: z.string(),
  createdAt: timestampSchema,
});
export type RelationshipView = z.infer<typeof relationshipViewSchema>;

export const relationshipViewEnvelopeSchema = z.object({ relationship: relationshipViewSchema });

/** A node's links, outgoing then incoming, each ready to render and navigate. */
export const relationshipListSchema = z.object({
  relationships: z.array(relationshipViewSchema),
});

export const relationshipCandidatesSchema = z.object({
  endpoints: z.array(relationshipEndpointSchema),
  truncated: z.boolean(),
});
