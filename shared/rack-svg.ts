// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { isPortList, type PortConnector } from './item-types.ts';
import { templateLayoutSchema } from './schemas/template-layout.ts';
import { computePortNumbers } from './template.ts';
import type { ItemFace, Item } from './schemas/item.ts';

// The geometry of a device's drawn faceplate in the rack elevation. Pure and
// deterministic: given a port count and the connector on each port, it returns
// where every port sits in a viewBox, so the React renderer and the tests share
// one layout. Ports are laid out the way a switch face is — odd numbers on the
// top row, even beneath — and each carries the shape of its connector (an RJ45
// square, an SFP cage, a round fiber ferrule, or a small console/USB/power
// jack), which the renderer draws.

/** The drawn outline of a connector: the four families the faceplate distinguishes. */
export type ConnectorShape = 'rj45' | 'sfp' | 'fiber' | 'small';

const SHAPE_BY_CONNECTOR: Readonly<Record<PortConnector, ConnectorShape>> = {
  RJ45: 'rj45',
  SFP: 'sfp',
  'SFP+': 'sfp',
  SFP28: 'sfp',
  QSFP: 'sfp',
  LC: 'fiber',
  SC: 'fiber',
  E2000: 'fiber',
  ST: 'fiber',
  MPO: 'fiber',
  console: 'small',
  USB: 'small',
  power: 'small',
};

/** The shape drawn for a connector; a port with none recorded is drawn as an RJ45 square. */
export function connectorShape(connector?: PortConnector | null): ConnectorShape {
  return connector === null || connector === undefined ? 'rj45' : SHAPE_BY_CONNECTOR[connector];
}

/** One port placed in the face's viewBox. */
export interface FacePort {
  readonly number: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly shape: ConnectorShape;
  readonly name?: string;
}

/** A device face ready to draw: its viewBox and the ports within it. */
export interface DeviceFace {
  readonly width: number;
  readonly height: number;
  readonly ports: readonly FacePort[];
  readonly columns: number;
  readonly rows: number;
  readonly texts?: readonly { text: string; x: number; y: number }[];
  readonly icons?: readonly { icon: string; x: number; y: number }[];
}

// Drawing units (viewBox space, scaled to the block by the renderer), the way
// shared/topology.ts keeps its own layout constants.
const TEXT_CHARACTER_WIDTH = 7;
const ICON_TEXT_WIDTH = 4;
const DECORATION_HEIGHT = 24;
const PORT_W = 22;
const PORT_H = 20;
const GAP = 5;
const MARGIN_X = 8;
const MARGIN_Y = 8;
/** Up to this many ports stay on a single row; more split odd-over-even. */
const SINGLE_ROW_MAX = 2;

/**
 * A rack unit's face is 19 inches across and 1.75 inches high (EIA-310): the
 * proportion the device art is drawn to (1086 × 100 for 1U), and so the widest
 * a drawn face may be for its height. A 48-port switch drawn wider than that
 * read as wider than the rack's other gear.
 */
const RACK_FACE_INCHES = 19;
const RACK_UNIT_INCHES = 1.75;
export const FACE_ASPECT_PER_UNIT = RACK_FACE_INCHES / RACK_UNIT_INCHES;

/** The connector recorded on each numbered port of a device, for the drawing. */
export function portConnectors(item: Pick<Item, 'details'>): Map<number, PortConnector> {
  const rows = item.details['ports'];
  const map = new Map<number, PortConnector>();
  if (isPortList(rows)) {
    for (const row of rows) {
      if (row.connector !== undefined) {
        map.set(row.number, row.connector);
      }
    }
  }
  return map;
}

/** Which row (0 top, 1 bottom) and column a port sits in for a two-row face. */
function place(port: number, rows: number): { readonly row: number; readonly col: number } {
  if (rows === 1) {
    return { row: 0, col: port - 1 };
  }
  return { row: port % 2 === 1 ? 0 : 1, col: Math.ceil(port / 2) - 1 };
}

/**
 * The face for a device with `capacity` numbered ports: their squares laid
 * out odd-over-even (a single row for one or two ports), each shaped by the
 * connector `connectors` records for it.
 */
export function computeDeviceFace(
  capacity: number,
  connectors: ReadonlyMap<number, PortConnector> = new Map<number, PortConnector>(),
  snapshot?: unknown,
  side: ItemFace = 'front',
): DeviceFace {
  if (snapshot !== undefined) {
    const layout = templateLayoutSchema.parse(snapshot);
    const face = layout[side];
    let x = MARGIN_X;
    let maxRows = 1;
    const ports: FacePort[] = [];
    for (const group of face.groups) {
      for (const port of computePortNumbers(group, layout.enforceNames)) {
        ports.push({
          number: port.number,
          name: port.name,
          x: x + port.col * (PORT_W + GAP),
          y: MARGIN_Y + port.row * (PORT_H + GAP),
          w: PORT_W,
          h: PORT_H,
          shape: connectorShape(group.connector ?? connectors.get(port.number)),
        });
      }
      x += group.cols * (PORT_W + GAP) + GAP;
      maxRows = Math.max(maxRows, group.rows);
    }
    const labelsY = MARGIN_Y + maxRows * (PORT_H + GAP);
    return {
      width: Math.max(
        x + face.icons.length * DECORATION_HEIGHT + MARGIN_X,
        (face.texts.reduce((sum, text) => sum + text.text.length, 0) +
          face.icons.length * ICON_TEXT_WIDTH) *
          TEXT_CHARACTER_WIDTH,
      ),
      height: labelsY + MARGIN_Y + face.texts.length * DECORATION_HEIGHT,
      ports,
      columns: 0,
      rows: maxRows,
      texts: face.texts.map((text, index) => ({
        ...text,
        x: MARGIN_X,
        y: labelsY + (index + 1) * DECORATION_HEIGHT,
      })),
      icons: face.icons.map((icon, index) => ({
        ...icon,
        x: x + index * DECORATION_HEIGHT,
        y: MARGIN_Y,
      })),
    };
  }
  const rows = capacity <= SINGLE_ROW_MAX ? 1 : 2;
  const columns = Math.ceil(capacity / rows);
  const ports: FacePort[] = [];
  for (let number = 1; number <= capacity; number += 1) {
    const { row, col } = place(number, rows);
    ports.push({
      number,
      x: MARGIN_X + col * (PORT_W + GAP),
      y: MARGIN_Y + row * (PORT_H + GAP),
      w: PORT_W,
      h: PORT_H,
      shape: connectorShape(connectors.get(number)),
    });
  }
  return {
    width: MARGIN_X * 2 + Math.max(1, columns) * (PORT_W + GAP) - GAP,
    height: MARGIN_Y * 2 + rows * (PORT_H + GAP) - GAP,
    ports,
    columns,
    rows,
  };
}

/**
 * Whether a device is drawn on the given face of the rack: a full-depth device
 * shows on both, a shallow one only on the face it sits on. A device recorded
 * before faces existed defaults to the front.
 */
export function itemOnFace(item: Pick<Item, 'face' | 'fullDepth'>, side: ItemFace): boolean {
  return item.fullDepth || item.face === side;
}

/** The mounted items shown on one face, keeping their order. */
export function itemsOnFace<T extends Pick<Item, 'face' | 'fullDepth'>>(
  items: readonly T[],
  side: ItemFace,
): T[] {
  return items.filter((item) => itemOnFace(item, side));
}
