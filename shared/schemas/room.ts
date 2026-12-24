// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { commonRecord } from '../i18n/index.ts';
import { identifierSchema } from '../naming.ts';
import {
  idSchema,
  nameSchema,
  shortTextSchema,
  sortOrderSchema,
  timestampSchema,
} from './common.ts';

// A space holds racks, items, and drops. Most are interior rooms; an
// external location is the same in every way but stands for something
// mounted outside — a pole, a pedestal, a wall — so it reads and draws as
// external rather than as a room.
export const ROOM_SPACE_TYPES = ['interior', 'external'] as const;
export type RoomSpaceType = (typeof ROOM_SPACE_TYPES)[number];
export const roomSpaceTypeSchema = z.enum(ROOM_SPACE_TYPES);
export const ROOM_SPACE_TYPE_LABELS: Readonly<Record<RoomSpaceType, string>> = commonRecord({
  interior: 'label.room_space_type.interior',
  external: 'label.room_space_type.external',
});

export const roomSchema = z.object({
  id: idSchema,
  propertyId: idSchema,
  parentRoomId: z.nullable(idSchema),
  name: z.string(),
  /** Short path segment; blank only in a cache made before migration 0051. */
  identifier: z._default(z.string(), ''),
  spaceType: roomSpaceTypeSchema,
  /**
   * The floor of the property this room sits on (migration 0065), or null while
   * it has not been placed on one. The free-text `floor` label below is what
   * rooms used before floors were a level; both are readable side by side until
   * every room has been moved over.
   */
  floorId: z._default(z.nullable(idSchema), null),
  /** The free-text story label ("Ground", "2"); read where `floorId` is null. */
  floor: z.string(),
  sortOrder: sortOrderSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  /**
   * When it was last seen on site on an audit walk, and by whom; null when
   * never. Absent in a cache made before migration 0097.
   */
  verifiedAt: z.optional(z.nullable(timestampSchema)),
  verifiedBy: z.optional(z.string()),
});
export type Room = z.infer<typeof roomSchema>;

export const roomInputSchema = z.object({
  name: nameSchema,
  identifier: z.optional(identifierSchema),
  spaceType: z._default(roomSpaceTypeSchema, 'interior'),
  /** A floor of the room's own property; the routes refuse any other. */
  floorId: z._default(z.nullable(idSchema), null),
  floor: shortTextSchema,
});
export type RoomInput = z.infer<typeof roomInputSchema>;

export const roomPatchSchema = z.partial(roomInputSchema);
export type RoomPatch = z.infer<typeof roomPatchSchema>;
