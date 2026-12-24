// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { CABLE_TYPE_LABELS } from './cable.ts';
import {
  LABEL_LINE_HEIGHT,
  LABEL_LINE_POINTS,
  LABEL_NAME_POINTS,
  LABEL_PADDING_MM,
  MM_PER_INCH,
  POINTS_PER_INCH,
} from './constants.ts';
import { addressText } from './directions.ts';
import { commonRecord } from './i18n/index.ts';
import { isPanel, isRackOnly, ITEM_TYPE_DEFINITIONS, type ItemType } from './item-types.ts';
import { layoutNumbering, positionInRack, rackLayout, rackPositionLabel } from './rack-layout.ts';
import { PROPERTY_KIND_LABELS } from './schemas/property.ts';
import { walkRooms } from './tree.ts';
import type { CableDrop, DropOrigin } from './schemas/cable-drop.ts';
import type { NodeType } from './schemas/common.ts';
import type { Item } from './schemas/item.ts';
import type { PropertyTree } from './schemas/responses.ts';

// One label per thing worth a sticker at a property: the property itself, its
// rooms, its racks, the devices in them and in the rooms, the patch panels,
// and the runs. The labels page prints these (a QR code of the node's page
// beside the words) and the labels CSV lists the same rows, so a sheet and a
// labeler file agree.
//
// The property and room stickers are what make a scan-then-scan workflow
// possible: a technician scans the room's sticker by the door to open that
// room's page, then the device's to open the device — so a photo or a note is
// filed where they are standing without typing a name. Scan-to-find already
// resolves any of these codes (src/scan/node-url.ts): the room and the property
// are nodes like the rest, so nothing else had to change.

export const LABEL_KINDS = ['property', 'room', 'rack', 'device', 'panel', 'run'] as const;
export type LabelKind = (typeof LABEL_KINDS)[number];

export const LABEL_KIND_LABELS: Readonly<Record<LabelKind, string>> = commonRecord({
  property: 'label.label_kind.property',
  room: 'label.label_kind.room',
  rack: 'label.label_kind.rack',
  device: 'label.label_kind.device',
  panel: 'label.label_kind.panel',
  run: 'label.label_kind.run',
});

/**
 * What a fresh labels page selects: the things that get a sticker on install
 * day. Rooms are in, so the scan-the-room-then-the-device path works from the
 * first sheet; the property's own single sticker is asked for rather than
 * printed by default, since one door needs one label rather than a sheet.
 */
export const DEFAULT_LABEL_KINDS: readonly LabelKind[] = ['room', 'rack', 'device', 'panel'];

/** What one room's labels page can print: everything but the property's own sticker. */
export const ROOM_LABEL_KINDS: readonly LabelKind[] = LABEL_KINDS.filter(
  (kind) => kind !== 'property',
);

/** What one rack's labels page can print. */
export const RACK_LABEL_KINDS: readonly LabelKind[] = ['rack', 'device', 'panel'];

/** How the path on a label separates its parts. */
export const LABEL_PATH_SEPARATOR = ' › ';

export interface LabelRow {
  readonly kind: LabelKind;
  readonly nodeType: NodeType;
  readonly id: string;
  readonly name: string;
  /** The rack, the device's type, or the run's cable type, as words. */
  readonly type: string;
  /** property › room › rack: where the thing is. */
  readonly path: string;
  /** The rack the row sits in (the rack itself for a rack row), or null in a room. */
  readonly rackId: string | null;
  /**
   * The facts a label may also carry when the person asks for them, each ''
   * where the node has none: the short ID, a device's serial and IP address, a
   * run's cable ID and where its far end lands.
   */
  readonly identifier: string;
  readonly serial: string;
  readonly ipAddress: string;
  readonly cableId: string;
  readonly farEnd: string;
}

/** What a row carries beyond its kind, name, and place: none of the optional facts. */
const NO_FACTS = { identifier: '', serial: '', ipAddress: '', cableId: '', farEnd: '' } as const;

/** Whether a device gets a label: a rack-only part (a shelf, a blank) does not, a patch panel does. */
export function takesLabel(type: ItemType): boolean {
  return isPanel(type) || !isRackOnly(type);
}

function itemKind(item: Item): LabelKind | null {
  if (!takesLabel(item.type)) {
    return null;
  }
  return isPanel(item.type) ? 'panel' : 'device';
}

