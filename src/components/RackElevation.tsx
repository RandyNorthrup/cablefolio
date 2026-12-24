// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useState } from 'react';
import { Link } from 'wouter';
import { type ClientIndex, portCapacity } from '../../shared/connections.ts';
import { ITEM_TYPE_DEFINITIONS } from '../../shared/item-types.ts';
import { chainLinkIds, portConnectionState, portDimmed } from '../../shared/port-state.ts';
import {
  halfUnitRows,
  layoutNumbering,
  rackLayout,
  rackPositionLabel,
  rackScale,
  type RackSlot,
  type UnitNumbering,
} from '../../shared/rack-layout.ts';
import {
  computeDeviceFace,
  FACE_ASPECT_PER_UNIT,
  itemsOnFace,
  portConnectors,
} from '../../shared/rack-svg.ts';
import { ITEM_FACE_LABELS } from '../../shared/schemas/item.ts';
import { reservationRangeLabel } from '../../shared/schemas/rack-reservation.ts';
import { stackBadge } from '../../shared/switch-stacks.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import { DeviceIcon } from './DeviceIcon.tsx';
import { Icon, itemIcon } from './Icon.tsx';
import { DeviceFace } from './ports/DeviceFace.tsx';
import { PortStateKey } from './ports/PortStateKey.tsx';
import { type PalettePick, palettePickOf } from './rack-palette.ts';
import styles from './RackElevation.module.css';
import { RackPalette } from './RackPalette.tsx';
import { SegmentedControl } from './SegmentedControl.tsx';
import { Sheet } from './Sheet.tsx';
import { PeekCard, peekAt, type PeekPlace, peekPlaceAt } from './TopologyPeek.tsx';
import type { PortConnectionState } from '../../shared/port-state.ts';
import type { Connection } from '../../shared/schemas/connection.ts';
import type { ItemPreset } from '../../shared/schemas/item-preset.ts';
import type { Item, ItemFace } from '../../shared/schemas/item.ts';
import type { RackReservation } from '../../shared/schemas/rack-reservation.ts';
import type { RackNumbering } from '../../shared/schemas/rack.ts';
import type { SwitchStack } from '../../shared/schemas/switch-stack.ts';
import type { CSSProperties } from 'react';

// The rack drawn as an elevation: the rack frame with U numbers down the side,
// each mounted device drawn at its U span as a front face with its ports as
// connectors, colored by connection state and lit along a hovered chain. A
// Front/Back switcher draws each side's devices. Blocks still drag to reorder
// (pointer or keyboard); the ordered list is the whole model, this file only
// draws it.

interface RackElevationProps {
  readonly units: number | null;
  /** Which end the U numbers count from; from the bottom when not given. */
  readonly numbering?: RackNumbering | undefined;
  readonly items: readonly Item[];
  /**
   * The face to draw, set by a page that switches several racks at once. When
   * given, the elevation draws that side and leaves the Front/Back switch to
   * the page; left out, it keeps its own switch.
   */
  readonly side?: ItemFace | undefined;
  /** The mounted items in their new top-to-bottom order, after a drag. */
  readonly onReorder?: ((mountedIds: string[]) => void) | undefined;
  readonly busy?: boolean | undefined;
  /** The client index and its links, for port state and chain highlighting. */
  readonly index?: ClientIndex | undefined;
  readonly connections?: readonly Connection[] | undefined;
  /** Ports to light for a selected VLAN, by device id. */
  readonly vlanPorts?: ReadonlyMap<string, ReadonlySet<number>> | undefined;
  /** Reserved unit ranges to draw as bands on the elevation. */
  readonly reservations?: readonly RackReservation[] | undefined;
  /** The device shown in the inspector; its block reads as selected. */
  readonly selectedId?: string | undefined;
  /** Select a device for the inspector; when given, each block gains a select control. */
  readonly onSelect?: ((itemId: string) => void) | undefined;
  /**
   * Place a new device from the palette — a bare type or a saved preset —
   * before the block it was dropped onto (`beforeId`), or at the bottom
   * (`beforeId` null). When given, the elevation shows the device palette above
   * the rack and makes the free space at the bottom a button.
   */
  readonly onPlaceDevice?: ((pick: PalettePick, beforeId: string | null) => void) | undefined;
  /** The saved presets the palette offers beside the types. */
  readonly presets?: readonly ItemPreset[] | undefined;
  /**
   * Product pictures by model key: a mounted device of a model whose preset
   * carries one wears it on its block instead of the type icon, and so does the
   * preset's chip in the palette.
   */
  readonly pictures?: ReadonlyMap<string, string> | undefined;
  /**
   * The client's switch stacks: a member's block wears a badge naming its stack
   * and its place in it, so a stack reads as one on the rack.
   */
  readonly stacks?: readonly SwitchStack[] | undefined;
}

