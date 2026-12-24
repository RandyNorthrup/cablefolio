// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { HTTP_STATUS } from '../../shared/constants.ts';
import { IDS } from './fixtures.ts';
import type { FakeReply } from './fake-api.ts';

// Every node page carries a Notes section that fetches the node's log, and
// a Files section that fetches its files, so a page test needs an answer
// for each the way it needs one for History.

const NO_NOTES: FakeReply = { status: HTTP_STATUS.OK, body: { notes: [] } };
const NO_FLAGS: FakeReply = { status: HTTP_STATUS.OK, body: { flags: [] } };
const NO_ATTACHMENTS: FakeReply = { status: HTTP_STATUS.OK, body: { attachments: [] } };
const NO_PHOTOS: FakeReply = { status: HTTP_STATUS.OK, body: { photos: [] } };

/** Every fixture node by the API segment its routes hang under. */
const NODES: Record<string, readonly string[]> = {
  clients: [IDS.client],
  properties: [IDS.property],
  rooms: [IDS.room, IDS.subRoom],
  racks: [IDS.rack],
  items: [IDS.switchItem, IDS.panel, IDS.ap],
  drops: [IDS.drop],
};

/** `GET /api/<segment>/<id>/<suffix>` → reply, for every fixture node. */
function perNode(suffix: string, reply: FakeReply): Record<string, FakeReply> {
  return Object.fromEntries(
    Object.entries(NODES).flatMap(([segment, ids]) =>
      ids.map((id) => [`GET /api/${segment}/${id}/${suffix}`, reply]),
    ),
  );
}

/** An empty notes log, and so no flags pinned above it, for every fixture node. */
export function emptyNotesRoutes(): Record<string, FakeReply> {
  return { ...perNode('notes', NO_NOTES), ...perNode('flags', NO_FLAGS) };
}

/** No files, current or archived, on any fixture node. */
export function emptyAttachmentRoutes(): Record<string, FakeReply> {
  return {
    ...perNode('attachments', NO_ATTACHMENTS),
    ...perNode('attachments?archived=1', NO_ATTACHMENTS),
  };
}

/** No photos, current or archived, on any fixture node. */
export function emptyPhotoRoutes(): Record<string, FakeReply> {
  return { ...perNode('photos', NO_PHOTOS), ...perNode('photos?archived=1', NO_PHOTOS) };
}
