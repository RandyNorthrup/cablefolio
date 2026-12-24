// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  SERVICE_REQUEST_BODY_MAX_LENGTH,
  SERVICE_REQUEST_RESPONSE_MAX_LENGTH,
  SERVICE_REQUEST_TITLE_MAX_LENGTH,
} from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import { idSchema, timestampSchema } from './common.ts';
import { shownName } from './user.ts';

// A service request: what a client asks of the team from the portal — a title,
// what is wrong, and optionally which property — which the team answers and
// closes. Staff may raise one too, writing down a phone call. It belongs to the
// client; naming a property is optional and the request stays with the client
// if that property goes.

export const SERVICE_REQUEST_STATES = ['open', 'closed'] as const;
export type ServiceRequestState = (typeof SERVICE_REQUEST_STATES)[number];
export const serviceRequestStateSchema = z.enum(SERVICE_REQUEST_STATES);
export const SERVICE_REQUEST_STATE_LABELS: Readonly<Record<ServiceRequestState, string>> =
  commonRecord({
    open: 'label.service_request_state.open',
    closed: 'label.service_request_state.closed',
  });

const titleSchema = z
  .string()
  .check(z.trim(), z.minLength(1, 'Required'), z.maxLength(SERVICE_REQUEST_TITLE_MAX_LENGTH));
const bodySchema = z.string().check(z.trim(), z.maxLength(SERVICE_REQUEST_BODY_MAX_LENGTH));
const responseSchema = z.string().check(z.trim(), z.maxLength(SERVICE_REQUEST_RESPONSE_MAX_LENGTH));

export const serviceRequestSchema = z.object({
  id: idSchema,
  clientId: idSchema,
  /** The property the request is about, or null for the client as a whole. */
  propertyId: z.nullable(idSchema),
  /** That property's name as it is now; '' when the request names none. */
  propertyName: z.string(),
  title: z.string(),
  body: z.string(),
  state: serviceRequestStateSchema,
  /** What the team answered; '' until someone writes one. */
  response: z.string(),
  /** Who raised it; null once their account is removed. */
  userId: z.nullable(idSchema),
  username: z.string(),
  displayName: z.string(),
  /** Set when the request is closed; cleared when it is reopened. */
  closedAt: z.nullable(timestampSchema),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type ServiceRequest = z.infer<typeof serviceRequestSchema>;

export const serviceRequestInputSchema = z.strictObject({
  title: titleSchema,
  body: z._default(bodySchema, ''),
  propertyId: z._default(z.nullable(idSchema), null),
});
export type ServiceRequestInput = z.infer<typeof serviceRequestInputSchema>;

/** What the team changes: the state, and the answer under it. */
export const serviceRequestPatchSchema = z.strictObject({
  state: z.optional(serviceRequestStateSchema),
  response: z.optional(responseSchema),
});
export type ServiceRequestPatch = z.infer<typeof serviceRequestPatchSchema>;

export const serviceRequestListSchema = z.object({
  /** Newest first: the queue the team works from the top of. */
  serviceRequests: z.array(serviceRequestSchema),
});
export const serviceRequestEnvelopeSchema = z.object({ serviceRequest: serviceRequestSchema });

/** "Open · Clinic · by Ana Ruiz": what a row says under the title. */
export function serviceRequestSubtitle(request: ServiceRequest): string {
  return [
    SERVICE_REQUEST_STATE_LABELS[request.state],
    request.propertyName,
    request.username === '' ? '' : `by ${shownName(request)}`,
  ]
    .filter((part) => part !== '')
    .join(' · ');
}
