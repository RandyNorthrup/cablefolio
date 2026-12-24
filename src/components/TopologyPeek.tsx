// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from 'wouter';
import {
  CABLE_TYPE_LABELS,
  DROP_COLOR_LABELS,
  DROP_STATUS_LABELS,
  TERMINATION_TYPE_LABELS,
} from '../../shared/cable.ts';
import {
  type ClientIndex,
  portCapacity,
  usedPorts,
  viewConnection,
} from '../../shared/connections.ts';
import {
  isPanel,
  isPortList,
  ITEM_TYPE_DEFINITIONS,
  type Port,
  portLabel,
  portPoeMode,
  transceiverText,
} from '../../shared/item-types.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import { PORT_STATE_LABELS, portConnectionState } from '../../shared/port-state.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import { type Fact, Facts } from './Facts.tsx';
import { Icon, type IconName, itemIcon } from './Icon.tsx';
import { portHolders } from './ports/holders.ts';
import styles from './TopologyPeek.module.css';
import type { PortHistoryEntry } from '../../shared/port-history.ts';
import type { CableDrop, DropOrigin } from '../../shared/schemas/cable-drop.ts';
import type { Connection } from '../../shared/schemas/connection.ts';
import type { CSSProperties } from 'react';

// What a node on the topology map is, at a glance: the facts a technician wants
// without leaving the map. The same facts feed the popover that follows the
// pointer and the panel that slides out on a click; the panel adds the way to
// the node's own page. A port is the third kind of node the card describes: the
// ports faceplate draws this card, so the map, the rack, the plan, the lists,
// and the faceplate all say the same things in the same order.

export type PeekTarget =
  | { readonly kind: 'item' | 'drop'; readonly id: string }
  | { readonly kind: 'port'; readonly itemId: string; readonly port: number };

export interface Peek {
  readonly title: string;
  readonly kind: string;
  readonly icon: IconName;
  readonly facts: readonly Fact[];
  /** Links from a device, one line each; empty for a run and for a port. */
  readonly links: readonly string[];
  /** What the node has carried over time; empty where nothing does. */
  readonly history: readonly PortHistoryEntry[];
  /**
   * The node's own page and the words on the button that opens it, or null for
   * a node that has no page of its own. A port has none — this card is the
   * whole record of it — so its card shows every fact rather than keeping some
   * back for a panel that does not exist.
   */
  readonly open: { readonly href: string; readonly label: string } | null;
}

/** What a port peek needs that the client index does not hold. */
export interface PortPeekFacts {
  /** Tag as typed → the property's name for it; a tag it lacks reads bare. */
  readonly vlanNames: ReadonlyMap<string, string>;
  /** The port's own history, read from the device's change log by the surface. */
  readonly history: readonly PortHistoryEntry[];
  /** The port's full path (B5/E1), when the surface knows it. */
  readonly path: string | undefined;
}

const NO_PORT_FACTS: PortPeekFacts = {
  vlanNames: new Map<string, string>(),
  history: [],
  path: undefined,
};

/** "Rack A · Server room", or the room alone. */
function placeOf(index: ClientIndex, itemId: string): string {
  const placement = index.placements.get(itemId);
  if (placement === undefined) {
    return '';
  }
  const room = index.roomNames.get(placement.roomId) ?? '';
  const rack = placement.rackId === null ? '' : (index.rackNames.get(placement.rackId) ?? '');
  return rack === '' ? room : `${rack} · ${room}`;
}

/** A run's end in words: the device (and port), the rack, or the room. */
function endOf(index: ClientIndex, end: DropOrigin | null): string {
  if (end === null) {
    return '';
  }
  const port = end.port === null ? '' : ` port ${String(end.port)}`;
  switch (end.type) {
    case 'item': {
      return `${index.items.get(end.id)?.name ?? ''}${port}`;
    }
    case 'rack': {
      return index.rackNames.get(end.id) ?? '';
    }
    case 'room': {
      return index.roomNames.get(end.id) ?? '';
    }
  }
}

function devicePeek(
  index: ClientIndex,
  connections: readonly Connection[],
  id: string,
): Peek | null {
  const item = index.items.get(id);
  if (item === undefined) {
    return null;
  }
  const capacity = portCapacity(item);
  const inUse = capacity === null ? null : usedPorts(index, connections, item.id, null).size;
  const links = connections
    .filter((connection) => connection.a.itemId === id || connection.b.itemId === id)
    .map((connection) => viewConnection(index, connection, id))
    .map((view) => {
      const local = view.localPort === null ? '' : `Port ${String(view.localPort)} → `;
      const other =
        view.otherPort === null
          ? view.otherName
          : `${view.otherName} port ${String(view.otherPort)}`;
      const via = view.dropLabel === null ? '' : ` via ${view.dropLabel}`;
      return `${local}${other}${via} (${midSentence(view.mediumLabel)})`;
    });
  return {
    title: item.name,
    kind: ITEM_TYPE_DEFINITIONS[item.type].label,
    icon: itemIcon(item.type),
    facts: [
      { label: 'Where', value: placeOf(index, id) },
      { label: 'IP address', value: item.ipAddress },
      { label: 'Make and model', value: [item.make, item.model].filter((p) => p !== '').join(' ') },
      { label: 'Serial', value: item.serial },
      {
        label: 'Ports',
        value:
          capacity === null || inUse === null
            ? ''
            : `${String(inUse)} of ${String(capacity)} in use`,
      },
    ],
    links,
    history: [],
    open: { href: `/items/${id}`, label: 'Open device' },
  };
}