function itemRow(item: Item, path: string, rackId: string | null): LabelRow | null {
  const kind = itemKind(item);
  return kind === null
    ? null
    : {
        kind,
        nodeType: 'item',
        id: item.id,
        name: item.name,
        type: ITEM_TYPE_DEFINITIONS[item.type].label,
        path,
        rackId,
        ...NO_FACTS,
        identifier: item.identifier,
        serial: item.serial,
        ipAddress: item.ipAddress,
      };
}

/**
 * Every label a property offers, in tree order: the property's own sticker,
 * then per room its sticker, its racks and what they hold, its devices, and
 * its runs. The order is the order a technician walks the site, so a printed
 * sheet comes off the printer in the order the stickers are applied.
 */
export function labelRows(property: PropertyTree): LabelRow[] {
  return [
    {
      kind: 'property',
      nodeType: 'property',
      id: property.property.id,
      name: property.property.name,
      type: PROPERTY_KIND_LABELS[property.property.kind],
      // A property has nothing above it inside its own sheet; its address is
      // what tells one site's sticker from another's.
      path: addressText(property.property),
      rackId: null,
      ...NO_FACTS,
      identifier: property.property.identifier,
    },
    ...roomRows(property, () => true),
  ];
}

/** One room's labels and those of the rooms inside it: its sticker, its racks, devices, and runs. */
export function roomLabelRows(property: PropertyTree, roomId: string): LabelRow[] {
  const inside = roomIdsUnder(property, roomId);
  return roomRows(property, (id) => inside.has(id));
}

/** The room and every room inside it, however deep. */
function roomIdsUnder(property: PropertyTree, roomId: string): ReadonlySet<string> {
  const inside = new Set<string>();
  // A room is visited before the rooms in it, so its parent is already known.
  walkRooms(property.rooms, property.property.id, ({ room }, { parentId }) => {
    if (room.id === roomId || (parentId !== null && inside.has(parentId))) {
      inside.add(room.id);
    }
  });
  return inside;
}

/** The labels of every room `wanted` accepts, each path still read from the property down. */
function roomRows(property: PropertyTree, wanted: (roomId: string) => boolean): LabelRow[] {
  const names = nodeNamesOf(property);
  const rows: LabelRow[] = [];
  const push = (row: LabelRow | null) => {
    if (row !== null) {
      rows.push(row);
    }
  };
  walkRooms(property.rooms, property.property.id, (room, context) => {
    if (!wanted(room.room.id)) {
      return;
    }
    const roomPath = [property.property.name, ...context.path].join(LABEL_PATH_SEPARATOR);
    // The room's own sticker, by its door: scan it, then scan the device, and
    // the device is filed in the room the technician is standing in. The path
    // names the room's container, which is the property or its parent room, so
    // a sub-room's sticker says which room it is inside.
    rows.push({
      kind: 'room',
      nodeType: 'room',
      id: room.room.id,
      name: room.room.name,
      type: room.room.floor === '' ? 'Room' : `Room · floor ${room.room.floor}`,
      path: [property.property.name, ...context.path.slice(0, -1)].join(LABEL_PATH_SEPARATOR),
      rackId: null,
      ...NO_FACTS,
      identifier: room.room.identifier,
    });
    for (const rack of room.racks) {
      rows.push({
        kind: 'rack',
        nodeType: 'rack',
        id: rack.rack.id,
        name: rack.rack.name,
        type: 'Rack',
        path: roomPath,
        rackId: rack.rack.id,
        ...NO_FACTS,
        identifier: rack.rack.identifier,
      });
      const rackPath = `${roomPath}${LABEL_PATH_SEPARATOR}${rack.rack.name}`;
      // A device's sticker ends with where in the rack it sits, in the rack's
      // own numbering, so the label and the rail say the same U. A rack with no
      // height has no true U numbers to print, so it gets none.
      const layout = rackLayout(rack.rack.units, rack.items);
      const numbering = layoutNumbering(layout, rack.rack.numbering);
      for (const item of rack.items) {
        const position = positionInRack(layout, item.id);
        const where =
          position === null || rack.rack.units === null
            ? rackPath
            : `${rackPath}${LABEL_PATH_SEPARATOR}${rackPositionLabel(position, numbering)}`;
        push(itemRow(item, where, rack.rack.id));
      }
    }
    for (const item of room.items) {
      push(itemRow(item, roomPath, null));
    }
    for (const drop of room.drops) {
      rows.push({
        kind: 'run',
        nodeType: 'drop',
        id: drop.id,
        name: drop.label,
        type: CABLE_TYPE_LABELS[drop.cableType],
        path: roomPath,
        rackId: null,
        ...NO_FACTS,
        identifier: drop.identifier,
        cableId: drop.cableId,
        farEnd: endText(drop.toNode, '', names),
      });
    }
  });
  return rows;
}

