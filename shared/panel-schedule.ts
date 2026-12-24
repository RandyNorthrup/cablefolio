// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { CABLE_TYPE_LABELS, describeCableTest } from './cable.ts';
import {
  type ClientIndex,
  indexClient,
  linkCable,
  linkDrop,
  placeLabel,
  portCapacity,
  positionsOfPort,
  portTerminationState,
  sideOf,
  viewConnection,
} from './connections.ts';
import { cassetteOfPort, isPanel, panelCassettes, portLabel } from './item-types.ts';
import { inTopologyOrder } from './topology.ts';
import type { CableDrop } from './schemas/cable-drop.ts';
import type { Connection } from './schemas/connection.ts';
import type { Item } from './schemas/item.ts';
import type { ClientTree } from './schemas/responses.ts';
import type { PortStateName } from './wiring-colors.ts';

// The patch-panel schedule: for every panel, a row per numbered position — what
// run lands at its rear (the B side), what the front (A side) is patched to,
// the cable type, the tester's verdict, and the state the port is in (free,
// landed, patched one side, or patched through). This is the data the report
// table, the CSV, and the on-screen schedule all read; the same resolution the
// port faceplate and the trace use, so nothing drifts.

/** One end of a patch: a device and its port, or the run leading away. */
export interface PanelEnd {
  readonly name: string;
  readonly port: number | null;
  /** The run this end travels over, if any. */
  readonly dropLabel: string | null;
}

/** "Core port 1 (D-01)", or '' for nothing: one end of a patch as a line. */
export function describePanelEnd(end: PanelEnd | null): string {
  if (end === null) {
    return '';
  }
  const port = end.port === null ? '' : ` port ${String(end.port)}`;
  const via = end.dropLabel === null ? '' : ` (${end.dropLabel})`;
  return `${end.name}${port}${via}`;
}

/** One numbered position of a panel and everything on it. */
export interface PanelRow {
  readonly position: number;
  /** The number shown for the port, following the panel's numbering. */
  readonly label: string;
  /** The breakout leg this row is, or null for a whole single-jack port. */
  readonly leg: number | null;
  /** The cassette this port belongs to, or '' on a flat panel. */
  readonly cassette: string;
  readonly state: PortStateName;
  /** The run landed at the rear (B side), or null when the position has none. */
  readonly rear: PanelEnd | null;
  /** The patch on the front (A side), or null when nothing is patched through. */
  readonly front: PanelEnd | null;
  /** "Cat6", from the rear run or the front patch; '' when unrecorded. */
  readonly cableTypeLabel: string;
  /** "Tested 2026-09-01 · Pass", from the rear run; '' when untested. */
  readonly test: string;
  /** Whether a tester's verdict has been recorded for the run behind this position. */
  readonly tested: boolean;
}

/** One panel's whole schedule. */
export interface PanelScheduleEntry {
  readonly panel: Item;
  readonly place: string;
  readonly capacity: number;
  readonly rows: readonly PanelRow[];
  /** Positions whose run has been tested, and those that have not. */
  readonly testedCount: number;
  readonly untestedCount: number;
}

/** The end of `drop` that is not `panelId`: a far device, or where the run leads. */
function landingFarEnd(index: ClientIndex, drop: CableDrop, panelId: string): PanelEnd {
  const far = [drop.fromNode, drop.toNode].find(
    (node) => !(node?.type === 'item' && node.id === panelId),
  );
  if (far?.type === 'item') {
    return {
      name: index.items.get(far.id)?.name ?? 'Removed device',
      port: far.port,
      dropLabel: drop.label,
    };
  }
  // The run leads to a room rather than a device: name where it goes (the far
  // room, the free-text origin, or the room it is filed in) — never the run's
  // own label, which the dropLabel already carries.
  const room = far?.type === 'room' ? index.roomNames.get(far.id) : undefined;
  const where =
    drop.fromLocationText === ''
      ? (room ?? index.roomNames.get(drop.roomId) ?? '')
      : drop.fromLocationText;
  return { name: where, port: null, dropLabel: drop.label };
}

/** The end of a link seen from the panel, as a schedule end. */
function linkEnd(index: ClientIndex, connection: Connection, panelId: string): PanelEnd {
  const view = viewConnection(index, connection, panelId);
  return { name: view.otherName, port: view.otherPort, dropLabel: view.dropLabel };
}

