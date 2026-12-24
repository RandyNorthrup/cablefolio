// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useDraggable, useDroppable } from '@dnd-kit/core';
import { type ReactNode, useState } from 'react';
import { Link } from 'wouter';
import { type ClientIndex } from '../../../shared/connections.ts';
import {
  cassetteOfPort,
  displayedPortNumber,
  isPanel,
  isPortList,
  panelCassettes,
  panelNumbering,
  type Port,
  portEnabled,
  portLabel,
  portPoeMode,
  portPositions,
} from '../../../shared/item-types.ts';
import { midSentence } from '../../../shared/mid-sentence.ts';
import {
  PORT_STATE_LABELS,
  type PortConnectionState,
  portConnectionState,
} from '../../../shared/port-state.ts';
import { t } from '../../i18n/index.ts';
import { Icon } from '../Icon.tsx';
import { PeekCard, peekAt, type PeekPlace, peekPlaceAt } from '../TopologyPeek.tsx';
import { opensRowMenu } from '../TreeNodeMenu.tsx';
import { patchPortId } from './drag-patch.ts';
import keyStyles from './port-state.module.css';
import styles from './PortFaceplate.module.css';
import { PORT_STATE_CLASS, PortStateKey } from './PortStateKey.tsx';
import type { PortHistoryEntry } from '../../../shared/port-history.ts';
import type { Connection } from '../../../shared/schemas/connection.ts';
import type { Item } from '../../../shared/schemas/item.ts';
import type { PortEnd, PortHolder } from './holders.ts';
import type { MenuPoint } from './PortMenu.tsx';

// The device's ports drawn as its faceplate: odd ports along the top row,
// even ports beneath, in banks of twelve, the way a switch is laid out, each port a numbered
// square colored by what holds it, with the device at the far end shown
// above or below its port, and the PoE it supplies and the VLAN it carries
// (named, when the property's table knows the tag) in its spoken label. The
// compact form (on the device page) has the squares alone.

const PORTS_PER_COLUMN = 2;
/**
 * Columns in one bank of ports: twelve ports, odd over even, the block a
 * switch or a panel groups its jacks in. The banks wrap to the width the
 * plate is given, so a 48-port face is four banks across a wide screen and
 * stacked on a phone, never clipped at the card's edge.
 */
const BANK_COLUMNS = 6;
const NAME_MAX = 14;

/** A port on the plate, for the shared hover card. */
const PORT_SLOT = '[data-peek-port]';

/** No ports selected: a stable empty set, so the default never re-renders. */
const NO_SELECTION: ReadonlySet<number> = new Set<number>();

interface PortFaceplateProps {
  readonly item: Item;
  readonly path?: string | undefined;
  readonly capacity: number;
  readonly holders: ReadonlyMap<number, PortHolder>;
  readonly compact?: boolean;
  /** Tag as typed → the property's name for it; a tag it lacks is spoken bare. */
  readonly vlanNames?: ReadonlyMap<string, string> | undefined;
  /**
   * Called when a port is pressed, with its number and whether the pointer held
   * Shift — a plain press links or traces the one port, a Shift-press extends a
   * range for the bulk edit.
   */
  readonly onSelect?: ((port: number, extend: boolean) => void) | undefined;
  /** Ports picked into the bulk-edit range, ringed and spoken as selected. */
  readonly selected?: ReadonlySet<number> | undefined;
  /** A right-click or the menu key on a port asks for its Connect/Disconnect menu. */
  readonly onMenu?: ((port: number, at: MenuPoint) => void) | undefined;
  /** Backspace or Delete on a focused port asks to unlink what holds it. */
  readonly onRemove?: ((port: number) => void) | undefined;
  /**
   * The client index and its links: with them each port is colored by its
   * connection state (complete, incomplete, landed, free) and the shared state
   * key is shown; without them the faceplate keeps its simpler
   * linked/landed/free coloring (the compact device-page form).
   */
  readonly index?: ClientIndex | undefined;
  readonly connections?: readonly Connection[] | undefined;
  /** What each port has carried over time, shown in its hover card. */
  readonly history?: ReadonlyMap<number, readonly PortHistoryEntry[]> | undefined;
  /**
   * Make each port a drag source and drop target for patching. The page that
   * turns this on must render the faceplate inside a `DndContext` whose
   * `onDragEnd` reads the drag with `parsePatchPortId` and makes the link.
   */
  readonly patch?: boolean | undefined;
}