/** One device or patch-panel label row, or null for rack-only parts (shelves, blanks). */
export function singleItemLabelRow(
  item: Item,
  path: string,
  rackId: string | null = item.rackId,
): LabelRow | null {
  return itemRow(item, path, rackId);
}

/** The rack's own label and one per device and panel in it. */
export function rackLabelRows(property: PropertyTree, rackId: string): LabelRow[] {
  return labelRows(property).filter((row) => row.rackId === rackId);
}

/** One device or patch-panel label from the property tree, carrying its rack U when mounted. */
export function itemLabelRows(property: PropertyTree, itemId: string): LabelRow[] {
  return labelRows(property).filter((row) => row.nodeType === 'item' && row.id === itemId);
}

// Wire labels for both ends of a run: each run gets two flags, one per end, and
// each flag carries the run's cable ID and where its far end lands. A flag
// wrapped near a jack tells a technician the ID and where the cable goes
// without tracing it.

/** Which end of a run a wire flag is for. */
export const WIRE_LABEL_ENDS = ['near', 'far'] as const;
export type WireLabelEnd = (typeof WIRE_LABEL_ENDS)[number];

export const WIRE_LABEL_END_LABELS: Readonly<Record<WireLabelEnd, string>> = commonRecord({
  near: 'label.wire_label_end.near',
  far: 'label.wire_label_end.far',
});

export interface WireLabel {
  /** Unique per flag: the run id and which end, so two flags never share a key. */
  readonly id: string;
  /** The run's page, so a QR on the flag opens it. */
  readonly dropId: string;
  readonly cableId: string;
  readonly runLabel: string;
  readonly end: WireLabelEnd;
  /** "→ Core switch port 3": where the other end of the run lands. */
  readonly toText: string;
  /** property › room: where the run is filed. */
  readonly path: string;
}

/** Every node's name in a property, so a run's ends can be named on its flags and tester exports. */
export function nodeNamesOf(property: PropertyTree): Map<string, string> {
  const names = new Map<string, string>();
  walkRooms(property.rooms, property.property.id, (room) => {
    names.set(room.room.id, room.room.name);
    for (const item of room.items) {
      names.set(item.id, item.name);
    }
    for (const rack of room.racks) {
      names.set(rack.rack.id, rack.rack.name);
      for (const item of rack.items) {
        names.set(item.id, item.name);
      }
    }
  });
  return names;
}

/** "→ Core switch port 3", "→ Rack 1 patch panel" (free text), or '' when nowhere is set. */
function endText(node: DropOrigin | null, freeText: string, names: Map<string, string>): string {
  if (node !== null) {
    const name = names.get(node.id) ?? 'a removed node';
    return `→ ${name}${node.port === null ? '' : ` port ${String(node.port)}`}`;
  }
  return freeText === '' ? '' : `→ ${freeText}`;
}

/**
 * A flag for each end of every run in a property (or of one run when `dropId`
 * is given): the near-end flag names where the far end lands, and the far-end
 * flag names where the near end comes from, so each sticker points onward.
 */
export function wireLabelRows(property: PropertyTree, dropId?: string): WireLabel[] {
  const names = nodeNamesOf(property);
  const labels: WireLabel[] = [];
  walkRooms(property.rooms, property.property.id, (room, context) => {
    const path = [property.property.name, ...context.path].join(LABEL_PATH_SEPARATOR);
    for (const drop of room.drops) {
      if (dropId !== undefined && drop.id !== dropId) {
        continue;
      }
      labels.push(
        flag(drop, 'near', endText(drop.toNode, '', names), path),
        flag(drop, 'far', endText(drop.fromNode, drop.fromLocationText, names), path),
      );
    }
  });
  return labels;
}

function flag(drop: CableDrop, end: WireLabelEnd, toText: string, path: string): WireLabel {
  return {
    id: `${drop.id}:${end}`,
    dropId: drop.id,
    cableId: drop.cableId,
    runLabel: drop.label,
    end,
    toText,
    path,
  };
}

// Label stock and what each label says. A stock is either a sheet of die-cut
// labels — a page with a grid at fixed margins — or a roll (labeler tape,
// thermal labels) where every label is a page of its own. The geometry is the
// maker's datasheet, in millimeters, so the print CSS can put every label
// exactly on its die cut; the US stocks' inches are converted. A label always
// shows its name; the lines under it are the person's choice, and a stock only
// has room for so many: what does not fit is left off and said so, never
// squeezed below a readable size.

