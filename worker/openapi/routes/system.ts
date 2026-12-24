// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { HTTP_STATUS } from '../../../shared/constants.ts';
import { healthReportSchema } from '../../../shared/schemas/health.ts';
import { openApiDocumentSchema } from '../../../shared/schemas/openapi.ts';
import { tOpenApi } from '../i18n.ts';
import { json, type RouteDocs } from '../route-doc.ts';

// worker/routes/health.ts (mounted at /api/health) and worker/routes/openapi.ts (at /api).

export const systemDocs: RouteDocs = {
  'GET /api/health': {
    tag: 'System',
    summary: tOpenApi('openapi.system.check_the_service_is_up'),
    description: tOpenApi('openapi.system.needs_no_session_or_token_an'),
    public: true,
    reply: json('HealthReport', healthReportSchema, 'The service and its database answer'),
    also: [
      json(
        'HealthReport',
        healthReportSchema,
        'The database did not answer: `status` is "degraded" and `database` "error".',
        HTTP_STATUS.SERVICE_UNAVAILABLE,
      ),
    ],
  },
  'GET /api/openapi.json': {
    tag: 'System',
    summary: tOpenApi('openapi.system.get_this_api_reference_as_an'),
    description: tOpenApi('openapi.system.every_route_an_api_token_may'),
    reply: json('OpenApiDocument', openApiDocumentSchema),
  },
};
