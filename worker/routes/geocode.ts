// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import {
  ADDRESS_QUERY_MIN_LENGTH,
  API_ERROR,
  GEOCODE_LOOKUPS_PER_HOUR,
  HTTP_STATUS,
  QUOTA_WINDOW_SECONDS,
} from '../../shared/constants.ts';
import { addressQuerySchema } from '../../shared/schemas/address.ts';
import { suggestAddresses } from '../geocode/mapbox.ts';
import { AppError, invalid } from '../http/errors.ts';
import { perAccountQuota } from '../http/quota.ts';
import type { AppEnv } from '../app-env.ts';

// GET /api/geocode/address?q=…  address suggestions for the property form,
// proxied to Mapbox so the token stays a Worker secret. Without a token the
// feature is off and the route says so with 503, which the client reads as
// "leave the field a plain input" rather than an error to show.

export const geocodeRoutes = new Hono<AppEnv>();

geocodeRoutes.use(
  '/geocode/address',
  perAccountQuota({
    kind: 'geocode',
    max: GEOCODE_LOOKUPS_PER_HOUR,
    windowSeconds: QUOTA_WINDOW_SECONDS,
    what: 'address lookups',
  }),
);

geocodeRoutes.get('/geocode/address', async (c) => {
  const token = c.get('config').mapboxToken;
  if (token === null) {
    throw new AppError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      API_ERROR.ADDRESS_LOOKUP_UNAVAILABLE,
      'Address lookup is not configured',
    );
  }
  const parsed = z.safeParse(addressQuerySchema, c.req.query('q') ?? '');
  if (!parsed.success) {
    throw invalid(`Type at least ${String(ADDRESS_QUERY_MIN_LENGTH)} characters`);
  }
  return c.json({ suggestions: await suggestAddresses(token, parsed.data) });
});