type PortState = 'free' | 'linked' | 'landed' | 'half';

/** Complete and incomplete are filled; a landed run and a free port are outlined. */
const A6_FILLED: ReadonlySet<PortConnectionState> = new Set<PortConnectionState>([
  'complete',
  'incomplete',
]);

/** What the square says: linked, a run landed with no link yet, a panel port with a free side. */
function stateOf(holder: PortHolder | undefined): PortState {
  if (holder === undefined) {
    return 'free';
  }
  if (holder.links.length === 0) {
    return 'landed';
  }
  return holder.open ? 'half' : 'linked';
}

const STATE_TEXT: Readonly<Record<PortState, string>> = {
  free: 'free',
  linked: 'linked',
  landed: 'run landed, not linked',
  half: 'linked on one side',
};

function shorten(text: string): string {
  return text.length > NAME_MAX ? `${text.slice(0, NAME_MAX - 1)}…` : text;
}

/** The far end shown beside a port: the first side with a device, else the run. */
function chipOf(holder: PortHolder | undefined): PortEnd | undefined {
  return holder?.ends.find((end) => end.itemId !== null) ?? holder?.ends[0];
}

/** What the device records for one of its ports, when it records anything. */
function portRow(item: Item, port: number): Port | undefined {
  const ports = item.details['ports'];
  return isPortList(ports) ? ports.find((entry) => entry.number === port) : undefined;
}

/** ", PoE 15 W" when the port's row records a draw; nothing otherwise. */
function poeText(row: Port | undefined): string {
  return row?.poeWatts === undefined ? '' : `, PoE ${String(row.poeWatts)} W`;
}

/** ", RJ45" when the port records a connector; nothing otherwise. */
function connectorText(row: Port | undefined): string {
  return row?.connector === undefined ? '' : `, ${row.connector}`;
}

/** ", 1G" when the port records a speed; nothing otherwise. */
function speedText(row: Port | undefined): string {
  return row?.speed === undefined ? '' : `, ${row.speed}`;
}

/** ", full duplex" when the port records a duplex; nothing otherwise. */
function duplexText(row: Port | undefined): string {
  return row?.duplex === undefined ? '' : `, ${row.duplex} duplex`;
}

/** ", disabled" for a port switched off; nothing for an enabled one. */
function disabledText(row: Port | undefined): string {
  return row !== undefined && !portEnabled(row) ? ', disabled' : '';
}

/** ", 12 positions" for a breakout/MPO port; nothing for a plain one. */
function positionsText(row: Port | undefined): string {
  const count = row === undefined ? 1 : portPositions(row);
  return count > 1 ? `, ${String(count)} positions` : '';
}

/** ", VLAN 20 · Cameras", or ", VLAN 30" when the property's table has no such tag. */
function vlanText(row: Port | undefined, vlanNames: ReadonlyMap<string, string>): string {
  const tag = row?.vlan ?? '';
  if (tag === '') {
    return '';
  }
  const name = vlanNames.get(tag);
  return name === undefined ? `, VLAN ${tag}` : `, VLAN ${tag} · ${name}`;
}

function Chip({ end }: { readonly end: PortEnd }) {
  const text = shorten(end.itemId === null ? (end.dropLabel ?? end.name) : end.name);
  const body = (
    <>
      <Icon name={end.itemId === null ? 'cable' : 'device'} size="0.9rem" />
      <span>{text}</span>
    </>
  );
  return end.itemId === null ? (
    <span className={styles['chip']} data-tooltip={end.name}>
      {body}
    </span>
  ) : (
    <Link
      className={`${styles['chip'] ?? ''} ${styles['chip-link'] ?? ''}`}
      href={`/items/${end.itemId}`}
      data-tooltip={end.name}
    >
      {body}
    </Link>
  );
}

