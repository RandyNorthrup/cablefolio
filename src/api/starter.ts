// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  deviceSetAddedSchema,
  type DeviceSetInput,
  firstRunSchema,
  type PropertyFromTemplateInput,
  sampleClientCreatedSchema,
  templatedPropertySchema,
  type WorkOrderFromTemplateInput,
} from '../../shared/schemas/starter.ts';
import { workOrderEnvelopeSchema } from '../../shared/schemas/work-order.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// First run: the guided path read from what exists, the sample client, and the
// template gallery's three writes.

export const starterKeys = { firstRun: ['first-run'] as const };

/** `enabled` false leaves it unfetched (a client-scoped or portal account never sees the path). */
export function useFirstRun(enabled: boolean) {
  return useQuery({
    queryKey: starterKeys.firstRun,
    enabled,
    queryFn: async ({ signal }) => await apiRequest('/api/first-run', firstRunSchema, { signal }),
  });
}

export function useAddSampleClient() {
  return useInvalidatingMutation(
    async () =>
      await apiRequest('/api/sample-client', sampleClientCreatedSchema, { method: 'POST' }),
    { done: 'Sample client added', toastFailure: true },
  );
}

export function useRemoveSampleClient() {
  return useInvalidatingMutation(
    async () => {
      await apiRequest('/api/sample-client', NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Sample client removed to the recycle bin', toastFailure: true },
  );
}

export function usePropertyFromTemplate(clientId: string) {
  return useInvalidatingMutation(
    async (input: PropertyFromTemplateInput) =>
      await apiRequest(
        `/api/clients/${clientId}/properties/from-template`,
        templatedPropertySchema,
        {
          method: 'POST',
          body: input,
        },
      ),
    { done: 'Property added from the template' },
  );
}

export function useAddDeviceSet(rackId: string) {
  return useInvalidatingMutation(
    async (input: DeviceSetInput) =>
      await apiRequest(`/api/racks/${rackId}/device-sets`, deviceSetAddedSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Device set added' },
  );
}

export function useWorkOrderFromTemplate(propertyId: string) {
  return useInvalidatingMutation(
    async (input: WorkOrderFromTemplateInput) =>
      await apiRequest(
        `/api/properties/${propertyId}/work-orders/from-template`,
        workOrderEnvelopeSchema,
        {
          method: 'POST',
          body: input,
        },
      ),
    { done: 'Work order planned from the template' },
  );
}
