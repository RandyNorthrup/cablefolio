// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { itemInputSchema } from '../../../shared/schemas/item.ts';
import {
  rackReservationEnvelopeSchema,
  rackReservationInputSchema,
  rackReservationPatchSchema,
} from '../../../shared/schemas/rack-reservation.ts';
import { rackOrderSchema, rackPatchSchema } from '../../../shared/schemas/rack.ts';
import {
  cascadeCountsSchema,
  itemEnvelopeSchema,
  rackDetailSchema,
  rackEnvelopeSchema,
  rackItemsSchema,
} from '../../../shared/schemas/responses.ts';
import { deviceSetAddedSchema, deviceSetInputSchema } from '../../../shared/schemas/starter.ts';
import { tOpenApi } from '../i18n.ts';
import { createBody, created, json, jsonBody, noContent, type RouteDocs } from '../route-doc.ts';

// worker/routes/racks.ts: rackRoutes mounted at /api/racks, reservationRoutes at /api.

export const rackDocs: RouteDocs = {
  'GET /api/racks/:id': {
    tag: 'Racks',
    summary: tOpenApi('openapi.racks.get_a_rack_with_its_devices'),
    description: tOpenApi('openapi.racks.the_rack_s_devices_in_order'),
    reply: json('RackDetail', rackDetailSchema),
  },
  'PATCH /api/racks/:id': {
    tag: 'Racks',
    summary: tOpenApi('openapi.racks.edit_a_rack'),
    body: jsonBody(rackPatchSchema),
    reply: json('RackEnvelope', rackEnvelopeSchema),
  },
  'DELETE /api/racks/:id': {
    tag: 'Racks',
    summary: tOpenApi('openapi.racks.delete_a_rack_and_everything_in'),
    description: tOpenApi('openapi.racks.moves_the_rack_and_its_devices'),
    reply: noContent(),
  },
  'GET /api/racks/:id/counts': {
    tag: 'Racks',
    summary: tOpenApi('openapi.clients.count_what_a_delete_would_remove'),
    reply: json('CascadeCounts', cascadeCountsSchema),
  },
  'POST /api/racks/:id/items': {
    tag: 'Devices',
    summary: tOpenApi('openapi.racks.add_a_device_to_a_rack'),
    description: tOpenApi('openapi.racks.rack_only_parts_are_allowed_here'),
    query: z.object({
      allowReserved: z.optional(
        z
          .literal('true')
          .check(z.describe('Place the device even where it lands on a reserved unit range')),
      ),
    }),
    body: createBody(itemInputSchema),
    reply: created('ItemEnvelope', itemEnvelopeSchema),
  },
  'POST /api/racks/:id/device-sets': {
    tag: 'Racks',
    summary: tOpenApi('openapi.racks.add_a_gallery_device_set_to'),
    description: tOpenApi('openapi.racks.every_device_of_the_set_mounted'),
    body: jsonBody(deviceSetInputSchema),
    reply: created('DeviceSetAdded', deviceSetAddedSchema),
  },
  'POST /api/racks/:id/duplicate': {
    tag: 'Racks',
    summary: tOpenApi('openapi.racks.duplicate_a_rack'),
    description: tOpenApi('openapi.racks.a_copy_in_the_same_room'),
    reply: created('RackEnvelope', rackEnvelopeSchema),
  },
  'PUT /api/racks/:id/order': {
    tag: 'Racks',
    summary: tOpenApi('openapi.racks.reorder_a_rack_top_to_bottom'),
    description: tOpenApi('openapi.racks.the_list_must_name_every_device'),
    body: jsonBody(rackOrderSchema),
    reply: json('RackItems', rackItemsSchema),
  },
  'POST /api/racks/:id/reservations': {
    tag: 'Racks',
    summary: tOpenApi('openapi.racks.reserve_a_unit_range_for_planned'),
    description: tOpenApi('openapi.racks.the_range_must_start_at_or'),
    body: jsonBody(rackReservationInputSchema),
    reply: created('RackReservationEnvelope', rackReservationEnvelopeSchema),
  },
  'PATCH /api/reservations/:id': {
    tag: 'Racks',
    summary: tOpenApi('openapi.racks.edit_a_reservation'),
    description: tOpenApi('openapi.racks.its_range_label_or_owner_the'),
    body: jsonBody(rackReservationPatchSchema),
    reply: json('RackReservationEnvelope', rackReservationEnvelopeSchema),
  },
  'DELETE /api/reservations/:id': {
    tag: 'Racks',
    summary: tOpenApi('openapi.racks.release_a_reservation'),
    reply: noContent(),
  },
};
