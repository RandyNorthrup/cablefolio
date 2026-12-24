// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { attachmentSchema } from '../../shared/schemas/attachment.ts';
import { cableDropSchema } from '../../shared/schemas/cable-drop.ts';
import { cableReadingSchema } from '../../shared/schemas/cable-reading.ts';
import { checklistSchema } from '../../shared/schemas/checklist.ts';
import { clientSchema } from '../../shared/schemas/client.ts';
import { pathSchema } from '../../shared/schemas/common.ts';
import { connectionSchema } from '../../shared/schemas/connection.ts';
import { contactSchema } from '../../shared/schemas/contact.ts';
import { itemPresetSchema } from '../../shared/schemas/item-preset.ts';
import { itemSchema } from '../../shared/schemas/item.ts';
import { noteSchema } from '../../shared/schemas/note.ts';
import { jsonSchemaNodeSchema } from '../../shared/schemas/openapi.ts';
import { pathwaySchema } from '../../shared/schemas/pathway.ts';
import { photoSchema } from '../../shared/schemas/photo.ts';
import { floorSchema } from '../../shared/schemas/plan-floor.ts';
import { portGroupSchema } from '../../shared/schemas/port-group.ts';
import { propertySchema } from '../../shared/schemas/property.ts';
import { rackReservationSchema } from '../../shared/schemas/rack-reservation.ts';
import { rackSchema } from '../../shared/schemas/rack.ts';
import { roomTreeSchema } from '../../shared/schemas/responses.ts';
import { roomSchema } from '../../shared/schemas/room.ts';
import { switchStackSchema } from '../../shared/schemas/switch-stack.ts';
import { tagSchema } from '../../shared/schemas/tag.ts';
import { vlanSchema } from '../../shared/schemas/vlan.ts';
import { workOrderSchema } from '../../shared/schemas/work-order.ts';
import { accountDocs } from './routes/accounts.ts';
import { administrationDocs } from './routes/administration.ts';
import { aiClientDocs } from './routes/ai-clients.ts';
import { annotationDocs } from './routes/annotations.ts';
import { catalogueDocs } from './routes/catalogue.ts';
import { checklistDocs } from './routes/checklists.ts';
import { clientDocs } from './routes/clients.ts';
import { deviceDocs } from './routes/devices.ts';
import { dropDocs } from './routes/drops.ts';
import { knowledgeDocs } from './routes/knowledge.ts';
import { linkDocs } from './routes/links.ts';
import { networkDocs } from './routes/network.ts';
import { photoFileDocs } from './routes/photos-files.ts';
import { planDocs } from './routes/plans.ts';
import { propertyDocs } from './routes/properties.ts';
import { rackDocs } from './routes/racks.ts';
import { reportDocs } from './routes/reports.ts';
import { roomDocs } from './routes/rooms.ts';
import { searchViewDocs } from './routes/search-views.ts';
import { systemDocs } from './routes/system.ts';
import type { RouteDoc, RouteDocs } from './route-doc.ts';
import type * as z from 'zod/mini';

// The route registry: every method and path an API token may call, one
// entry each, split by area into worker/openapi/routes/*. The OpenAPI
// document is built from it (worker/openapi/document.ts), and
// test/openapi.test.ts holds it against the routes the Hono app actually
// registers, both ways: a token-reachable route with no entry fails, and so
// does an entry the app does not answer.

const PARTS: readonly RouteDocs[] = [
  systemDocs,
  accountDocs,
  clientDocs,
  propertyDocs,
  roomDocs,
  rackDocs,
  deviceDocs,
  dropDocs,
  linkDocs,
  photoFileDocs,
  planDocs,
  reportDocs,
  annotationDocs,
  networkDocs,
  knowledgeDocs,
  catalogueDocs,
  checklistDocs,
  searchViewDocs,
  administrationDocs,
  aiClientDocs,
];

/**
 * The parts as one map. A key written in two parts is a mistake (the later
 * entry would silently win), so it is refused.
 */
export function mergeRouteDocs(parts: readonly RouteDocs[]): ReadonlyMap<string, RouteDoc> {
  const merged = new Map<string, RouteDoc>();
  for (const part of parts) {
    for (const [key, doc] of Object.entries(part)) {
      if (merged.has(key)) {
        throw new Error(`The route registry documents ${key} twice`);
      }
      merged.set(key, doc);
    }
  }
  return merged;
}

export const ROUTE_DOCS = mergeRouteDocs(PARTS);

/**
 * The records many replies carry, named so each is written once in the
 * document and referred to by `$ref` wherever it is nested: a device inside
 * a room, a rack, a tree, a move result. A self-referring schema (the room
 * tree, a JSON Schema node) is named here too, so its `$ref` reads as what
 * it is.
 */
export const SHARED_SCHEMAS: Readonly<Record<string, z.ZodMiniType>> = {
  Attachment: attachmentSchema,
  CableDrop: cableDropSchema,
  CableReading: cableReadingSchema,
  Checklist: checklistSchema,
  Client: clientSchema,
  Connection: connectionSchema,
  Contact: contactSchema,
  Floor: floorSchema,
  Item: itemSchema,
  ItemPreset: itemPresetSchema,
  JsonSchemaNode: jsonSchemaNodeSchema,
  Note: noteSchema,
  Path: pathSchema,
  Pathway: pathwaySchema,
  Photo: photoSchema,
  PortGroup: portGroupSchema,
  Property: propertySchema,
  Rack: rackSchema,
  RackReservation: rackReservationSchema,
  Room: roomSchema,
  RoomTree: roomTreeSchema,
  SwitchStack: switchStackSchema,
  Tag: tagSchema,
  Vlan: vlanSchema,
  WorkOrder: workOrderSchema,
};
