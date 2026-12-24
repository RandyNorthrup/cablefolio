// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fieldSeatMay } from '../../shared/field-seat.ts';
import { isFieldAccount } from '../../shared/roles.ts';
import { forbidden } from './errors.ts';
import type { AppEnv } from '../app-env.ts';
import type { MiddlewareHandler } from 'hono';

// The field seat's boundary on the Worker. What a field seat may do is one
// rule, shared/field-seat.ts `fieldSeatMay`, which the app reads too so it
// offers only what is taken here; this mounts it right after the session and
// before the tenant guard, since it is decided by the route's shape alone and a
// refusal says nothing about whether an id exists.

export const FIELD_REFUSAL =
  'A field seat captures photos, cable runs and their test results, device facts, and checklists; an owner or admin does the rest';

export const enforceFieldSeat: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (isFieldAccount(c.get('user').role) && !fieldSeatMay(c.req.method, c.req.path)) {
    throw forbidden(FIELD_REFUSAL);
  }
  await next();
};
