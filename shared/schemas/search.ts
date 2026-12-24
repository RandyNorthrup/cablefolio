// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  LABEL_TEXT_MAX_LENGTH,
  SEARCH_QUERY_MAX_LENGTH,
  SEARCH_QUERY_MIN_LENGTH,
} from '../constants.ts';
import { itemTypeSchema } from '../item-types.ts';
import { LABEL_MATCH_FIELDS, LABEL_MATCH_STRENGTHS, LABEL_MATCH_TIERS } from '../label-match.ts';
import { idSchema, nodeTypeSchema, pathSchema } from './common.ts';

// Search across everything: each hit names the node, what matched ("IP
// 10.0.0.2", "Port label Uplink"), and the path down to it, so the list
// reads like a breadcrumb and links straight to the page.

export const searchQuerySchema = z
  .string()
  .check(z.trim(), z.minLength(SEARCH_QUERY_MIN_LENGTH), z.maxLength(SEARCH_QUERY_MAX_LENGTH));

export const searchResultSchema = z.object({
  type: nodeTypeSchema,
  id: idSchema,
  name: z.string(),
  matched: z.string(),
  /** From the client down to the node's container (not the node itself). */
  path: pathSchema,
  /**
   * Where the hit opens when what matched is not on the node's own page but on
   * one part of it: its files, its network. Absent when the page itself shows
   * it, and from a cache made before.
   */
  href: z.optional(z.string()),
  /**
   * The node is an archived client or property, or under one: search still
   * finds it, and says so. Absent from a cache made before.
   */
  archived: z.optional(z.boolean()),
  /**
   * A device's or part's own type (a switch, a camera), so the list draws its
   * icon rather than one icon for every device. Absent for every other kind of
   * node, and from a cache made before.
   */
  itemType: z.optional(itemTypeSchema),
});
export type SearchResult = z.infer<typeof searchResultSchema>;

export const searchResponseSchema = z.object({
  results: z.array(searchResultSchema),
  /** True when more matched than were returned. */
  truncated: z.boolean(),
});
export type SearchResponse = z.infer<typeof searchResponseSchema>;

// Reading a label: GET /api/label-match?q=…&at=…&confidence=… answers the
// records the text read off a sticker names, judged by shared/label-match.ts —
// one match, a pick list, or none.

/** OCR's own confidence in what it read, 0 to 100. */
const OCR_CONFIDENCE_MAX = 100;

export const labelMatchQuerySchema = z.object({
  q: z.string().check(z.trim(), z.minLength(1), z.maxLength(LABEL_TEXT_MAX_LENGTH)),
  /** The page the reader was opened on, as "item:<id>": its property is asked first, then its client. */
  at: z.nullable(z.object({ type: nodeTypeSchema, id: idSchema })),
  confidence: z.number().check(z.gte(0), z.lte(OCR_CONFIDENCE_MAX)),
});

const labelCandidateSchema = z.object({
  type: nodeTypeSchema,
  id: idSchema,
  name: z.string(),
  path: z.string(),
  propertyId: z.nullable(idSchema),
  clientId: idSchema,
  identifier: z.string(),
  serial: z.string(),
  macs: z.array(z.string()),
  cableId: z.string(),
  detail: z.string(),
});

export const labelMatchResponseSchema = z.object({
  matches: z.array(
    z.object({
      candidate: labelCandidateSchema,
      field: z.enum(LABEL_MATCH_FIELDS),
      value: z.string(),
      strength: z.enum(LABEL_MATCH_STRENGTHS),
      tier: z.enum(LABEL_MATCH_TIERS),
    }),
  ),
});