/** The order after dropping `activeId` where `overId` was, or null when nothing moves. */
export function reorderedIds(
  ids: readonly string[],
  activeId: string | number,
  overId: string | number,
): string[] | null {
  const from = ids.indexOf(String(activeId));
  const to = ids.indexOf(String(overId));
  if (from === -1 || to === -1 || from === to) {
    return null;
  }
  return arrayMove([...ids], from, to);
}

/**
 * The mounted order after dropping a freshly created device (`createdId`) from
 * the palette: placed just before the block it was dropped onto (`beforeId`),
 * pushing that block down, or at the bottom when it was dropped on free space
 * (`beforeId` null, or an id the rack no longer holds). The new id is removed
 * first, so a re-place never lists it twice.
 */
export function insertedOrder(
  ids: readonly string[],
  createdId: string,
  beforeId: string | null,
): string[] {
  const without = ids.filter((id) => id !== createdId);
  const found = beforeId === null ? -1 : without.indexOf(beforeId);
  const at = found === -1 ? without.length : found;
  without.splice(at, 0, createdId);
  return without;
}

/** Every device's front is a 19-inch face (EIA-310): one width for every row. */
const ELEVATION_STYLE: CSSProperties & Record<'--face-ratio', number> = {
  '--face-ratio': FACE_ASPECT_PER_UNIT,
};

/** Pointer moves this far before a drag starts, so a tap still opens the item. */
const DRAG_START_DISTANCE = 6;

/** Which device ports the hovered connection chain passes through. */
function chainPorts(
  connections: readonly Connection[],
  linkIds: ReadonlySet<string>,
): Map<string, Set<number>> {
  const map = new Map<string, Set<number>>();
  for (const connection of connections) {
    if (!linkIds.has(connection.id)) {
      continue;
    }
    for (const end of [connection.a, connection.b]) {
      if (end.port !== null) {
        const ports = map.get(end.itemId) ?? new Set<number>();
        ports.add(end.port);
        map.set(end.itemId, ports);
      }
    }
  }
  return map;
}

interface Hover {
  readonly itemId: string;
  readonly port: number;
}

interface SlotProps {
  readonly side: ItemFace;
  readonly slot: RackSlot;
  /** How the rack's U numbers are shown. */
  readonly numbering: UnitNumbering;
  readonly draggable: boolean;
  readonly index: ClientIndex | undefined;
  readonly connections: readonly Connection[] | undefined;
  readonly highlight: ReadonlySet<number> | undefined;
  readonly hoveredPort: number | null;
  readonly onPortEnter: ((itemId: string, port: number) => void) | undefined;
  readonly onPortLeave: (() => void) | undefined;
  readonly selected: boolean;
  readonly onSelect: ((itemId: string) => void) | undefined;
  readonly pictures: ReadonlyMap<string, string> | undefined;
  /** "Core stack 1/2 · master" for a stacked switch; '' for anything else. */
  readonly stackNote: string;
}