interface PortSlotProps {
  readonly itemId: string;
  readonly port: number;
  readonly label: string;
  /** Whether the shared card tells of the port; without it, its label is its tooltip. */
  readonly peeks: boolean;
  /** When on, the port is a drag source and drop target for patching. */
  readonly patch: boolean;
  /** A plain press links or traces the port; Shift extends the bulk range. */
  readonly onSelect: ((port: number, extend: boolean) => void) | undefined;
  /** A right-click (or the menu key) asks for the port's actions at a point. */
  readonly onMenu: ((port: number, at: MenuPoint) => void) | undefined;
  /** Backspace or Delete on a focused port asks to unlink what holds it. */
  readonly onRemove: ((port: number) => void) | undefined;
  readonly children: ReactNode;
}

/** The keys that ask to remove a focused port's link. */
const REMOVE_KEYS: ReadonlySet<string> = new Set(['Backspace', 'Delete']);

/**
 * One port as its interactive element: a non-interactive square on a read-only
 * plate (the compact device-page form), a button when it can be pressed (the
 * ports page), and, with `patch` on, a drag source and drop target too — the
 * grip and the target are the same 44px square, so a drag patches and a press
 * still opens the Link sheet (the pointer only starts a drag once it moves).
 */
function PortSlot({
  itemId,
  port,
  label,
  peeks,
  patch,
  onSelect,
  onMenu,
  onRemove,
  children,
}: PortSlotProps) {
  // An empty tooltip is none at all: the card says what its label would.
  const hint = peeks
    ? { 'data-node-id': itemId, 'data-peek-port': port, 'data-tooltip': '' }
    : { 'data-tooltip': label };
  const id = patchPortId(itemId, port);
  const drag = useDraggable({ id, disabled: !patch });
  const drop = useDroppable({ id, disabled: !patch });
  if (!patch && onSelect === undefined) {
    return (
      <span className={styles['slot']} aria-label={label} role="img" {...hint}>
        {children}
      </span>
    );
  }
  const setNodeRef = (node: HTMLButtonElement | null) => {
    drag.setNodeRef(node);
    drop.setNodeRef(node);
  };
  return (
    <button
      ref={setNodeRef}
      className={`${styles['slot'] ?? ''} ${styles['slot-button'] ?? ''} ${patch ? (styles['patch'] ?? '') : ''}`}
      type="button"
      aria-label={label}
      {...hint}
      data-over={patch && drop.isOver && !drag.isDragging ? '' : undefined}
      data-dragging={drag.isDragging ? '' : undefined}
      {...(patch ? drag.attributes : {})}
      {...(patch ? drag.listeners : {})}
      onClick={
        onSelect === undefined
          ? undefined
          : (event) => {
              onSelect(port, event.shiftKey);
            }
      }
      onContextMenu={
        onMenu === undefined
          ? undefined
          : (event) => {
              event.preventDefault();
              onMenu(port, { x: event.clientX, y: event.clientY });
            }
      }
      onKeyDown={(event) => {
        if (onMenu !== undefined && opensRowMenu(event)) {
          // The keyboard has no pointer: the menu opens at the port's own corner.
          const rect = event.currentTarget.getBoundingClientRect();
          event.preventDefault();
          onMenu(port, { x: rect.left, y: rect.bottom });
        } else if (onRemove !== undefined && REMOVE_KEYS.has(event.key)) {
          event.preventDefault();
          onRemove(port);
        }
      }}
    >
      {children}
    </button>
  );
}

