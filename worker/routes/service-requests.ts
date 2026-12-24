// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { showValue } from '../../shared/history.ts';
import { isPortalAccount } from '../../shared/roles.ts';
import {
  serviceRequestInputSchema,
  serviceRequestPatchSchema,
} from '../../shared/schemas/service-request.ts';
import { getClient } from '../db/clients.ts';
import { getProperty } from '../db/properties.ts';
import {
  createServiceRequest,
  getServiceRequest,
  listServiceRequests,
  updateServiceRequest,
} from '../db/service-requests.ts';
import { forbidden, invalid, notFound } from '../http/errors.ts';
import { parseJsonBody } from '../http/validate.ts';
import { logChange } from './history.ts';
import type { ChangeAction } from '../../shared/schemas/history.ts';
import type { ServiceRequest } from '../../shared/schemas/service-request.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Service requests: what a client asks of the team.
//   GET   /api/clients/:id/service-requests   newest first
//   POST  /api/clients/:id/service-requests   { title, body?, propertyId? } → 201
//   PATCH /api/service-requests/:id           { state?, response? } — staff only
// A portal account raises one on its own client (the scope and portal
// middleware admit nothing else); staff may raise one on a client's behalf,
// writing a phone call down. A property named must be the client's own.
// The history of the client — or of the property, when one is named —
// records a request raised, answered, closed, or reopened.

export const serviceRequestRoutes = new Hono<AppEnv>();

async function logOn(
  c: Context<AppEnv>,
  request: ServiceRequest,
  action: Extract<
    ChangeAction,
    | 'service_request_raised'
    | 'service_request_answered'
    | 'service_request_closed'
    | 'service_request_reopened'
  >,
): Promise<void> {
  await logChange(c, {
    action,
    ...(request.propertyId === null
      ? { type: 'client', id: request.clientId }
      : { type: 'property', id: request.propertyId }),
    summary: showValue(request.title),
  });
}

serviceRequestRoutes.get('/clients/:id/service-requests', async (c) => {
  const id = c.req.param('id');
  if ((await getClient(c.env.DB, id)) === null) {
    throw notFound('Client');
  }
  return c.json({ serviceRequests: await listServiceRequests(c.env.DB, id) });
});

serviceRequestRoutes.post('/clients/:id/service-requests', async (c) => {
  const id = c.req.param('id');
  const input = await parseJsonBody(c, serviceRequestInputSchema);
  if ((await getClient(c.env.DB, id)) === null) {
    throw notFound('Client');
  }
  if (input.propertyId !== null) {
    const property = await getProperty(c.env.DB, input.propertyId);
    if (property?.clientId !== id) {
      throw invalid("The property is not one of this client's");
    }
  }
  const user = c.get('user');
  const request = await createServiceRequest(c.env.DB, {
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
    clientId: id,
    input,
  });
  await logOn(c, request, 'service_request_raised');
  return c.json({ serviceRequest: request }, HTTP_STATUS.CREATED);
});

serviceRequestRoutes.patch('/service-requests/:id', async (c) => {
  if (isPortalAccount(c.get('user').role)) {
    throw forbidden('A client account raises a request; the team answers and closes it');
  }
  const id = c.req.param('id');
  const patch = await parseJsonBody(c, serviceRequestPatchSchema);
  const before = await getServiceRequest(c.env.DB, id);
  if (before === null) {
    throw notFound('Service request');
  }
  const request = await updateServiceRequest(c.env.DB, id, patch);
  if (request === null) {
    throw notFound('Service request');
  }
  if (request.state !== before.state) {
    await logOn(
      c,
      request,
      request.state === 'closed' ? 'service_request_closed' : 'service_request_reopened',
    );
  } else if (request.response !== before.response) {
    await logOn(c, request, 'service_request_answered');
  }
  return c.json({ serviceRequest: request });
});
