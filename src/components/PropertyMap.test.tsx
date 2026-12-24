// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PropertyMap } from './PropertyMap.tsx';
import type { Floor } from '../../shared/schemas/plan-floor.ts';
import type { PropertyTree, RoomTree } from '../../shared/schemas/responses.ts';

const AT = '2026-09-02T00:00:00.000Z';

function room(id: string, parts: Partial<RoomTree> = {}): RoomTree {
  return {
    room: {
      identifier: '',
      id,
      propertyId: 'p',
      parentRoomId: null,
      name: id,
      spaceType: 'interior',
      floorId: null,
      floor: '',
      sortOrder: 0,
      createdAt: AT,
      updatedAt: AT,
    },
    rooms: [],
    racks: [],
    items: [],
    drops: [],
    ...parts,
  };
}

/** A floor of the property, for the grouping the rooms list heads. */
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

/** The same room, sat on a floor. */
function onFloor(tree: RoomTree, floorId: string): RoomTree {
  return { ...tree, room: { ...tree.room, floorId } };
}

function property(rooms: RoomTree[], floors: Floor[] = []): PropertyTree {
  return {
    property: {
      identifier: '',
      id: 'p',
      clientId: 'c',
      kind: 'business',
      latitude: null,
      longitude: null,
      placedAt: null,
      name: 'Clinic',
      addressLine1: '',
      addressLine2: '',
      city: '',
      region: '',
      postalCode: '',
      parking: '',
      entry: '',
      hours: '',
      sortOrder: 0,
      createdAt: AT,
      updatedAt: AT,
    },
    rooms,
    floors,
  };
}

describe('PropertyMap', () => {
  it('explains an empty property, an empty room, and an empty rack', () => {
    const { rerender } = render(<PropertyMap property={property([])} />);
    expect(screen.getByText(/No rooms yet/u)).toBeInTheDocument();
    rerender(
      <PropertyMap
        property={property([
          room('Closet', {
            room: {
              identifier: '',
              id: 'Closet',
              propertyId: 'p',
              parentRoomId: null,
              name: 'Closet',
              spaceType: 'interior',
              floorId: null,
              floor: '2',
              sortOrder: 0,
              createdAt: AT,
              updatedAt: AT,
            },
            racks: [
              {
                rack: {
                  identifier: '',
                  id: 'r',
                  roomId: 'Closet',
                  name: 'Rack 1',
                  depth: '',
                  mountType: '',
                  kind: '',
                  role: '',
                  units: null,
                  numbering: 'bottom' as const,
                  sortOrder: 0,
                  createdAt: AT,
                  updatedAt: AT,
                },
                items: [],
              },
            ],
            drops: [
              {
                identifier: '',
                id: 'd',
                roomId: 'Closet',
                cableId: 'CBL-0001',
                label: 'D-1',
                lengthValue: null,
                lengthUnit: 'ft',
                cableType: 'cat6',
                terminationType: 'rj45_keystone',
                fromLocationText: '',
                fromNode: null,
                toNode: null,
                color: null,
                status: 'active',
                testedOn: null,
                testResult: '',
                measuredLength: null,
                sortOrder: 0,
                createdAt: AT,
                updatedAt: AT,
              },
            ],
          }),
          room('Hall'),
        ])}
      />,
    );
    expect(screen.getByRole('link', { name: 'Closet' })).toHaveAttribute('href', '/rooms/Closet');
    expect(screen.getByText('Floor 2')).toBeInTheDocument();
    expect(screen.getByText('Nothing mounted.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Run D-1' })).toBeInTheDocument();
    expect(screen.getByText('Cat6')).toBeInTheDocument();
    expect(screen.getByText('Nothing recorded in this room yet.')).toBeInTheDocument();
  });

  // Rooms read under one heading per floor, ground-up.
  it('heads one group per floor and reads the floor’s own name on each room', () => {
    const ground = onFloor(room('Lobby'), 'f-ground');
    const upstairs = onFloor(room('Office'), 'f-first');
    render(<PropertyMap property={property([upstairs, ground])} floors={[GROUND, FIRST]} />);
    const headings = screen.getAllByRole('heading', { level: 3 });
    expect(headings.map((heading) => heading.textContent)).toEqual(['Ground', 'First']);
    // The room reads the floor it sits on, not the free-text label it carried.
    expect(screen.getByText('Ground floor')).toBeInTheDocument();
    expect(screen.getByText('First floor')).toBeInTheDocument();
  });

  it('names a story once: a floor named for itself is not called a floor again', () => {
    const named = floor('f-one', 'Floor 1', 0);
    const level = floor('f-level', 'Level 2', 1);
    render(
      <PropertyMap
        property={property([onFloor(room('Lobby'), 'f-one'), onFloor(room('Office'), 'f-level')])}
        floors={[named, level]}
      />,
    );
    expect(screen.getByText('Level 2', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText('Floor 1', { selector: 'span' })).toBeInTheDocument();
    expect(screen.queryByText(/floor Floor/iu)).not.toBeInTheDocument();
    expect(screen.queryByText(/Floor 1 floor/u)).not.toBeInTheDocument();
  });

  it('keeps rooms on no floor under their own heading, with their old label', () => {
    const ground = onFloor(room('Lobby'), 'f-ground');
    const stray = room('Attic');
    render(
      <PropertyMap
        property={property([ground, { ...stray, room: { ...stray.room, floor: 'Roof' } }])}
        floors={[GROUND]}
      />,
    );
    expect(
      screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent),
    ).toEqual(['Ground', 'Roof']);
  });

  it('reads as one unheaded list when the property has no floors drawn', () => {
    render(<PropertyMap property={property([room('Lobby'), room('Hall')])} floors={[]} />);
    // The room names are the only level-3 headings: no floor heading was added.
    expect(
      screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent),
    ).toEqual(['Lobby', 'Hall']);
  });
});