function Slot({
  side,
  slot,
  numbering,
  draggable,
  index,
  connections,
  highlight,
  hoveredPort,
  onPortEnter,
  onPortLeave,
  selected,
  onSelect,
  pictures,
  stackNote,
}: SlotProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging, isOver } =
    useSortable({
      id: slot.item.id,
      disabled: !draggable,
    });
  // Blocks are placed on the half-unit grid, so a half-U device is half a row
  // tall and one may start on a half-unit boundary.
  const place = halfUnitRows(slot.top, slot.units);
  // Its units also set the face's proportions: a 19-inch front that tall.
  const style: CSSProperties & Record<'--units', number> = {
    gridRow: `${String(place.row)} / span ${String(place.span)}`,
    transform: CSS.Transform.toString(transform),
    transition,
    '--units': slot.units,
  };
  const position = rackPositionLabel(slot.position, numbering);
  const label = `${slot.item.name}, ${String(slot.units)}U${slot.item.units === null ? ' (height not set)' : ''}, ${position}`;
  const capacity = portCapacity(slot.item);
  const drawable =
    (capacity !== null && capacity > 0) || slot.item.details['templateLayout'] !== undefined;
  const state = (port: number): PortConnectionState =>
    index === undefined || connections === undefined
      ? 'none'
      : portConnectionState(index, connections, slot.item, port);
  return (
    <div
      ref={setNodeRef}
      role="listitem"
      className={styles['slot']}
      style={style}
      data-dragging={isDragging ? '' : undefined}
      data-over={isOver && !isDragging ? '' : undefined}
      data-unsized={slot.item.units === null ? '' : undefined}
      data-units={String(slot.units)}
      data-selected={selected ? '' : undefined}
      data-node-id={slot.item.id}
      data-type={slot.item.type}
      data-face={drawable ? '' : undefined}
      data-holds={slot.contents.length > 0 ? '' : undefined}
      aria-label={label}
    >
      {/* The chassis: the ports drawn across it from the right, the
          label on it at the left, the select control at its edge. */}
      {drawable ? (
        <div className={styles['face-wrap']}>
          <DeviceFace
            geometry={computeDeviceFace(
              capacity ?? 0,
              portConnectors(slot.item),
              slot.item.details['templateLayout'],
              side,
            )}
            state={state}
            dimmed={(port) => portDimmed(slot.item, port)}
            highlight={highlight}
            hovered={hoveredPort}
            label={`${slot.item.name} ports`}
            align="center"
            onPortEnter={
              onPortEnter === undefined
                ? undefined
                : (port) => {
                    onPortEnter(slot.item.id, port);
                  }
            }
            onPortLeave={onPortLeave}
          />
        </div>
      ) : null}
      <div className={styles['header']}>
        <button
          type="button"
          className={styles['grip']}
          aria-label={`Drag ${slot.item.name}`}
          disabled={!draggable}
          {...attributes}
          {...listeners}
        >
          <Icon name="grip" size="0.9rem" />
        </button>
        <DeviceIcon
          type={slot.item.type}
          make={slot.item.make}
          model={slot.item.model}
          pictures={pictures}
          size="1rem"
          className={styles['kind']}
        />
        <span className={styles['identity']}>
          <Link className={styles['name']} href={nodeHref('item', slot.item.id)}>
            {slot.item.name}
          </Link>
          <span className={styles['facts']}>
            <span className={styles['position']}>{position}</span>
            <span className={styles['units']}>
              {slot.units}
              {t('rack_elevation.u')}
            </span>
            <span className={styles['type']}>{ITEM_TYPE_DEFINITIONS[slot.item.type].label}</span>
            {stackNote === '' ? null : <span className={styles['stack']}>{stackNote}</span>}
          </span>
        </span>
      </div>
      {onSelect === undefined ? null : (
        <button
          type="button"
          className={`${buttons['ghost'] ?? ''} ${buttons['icon'] ?? ''} ${buttons['small'] ?? ''} ${styles['settings'] ?? ''}`}
          aria-label={`Settings for ${slot.item.name}`}
          aria-pressed={selected}
          onClick={() => {
            onSelect(slot.item.id);
          }}
        >
          <Icon name="settings" size="1rem" />
        </button>
      )}
      {slot.contents.length > 0 ? (
        <ul className={styles['contents']} aria-label={`Inside ${slot.item.name}`}>
          {slot.contents.map((held) => (
            <li key={held.id}>
              <Link className={styles['chip']} href={nodeHref('item', held.id)}>
                <Icon name={itemIcon(held.type)} size="0.8rem" />
                {held.name}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const FACES: readonly ItemFace[] = ['front', 'back'];

/** A device on the elevation, for the shared hover card. */
const RACK_BLOCK = '[data-node-id]';

interface ReservationBand {
  readonly id: string;
  /** 1-based grid row from the top of the rack. */
  readonly top: number;
  readonly span: number;
  readonly reservation: RackReservation;
}

/**
 * Where each reservation is drawn in the elevation grid: its U range mapped to
 * rows from the top (unit U is row `rows - U + 1`), clamped to what the drawing
 * shows. A range wholly off the top or bottom of the rows is left out.
 */
function reservationBands(
  reservations: readonly RackReservation[],
  rows: number,
): ReservationBand[] {
  const bands: ReservationBand[] = [];
  for (const reservation of reservations) {
    const topRow = Math.max(1, rows - reservation.endUnit + 1);
    const bottomRow = Math.min(rows, rows - reservation.startUnit + 1);
    if (bottomRow >= topRow) {
      bands.push({ id: reservation.id, top: topRow, span: bottomRow - topRow + 1, reservation });
    }
  }
  return bands;
}

/** The union of two optional highlight sets, or undefined when both are empty. */
function mergeHighlight(
  a: ReadonlySet<number> | undefined,
  b: ReadonlySet<number> | undefined,
): ReadonlySet<number> | undefined {
  if (a === undefined || a.size === 0) {
    return b;
  }
  if (b === undefined || b.size === 0) {
    return a;
  }
  return new Set<number>([...a, ...b]);
}

export function RackElevation({
  units,
  numbering: from = 'bottom',
  items,
  side: sharedSide,
  onReorder,
  busy = false,
  index,
  connections,
  vlanPorts,
  reservations,
  selectedId,
  onSelect,
  onPlaceDevice,
  presets = [],
  pictures,
  stacks = [],
}: RackElevationProps) {
  const [side, setSide] = useState<ItemFace>('front');
  const [hover, setHover] = useState<Hover | null>(null);
  const [picking, setPicking] = useState(false);
  /** The block the pointer or the focus is on, and where it sits. */
  const [peekedPlace, setPeekedPlace] = useState<PeekPlace | null>(null);
  const mounted = items.filter((item) => item.parentItemId === null);
  const twoFaced = mounted.some((item) => item.face === 'back' || item.fullDepth);
  const shownSide = sharedSide ?? (twoFaced ? side : 'front');
  // One layout for the whole rack, both faces: a full-depth device sits at the
  // same units front and back, and each face draws only what is on it.
  const layout = rackLayout(units, items);
  const onFace = new Set(itemsOnFace(mounted, shownSide).map((item) => item.id));
  const faceSlots = layout.slots.filter((slot) => onFace.has(slot.item.id));
  const numbering = layoutNumbering(layout, from);
  const ids = faceSlots.map((slot) => slot.item.id);
  const mountedIds = layout.slots.map((slot) => slot.item.id);
  // Reservation bands are drawn only when the rack's true U numbers are known;
  // without a height a unit is only a row from the top, not a place a
  // reservation names. Each band spans its range in the same grid the blocks
  // use.
  const bands = units === null ? [] : reservationBands(reservations ?? [], layout.rows);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: DRAG_START_DISTANCE } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const draggable = onReorder !== undefined && !busy && ids.length > 1;
  const onDragEnd = (event: DragEndEvent) => {
    // A palette drag creates a new device; a block drag reorders.
    const pick = palettePickOf(String(event.active.id));
    if (pick !== null) {
      if (onPlaceDevice !== undefined) {
        const over = event.over?.id;
        onPlaceDevice(pick, over === undefined ? null : String(over));
      }
      return;
    }
    // The move is made in the whole rack's order, so a device on the other
    // face keeps its place relative to everything but the one moved.
    const next =
      event.over === null ? null : reorderedIds(mountedIds, event.active.id, event.over.id);
    if (next !== null && onReorder !== undefined) {
      onReorder(next);
    }
  };
  const scale = rackScale(layout.rows, from);
  // The free space at the bottom: a button that opens the same choices as the
  // palette, when the rack can be added to and has room left.
  const freePlace =
    onPlaceDevice !== undefined && layout.free > 0
      ? halfUnitRows(layout.used + 1, layout.free)
      : null;
  const gridStyle: CSSProperties & Record<'--rows' | '--half-rows', number> = {
    '--rows': layout.rows,
    '--half-rows': layout.rows * 2,
  };
  const traceable = index !== undefined && connections !== undefined;
  const chain =
    hover !== null && traceable
      ? chainPorts(connections, chainLinkIds(index, connections, hover.itemId, hover.port))
      : null;
  const onPortEnter = traceable
    ? (itemId: string, port: number) => {
        setHover({ itemId, port });
      }
    : undefined;
  const onPortLeave = traceable
    ? () => {
        setHover(null);
      }
    : undefined;

  // The same card the topology map shows, on the rack's blocks. It needs the
  // client's index and its links to say anything, so it is shown exactly where
  // the port-trace hover already is. The selected device has its settings open
  // beside the drawing, which say more than the card and hide nothing.
  const peeked =
    peekedPlace === null ||
    index === undefined ||
    connections === undefined ||
    (peekedPlace.target.kind === 'item' && peekedPlace.target.id === selectedId)
      ? null
      : peekAt(index, connections, peekedPlace.target);
  return (
    // The interactive parts of a block are its own link and buttons; this
    // wrapper only delegates hover and focus for them, so the shared hover
    // card can be placed against the elevation's box. Nothing here is
    // reachable or actionable in its own right.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- hover/focus delegation for the native <a> and <button> inside each block
    <div
      className={styles['elevation']}
      style={ELEVATION_STYLE}
      onMouseOver={(event) => {
        setPeekedPlace(traceable ? peekPlaceAt(event, RACK_BLOCK) : null);
      }}
      onMouseOut={() => {
        setPeekedPlace(null);
      }}
      onFocus={(event) => {
        setPeekedPlace(traceable ? peekPlaceAt(event, RACK_BLOCK) : null);
      }}
      onBlur={() => {
        setPeekedPlace(null);
      }}
    >
      {peeked === null || peekedPlace === null ? null : (
        <PeekCard peek={peeked} place={peekedPlace} />
      )}
      {twoFaced && sharedSide === undefined ? (
        <div className={styles['faces']}>
          <SegmentedControl
            label={t('rack_elevation.rack_face')}
            value={side}
            onChange={setSide}
            options={FACES.map((face) => ({ value: face, label: ITEM_FACE_LABELS[face] }))}
          />
        </div>
      ) : null}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        {onPlaceDevice === undefined ? null : (
          <RackPalette
            presets={presets}
            pictures={pictures}
            onPick={(pick) => {
              onPlaceDevice(pick, null);
            }}
          />
        )}
        {picking && onPlaceDevice !== undefined ? (
          <Sheet
            title={t('rack_elevation.add_to_the_rack')}
            onClose={() => {
              setPicking(false);
            }}
          >
            <RackPalette
              label={t('rack_elevation.add_to_the_rack')}
              whole
              presets={presets}
              pictures={pictures}
              onPick={(pick) => {
                setPicking(false);
                onPlaceDevice(pick, null);
              }}
            />
          </Sheet>
        ) : null}
        <div
          className={styles['rack']}
          style={gridStyle}
          data-overflow={layout.overflow > 0 ? '' : undefined}
        >
          {/* The blocks carry their U range in their own labels; the scale repeats it for the eye. */}
          <ol className={styles['numbers']} aria-hidden="true">
            {scale.map((mark) => (
              <li key={mark.unit} className={styles['number']}>
                {mark.label}
              </li>
            ))}
          </ol>
          <SortableContext items={ids} strategy={verticalListSortingStrategy}>
            <div
              className={styles['slots']}
              role="list"
              aria-label={t('rack_elevation.rack_elevation')}
            >
              {bands.map((band) => {
                const place = halfUnitRows(band.top, band.span);
                return (
                  <div
                    key={band.id}
                    role="listitem"
                    className={styles['reservation']}
                    style={{
                      gridRow: `${String(place.row)} / span ${String(place.span)}`,
                      gridColumn: 1,
                    }}
                    aria-label={`Reserved ${reservationRangeLabel(band.reservation, numbering)}: ${band.reservation.label}${band.reservation.owner === '' ? '' : ` for ${band.reservation.owner}`}`}
                  >
                    <span className={styles['reservation-tag']}>
                      {t('rack_elevation.reserved')}
                    </span>
                    <span className={styles['reservation-range']}>
                      {reservationRangeLabel(band.reservation, numbering)}
                    </span>
                    <span className={styles['reservation-label']}>{band.reservation.label}</span>
                  </div>
                );
              })}
              {faceSlots.map((slot) => (
                <Slot
                  side={shownSide}
                  key={slot.item.id}
                  slot={slot}
                  numbering={numbering}
                  draggable={draggable}
                  index={index}
                  connections={connections}
                  highlight={mergeHighlight(chain?.get(slot.item.id), vlanPorts?.get(slot.item.id))}
                  hoveredPort={hover?.itemId === slot.item.id ? hover.port : null}
                  onPortEnter={onPortEnter}
                  onPortLeave={onPortLeave}
                  selected={selectedId === slot.item.id}
                  onSelect={onSelect}
                  pictures={pictures}
                  stackNote={stackBadge(stacks, slot.item.id)}
                />
              ))}
              {freePlace === null ? null : (
                <div
                  role="listitem"
                  className={styles['free']}
                  style={{
                    gridRow: `${String(freePlace.row)} / span ${String(freePlace.span)}`,
                    gridColumn: 1,
                  }}
                >
                  <button
                    className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
                    type="button"
                    onClick={() => {
                      setPicking(true);
                    }}
                  >
                    <Icon name="plus" size="1rem" />
                    {t('rack_elevation.add_a_device_here')}
                    {layout.free}
                    {t('rack_elevation.u_free')}
                  </button>
                </div>
              )}
            </div>
          </SortableContext>
        </div>
      </DndContext>
      {traceable ? <PortStateKey /> : null}
      <p className={styles['note']}>
        {layout.used} {t('completeness.of')} {units ?? layout.rows}
        {t('rack_elevation.u_in_use')}
        {layout.overflow > 0 ? `; ${String(layout.overflow)}U more than the rack holds` : ''}
        {layout.free > 0 ? `; ${String(layout.free)}U free at the bottom` : ''}
        {layout.unsized > 0
          ? `; ${String(layout.unsized)} ${layout.unsized === 1 ? 'device has' : 'devices have'} no height set (drawn as 1U)`
          : ''}
        {units === null ? '; rack height not set' : ''}
        {draggable
          ? '. Drag a device by its grip, or press space and the arrow keys on the grip, to reorder.'
          : '.'}
        {units === null
          ? ' Positions are counted from the top; set the rack size for true U numbers.'
          : ''}
        {units !== null && from === 'top' ? ' Units are numbered from the top.' : ''}
      </p>
    </div>
  );
}
