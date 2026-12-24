// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ClientIndex, sideOf, viewConnection } from '../../../shared/connections.ts';
import { isPanel, isPortList, portPositions } from '../../../shared/item-types.ts';
import type { DropColor } from '../../../shared/cable.ts';
import type { Connection } from '../../../shared/schemas/connection.ts';
import type { Item } from '../../../shared/schemas/item.ts';

// What holds each numbered port of a device: the link on it (a patch panel
// port can carry a front patch and a rear run), or a run landed on it with
// no link yet. The ports screen's table and the faceplate both read this.

export type PortSideName = 'front' | 'rear' | '';

/** One thing on one side of a port: the device at the far end, or a run. */
export interface PortEnd {
  readonly side: PortSideName;
  /** The far device, when a link holds the side. */
  readonly itemId: string | null;
  readonly name: string;
  /** The far device's port, when the link says which. Optional as `color` is. */
  readonly port?: number | null;
  readonly dropLabel: string | null;
  /** The link's id, when a link holds the side. */
  readonly linkId: string | null;
  /**
   * The link's chosen color, for a swatch; null when none. Optional so a caller
   * that builds a `PortEnd` without it (a faceplate test) still type-checks;
   * `portHolders` always sets it.
   */
  readonly color?: DropColor | null;
}

export interface PortHolder {
  /** "Panel A port 12 via D-01", or for a panel "Front: Core port 3 · Rear: D-01 to Reception". */
  readonly text: string;
  /** The links holding the port; a panel port can carry a front patch and a rear run. */
  readonly links: readonly { readonly id: string; readonly side: string }[];
  /** Whether a link could still be added on some side. */
  readonly open: boolean;
  /** Each side's far end, for the faceplate. */
  readonly ends: readonly PortEnd[];
}

interface SideEntry {
  readonly text: string;
  readonly end: PortEnd;
}

/** How many legs (positions) a numbered port fans out to; 1 for a plain jack. */
function portPositionsOf(item: Item, port: number): number {
  const ports = item.details['ports'];
  if (!isPortList(ports)) {
    return 1;
  }
  const row = ports.find((entry) => entry.number === port);
  return row === undefined ? 1 : portPositions(row);
}

/** ", leg 3" for a breakout position; '' for a plain link. */
function legText(position: number | null | undefined): string {
  return position === null || position === undefined ? '' : ` leg ${String(position)}`;
}

/** Every held port of `item`: links first, then runs landed with no link yet. */
export function portHolders(
  item: Item,
  index: ClientIndex,
  connections: readonly Connection[],
): Map<number, PortHolder> {
  const panel = isPanel(item.type);
  // A breakout port carries several legs a side, so each side of a port is a
  // list, not one entry.
  const front = new Map<number, SideEntry[]>();
  const rear = new Map<number, SideEntry[]>();
  const push = (map: Map<number, SideEntry[]>, port: number, entry: SideEntry): void => {
    const list = map.get(port) ?? [];
    list.push(entry);
    map.set(port, list);
  };
  for (const connection of connections) {
    if (connection.a.itemId !== item.id && connection.b.itemId !== item.id) {
      continue;
    }
    const view = viewConnection(index, connection, item.id);
    if (view.localPort === null) {
      continue;
    }
    const local = connection.a.itemId === item.id ? connection.a : connection.b;
    const other =
      view.otherPort === null ? view.otherName : `${view.otherName} port ${String(view.otherPort)}`;
    const rearSide = panel && sideOf(connection) === 'rear';
    const leg = legText(local.position);
    const entry: SideEntry = {
      text: `${view.dropLabel === null ? other : `${other} via ${view.dropLabel}`}${leg}`,
      end: {
        side: panel ? (rearSide ? 'rear' : 'front') : '',
        itemId: view.otherId,
        name: view.otherName,
        port: view.otherPort,
        dropLabel: view.dropLabel,
        linkId: view.id,
        color: view.color,
      },
    };
    push(rearSide ? rear : front, view.localPort, entry);
  }
  for (const drop of index.drops) {
    for (const [end, text] of [
      [drop.fromNode, `Run ${drop.label} to ${index.roomNames.get(drop.roomId) ?? 'a room'}`],
      [drop.toNode, `Run ${drop.label} arrives here`],
    ] as const) {
      // A landing shows only where no rear link already stands for the port.
      if (
        end?.type === 'item' &&
        end.id === item.id &&
        end.port !== null &&
        (rear.get(end.port) ?? []).length === 0
      ) {
        push(rear, end.port, {
          text,
          end: {
            side: panel ? 'rear' : '',
            itemId: null,
            name: text,
            dropLabel: drop.label,
            linkId: null,
            color: drop.color,
          },
        });
      }
    }
  }
  const holders = new Map<number, PortHolder>();
  for (const port of new Set([...front.keys(), ...rear.keys()])) {
    const f = front.get(port) ?? [];
    const r = rear.get(port) ?? [];
    const positions = portPositionsOf(item, port);
    const links = [
      ...f.map((entry) => ({ id: entry.end.linkId ?? '', side: panel ? 'front' : '' })),
      ...r.flatMap((entry) =>
        entry.end.linkId === null ? [] : [{ id: entry.end.linkId, side: 'rear' }],
      ),
    ].filter((link) => link.id !== '');
    const frontText = f.map((entry) => entry.text).join(', ');
    const rearText = r.map((entry) => entry.text).join(', ');
    holders.set(port, {
      text: panel
        ? [
            frontText === '' ? '' : `Front: ${frontText}`,
            rearText === '' ? '' : `Rear: ${rearText}`,
          ]
            .filter((part) => part !== '')
            .join(' · ')
        : frontText === ''
          ? rearText
          : frontText,
      links,
      // A side stays open while a leg is free: a plain port (one position) is
      // held once anything sits on it (a link or a landing); a breakout stays
      // open until every leg is taken. A panel counts its two sides apart.
      open: panel ? f.length < positions || r.length < positions : f.length + r.length < positions,
      ends: [...f.map((entry) => entry.end), ...r.map((entry) => entry.end)],
    });
  }
  return holders;
}
