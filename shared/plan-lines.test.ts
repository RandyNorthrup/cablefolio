// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { DROP_COLOR_HEX } from './cable.ts';
import { chainFrom, planConnectionLines, planRunLengths } from './plan-lines.ts';
import { CABLE_TYPE_HEX } from './wiring-colors.ts';
import type { CableDrop, DropOrigin } from './schemas/cable-drop.ts';
import type { Connection } from './schemas/connection.ts';
import type { PlanShape } from './schemas/plan-floor.ts';

// The lines a floor plan derives: a dashed run for each cable run and a solid
// link for each direct patch cord, but only between the devices that carry a
// marker on the floor, colored by cable type from the one wiring key.

const AT = '2026-09-07T00:00:00.000Z';

/** A marker for one item at a point, so a device can be "pinned" on the floor. */
function marker(nodeId: string, x: number, y: number): PlanShape {
  return {
    id: `marker-${nodeId}`,
    floorId: 'floor-1',
    kind: 'marker',
    points: [{ x, y }],
    nodeType: 'item',
    nodeId,
    markerKind: 'device',
    checklistItemId: null,
    checklistItemText: '',
    fov: null,
    label: '',
    z: 0,
    nodeName: nodeId,
    createdAt: AT,
    updatedAt: AT,
  };
}

function itemEnd(id: string): DropOrigin {
  return { type: 'item', id, port: null };
}

/** A cable run between two nodes, in a chosen cable type. */
function run(id: string, from: DropOrigin | null, to: DropOrigin | null): CableDrop {
  return {
    identifier: '',
    id,
    roomId: 'room-1',
    cableId: id,
    label: `Run ${id}`,
    lengthValue: null,
    lengthUnit: 'ft',
    cableType: 'cat6',
    terminationType: 'rj45_keystone',
    fromLocationText: '',
    fromNode: from,
    toNode: to,
    color: null,
    status: 'active',
    testedOn: null,
    testResult: '',
    measuredLength: null,
    sortOrder: 0,
    createdAt: AT,
    updatedAt: AT,
  };
}

/** A direct link between two items; a run-carried one names its drop. */
function link(id: string, a: string, b: string, over: Partial<Connection> = {}): Connection {
  return {
    id,
    clientId: 'client-1',
    a: { itemId: a, port: null },
    b: { itemId: b, port: null },
    medium: 'cable',
    fiberMode: null,
    termination: 'rj45',
    dropId: null,
    label: `Link ${id}`,
    cableType: 'cat6a',
    color: null,
    lengthValue: null,
    lengthUnit: 'ft',
    linkStatus: 'connected',
    testedOn: null,
    testResult: '',
    notes: '',
    createdAt: AT,
    updatedAt: AT,
    ...over,
  };
}

describe('planConnectionLines', () => {
  it('draws a dashed run between two pinned devices, colored by cable type', () => {
    const shapes = [marker('panel', 100, 100), marker('outlet', 300, 100)];
    const { lines } = planConnectionLines(
      shapes,
      [],
      [run('r1', itemEnd('panel'), itemEnd('outlet'))],
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      id: 'run:r1',
      kind: 'run',
      from: { x: 100, y: 100 },
      to: { x: 300, y: 100 },
      cableType: 'cat6',
      color: CABLE_TYPE_HEX.cat6,
    });
  });

  it('draws a solid link between two pinned devices', () => {
    const shapes = [marker('sw', 0, 0), marker('ap', 400, 0)];
    const { lines } = planConnectionLines(shapes, [link('l1', 'sw', 'ap')], []);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ id: 'link:l1', kind: 'link', color: CABLE_TYPE_HEX.cat6a });
  });

  it('draws a link in its own chosen color, overriding the cable-type color', () => {
    const shapes = [marker('sw', 0, 0), marker('ap', 400, 0)];
    const { lines } = planConnectionLines(shapes, [link('l1', 'sw', 'ap', { color: 'red' })], []);
    expect(lines[0]?.color).toBe(DROP_COLOR_HEX.red);
    // The cable type is still recorded; only the stroke changed.
    expect(lines[0]?.cableType).toBe('cat6a');
  });

  it('draws nothing when one end is not pinned on the floor', () => {
    const shapes = [marker('panel', 100, 100)];
    const runs = planConnectionLines(shapes, [], [run('r1', itemEnd('panel'), itemEnd('outlet'))]);
    expect(runs.lines).toEqual([]);
    const links = planConnectionLines(shapes, [link('l1', 'panel', 'ap')], []);
    expect(links.lines).toEqual([]);
  });

  it('does not draw a run-carried link a second time, nor a wireless link', () => {
    const shapes = [marker('sw', 0, 0), marker('ap', 400, 0)];
    const overRun = link('l1', 'sw', 'ap', { dropId: 'r1' });
    const mesh = link('l2', 'sw', 'ap', { medium: 'mesh', cableType: null });
    const { lines } = planConnectionLines(shapes, [overRun, mesh], []);
    expect(lines).toEqual([]);
  });

  it('leaves a link with no cable of its own to the plan default color', () => {
    const shapes = [marker('sw', 0, 0), marker('ap', 400, 0)];
    const { lines, legend } = planConnectionLines(
      shapes,
      [link('l1', 'sw', 'ap', { cableType: null })],
      [],
    );
    expect(lines[0]?.color).toBeNull();
    // A link with no cable type adds nothing to the key.
    expect(legend).toEqual([]);
  });

  it('keys the legend to the cable types drawn, in the fixed order', () => {
    const shapes = [marker('a', 0, 0), marker('b', 100, 0), marker('c', 200, 0)];
    const { legend } = planConnectionLines(
      shapes,
      [link('l1', 'a', 'b', { cableType: 'cat6a' })],
      [run('r1', itemEnd('b'), itemEnd('c'))],
    );
    // cat6 (the run) sorts before cat6a (the link) in the wiring order.
    expect(legend.map((row) => row.type)).toEqual(['cat6', 'cat6a']);
    expect(legend[0]?.color).toBe(CABLE_TYPE_HEX.cat6);
  });

  it('ignores a self-loop and a zero-length line between markers at one spot', () => {
    const stacked = [marker('a', 50, 50), marker('b', 50, 50)];
    const selfLoop = planConnectionLines([marker('a', 0, 0)], [link('l', 'a', 'a')], []);
    expect(selfLoop.lines).toEqual([]);
    const zero = planConnectionLines(stacked, [link('l', 'a', 'b')], []);
    expect(zero.lines).toEqual([]);
  });
});

