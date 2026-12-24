// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { HTTP_STATUS } from '../../shared/constants.ts';
import { IDS } from './fixtures.ts';
import type { FakeReply } from './fake-api.ts';

// The client and property pages carry a Contacts section that fetches the
// node's contacts, so a page test needs an answer for it the way it needs
// one for Notes and History.

const NO_CONTACTS: FakeReply = { status: HTTP_STATUS.OK, body: { contacts: [] } };

/** An empty contact list for the fixture client and property. */
export function emptyContactsRoutes(): Record<string, FakeReply> {
  return {
    [`GET /api/clients/${IDS.client}/contacts`]: NO_CONTACTS,
    [`GET /api/properties/${IDS.property}/contacts`]: NO_CONTACTS,
  };
}
