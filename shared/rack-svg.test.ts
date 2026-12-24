// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  computeDeviceFace,
  connectorShape,
  itemOnFace,
  itemsOnFace,
  portConnectors,
} from './rack-svg.ts';
import { itemFixture } from './test-fixtures.ts';

describe('connectorShape', () => {
  it('maps each connector to the outline the faceplate draws', () => {
    expect(connectorShape('RJ45')).toBe('rj45');
    expect(connectorShape('SFP+')).toBe('sfp');
    expect(connectorShape('LC')).toBe('fiber');
    expect(connectorShape('console')).toBe('small');
  });

  it('draws a port with no recorded connector as an RJ45 square', () => {
    expect(connectorShape(null)).toBe('rj45');
    expect(connectorShape()).toBe('rj45');
  });
});

describe('computeDeviceFace', () => {
  it('lays odd ports over even ones and sizes the viewBox to hold them', () => {
    const face = computeDeviceFace(8);
    expect(face.rows).toBe(2);
    expect(face.columns).toBe(4);
    expect(face.ports).toHaveLength(8);
    const top = face.ports.filter((port) => port.number % 2 === 1);
    const bottom = face.ports.filter((port) => port.number % 2 === 0);
    // Every odd port shares the top row's y, every even port the bottom row's.
    expect(new Set(top.map((port) => port.y)).size).toBe(1);
    expect(new Set(bottom.map((port) => port.y)).size).toBe(1);
    expect(top[0]?.y).toBeLessThan(bottom[0]?.y ?? 0);
    // Port 1 and port 3 sit side by side, port 3 to the right of port 1.
    expect(face.ports[2]?.x).toBeGreaterThan(face.ports[0]?.x ?? 0);
    // The last port fits inside the viewBox.
    const last = face.ports.at(-1);
    expect((last?.x ?? 0) + (last?.w ?? 0)).toBeLessThanOrEqual(face.width);
    expect((last?.y ?? 0) + (last?.h ?? 0)).toBeLessThanOrEqual(face.height);
  });

  it('keeps one or two ports on a single row', () => {
    expect(computeDeviceFace(2).rows).toBe(1);
    expect(computeDeviceFace(1).ports).toHaveLength(1);
  });

  it('shapes each port by the connector recorded on it', () => {
    const connectors = new Map([
      [1, 'SFP+' as const],
      [2, 'LC' as const],
    ]);
    const face = computeDeviceFace(4, connectors);
    expect(face.ports[0]?.shape).toBe('sfp');
    expect(face.ports[1]?.shape).toBe('fiber');
    // A port with nothing recorded falls back to the RJ45 square.
    expect(face.ports[2]?.shape).toBe('rj45');
  });
});

describe('portConnectors', () => {
  it('reads the connector recorded on each numbered port', () => {
    const item = itemFixture('s', 'switch', {
      details: {
        ports: [
          { number: 1, label: '', vlan: '', connectedTo: '', poe: false, connector: 'SFP' },
          { number: 2, label: '', vlan: '', connectedTo: '', poe: false },
        ],
      },
    });
    const map = portConnectors(item);
    expect(map.get(1)).toBe('SFP');
    expect(map.has(2)).toBe(false);
  });

  it('reads nothing from a device with no port rows', () => {
    expect(portConnectors(itemFixture('s', 'switch')).size).toBe(0);
  });
});

describe('rack faces', () => {
  it('shows a shallow device only on the face it sits on', () => {
    const front = itemFixture('a', 'switch', { face: 'front' });
    const back = itemFixture('b', 'switch', { face: 'back' });
    expect(itemOnFace(front, 'front')).toBe(true);
    expect(itemOnFace(front, 'back')).toBe(false);
    expect(itemOnFace(back, 'back')).toBe(true);
  });

  it('shows a full-depth device on both faces', () => {
    const full = itemFixture('c', 'switch', { face: 'front', fullDepth: true });
    expect(itemOnFace(full, 'front')).toBe(true);
    expect(itemOnFace(full, 'back')).toBe(true);
  });

  it('filters a mounted list to one face, keeping order', () => {
    const items = [
      itemFixture('a', 'switch', { face: 'front' }),
      itemFixture('b', 'patch_panel', { face: 'back' }),
      itemFixture('c', 'switch', { fullDepth: true }),
    ];
    expect(itemsOnFace(items, 'back').map((item) => item.id)).toEqual(['b', 'c']);
    expect(itemsOnFace(items, 'front').map((item) => item.id)).toEqual(['a', 'c']);
  });
});
