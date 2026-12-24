// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { commonRecord } from '../i18n/index.ts';
import { identifierSchema } from '../naming.ts';
import { idSchema } from './common.ts';
import { propertySchema } from './property.ts';
import { roomSchema } from './room.ts';

// Moving a room to another property, or a property to another client. The move
// is previewed first: GET the same path with the destination in the query and
// read the summary — the links that would be cut, a short ID already used there
// with a free one suggested, cable IDs that would be renumbered, the VLANs the
// devices name that the destination lacks (with a choice per VLAN), and what
// else the move clears. POST the destination and the choices to make the move;
// the reply carries the moved node and the summary as it was applied.

export type MoveKind = 'room' | 'property';

/** The query parameter and body field that names the destination, per kind. */
export const MOVE_TARGET_PARAM: Readonly<Record<MoveKind, 'propertyId' | 'clientId'>> = {
  room: 'propertyId',
  property: 'clientId',
};

export const VLAN_MOVE_CHOICES = ['copy', 'keep', 'clear'] as const;
export type VlanMoveChoice = (typeof VLAN_MOVE_CHOICES)[number];
export const VLAN_MOVE_CHOICE_LABELS: Readonly<Record<VlanMoveChoice, string>> = commonRecord({
  copy: 'label.vlan_move_choice.copy',
  keep: 'label.vlan_move_choice.keep',
  clear: 'label.vlan_move_choice.clear',
});
/** What happens to a VLAN the destination lacks when the move names no choice for it. */
export const DEFAULT_VLAN_MOVE_CHOICE: VlanMoveChoice = 'copy';

/** A short ID to take at the destination; blank lets the naming scheme number it afresh there. */
const identifierChoice = z.optional(identifierSchema);

/** Per VLAN tag (as a string key) that the moved devices use and the destination lacks. */
const vlanChoices = z.optional(z.record(z.string(), z.enum(VLAN_MOVE_CHOICES)));

export const roomMoveInputSchema = z.strictObject({
  propertyId: idSchema,
  identifier: identifierChoice,
  vlans: vlanChoices,
});

export const propertyMoveInputSchema = z.strictObject({
  clientId: idSchema,
  identifier: identifierChoice,
  vlans: vlanChoices,
});

export const moveInputSchema = z.union([roomMoveInputSchema, propertyMoveInputSchema]);
export type MoveInput = z.infer<typeof moveInputSchema>;

export const moveCableIdSchema = z.object({
  dropId: idSchema,
  label: z.string(),
  from: z.string(),
  to: z.string(),
});

export const moveVlanSchema = z.object({ tag: z.int(), name: z.string() });

/** How many of each thing the move clears or removes because it cannot cross the boundary. */
export const moveClearedSchema = z.object({
  /** Runs whose far end (a room, rack, or device) stays on the other side; the end is forgotten, the run kept. */
  runEnds: z.int(),
  /** Devices hanging off a port of a device on the other side; they become free-standing. */
  portParents: z.int(),
  /** Markers for the moved devices, racks, and runs on the old property's plans; removed. */
  planMarkers: z.int(),
  /** Room outlines on the old property's plans; the drawing stays, the link to the room goes. */
  outlines: z.int(),
  /** Runs taken out of the old property's pathways. */
  pathwayRuns: z.int(),
  /** Power feeds between a moved device and one left behind (another client only). */
  feeds: z.int(),
  /** Relationships to records left behind (another client only). */
  relationships: z.int(),
  /** Responsible contacts that belong to the old client (another client only). */
  responsibilities: z.int(),
  /** Address reservations on the old property's own VLANs held by a moved device; the device link goes. */
  reservations: z.int(),
  /** Devices whose vendor contact is the old client's (another client only). */
  supplierContacts: z.int(),
});
export type MoveCleared = z.infer<typeof moveClearedSchema>;

export const moveSummarySchema = z.object({
  /** Where it goes, named for people: "Clinic (Brand Co)" or "Brand Co". */
  destination: z.string(),
  /** Whether the destination is under another client. */
  crossClient: z.boolean(),
  identifier: z.object({
    current: z.string(),
    /** Whether the current short ID is already used at the destination. */
    taken: z.boolean(),
    /** The current ID when free; otherwise the next one the scheme would give there. */
    suggested: z.string(),
  }),
  /** Runs whose cable ID is already used in the destination property, with the ID each will get. */
  cableIds: z.array(moveCableIdSchema),
  /** Links with one end left behind that the rules no longer allow; removed by the move. */
  cutLinks: z.array(z.object({ id: idSchema, description: z.string() })),
  /** VLANs the moved devices name that the destination lacks. */
  vlans: z.array(moveVlanSchema),
  /**
   * Wireless networks the moved devices broadcast or join, when the move
   * crosses clients: each is re-pointed at the new client's network of the
   * same SSID, copied there when it has none.
   */
  wlans: z.array(z.object({ ssid: z.string(), copied: z.boolean() })),
  /** Circuits the moved gateways' WAN links name, copied to the new client (another client only). */
  circuits: z.array(z.string()),
  cleared: moveClearedSchema,
});
export type MoveSummary = z.infer<typeof moveSummarySchema>;

export const movePreviewSchema = z.object({ summary: moveSummarySchema });

export const roomMoveResultSchema = z.object({ room: roomSchema, summary: moveSummarySchema });
export const propertyMoveResultSchema = z.object({
  property: propertySchema,
  summary: moveSummarySchema,
});
/** Either reply, for a caller that moves whichever kind it was given. */
export const moveResultSchema = z.union([roomMoveResultSchema, propertyMoveResultSchema]);