function panelRow(
  index: ClientIndex,
  connections: readonly Connection[],
  panel: Item,
  position: number,
  leg: number | null,
): PanelRow | null {
  // A breakout leg matches links on its own position; a bare drop landing has
  // no position, so it sits on the whole port or the first leg.
  const onPort = (end: Connection['a']): boolean =>
    end.itemId === panel.id &&
    end.port === position &&
    (leg === null || (end.position ?? null) === leg);
  const linksHere = connections.filter((connection) =>
    [connection.a, connection.b].some((end) => onPort(end)),
  );
  const frontLink = linksHere.find((connection) => sideOf(connection) === 'front');
  const rearLink = linksHere.find((connection) => sideOf(connection) === 'rear');
  const landing =
    leg === null || leg === 1
      ? index.drops.find((drop) =>
          [drop.fromNode, drop.toNode].some(
            (node) => node?.type === 'item' && node.id === panel.id && node.port === position,
          ),
        )
      : undefined;
  if (frontLink === undefined && rearLink === undefined && landing === undefined) {
    return null;
  }
  const cassette = cassetteOfPort(panelCassettes(panel.details), position);
  const cassetteName =
    cassette === null
      ? ''
      : cassette.cassette.name === ''
        ? `Cassette ${String(cassette.ordinal)}`
        : cassette.cassette.name;
  const legLabel = leg === null ? '' : ` leg ${String(leg)}`;
  const front = frontLink === undefined ? null : linkEnd(index, frontLink, panel.id);
  const rear =
    rearLink === undefined
      ? landing === undefined
        ? null
        : landingFarEnd(index, landing, panel.id)
      : linkEnd(index, rearLink, panel.id);
  // The cable and its verdict come from the run behind the position: the rear
  // link's run, or the bare landing when nothing is patched over it yet.
  const rearDrop = rearLink === undefined ? landing : linkDrop(index, rearLink);
  const cable = rearLink === undefined ? null : linkCable(index, rearLink);
  const cableType =
    rearDrop?.cableType ??
    cable?.cableType ??
    (frontLink === undefined ? null : linkCable(index, frontLink).cableType);
  const test =
    rearDrop === undefined
      ? ''
      : describeCableTest({
          testedOn: rearDrop.testedOn,
          testResult: rearDrop.testResult,
          measuredLength: rearDrop.measuredLength,
          lengthUnit: rearDrop.lengthUnit,
        });
  return {
    position,
    label: `${portLabel(panel.details, position)}${legLabel}`,
    leg,
    cassette: cassetteName,
    state: portTerminationState(index, connections, panel.id, position, leg),
    rear,
    front,
    cableTypeLabel: cableType === null ? '' : CABLE_TYPE_LABELS[cableType],
    test,
    tested: rearDrop !== undefined && (rearDrop.testedOn !== null || rearDrop.testResult !== ''),
  };
}

function scheduleFor(
  index: ClientIndex,
  connections: readonly Connection[],
  panel: Item,
): PanelScheduleEntry {
  const capacity = portCapacity(panel) ?? 0;
  const rows: PanelRow[] = [];
  for (let position = 1; position <= capacity; position += 1) {
    // A breakout port lists a row per leg; a plain port one row.
    const positions = positionsOfPort(index, panel.id, position);
    const legs = positions > 1 ? Array.from({ length: positions }, (_, at) => at + 1) : [null];
    for (const leg of legs) {
      const row = panelRow(index, connections, panel, position, leg);
      if (row !== null) {
        rows.push(row);
      }
    }
  }
  return {
    panel,
    place: placeLabel(index, panel.id, ''),
    capacity,
    rows,
    testedCount: rows.filter((row) => row.tested).length,
    untestedCount: rows.filter((row) => row.rear !== null && !row.tested).length,
  };
}

/**
 * Every patch panel of the tree (or of one property when `propertyId` is
 * given), in the map's device order, each with the schedule of its numbered
 * positions. Panels with no capacity or nothing landed are left out.
 */
export function buildPanelSchedule(
  tree: ClientTree,
  connections: readonly Connection[],
  propertyId: string | null = null,
): PanelScheduleEntry[] {
  const index = indexClient(tree);
  const panels = [...index.items.values()].filter((item) => {
    if (!isPanel(item.type) || (portCapacity(item) ?? 0) === 0) {
      return false;
    }
    return propertyId === null || index.placements.get(item.id)?.propertyId === propertyId;
  });
  return inTopologyOrder(panels)
    .toSorted((a, b) => placeLabel(index, a.id, '').localeCompare(placeLabel(index, b.id, '')))
    .map((panel) => scheduleFor(index, connections, panel))
    .filter((entry) => entry.rows.length > 0);
}
