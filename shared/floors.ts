// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { Floor } from './schemas/plan-floor.ts';

// What a floor means outside the drawing board (migration 0065).
//
// A floor used to be two things at once: a row under a property that carried a
// plan, and a free-text `rooms.floor` label that said which story a room was
// on. They are one thing now — a room points at a floor of its own property —
// and this module is the single place that says how the two read together
// while an estate is part-way through the move:
//
//   * a room on a floor reads that floor's name, which follows it when the
//     floor is renamed;
//   * a room on no floor reads its old label, so nothing a technician typed
//     disappears before someone chooses a floor for it;
//   * a room with neither reads nothing at all, rather than an invented "Floor
//     1" that no one wrote.
//
// The grouping below is what the property page, the tree, and the report all
// list rooms by, so one room never appears under two headings. It is pure: no
// DOM, no fetch, no query.

/** A room read only for where it sits: enough for the label and the grouping. */
export interface RoomPlacement {
  readonly floorId: string | null;
  readonly floor: string;
}

/**
 * What a room says about its story: the name of the floor it sits on, else
 * the free-text label it still carries, else ''. A room whose `floorId` names
 * a floor that is not in `floors` — one of another property, or one deleted
 * between two reads — falls back to its label rather than reading blank.
 */
export function roomFloorLabel(room: RoomPlacement, floors: readonly Floor[]): string {
  if (room.floorId !== null) {
    const floor = floors.find((entry) => entry.id === room.floorId);
    if (floor !== undefined) {
      return floor.name;
    }
  }
  return room.floor;
}

/** One heading of the rooms list: a floor (or the un-filed group) and what sits on it. */
export interface FloorGroup<T> {
  /** The floor these rooms sit on, or null for the rooms that sit on none. */
  readonly floor: Floor | null;
  /** What to call the group: the floor's name, the shared label, or 'No floor'. */
  readonly label: string;
  readonly rooms: readonly T[];
}

/** What the un-filed group is called when its rooms carry no label of their own. */
export const NO_FLOOR_LABEL = 'No floor';

/**
 * A property's rooms under one heading per floor, floors in their own order
 * (ground-up, as the floor list answers), then everything not on a floor.
 * `placement` reads the room out of whatever the caller holds — a room, or a
 * room tree — so the page, the tree, and the report group identically.
 *
 * Rooms left on no floor are grouped by the free-text label they still carry,
 * so a half-migrated property still reads "Ground / First / No floor" instead
 * of one heap; groups with no rooms are left out entirely, so a property with
 * no floors drawn reads exactly as it did before floors existed.
 */
export function groupRoomsByFloor<T>(
  rooms: readonly T[],
  floors: readonly Floor[],
  placement: (room: T) => RoomPlacement,
): FloorGroup<T>[] {
  const groups: FloorGroup<T>[] = [];
  for (const floor of floors) {
    const on = rooms.filter((room) => placement(room).floorId === floor.id);
    if (on.length > 0) {
      groups.push({ floor, label: floor.name, rooms: on });
    }
  }
  const unfiled = rooms.filter((room) => {
    const { floorId } = placement(room);
    return floorId === null || !floors.some((floor) => floor.id === floorId);
  });
  const labels = [...new Set(unfiled.map((room) => placement(room).floor))].toSorted();
  for (const label of labels) {
    const under = unfiled.filter((room) => placement(room).floor === label);
    groups.push({ floor: null, label: label === '' ? NO_FLOOR_LABEL : label, rooms: under });
  }
  return groups;
}
