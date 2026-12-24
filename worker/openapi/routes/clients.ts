// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { clientInputSchema, clientPatchSchema } from '../../../shared/schemas/client.ts';
import { propertyInputSchema } from '../../../shared/schemas/property.ts';
import {
  cascadeCountsSchema,
  clientDetailSchema,
  clientEnvelopeSchema,
  clientListSchema,
  clientTreeSchema,
  propertyEnvelopeSchema,
} from '../../../shared/schemas/responses.ts';
import {
  propertyFromTemplateInputSchema,
  templatedPropertySchema,
} from '../../../shared/schemas/starter.ts';
import { tOpenApi } from '../i18n.ts';
import { createBody, created, json, jsonBody, noContent, type RouteDocs } from '../route-doc.ts';

// worker/routes/clients.ts, mounted at /api/clients.

export const clientDocs: RouteDocs = {
  'GET /api/clients': {
    tag: 'Clients',
    summary: tOpenApi('openapi.clients.list_clients'),
    description: tOpenApi('openapi.clients.every_client_the_account_can_reach'),
    reply: json('ClientList', clientListSchema),
  },
  'POST /api/clients': {
    tag: 'Clients',
    summary: tOpenApi('openapi.clients.create_a_client'),
    description: tOpenApi('openapi.clients.refused_to_a_client_scoped_account'),
    body: createBody(clientInputSchema),
    reply: created('ClientEnvelope', clientEnvelopeSchema),
  },
  'GET /api/clients/:id': {
    tag: 'Clients',
    summary: tOpenApi('openapi.clients.get_a_client_with_its_properties'),
    description: tOpenApi('openapi.clients.answers_an_etag_carrying_the_client'),
    reply: json('ClientDetail', clientDetailSchema),
  },
  'PATCH /api/clients/:id': {
    tag: 'Clients',
    summary: tOpenApi('openapi.clients.edit_a_client'),
    body: jsonBody(clientPatchSchema),
    reply: json('ClientEnvelope', clientEnvelopeSchema),
  },
  'DELETE /api/clients/:id': {
    tag: 'Clients',
    summary: tOpenApi('openapi.clients.delete_a_client_and_everything_under'),
    description: tOpenApi('openapi.clients.admin_or_owner_only_moves_the'),
    reply: noContent(),
  },
  'GET /api/clients/:id/counts': {
    tag: 'Clients',
    summary: tOpenApi('openapi.clients.count_what_a_delete_would_remove'),
    reply: json('CascadeCounts', cascadeCountsSchema),
  },
  'GET /api/clients/:id/tree': {
    tag: 'Clients',
    summary: tOpenApi('openapi.clients.get_the_client_s_whole_tree'),
    description: tOpenApi('openapi.clients.every_property_room_rack_device_and'),
    reply: json('ClientTree', clientTreeSchema),
  },
  'POST /api/clients/:id/properties': {
    tag: 'Properties',
    summary: tOpenApi('openapi.clients.create_a_property_under_a_client'),
    body: createBody(propertyInputSchema),
    reply: created('PropertyEnvelope', propertyEnvelopeSchema),
  },
  'POST /api/clients/:id/properties/from-template': {
    tag: 'Properties',
    summary: tOpenApi('openapi.clients.create_a_property_from_a_gallery'),
    description: tOpenApi('openapi.clients.the_property_with_the_details_given'),
    body: jsonBody(propertyFromTemplateInputSchema),
    reply: created('TemplatedProperty', templatedPropertySchema),
  },
};