/** What the device records for one of its ports, when it records anything. */
function portRow(details: Record<string, unknown>, port: number): Port | undefined {
  const ports = details['ports'];
  return isPortList(ports) ? ports.find((entry) => entry.number === port) : undefined;
}

/** "10 · Staff", or "10" when the property's table has no such tag. */
function vlanValue(row: Port | undefined, vlanNames: ReadonlyMap<string, string>): string {
  const tag = row?.vlan ?? '';
  if (tag === '') {
    return '';
  }
  const name = vlanNames.get(tag);
  return name === undefined ? tag : `${tag} · ${name}`;
}

/** "15 W" for a port that draws, "auto" for one switched on without a figure. */
function poeValue(row: Port | undefined): string {
  if (row === undefined || portPoeMode(row) === 'off') {
    return '';
  }
  return row.poeWatts === undefined ? portPoeMode(row) : `${String(row.poeWatts)} W`;
}

/**
 * One port of a device: its state, where it sits in the naming path, what holds
 * it, and how it is configured — the facts the faceplate's own card carried
 * before there was one card.
 */
function portPeek(
  index: ClientIndex,
  connections: readonly Connection[],
  itemId: string,
  port: number,
  extra: PortPeekFacts,
): Peek | null {
  const item = index.items.get(itemId);
  if (item === undefined) {
    return null;
  }
  const row = portRow(item.details, port);
  const holder = portHolders(item, index, connections).get(port);
  // A panel follows its own numbering; every other device counts straight.
  const numberLabel = isPanel(item.type) ? portLabel(item.details, port) : String(port);
  return {
    title: `Port ${numberLabel}`,
    kind: 'Port',
    icon: 'grid',
    facts: [
      {
        label: 'State',
        value: PORT_STATE_LABELS[portConnectionState(index, connections, item, port)],
      },
      { label: 'Path', value: extra.path ?? '' },
      { label: 'Far end', value: holder?.text ?? '' },
      { label: 'Connector', value: row?.connector ?? '' },
      // The transceiver in its cage, when one is recorded.
      { label: 'Module', value: transceiverText(row?.module) },
      { label: 'Speed', value: row?.speed ?? '' },
      { label: 'Duplex', value: row?.duplex ?? '' },
      { label: 'VLAN', value: vlanValue(row, extra.vlanNames) },
      { label: 'PoE', value: poeValue(row) },
    ],
    links: [],
    history: extra.history,
    open: null,
  };
}

function dropPeek(index: ClientIndex, id: string): Peek | null {
  const drop: CableDrop | undefined = index.drops.find((entry) => entry.id === id);
  if (drop === undefined) {
    return null;
  }
  const length = drop.lengthValue === null ? '' : `${String(drop.lengthValue)} ${drop.lengthUnit}`;
  return {
    title: drop.label,
    kind: 'Cable run',
    icon: 'cable',
    facts: [
      { label: 'Room', value: index.roomNames.get(drop.roomId) ?? '' },
      { label: 'Status', value: DROP_STATUS_LABELS[drop.status] },
      {
        label: 'Cable',
        value: `${CABLE_TYPE_LABELS[drop.cableType]}${length === '' ? '' : ` · ${length}`}`,
      },
      { label: 'Termination', value: TERMINATION_TYPE_LABELS[drop.terminationType] },
      { label: 'Comes from', value: drop.fromLocationText || endOf(index, drop.fromNode) },
      { label: 'Goes to', value: endOf(index, drop.toNode) },
      { label: 'Color', value: drop.color === null ? '' : DROP_COLOR_LABELS[drop.color] },
    ],
    links: [],
    history: [],
    open: { href: `/drops/${id}`, label: 'Open run' },
  };
}

/** The peek for a node, or null when the map's node is not in the tree any more. */
export function peekAt(
  index: ClientIndex,
  connections: readonly Connection[],
  target: PeekTarget,
  /** The port facts the index does not hold; ignored for a device or a run. */
  portFacts: PortPeekFacts = NO_PORT_FACTS,
): Peek | null {
  switch (target.kind) {
    case 'item': {
      return devicePeek(index, connections, target.id);
    }
    case 'drop': {
      return dropPeek(index, target.id);
    }
    case 'port': {
      return portPeek(index, connections, target.itemId, target.port, portFacts);
    }
  }
}

