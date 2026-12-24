// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { groupRoomsByFloor, NO_FLOOR_LABEL, roomFloorLabel } from './floors.ts';
import type { Floor } from './schemas/plan-floor.ts';

const AT = '2026-09-15T00:00:00.000Z';

function floor(id: string, name: string, sortOrder: number): Floor {
  return {
    id,
    propertyId: 'p',
    name,
    kind: 'floor',
    level: sortOrder,
    sortOrder,
    underlayAttachmentId: null,
    width: 1600,
    height: 1200,
    scale: null,
    alignment: null,
    createdAt: AT,
    updatedAt: AT,
  };
}

const GROUND = floor('f-ground', 'Ground', 0);
const FIRST = floor('f-first', 'First', 1);

interface TestRoom {
  readonly id: string;
  readonly floorId: string | null;
  readonly floor: string;
}

const room = (id: string, floorId: string | null, label = ''): TestRoom => ({
  id,
  floorId,
  floor: label,
});

/** The grouping reads a room out of whatever the caller holds; here it is the room itself. */
const placement = (entry: TestRoom): TestRoom => entry;

describe('roomFloorLabel', () => {
  it('reads the floor a room sits on, so a renamed floor renames the room’s story', () => {
    expect(roomFloorLabel(room('a', 'f-ground', 'typed long ago'), [GROUND])).toBe('Ground');
  });

  it('falls back to the free-text label while a room sits on no floor', () => {
    expect(roomFloorLabel(room('a', null, 'Mezzanine'), [GROUND])).toBe('Mezzanine');
  });

  it('falls back to the label when the floor named is not one of these, never to blank', () => {
    expect(roomFloorLabel(room('a', 'f-gone', 'Mezzanine'), [GROUND])).toBe('Mezzanine');
  });

  it('reads nothing when a room has neither a floor nor a label', () => {
    expect(roomFloorLabel(room('a', null, ''), [GROUND, FIRST])).toBe('');
  });
});

describe('groupRoomsByFloor', () => {
  it('heads each floor in the floors’ own order, then everything left over', () => {
    const rooms = [
      room('lobby', 'f-ground'),
      room('office', 'f-first'),
      room('store', 'f-ground'),
      room('attic', null, 'Roof'),
      room('yard', null, ''),
    ];
    expect(
      groupRoomsByFloor(rooms, [GROUND, FIRST], placement).map((group) => ({
        label: group.label,
        floor: group.floor?.id ?? null,
        rooms: group.rooms.map((entry) => entry.id),
      })),
    ).toEqual([
      { label: 'Ground', floor: 'f-ground', rooms: ['lobby', 'store'] },
      { label: 'First', floor: 'f-first', rooms: ['office'] },
      { label: NO_FLOOR_LABEL, floor: null, rooms: ['yard'] },
      { label: 'Roof', floor: null, rooms: ['attic'] },
    ]);
  });

  it('leaves out a floor nothing sits on, so no empty heading is printed', () => {
    const groups = groupRoomsByFloor([room('lobby', 'f-ground')], [GROUND, FIRST], placement);
    expect(groups.map((group) => group.label)).toEqual(['Ground']);
  });

  it('groups a room whose floor is not listed with the unfiled, under its own label', () => {
    const groups = groupRoomsByFloor([room('ghost', 'f-gone', 'Basement')], [GROUND], placement);
    expect(groups).toEqual([
      { floor: null, label: 'Basement', rooms: [room('ghost', 'f-gone', 'Basement')] },
    ]);
  });

  it('reads as one plain list when the property has no floors drawn', () => {
    const rooms = [room('lobby', null, ''), room('store', null, '')];
    expect(groupRoomsByFloor(rooms, [], placement)).toEqual([
      { floor: null, label: NO_FLOOR_LABEL, rooms },
    ]);
  });
});
