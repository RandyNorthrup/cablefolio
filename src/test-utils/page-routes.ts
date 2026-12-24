// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { HTTP_STATUS } from '../../shared/constants.ts';
import {
  ap,
  baseRoutes,
  drop,
  IDS,
  property,
  propertyPath,
  rack,
  room,
  roomPath,
  signedInSession,
  subRoom,
} from './fixtures.ts';
import { emptyNotesRoutes } from './notes.ts';
import type { FakeHandler } from './fake-api.ts';

// Whole-page route sets: `baseRoutes` answers what every page reads and
// `emptyNotesRoutes` what every node page reads, and a page needs its own
// node on top of both. One set per node, so the page tests and the tests of
// the sections on those pages see the same site.

/** Everything the fixture room's page reads: its sub-room, rack, device, and run. */
export function roomRoutes(): Record<string, FakeHandler> {
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    [`GET /api/rooms/${IDS.room}`]: {
      status: HTTP_STATUS.OK,
      body: { room, rooms: [subRoom], racks: [rack], items: [ap], drops: [drop], path: roomPath },
    },
  };
}

/**
 * Everything a page of something that belongs to the fixture property reads:
 * the property itself, for the path line, as `session` sees it.
 */
export function underPropertyRoutes(
  session: Record<string, unknown> = signedInSession,
): Record<string, FakeHandler> {
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: session },
    [`GET /api/properties/${IDS.property}`]: {
      status: HTTP_STATUS.OK,
      body: { property, rooms: [], path: propertyPath },
    },
  };
}
