// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { TAG_NAME_MAX_LENGTH } from '../constants.ts';
import { idSchema, timestampSchema } from './common.ts';

// A tag is a reusable free label that can be put on any node — a client, a
// property, a room, a rack, a device, or a cable run. The tag itself lives
// once (its name is unique whatever the case), and a membership row joins it
// to a node, the way a photo keys its node. A tag carries an optional color
// from a small vocabulary, but the color is never the tag's only signal: the
// name is always shown, so the tag reads the same to someone who cannot tell
// the colors apart.

/**
 * The colors a tag may carry, '' meaning none. Color accents the border;
 * text keeps the theme's foreground color and the name is always shown, so
 * the color adds emphasis and never carries meaning on its own.
 */
export const TAG_COLORS = ['', 'gray', 'red', 'amber', 'green', 'blue', 'violet', 'pink'] as const;
export const tagColorSchema = z.enum(TAG_COLORS);

/** A tag's label: trimmed, present, and bounded. */
export const tagNameSchema = z
  .string()
  .check(z.trim(), z.minLength(1, 'Required'), z.maxLength(TAG_NAME_MAX_LENGTH));

export const tagSchema = z.object({
  id: idSchema,
  name: z.string(),
  color: tagColorSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type Tag = z.infer<typeof tagSchema>;

/** Adding a tag to a node: an existing name matches case-insensitively; a new one is created. */
export const tagInputSchema = z.object({
  name: tagNameSchema,
  color: z._default(tagColorSchema, ''),
});
export type TagInput = z.infer<typeof tagInputSchema>;

/** Changing a tag's color (its name is its identity and is not renamed here). */
export const tagPatchSchema = z.object({ color: tagColorSchema });
export type TagPatch = z.infer<typeof tagPatchSchema>;

export const tagEnvelopeSchema = z.object({ tag: tagSchema });

/** A node's tags, in name order. */
export const nodeTagsSchema = z.object({ tags: z.array(tagSchema) });
