// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { itemMoveSchema, itemPatchSchema } from '../../../shared/schemas/item.ts';
import {
  cascadeCountsSchema,
  itemDetailSchema,
  itemEnvelopeSchema,
  itemMoveResultSchema,
} from '../../../shared/schemas/responses.ts';
import { tOpenApi } from '../i18n.ts';
import { created, json, jsonBody, noContent, type RouteDocs, untyped } from '../route-doc.ts';

// worker/routes/items.ts, mounted at /api/items.

export const deviceDocs: RouteDocs = {
  'GET /api/items/makes': {
    tag: 'Devices',
    summary: tOpenApi('openapi.devices.list_the_manufacturers_already_recorded'),
    description: tOpenApi('openapi.devices.every_make_already_recorded_on_a'),
    reply: untyped('JSON object: { makes } — the manufacturer names, sorted'),
  },
  'GET /api/items/:id': {
    tag: 'Devices',
    summary: tOpenApi('openapi.devices.get_a_device'),
    description: tOpenApi('openapi.devices.with_the_path_down_to_it'),
    reply: json('ItemDetail', itemDetailSchema),
  },
  'PATCH /api/items/:id': {
    tag: 'Devices',
    summary: tOpenApi('openapi.devices.edit_a_device'),
    description: tOpenApi('openapi.devices.held_to_the_same_rules_as'),
    body: jsonBody(itemPatchSchema),
    reply: json('ItemMoveResult', itemMoveResultSchema),
  },
  'DELETE /api/items/:id': {
    tag: 'Devices',
    summary: tOpenApi('openapi.devices.delete_a_device'),
    description: tOpenApi('openapi.devices.moves_the_device_and_whatever_its'),
    reply: noContent(),
  },
  'GET /api/items/:id/counts': {
    tag: 'Devices',
    summary: tOpenApi('openapi.clients.count_what_a_delete_would_remove'),
    reply: json('CascadeCounts', cascadeCountsSchema),
  },
  'POST /api/items/:id/move': {
    tag: 'Devices',
    summary: tOpenApi('openapi.devices.move_a_device'),
    description: tOpenApi('openapi.devices.to_a_room_or_to_a'),
    body: jsonBody(itemMoveSchema),
    reply: json('ItemMoveResult', itemMoveResultSchema),
  },
  'POST /api/items/:id/duplicate': {
    tag: 'Devices',
    summary: tOpenApi('openapi.devices.duplicate_a_device'),
    description: tOpenApi('openapi.devices.a_copy_beside_the_original_with'),
    reply: created('ItemEnvelope', itemEnvelopeSchema),
  },
};