describe('chainFrom', () => {
  it('collects every line reachable from a device, across panels and runs', () => {
    const shapes = [
      marker('a', 0, 0),
      marker('b', 100, 0),
      marker('c', 200, 0),
      marker('d', 300, 0),
    ];
    const { lines } = planConnectionLines(
      shapes,
      [link('l1', 'a', 'b'), link('l2', 'b', 'c')],
      [run('r1', itemEnd('c'), itemEnd('d'))],
    );
    // a — b — c — d is one chain; from a it reaches all three lines.
    expect(chainFrom(lines, 'a')).toEqual(new Set(['link:l1', 'link:l2', 'run:r1']));
  });

  it('returns nothing for a device that is on no line', () => {
    const shapes = [marker('a', 0, 0), marker('b', 100, 0)];
    const { lines } = planConnectionLines(shapes, [link('l1', 'a', 'b')], []);
    expect(chainFrom(lines, 'lonely')).toEqual(new Set());
  });
});

// A run whose two ends are pinned on a scaled floor can be offered the
// straight-line length between them.
describe('planRunLengths', () => {
  /** 0.025 ft per plan unit: a wall drawn 400 units long is 10 ft. */
  const scale = { unit: 'ft' as const, factor: 0.025 };

  it('measures the straight line between two pinned ends, through the scale', () => {
    const shapes = [marker('a', 0, 0), marker('b', 300, 400)];
    const estimates = planRunLengths(shapes, scale, [run('r1', itemEnd('a'), itemEnd('b'))]);
    // 3-4-5: 500 plan units at 0.025 ft each is 12.5 ft.
    expect(estimates.get('r1')).toEqual({ dropId: 'r1', units: 500, length: 12.5, unit: 'ft' });
  });

  it('says nothing at all until the floor has a scale', () => {
    const shapes = [marker('a', 0, 0), marker('b', 300, 400)];
    expect(planRunLengths(shapes, null, [run('r1', itemEnd('a'), itemEnd('b'))]).size).toBe(0);
  });

  it('says nothing for a run with an end that is not pinned on this floor', () => {
    const shapes = [marker('a', 0, 0)];
    expect(planRunLengths(shapes, scale, [run('r1', itemEnd('a'), itemEnd('b'))]).size).toBe(0);
  });

  it('says nothing for a run that lands on a room rather than a device', () => {
    const shapes = [marker('a', 0, 0), marker('b', 300, 400)];
    const toRoom = run('r1', itemEnd('a'), { type: 'room', id: 'room-1', port: null });
    expect(planRunLengths(shapes, scale, [toRoom]).size).toBe(0);
  });

  it('says nothing when both ends are the same device, or sit on the same spot', () => {
    const together = [marker('a', 10, 10), marker('b', 10, 10)];
    expect(planRunLengths(together, scale, [run('r1', itemEnd('a'), itemEnd('b'))]).size).toBe(0);
    const shapes = [marker('a', 0, 0), marker('b', 300, 400)];
    expect(planRunLengths(shapes, scale, [run('r2', itemEnd('a'), itemEnd('a'))]).size).toBe(0);
  });

  it('rounds to one decimal, the way a length field is typed', () => {
    const shapes = [marker('a', 0, 0), marker('b', 7, 0)];
    expect(
      planRunLengths(shapes, { unit: 'm', factor: 0.3333 }, [
        run('r1', itemEnd('a'), itemEnd('b')),
      ]).get('r1')?.length,
    ).toBe(2.3);
  });
});