export const LABEL_STOCK_IDS = [
  'avery-5160',
  'avery-l7160',
  'avery-l7651',
  'tape-12',
  'tape-18',
  'tape-24',
  'thermal-2x1',
] as const;
export type LabelStockId = (typeof LABEL_STOCK_IDS)[number];
export const DEFAULT_LABEL_STOCK: LabelStockId = 'avery-5160';

interface StockShape {
  /** What the stock picker calls it. */
  readonly name: string;
  /** The named @page rule in LabelsPage.module.css that sizes its printed page. */
  readonly page: string;
  readonly labelWidthMm: number;
  readonly labelHeightMm: number;
}

/** A page of die-cut labels in a grid. */
export interface SheetStock extends StockShape {
  readonly kind: 'sheet';
  readonly pageWidthMm: number;
  readonly pageHeightMm: number;
  readonly columns: number;
  readonly rows: number;
  readonly marginTopMm: number;
  readonly marginLeftMm: number;
  readonly columnGapMm: number;
  readonly rowGapMm: number;
}

/** A roll or a tape: one label to a page, the page the label's own size. */
export interface RollStock extends StockShape {
  readonly kind: 'roll';
  /** What the printed list is called: "Tape labels", "Thermal labels". */
  readonly list: string;
}

export type LabelStock = SheetStock | RollStock;

/** Both A4 Avery sheets share the page and the 2.54 mm gutter between columns. */
const A4 = { pageWidthMm: 210, pageHeightMm: 297, columnGapMm: 2.54, rowGapMm: 0 } as const;

export const LABEL_STOCKS: Readonly<Record<LabelStockId, LabelStock>> = {
  // Three columns of ten on a Letter page (8.5 × 11 in), each 2.625 × 1 in,
  // 0.5 in above and below, 0.1875 in either side, 0.125 in between columns,
  // no gap between rows; the datasheet's inches, written here in mm.
  'avery-5160': {
    kind: 'sheet',
    name: 'Letter sheet: Avery 5160, 30 per page',
    page: 'letter-sheet',
    pageWidthMm: 215.9,
    pageHeightMm: 279.4,
    columns: 3,
    rows: 10,
    labelWidthMm: 66.675,
    labelHeightMm: MM_PER_INCH,
    marginTopMm: 12.7,
    marginLeftMm: 4.7625,
    columnGapMm: 3.175,
    rowGapMm: 0,
  },
  // 21 per A4 page: 63.5 × 38.1 mm, 15.15 mm top margin, 66.04 mm column pitch.
  'avery-l7160': {
    kind: 'sheet',
    name: 'A4 sheet: Avery L7160, 21 per page',
    page: 'a4-sheet',
    ...A4,
    columns: 3,
    rows: 7,
    labelWidthMm: 63.5,
    labelHeightMm: 38.1,
    marginTopMm: 15.15,
    marginLeftMm: 7.21,
  },
  // 65 per A4 page: 38.1 × 21.2 mm, 10.7 mm top margin, 40.64 mm column pitch.
  'avery-l7651': {
    kind: 'sheet',
    name: 'A4 sheet: Avery L7651, 65 per page',
    page: 'a4-sheet',
    ...A4,
    columns: 5,
    rows: 13,
    labelWidthMm: 38.1,
    labelHeightMm: 21.2,
    marginTopMm: 10.7,
    marginLeftMm: 4.67,
  },
  // Labeler tape: as tall as the tape is wide, a fixed length per width so a
  // labeler's custom paper size can be set to match once.
  'tape-12': {
    kind: 'roll',
    name: 'Tape: 12 mm',
    page: 'tape-12',
    list: 'Tape labels',
    labelWidthMm: 50,
    labelHeightMm: 12,
  },
  'tape-18': {
    kind: 'roll',
    name: 'Tape: 18 mm',
    page: 'tape-18',
    list: 'Tape labels',
    labelWidthMm: 60,
    labelHeightMm: 18,
  },
  'tape-24': {
    kind: 'roll',
    name: 'Tape: 24 mm',
    page: 'tape-24',
    list: 'Tape labels',
    labelWidthMm: 70,
    labelHeightMm: 24,
  },
  // A direct-thermal roll of 2 × 1 in labels (Zebra, DYMO, Brother QL die-cut).
  'thermal-2x1': {
    kind: 'roll',
    name: 'Thermal roll: 2 × 1 in',
    page: 'thermal-2x1',
    list: 'Thermal labels',
    labelWidthMm: 50.8,
    labelHeightMm: MM_PER_INCH,
  },
};

