// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  defaultShapePoints,
  linkTypesFor,
  MIN_POINTS,
  nudgePlanPoints,
  PLAN_TOOLS,
  placeableDeviceOptions,
  toolById,
} from './plan-tools.ts';

// The palette's vocabulary: each tool is found by its id, a room and a wall
// know how many points they need, and a marker knows which nodes it may link
// to.

describe('plan tools', () => {
  it('finds a tool by its id', () => {
    expect(toolById('outlet').marker).toBe('outlet');
    expect(toolById('room').kind).toBe('room');
    expect(toolById('select').kind).toBeNull();
    // Select, the shapes, the markers (with the punch pin), the note, the
    // markups, and the two floor actions (scale, D10's map placement).
    expect(PLAN_TOOLS.map((tool) => tool.id)).toEqual([
      'select',
      'room',
      'wall',
      'outlet',
      'camera',
      'ap',
      'device',
      'punch',
      'note',
      'line',
      'arrow',
      'cloud',
      'scale',
      'align',
    ]);
  });

  it('needs three points for a room and two for a wall', () => {
    expect(MIN_POINTS.room).toBe(3);
    expect(MIN_POINTS.wall).toBe(2);
    expect(MIN_POINTS.marker).toBe(1);
    expect(MIN_POINTS.note).toBe(1);
  });

  it('offers every placeable device type to create on drop, and no rack-only fitting', () => {
    const options = placeableDeviceOptions();
    const types = options.map((option) => option.value);
    expect(types).toContain('switch');
    expect(types).toContain('camera');
    expect(options.find((option) => option.value === 'switch')?.label).toBe('Switch');
    // Rack-only fittings only make sense mounted in a rack, so the plan never offers them.
    for (const rackOnly of [
      'patch_panel',
      'blank_panel',
      'shelf',
      'drawer',
      'cable_manager',
      'power_strip',
    ]) {
      expect(types).not.toContain(rackOnly);
    }
  });

  it('names the node types each marker may link to', () => {
    expect(linkTypesFor('device')).toEqual(['item', 'rack']);
    expect(linkTypesFor('drop')).toEqual(['drop', 'item']);
    expect(linkTypesFor('outlet')).toEqual(['drop', 'item']);
    expect(linkTypesFor('camera')).toEqual(['item']);
    expect(linkTypesFor('ap')).toEqual(['item']);
    expect(linkTypesFor(null)).toEqual(['item']);
  });

  it('builds centered default geometry for every floor-plan shape kind (WCAG 2.5.7)', () => {
    expect(defaultShapePoints('marker', 1600, 1200)).toEqual([{ x: 800, y: 600 }]);
    expect(defaultShapePoints('note', 1600, 1200)).toEqual([{ x: 800, y: 600 }]);
    for (const linear of ['wall', 'line', 'arrow'] as const) {
      const points = defaultShapePoints(linear, 1600, 1200);
      expect(points).toHaveLength(2);
      expect(points[0]?.y).toBe(600);
      expect(points[1]?.y).toBe(600);
      expect((points[1]?.x ?? 0) - (points[0]?.x ?? 0)).toBeGreaterThan(0);
    }
    for (const area of ['room', 'cloud'] as const) {
      const points = defaultShapePoints(area, 1600, 1200);
      expect(points).toHaveLength(4);
      expect(points.length).toBeGreaterThanOrEqual(MIN_POINTS[area]);
    }
  });

  it('nudges floor-plan points while preserving shape size at the floor edge', () => {
    expect(nudgePlanPoints([], 10, 10, 1600, 1200)).toEqual([]);
    const room = [
      { x: 100, y: 100 },
      { x: 300, y: 100 },
      { x: 300, y: 250 },
      { x: 100, y: 250 },
    ];
    const shifted = nudgePlanPoints(room, -200, 2000, 1600, 1200);
    expect(shifted).toEqual([
      { x: 0, y: 1050 },
      { x: 200, y: 1050 },
      { x: 200, y: 1200 },
      { x: 0, y: 1200 },
    ]);
  });
});
