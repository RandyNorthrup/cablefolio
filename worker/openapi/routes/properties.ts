// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { itemInputSchema } from '../../../shared/schemas/item.ts';
import { propertyPatchSchema } from '../../../shared/schemas/property.ts';
import {
  cascadeCountsSchema,
  inventorySchema,
  itemEnvelopeSchema,
  propertyDetailSchema,
  propertyEnvelopeSchema,
  roomEnvelopeSchema,
} from '../../../shared/schemas/responses.ts';
import { roomInputSchema } from '../../../shared/schemas/room.ts';
import { tOpenApi } from '../i18n.ts';
import { createBody, created, json, jsonBody, noContent, type RouteDocs } from '../route-doc.ts';

// worker/routes/properties.ts, mounted at /api/properties.

export const propertyDocs: RouteDocs = {
  'GET /api/properties/:id': {
    tag: 'Properties',
    summary: tOpenApi('openapi.properties.get_a_property_with_its_top'),
    description: tOpenApi('openapi.properties.also_says_whether_sealed_access_codes'),
    reply: json('PropertyDetail', propertyDetailSchema),
  },
  'PATCH /api/properties/:id': {
    tag: 'Properties',
    summary: tOpenApi('openapi.properties.edit_a_property'),
    description: tOpenApi('openapi.properties.a_changed_address_is_looked_up'),
    body: jsonBody(propertyPatchSchema),
    reply: json('PropertyEnvelope', propertyEnvelopeSchema),
  },
  'DELETE /api/properties/:id': {
    tag: 'Properties',
    summary: tOpenApi('openapi.properties.delete_a_property_and_everything_in'),
    description: tOpenApi('openapi.properties.admin_or_owner_only_moves_the'),
    reply: noContent(),
  },
  'GET /api/properties/:id/counts': {
    tag: 'Properties',
    summary: tOpenApi('openapi.clients.count_what_a_delete_would_remove'),
    reply: json('CascadeCounts', cascadeCountsSchema),
  },
  'POST /api/properties/:id/rooms': {
    tag: 'Rooms',
    summary: tOpenApi('openapi.properties.create_a_top_level_room_in'),
    description: tOpenApi('openapi.properties.a_floorid_when_given_must_name'),
    body: createBody(roomInputSchema),
    reply: created('RoomEnvelope', roomEnvelopeSchema),
  },
  'GET /api/properties/:id/inventory': {
    tag: 'Devices',
    summary: tOpenApi('openapi.properties.list_a_property_s_inventory'),
    description: tOpenApi('openapi.properties.every_device_that_belongs_to_the'),
    reply: json('Inventory', inventorySchema),
  },
  'POST /api/properties/:id/items': {
    tag: 'Devices',
    summary: tOpenApi('openapi.properties.add_a_device_to_a_property'),
    description: tOpenApi('openapi.properties.the_device_is_added_unplaced_to'),
    body: createBody(itemInputSchema),
    reply: created('ItemEnvelope', itemEnvelopeSchema),
  },
};