export function PortFaceplate({
  item,
  path,
  capacity,
  holders,
  compact = false,
  vlanNames = new Map<string, string>(),
  onSelect,
  selected = NO_SELECTION,
  index,
  connections,
  history,
  patch = false,
  onMenu,
  onRemove,
}: PortFaceplateProps) {
  const perBank = BANK_COLUMNS * PORTS_PER_COLUMN;
  const banks = Array.from({ length: Math.ceil(capacity / perBank) }, (_, bank) =>
    Array.from(
      { length: Math.min(perBank, capacity - bank * perBank) },
      (_unused, at) => bank * perBank + at + 1,
    ),
  );
  const traceable = index !== undefined && connections !== undefined;
  const [peekedPlace, setPeekedPlace] = useState<PeekPlace | null>(null);
  const peeks = traceable && !compact;
  const peeked =
    peekedPlace?.target.kind === 'port' && traceable
      ? peekAt(index, connections, peekedPlace.target, {
          vlanNames,
          history: history?.get(peekedPlace.target.port) ?? [],
          path: path === undefined ? undefined : `${path}/${String(peekedPlace.target.port)}`,
        })
      : null;
  // Whether any port shows a far end, or a speed or PoE: the plate keeps a
  // line for each in every cell when one does, and none when none does.
  const ports = banks.flat();
  // Only a panel usually has a run landed on it; the key names it wherever one is.
  const landed =
    isPanel(item.type) ||
    (traceable &&
      ports.some((port) => portConnectionState(index, connections, item, port) === 'landed'));
  const chips = !compact && ports.some((port) => chipOf(holders.get(port)) !== undefined);
  const metas =
    !compact &&
    ports.some((port) => {
      const row = portRow(item, port);
      return row !== undefined && ((row.speed ?? '') !== '' || portPoeMode(row) !== 'off');
    });
  return (
    // The interactive parts of the plate are its ports, native buttons; this
    // wrapper only delegates hover and focus for them. It is what the shared
    // card is placed against: the plate inside it scrolls sideways when it
    // must, and would cut a card of its own off at its edge.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- hover/focus delegation for the native <button> of each port
    <div
      className={styles['surface']}
      onMouseOver={(event) => {
        // Nothing over the ports a patch is being dragged across.
        setPeekedPlace(event.buttons === 0 ? peekPlaceAt(event, PORT_SLOT) : null);
      }}
      onMouseOut={() => {
        setPeekedPlace(null);
      }}
      onFocus={(event) => {
        setPeekedPlace(peekPlaceAt(event, PORT_SLOT));
      }}
      onBlur={() => {
        setPeekedPlace(null);
      }}
    >
      {peeked === null || peekedPlace === null ? null : (
        <PeekCard peek={peeked} place={peekedPlace} />
      )}
      <div className={`${styles['plate'] ?? ''} ${compact ? (styles['compact'] ?? '') : ''}`}>
        <div
          className={styles['grid']}
          role="group"
          aria-label={`${item.name} faceplate`}
          data-chips={chips ? '' : undefined}
          data-meta={metas ? '' : undefined}
        >
          {banks.map((bank, bankAt) => (
            <div
              key={bank[0]}
              className={styles['bank']}
              style={{
                gridTemplateColumns: `repeat(${String(Math.ceil(bank.length / PORTS_PER_COLUMN))}, minmax(var(--port-size), auto))`,
              }}
            >
              {bank.map((port) => {
                const holder = holders.get(port);
                const state = stateOf(holder);
                // A6: color by connection state when the links are known, else keep
                // the simpler linked/landed/free coloring of the compact form.
                const a6 = traceable ? portConnectionState(index, connections, item, port) : null;
                const column = Math.ceil(port / PORTS_PER_COLUMN) - bankAt * BANK_COLUMNS;
                const top = port % PORTS_PER_COLUMN === 1;
                const chip = compact ? undefined : chipOf(holder);
                const recorded = portRow(item, port);
                const stateWord =
                  a6 === null ? STATE_TEXT[state] : midSentence(PORT_STATE_LABELS[a6]);
                const isSelected = selected.has(port);
                // A panel follows its own numbering and cassette layout; every
                // other device numbers its ports straight.
                const isP = isPanel(item.type);
                const numberLabel = isP ? portLabel(item.details, port) : String(port);
                const shownNumber = isP ? displayedPortNumber(item.details, port) : port;
                const cassette = isP ? cassetteOfPort(panelCassettes(item.details), port) : null;
                const cassetteNote =
                  cassette === null || panelNumbering(item.details).byCassette
                    ? ''
                    : `, ${cassette.cassette.name === '' ? `Cassette ${String(cassette.ordinal)}` : cassette.cassette.name}`;
                const label = `Port ${numberLabel}: ${stateWord}${positionsText(recorded)}${cassetteNote}${holder === undefined ? '' : `, ${holder.text}`}${connectorText(recorded)}${speedText(recorded)}${duplexText(recorded)}${vlanText(recorded, vlanNames)}${poeText(recorded)}${disabledText(recorded)}${isSelected ? ', selected' : ''}`;
                const off = recorded !== undefined && !portEnabled(recorded);
                const stateClass =
                  a6 === null
                    ? (styles[state] ?? '')
                    : `${styles['a6'] ?? ''} ${PORT_STATE_CLASS[a6]} ${(A6_FILLED.has(a6) ? styles['fill'] : styles['outline']) ?? ''} ${a6 === 'landed' ? (styles['dashed'] ?? '') : ''}`;
                const square = (
                  <span
                    className={`${styles['port'] ?? ''} ${stateClass} ${off ? (styles['disabled'] ?? '') : ''} ${isSelected ? (styles['selected'] ?? '') : ''}`}
                    data-selected={isSelected ? '' : undefined}
                    aria-hidden="true"
                  >
                    {shownNumber}
                  </span>
                );
                const speed = recorded?.speed ?? '';
                const poe = recorded !== undefined && portPoeMode(recorded) !== 'off';
                return (
                  <div
                    key={port}
                    className={styles['cell']}
                    style={{ gridColumn: column, gridRow: top ? '1 / 3' : '3 / 5' }}
                    data-row={top ? 'top' : 'bottom'}
                  >
                    {chip === undefined || !top ? null : <Chip end={chip} />}
                    <PortSlot
                      itemId={item.id}
                      port={port}
                      label={label}
                      peeks={peeks}
                      patch={patch}
                      onSelect={onSelect}
                      onMenu={onMenu}
                      onRemove={onRemove}
                    >
                      {square}
                    </PortSlot>
                    {compact || (speed === '' && !poe) ? null : (
                      <span className={styles['meta']} aria-hidden="true">
                        {speed === '' ? null : <span>{speed}</span>}
                        {poe ? <span className={styles['poe']} data-tooltip="PoE" /> : null}
                      </span>
                    )}
                    {chip === undefined || top ? null : <Chip end={chip} />}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {compact ? null : traceable ? (
          <PortStateKey omit={landed ? [] : ['landed']} />
        ) : (
          <ul className={keyStyles['legend']} aria-label={t('port_faceplate.faceplate_legend')}>
            <li>
              <span
                className={`${styles['key'] ?? ''} ${styles['linked'] ?? ''}`}
                aria-hidden="true"
              />
              {t('port_faceplate.linked')}
            </li>
            {isPanel(item.type) ? (
              <li>
                <span
                  className={`${styles['key'] ?? ''} ${styles['half'] ?? ''}`}
                  aria-hidden="true"
                />
                {t('port_faceplate.one_side_free')}
              </li>
            ) : null}
            <li>
              <span
                className={`${styles['key'] ?? ''} ${styles['landed'] ?? ''}`}
                aria-hidden="true"
              />
              {t('port_faceplate.run_landed_not_linked')}
            </li>
            <li>
              <span className={styles['key']} aria-hidden="true" />
              {t('charts.free')}
            </li>
          </ul>
        )}
      </div>
    </div>
  );
}
