// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { dropStatusSchema } from '../cable.ts';
import {
  TOPOLOGY_POSITION_MAX,
  TOPOLOGY_VIEW_MAX_POSITIONS,
  TOPOLOGY_VIEW_MAX_ROOMS,
} from '../constants.ts';
import { idSchema, nameSchema, timestampSchema } from './common.ts';
import { connectionMediumSchema } from './connection.ts';

// A saved way of looking at a client's topology map: its scope (the whole
// client or one property), the rooms to draw, the link media to draw, and
// where the map's nodes were dragged to. Empty lists mean "everything", so a
// view with no filters is just a bookmark of a scope; an empty `positions`
// is the automatic layout.

/** Where one node sits when a view carries a manual layout. */
export const topologyPositionSchema = z.object({
  x: z.number().check(z.nonnegative(), z.lte(TOPOLOGY_POSITION_MAX)),
  y: z.number().check(z.nonnegative(), z.lte(TOPOLOGY_POSITION_MAX)),
});
export type TopologyPosition = z.infer<typeof topologyPositionSchema>;

/**
 * The manual layout: node id to its place. The keys are the map's own node
 * ids, which are not all record ids — an ISP node is `isp:<item>`, a spare
 * run `run:<drop>` — so the key is a plain string rather than `idSchema`.
 */
export const topologyPositionsSchema = z
  .record(z.string(), topologyPositionSchema)
  .check(
    z.refine(
      (positions) => Object.keys(positions).length <= TOPOLOGY_VIEW_MAX_POSITIONS,
      `A view may place at most ${String(TOPOLOGY_VIEW_MAX_POSITIONS)} nodes by hand`,
    ),
  );
export type TopologyPositions = z.infer<typeof topologyPositionsSchema>;

export const topologyViewSchema = z.object({
  id: idSchema,
  clientId: idSchema,
  name: z.string(),
  /** One property, or null for the whole client. */
  propertyId: z.nullable(idSchema),
  /** Rooms to draw (with what nests in them); empty means every room. */
  roomIds: z.array(idSchema),
  /** Link media to draw; empty means every medium. */
  media: z.array(connectionMediumSchema),
  /** Hide patch panels and draw the runs behind them as single links. */
  passthrough: z.boolean(),
  /** Run states to show; empty means every run. */
  runStates: z.array(dropStatusSchema),
  /** Where nodes were dragged to; empty is the automatic layout. */
  positions: topologyPositionsSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type TopologyView = z.infer<typeof topologyViewSchema>;

// A patch is a partial of the plain fields: the input's defaults must not
// reset what an edit does not mention.
const topologyViewFields = {
  name: nameSchema,
  propertyId: z.nullable(idSchema),
  roomIds: z.array(idSchema).check(z.maxLength(TOPOLOGY_VIEW_MAX_ROOMS)),
  media: z.array(connectionMediumSchema),
  passthrough: z.boolean(),
  runStates: z.array(dropStatusSchema),
  positions: topologyPositionsSchema,
};

export const topologyViewInputSchema = z.object({
  ...topologyViewFields,
  passthrough: z._default(topologyViewFields.passthrough, false),
  runStates: z._default(topologyViewFields.runStates, []),
  // A client that predates H2 sends no positions; that view is the automatic layout.
  positions: z._default(topologyViewFields.positions, {}),
});
export type TopologyViewInput = z.infer<typeof topologyViewInputSchema>;

export const topologyViewPatchSchema = z.partial(z.object(topologyViewFields));
export type TopologyViewPatch = z.infer<typeof topologyViewPatchSchema>;

export const topologyViewListSchema = z.object({ views: z.array(topologyViewSchema) });
export const topologyViewEnvelopeSchema = z.object({ view: topologyViewSchema });

/**
 * The manual layout a report at this scope should draw with: the positions of
 * the saved view that covers exactly that scope — the property's own view when
 * the report is one property, the whole-client view otherwise — and, where
 * several such views carry a layout, the first by the order the list is read in
 * (name, without regard to case). A view that arranges nothing is passed over,
 * so a filter-only bookmark never decides the report's layout. `{}` when no
 * view arranges this scope, which is the automatic layout.
 */
export function positionsForScope(
  views: readonly TopologyView[],
  propertyId: string | null,
): TopologyPositions {
  const arranged = views.find(
    (view) => view.propertyId === propertyId && Object.keys(view.positions).length > 0,
  );
  return arranged?.positions ?? {};
}