/** How many facts the popover shows before it turns into a page of its own. */
const GLANCE_FACTS = 3;

/** The node an anchor on the map stands for, from the data the SVG carries. */
export function targetOf(anchor: Element | null): PeekTarget | null {
  if (!(anchor instanceof SVGElement || anchor instanceof HTMLElement)) {
    return null;
  }
  const itemId = anchor.dataset['nodeId'];
  if (itemId !== undefined) {
    const port = anchor.dataset['peekPort'];
    return port === undefined
      ? { kind: 'item', id: itemId }
      : { kind: 'port', itemId, port: Number(port) };
  }
  const dropId = anchor.dataset['dropId'];
  return dropId === undefined ? null : { kind: 'drop', id: dropId };
}

/** Where a hover card sits, in pixels from the top-left of its own surface. */
export interface PeekPlace {
  readonly target: PeekTarget;
  readonly x: number;
  readonly y: number;
}

/**
 * The node an event on a drawing is about, and where it sits in the drawing's
 * box. Every surface that shows a hover card delegates through this: the map's
 * inlined SVG, the rack elevation's blocks, a faceplate's ports.
 * `anchorSelector` is what counts as a node on that surface — the map's nodes
 * are native anchors, a rack block is a `[data-node-id]` element, and a port
 * carries its number (`data-peek-port`) beside its device's.
 */
export function peekPlaceAt(
  event: { readonly target: EventTarget; readonly currentTarget: HTMLElement },
  anchorSelector: string,
): PeekPlace | null {
  const anchor = event.target instanceof Element ? event.target.closest(anchorSelector) : null;
  const target = targetOf(anchor);
  if (anchor === null || target === null) {
    return null;
  }
  const box = event.currentTarget.getBoundingClientRect();
  const at = anchor.getBoundingClientRect();
  return { target, x: at.left - box.left + at.width / 2, y: at.bottom - box.top };
}

interface PeekCardProps {
  readonly peek: Peek;
  /** Where the card sits, from `peekPlaceAt`. */
  readonly place: PeekPlace;
}

/**
 * The one hover card. It floats just below whatever the pointer or the focus is
 * on, inside a surface that positions it, and takes no pointer events of its
 * own so it can never sit between the pointer and the thing it describes. The
 * surface owns the hover state; the card is the same everywhere it appears.
 */
export function PeekCard({ peek, place }: PeekCardProps) {
  const style: CSSProperties & Record<'--peek-x', string> = {
    '--peek-x': `${String(place.x)}px`,
    top: place.y,
  };
  return (
    <div className={styles['card']} role="tooltip" style={style}>
      <p className={styles['card-title']}>{peek.title}</p>
      <PeekFacts peek={peek} full={false} />
    </div>
  );
}

interface PeekFactsProps {
  readonly peek: Peek;
  /** The full treatment: every fact, the links, and the way to the page. */
  readonly full: boolean;
}

/** The facts as a list; the popover keeps to the ones that fit at a glance. */
export function PeekFacts({ peek, full }: PeekFactsProps) {
  const facts = peek.facts.filter((fact) => fact.value !== '');
  // A node with a page of its own keeps the rest of its facts for that page;
  // a port has none, so its card is the whole record and shows them all.
  const shown = full || peek.open === null ? facts : facts.slice(0, GLANCE_FACTS);
  return (
    <div className={styles['peek']}>
      <p className={styles['kind']}>
        <Icon name={peek.icon} size="1rem" />
        {peek.kind}
      </p>
      {shown.length === 0 ? null : (
        <div className={styles['facts']}>
          <Facts facts={shown} />
        </div>
      )}
      {full && peek.links.length > 0 ? (
        <>
          <p className={styles['heading']}>{t('item_links.links')}</p>
          <ul className={styles['links']}>
            {peek.links.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      ) : null}
      {!full && peek.links.length > 0 ? (
        <p className={styles['note']}>
          {String(peek.links.length)} {peek.links.length === 1 ? 'link' : 'links'}
        </p>
      ) : null}
      {peek.history.length === 0 ? null : (
        <>
          <p className={styles['heading']}>{t('topology_peek.history')}</p>
          <ul className={styles['links']}>
            {peek.history.map((entry) => (
              <li key={`${entry.at}-${entry.text}`}>
                {entry.text}
                <span className={styles['when']}>{entry.at}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {full && peek.open !== null ? (
        <Link className={buttons['primary']} href={peek.open.href}>
          <Icon name="external" />
          {peek.open.label}
        </Link>
      ) : null}
    </div>
  );
}
