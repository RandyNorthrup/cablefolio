// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  MAP_ATTRIBUTION,
  MAP_IMAGES_PER_HOUR,
  MAP_OVERVIEW_MAX_PINS,
} from '../../../shared/constants.ts';
import { mapPropertiesSchema } from '../../../shared/schemas/map.ts';
import {
  floorEnvelopeSchema,
  floorInputSchema,
  floorListSchema,
  floorOrderSchema,
  floorPatchSchema,
  planShapeEnvelopeSchema,
  planShapeInputSchema,
  planShapeListSchema,
  planShapePatchSchema,
} from '../../../shared/schemas/plan-floor.ts';
import {
  planPinEnvelopeSchema,
  planPinInputSchema,
  planPinListSchema,
} from '../../../shared/schemas/plan.ts';
import { MEDIA_TYPE } from '../constants.ts';
import { tOpenApi } from '../i18n.ts';
import { created, file, json, jsonBody, noContent, type RouteDocs } from '../route-doc.ts';

// worker/routes/plans.ts, worker/routes/plan-floors.ts, and worker/routes/place.ts,
// all mounted at /api.

/** Where the map pictures come from, and what they cost; both share one allowance. */
const MAP_NOTE = `Drawn by Mapbox and passed on, cached privately for a day. Answers 503 when the Worker has no \`MAPBOX_TOKEN\`. ${String(MAP_IMAGES_PER_HOUR)} map pictures an hour per account. The picture carries Mapbox's logo but not its attribution line, which the page showing it must print beside it: \`${MAP_ATTRIBUTION}\`.`;
/** Both map pictures take the page's theme, so a dark page shows a dark map. */
const MAP_THEME = z.optional(
  z
    .literal('dark')
    .check(z.describe('dark draws Mapbox’s dark style; otherwise the streets style')),
);

export const planDocs: RouteDocs = {
  'GET /api/attachments/:id/pins': {
    tag: 'Plans and map',
    summary: tOpenApi('openapi.plans.list_the_pins_on_a_floor'),
    description: tOpenApi('openapi.plans.each_pin_with_the_pinned_node'),
    reply: json('PlanPinList', planPinListSchema),
  },
  'PUT /api/attachments/:id/pins/:nodeType/:nodeId': {
    tag: 'Plans and map',
    summary: tOpenApi('openapi.plans.place_or_move_a_pin_on'),
    description: tOpenApi('openapi.plans.nodetype_is_item_rack_or_drop'),
    body: jsonBody(planPinInputSchema),
    reply: json('PlanPinEnvelope', planPinEnvelopeSchema),
  },
  'DELETE /api/attachments/:id/pins/:nodeType/:nodeId': {
    tag: 'Plans and map',
    summary: tOpenApi('openapi.plans.take_a_pin_off_a_floor'),
    reply: noContent(),
  },
  'GET /api/properties/:id/floors': {
    tag: 'Plans and map',
    summary: tOpenApi('openapi.plans.list_a_property_s_floors'),
    description: tOpenApi('openapi.plans.ground_up_in_the_property_s'),
    reply: json('FloorList', floorListSchema),
  },
  'POST /api/properties/:id/floors': {
    tag: 'Plans and map',
    summary: tOpenApi('openapi.plans.add_a_floor_to_a_property'),
    body: jsonBody(floorInputSchema),
    reply: created('FloorEnvelope', floorEnvelopeSchema),
  },
  'PUT /api/properties/:id/floors/order': {
    tag: 'Plans and map',
    summary: tOpenApi('openapi.plans.reorder_a_property_s_floors'),
    body: jsonBody(floorOrderSchema),
    reply: json('FloorList', floorListSchema),
  },
  'PATCH /api/floors/:id': {
    tag: 'Plans and map',
    summary: tOpenApi('openapi.plans.edit_a_floor'),
    description: tOpenApi('openapi.plans.rename_re_level_or_reorder_it'),
    body: jsonBody(floorPatchSchema),
    reply: json('FloorEnvelope', floorEnvelopeSchema),
  },
  'DELETE /api/floors/:id': {
    tag: 'Plans and map',
    summary: tOpenApi('openapi.plans.delete_a_floor_and_its_shapes'),
    reply: noContent(),
  },
  'GET /api/floors/:id/shapes': {
    tag: 'Plans and map',
    summary: tOpenApi('openapi.plans.list_the_shapes_drawn_on_a'),
    description: tOpenApi('openapi.plans.in_draw_order'),
    reply: json('PlanShapeList', planShapeListSchema),
  },
  'POST /api/floors/:id/shapes': {
    tag: 'Plans and map',
    summary: tOpenApi('openapi.plans.draw_a_shape_on_a_floor'),
    description: tOpenApi('openapi.plans.a_linked_node_must_be_in'),
    body: jsonBody(planShapeInputSchema),
    reply: created('PlanShapeEnvelope', planShapeEnvelopeSchema),
  },
  'PATCH /api/shapes/:id': {
    tag: 'Plans and map',
    summary: tOpenApi('openapi.plans.move_relabel_reorder_or_relink_a'),
    description: tOpenApi('openapi.plans.a_device_marker_dragged_into_another'),
    body: jsonBody(planShapePatchSchema),
    reply: json('PlanShapeEnvelope', planShapeEnvelopeSchema),
  },
  'DELETE /api/shapes/:id': {
    tag: 'Plans and map',
    summary: tOpenApi('openapi.plans.erase_a_shape'),
    reply: noContent(),
  },
  'GET /api/properties/:id/map': {
    tag: 'Plans and map',
    summary: tOpenApi('openapi.plans.get_a_map_picture_around_a'),
    description: `404 when the property’s address has not been placed. ${MAP_NOTE}`,
    query: z.object({
      photos: z.optional(
        z.literal('1').check(z.describe('1 also draws the property’s placed photos, numbered')),
      ),
      devices: z.optional(
        z
          .literal('1')
          .check(z.describe('1 also draws the devices pinned on a floor aligned to the map')),
      ),
      theme: MAP_THEME,
    }),
    reply: file(MEDIA_TYPE.image, 'The map picture'),
  },
  'GET /api/map': {
    tag: 'Plans and map',
    summary: tOpenApi('openapi.plans.get_a_map_picture_of_every'),
    description: `A pin for each placed property across every client (the first ${String(MAP_OVERVIEW_MAX_PINS)}), or across the one client an account is limited to; 404 when none is placed. ${MAP_NOTE}`,
    query: z.object({ theme: MAP_THEME }),
    reply: file(MEDIA_TYPE.image, 'The map picture'),
  },
  'GET /api/map/properties': {
    tag: 'Plans and map',
    summary: tOpenApi('openapi.plans.list_every_property_for_the_map'),
    description: tOpenApi('openapi.plans.every_property_across_every_client_with'),
    reply: json('MapProperties', mapPropertiesSchema),
  },
};
