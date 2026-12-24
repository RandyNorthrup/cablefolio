// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { cableDropPatchSchema } from '../../../shared/schemas/cable-drop.ts';
import { cableReadingInputSchema } from '../../../shared/schemas/cable-reading.ts';
import {
  pathwayEnvelopeSchema,
  pathwayInputSchema,
  pathwayListSchema,
  pathwayPatchSchema,
} from '../../../shared/schemas/pathway.ts';
import {
  dropDetailSchema,
  dropEnvelopeSchema,
  dropReadingsSchema,
} from '../../../shared/schemas/responses.ts';
import { tOpenApi } from '../i18n.ts';
import { created, json, jsonBody, noContent, type RouteDocs, untyped } from '../route-doc.ts';

// worker/routes/drops.ts, mounted at /api/drops, and worker/routes/pathways.ts, mounted at /api.

export const dropDocs: RouteDocs = {
  'GET /api/drops/:id': {
    tag: 'Cable runs',
    summary: tOpenApi('openapi.drops.get_a_cable_drop'),
    description: tOpenApi('openapi.drops.with_the_names_of_both_ends'),
    reply: json('DropDetail', dropDetailSchema),
  },
  'GET /api/drops/:id/readings': {
    tag: 'Cable runs',
    summary: tOpenApi('openapi.drops.list_a_run_s_tester_readings'),
    reply: untyped('JSON object: { readings } — the run’s tester readings, newest first'),
  },
  'POST /api/drops/:id/readings': {
    tag: 'Cable runs',
    summary: tOpenApi('openapi.drops.record_a_tester_reading'),
    description: tOpenApi('openapi.drops.the_run_s_own_test_verdict'),
    body: jsonBody(cableReadingInputSchema),
    reply: created('DropReadings', dropReadingsSchema),
  },
  'DELETE /api/drops/:id/readings/:readingId': {
    tag: 'Cable runs',
    summary: tOpenApi('openapi.drops.delete_a_tester_reading'),
    description: tOpenApi('openapi.drops.answers_the_run_s_remaining_readings'),
    reply: json('DropReadings', dropReadingsSchema),
  },
  'PATCH /api/drops/:id': {
    tag: 'Cable runs',
    summary: tOpenApi('openapi.drops.edit_a_cable_drop'),
    description: tOpenApi('openapi.drops.held_to_the_same_rules_as'),
    body: jsonBody(cableDropPatchSchema),
    reply: json('DropEnvelope', dropEnvelopeSchema),
  },
  'DELETE /api/drops/:id': {
    tag: 'Cable runs',
    summary: tOpenApi('openapi.drops.delete_a_cable_drop'),
    description: tOpenApi('openapi.drops.moves_the_run_to_the_recycle'),
    reply: noContent(),
  },
  'GET /api/properties/:id/pathways': {
    tag: 'Cable runs',
    summary: tOpenApi('openapi.drops.list_a_property_s_pathways'),
    description: tOpenApi('openapi.drops.every_conduit_tray_and_other_pathway'),
    reply: json('PathwayList', pathwayListSchema),
  },
  'POST /api/properties/:id/pathways': {
    tag: 'Cable runs',
    summary: tOpenApi('openapi.drops.create_a_pathway_in_a_property'),
    body: jsonBody(pathwayInputSchema),
    reply: created('PathwayEnvelope', pathwayEnvelopeSchema),
  },
  'GET /api/pathways/:id': {
    tag: 'Cable runs',
    summary: tOpenApi('openapi.drops.get_a_pathway_with_the_runs'),
    description: tOpenApi('openapi.drops.answers_an_etag_carrying_the_pathway'),
    reply: json('PathwayEnvelope', pathwayEnvelopeSchema),
  },
  'PATCH /api/pathways/:id': {
    tag: 'Cable runs',
    summary: tOpenApi('openapi.drops.edit_a_pathway'),
    body: jsonBody(pathwayPatchSchema),
    reply: json('PathwayEnvelope', pathwayEnvelopeSchema),
  },
  'DELETE /api/pathways/:id': {
    tag: 'Cable runs',
    summary: tOpenApi('openapi.drops.delete_a_pathway'),
    reply: noContent(),
  },
  'POST /api/pathways/:id/runs': {
    tag: 'Cable runs',
    summary: tOpenApi('openapi.drops.thread_a_run_through_a_pathway'),
    description: tOpenApi('openapi.drops.body_a_json_object_dropid_the'),
    reply: json('PathwayEnvelope', pathwayEnvelopeSchema),
  },
  'DELETE /api/pathways/:id/runs/:dropId': {
    tag: 'Cable runs',
    summary: tOpenApi('openapi.drops.take_a_run_out_of_a'),
    reply: json('PathwayEnvelope', pathwayEnvelopeSchema),
  },
};