/** How many labels one printed page holds: the grid on a sheet, one on a roll. */
export function labelsPerPage(stock: LabelStock): number {
  return stock.kind === 'sheet' ? stock.columns * stock.rows : 1;
}

/** The rows cut into printed pages, in order. */
export function pagesOf<T>(rows: readonly T[], stock: LabelStock): T[][] {
  const size = labelsPerPage(stock);
  const pages: T[][] = [];
  for (let at = 0; at < rows.length; at += size) {
    pages.push(rows.slice(at, at + size));
  }
  return pages;
}

/** The height one line of `points` type takes, in mm. */
function lineMm(points: number): number {
  return (points / POINTS_PER_INCH) * MM_PER_INCH * LABEL_LINE_HEIGHT;
}

/** How many lines fit under the name line inside the label's padding. */
export function detailLineCapacity(stock: LabelStock): number {
  const free = stock.labelHeightMm - 2 * LABEL_PADDING_MM - lineMm(LABEL_NAME_POINTS);
  return Math.max(0, Math.floor(free / lineMm(LABEL_LINE_POINTS)));
}

/** What a label can say under its name, in the order the lines are printed. */
export const LABEL_FIELDS = [
  'type',
  'path',
  'identifier',
  'serial',
  'ipAddress',
  'cableId',
  'farEnd',
] as const;
export type LabelField = (typeof LABEL_FIELDS)[number];

export const LABEL_FIELD_LABELS: Readonly<Record<LabelField, string>> = commonRecord({
  type: 'label.label_field.type',
  path: 'label.label_field.path',
  identifier: 'label.label_field.identifier',
  serial: 'label.label_field.serial',
  ipAddress: 'label.label_field.ipaddress',
  cableId: 'label.label_field.cableid',
  farEnd: 'label.label_field.farend',
});

/** What a fresh labels page puts under the name: the lines a label always had, and where a run goes. */
export const DEFAULT_LABEL_FIELDS: readonly LabelField[] = ['type', 'path', 'farEnd'];

/** The words a line starts with where its value alone would not say what it is. */
const FIELD_PREFIXES: Readonly<Partial<Record<LabelField, string>>> = {
  serial: 'S/N ',
  ipAddress: 'IP ',
  cableId: 'Cable ',
};

/** Every optional fact a label might print, '' where the node has none. */
export type LabelFacts = Readonly<Record<LabelField, string>>;

export interface LabelLine {
  readonly field: LabelField;
  readonly text: string;
}

export interface LabelLines {
  readonly lines: readonly LabelLine[];
  /** Chosen facts the label has but no room for on this stock. */
  readonly leftOff: readonly LabelField[];
}

function detailLineText(facts: LabelFacts, field: LabelField): string {
  return `${FIELD_PREFIXES[field] ?? ''}${facts[field]}`;
}

/** Every chosen non-empty detail line in display order, unclipped (reused by vendor label CSV exports). */
export function detailLines(facts: LabelFacts, chosen: readonly LabelField[]): LabelLine[] {
  return LABEL_FIELDS.filter((field) => chosen.includes(field) && facts[field] !== '').map(
    (field) => ({ field, text: detailLineText(facts, field) }),
  );
}

/**
 * The lines under a label's name: each chosen field the node has, in the
 * fixed order above, up to what the stock has room for. A field the node
 * lacks takes no line; one that does not fit is named in `leftOff`.
 */
export function labelLines(
  facts: LabelFacts,
  chosen: readonly LabelField[],
  stock: LabelStock,
): LabelLines {
  const wanted = LABEL_FIELDS.filter((field) => chosen.includes(field) && facts[field] !== '');
  const capacity = detailLineCapacity(stock);
  return {
    lines: wanted.slice(0, capacity).map((field) => ({
      field,
      text: detailLineText(facts, field),
    })),
    leftOff: wanted.slice(capacity),
  };
}

/** A wire flag's facts: which end it is as its type, and where the other end lands. */
export function wireLabelFacts(flag: WireLabel): LabelFacts {
  return {
    type: WIRE_LABEL_END_LABELS[flag.end],
    path: flag.path,
    identifier: '',
    serial: '',
    ipAddress: '',
    cableId: '',
    farEnd: flag.toText,
  };
}
