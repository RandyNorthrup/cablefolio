// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { cableDropInputSchema } from '../../../shared/schemas/cable-drop.ts';
import { dropBatchInputSchema } from '../../../shared/schemas/drop-batch.ts';
import { itemInputSchema } from '../../../shared/schemas/item.ts';
import { rackInputSchema } from '../../../shared/schemas/rack.ts';
import {
  cascadeCountsSchema,
  dropBatchResultSchema,
  dropEnvelopeSchema,
  itemEnvelopeSchema,
  rackEnvelopeSchema,
  roomDetailSchema,
  roomEnvelopeSchema,
} from '../../../shared/schemas/responses.ts';
import { roomInputSchema, roomPatchSchema } from '../../../shared/schemas/room.ts';
import { tOpenApi } from '../i18n.ts';
import { createBody, created, json, jsonBody, noContent, type RouteDocs } from '../route-doc.ts';

// worker/routes/rooms.ts and worker/routes/drop-batch.ts, both mounted at /api/rooms.

export const roomDocs: RouteDocs = {
  'GET /api/rooms/:id': {
    tag: 'Rooms',
    summary: tOpenApi('openapi.rooms.get_a_room_with_what_it'),
    description: tOpenApi('openapi.rooms.the_room_with_its_sub_rooms'),
    reply: json('RoomDetail', roomDetailSchema),
  },
  'PATCH /api/rooms/:id': {
    tag: 'Rooms',
    summary: tOpenApi('openapi.rooms.edit_a_room'),
    description: tOpenApi('openapi.properties.a_floorid_when_given_must_name'),
    body: jsonBody(roomPatchSchema),
    reply: json('RoomEnvelope', roomEnvelopeSchema),
  },
  'DELETE /api/rooms/:id': {
    tag: 'Rooms',
    summary: tOpenApi('openapi.rooms.delete_a_room_and_everything_in'),
    description: tOpenApi('openapi.rooms.moves_the_room_and_what_it'),
    reply: noContent(),
  },
  'GET /api/rooms/:id/counts': {
    tag: 'Rooms',
    summary: tOpenApi('openapi.clients.count_what_a_delete_would_remove'),
    reply: json('CascadeCounts', cascadeCountsSchema),
  },
  'POST /api/rooms/:id/rooms': {
    tag: 'Rooms',
    summary: tOpenApi('openapi.rooms.create_a_sub_room'),
    description: tOpenApi('openapi.properties.a_floorid_when_given_must_name'),
    body: createBody(roomInputSchema),
    reply: created('RoomEnvelope', roomEnvelopeSchema),
  },
  'POST /api/rooms/:id/racks': {
    tag: 'Racks',
    summary: tOpenApi('openapi.rooms.create_a_rack_in_a_room'),
    body: createBody(rackInputSchema),
    reply: created('RackEnvelope', rackEnvelopeSchema),
  },
  'POST /api/rooms/:id/items': {
    tag: 'Devices',
    summary: tOpenApi('openapi.rooms.add_a_device_to_a_room'),
    description: tOpenApi('openapi.rooms.its_details_must_match_its_type'),
    body: createBody(itemInputSchema),
    reply: created('ItemEnvelope', itemEnvelopeSchema),
  },
  'POST /api/rooms/:id/duplicate': {
    tag: 'Rooms',
    summary: tOpenApi('openapi.rooms.duplicate_a_room'),
    description: tOpenApi('openapi.rooms.a_copy_beside_the_original_with'),
    reply: created('RoomEnvelope', roomEnvelopeSchema),
  },
  'POST /api/rooms/:id/drops': {
    tag: 'Cable runs',
    summary: tOpenApi('openapi.rooms.create_a_cable_drop_in_a'),
    description: tOpenApi('openapi.rooms.both_ends_must_be_in_the'),
    body: createBody(cableDropInputSchema),
    reply: created('DropEnvelope', dropEnvelopeSchema),
  },
  'POST /api/rooms/:id/drops/batch': {
    tag: 'Cable runs',
    summary: tOpenApi('openapi.rooms.create_a_batch_of_cable_drops'),
    description: tOpenApi('openapi.rooms.the_pattern_carries_n_counted_from'),
    body: jsonBody(dropBatchInputSchema),
    reply: created('DropBatchResult', dropBatchResultSchema),
  },
};
