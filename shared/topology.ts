// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type CableType, DROP_COLOR_HEX, type DropStatus } from './cable.ts';
import { sideOf } from './connections.ts';
import { commonRecord } from './i18n/index.ts';
import { ICON_PATHS, type IconName, ITEM_ICONS } from './icons.ts';
import { broadcastWlanIds, isPanel, type ItemType, joinedWlanId } from './item-types.ts';
import { isInSubnet, parseSubnet, type Subnet } from './network.ts';
import { portGroupRole } from './port-groups.ts';
import {
  CONNECTION_MEDIA,
  CONNECTION_MEDIUM_LABELS,
  type Connection,
  type ConnectionMedium,
} from './schemas/connection.ts';
import { modelKey } from './schemas/item-preset.ts';
import { stackMembers } from './switch-stacks.ts';
import { glyphEms } from './text-width.ts';
import { itemsIn, walkProperties } from './tree.ts';
import { isWanList } from './wan.ts';
import { CABLE_TYPE_HEX, cableTypeLegend } from './wiring-colors.ts';
import type { Item } from './schemas/item.ts';
import type { PortGroup } from './schemas/port-group.ts';
import type { ClientTree, PropertyTree, RoomTree } from './schemas/responses.ts';
import type { TopologyPosition, TopologyPositions } from './schemas/topology-view.ts';

// The topology map as a hierarchy, the way a network controller draws it:
// the internet at the top (the modem's ISP), then the gateway, switches,
// patch panels, access points, and every device beneath the one it links
// to, wireless links dashed. Pure and deterministic: the same tree and
// links always give the same picture, so the page, the report, and the
// tests share one drawing. Devices that are not linked to anything sit in
// a row of their own at the bottom.

export interface TopologyNode {
  readonly id: string;
  readonly kind: 'device' | 'isp' | 'run';
  readonly label: string;
  /** Beneath the name: the IP address when set, else the room. */
  readonly sub: string;
  readonly icon: IconName | null;
  /**
   * The model's product picture as a data URI, drawn in place of the icon; null
   * for a device whose model has none, which keeps its icon. A data URI rather
   * than an address, so the downloaded SVG and the PNG drawn from it carry the
   * picture — neither can fetch one.
   */
  readonly picture: string | null;
  /** A run's own color, for a spare run's square. */
  readonly color: string | null;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface TopologyEdge {
  readonly id: string;
  /** The parent in the hierarchy (or, for a link outside the tree, either end). */
  readonly from: string;
  readonly to: string;
  readonly medium: ConnectionMedium;
  readonly label: string;
  /** The run the link travels over, so the label can open it. */
  readonly dropId: string | null;
  /** The run's chosen color; null draws the medium's color. */
  readonly color: string | null;
  /**
   * The dash the line is drawn with; null takes the medium's own. Set on the
   * signal-flow map, where the dash says the signal family rather than the
   * medium, so the diagram reads without color too.
   */
  readonly dash: string | null;
  /** Part of the hierarchy (drawn as a bus below its parent) rather than an extra link. */
  readonly tree: boolean;
  /**
   * The bus the line hangs from when its parent's devices are laid out in rows:
   * the row's bus, and where the trunk that joins the rows' buses runs down
   * beside them. Absent, the line hangs from the one bus beneath its parent.
   */
  readonly bus?: { readonly x: number; readonly y: number };
}

/** One swimlane of the layer-3 map: a subnet and the band it is drawn in. */
export interface TopologyLane {
  readonly id: string;
  /** "20 · Cameras" and the subnet beneath it. */
  readonly label: string;
  readonly sub: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * A boundary drawn round the devices that belong together: the devices of one
 * room, or a device and the unmanaged things hanging off its ports. Drawn
 * behind the map, so it groups without hiding.
 */
export interface TopologyGroup {
  readonly id: string;
  readonly kind: 'room' | 'children';
  /** The room's name, or "Off <device>" for a device's own children. */
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /**
   * Where the name is written: the start of the words and their baseline,
   * chosen clear of the lines that run into the boundary. Absent, the name sits
   * in the top-left corner of the boundary's head.
   */
  readonly labelX?: number;
  readonly labelY?: number;
}

/** A row of the map's key: a color and what it stands for. */
export interface LegendRow {
  readonly label: string;
  readonly color: string;
  /** The SVG dash array the line is drawn with; absent or '' is a solid line. */
  readonly dash?: string;
}

/** A row of the network map's key: a medium's color and the dash it draws in. */
export interface MediumLegendRow extends LegendRow {
  readonly medium: ConnectionMedium;
  readonly dash: string;
}

/**
 * The network map's key. The page used to repeat all eleven colors and dash
 * styles in its own stylesheet, by hand, because CSS cannot read a TypeScript
 * constant; it reads them from here instead, so the key and the lines it
 * explains cannot drift apart.
 */
export function mediumLegend(): MediumLegendRow[] {
  return CONNECTION_MEDIA.map((medium) => ({
    medium,
    label: CONNECTION_MEDIUM_LABELS[medium],
    color: MEDIUM_STROKE[medium],
    dash: MEDIUM_DASH[medium],
  }));
}

export interface Topology {
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly nodes: readonly TopologyNode[];
  readonly edges: readonly TopologyEdge[];
  /** The map's key: the cable types drawn (wiring map) or the media (network map). */
  readonly legend: readonly LegendRow[];
  /** Links with an end outside the drawn scope (another property, say). */
  readonly hidden: number;
  /** Links between drawn devices left out by the medium filter. */
  readonly filtered: number;
  /** Devices that link to nothing, shown in a row of their own at the bottom. */
  readonly unlinked: number;
  /** Spare runs drawn in their own row. */
  readonly spares: number;
  /** The subnets drawn as bands, on the layer-3 map; absent on the physical map. */
  readonly lanes?: readonly TopologyLane[];
  /**
   * Room boundaries and off-port groups, drawn behind the map. Absent on the
   * layer-3 map, where the subnet bands already group.
   */
  readonly groups?: readonly TopologyGroup[];
}

/**
 * What a run's line is drawn by: the medium (network map), the cable type
 * (wiring map), or the signal family it carries (the signal-flow, interconnect
 * diagram).
 */
export type TopologyColorBy = 'medium' | 'cableType' | 'signal';

export interface TopologyOptions {
  /** One property, or null for the whole client. */
  readonly propertyId?: string | null;
  /** Rooms to draw (with what nests in them); empty means every room. */
  readonly roomIds?: readonly string[];
  /** Link media to draw; empty means every medium. */
  readonly media?: readonly ConnectionMedium[];
  /** Hide patch panels and draw the device-to-device links that run through them. */
  readonly passthrough?: boolean;
  /** Run states to draw; empty means active links and spare runs alike. */
  readonly runStates?: readonly DropStatus[];
  /**
   * How a run's line is colored. 'medium' (the default) is the network map:
   * blue cable, amber fiber, mesh and VPN their own. 'cableType' is the
   * wiring map: each cable category its own color, with a legend.
   */
  readonly colorBy?: TopologyColorBy;
  /**
   * The client's WLANs, so a wireless join reads as the network it is on. The
   * join itself is what the two devices recorded — an access point broadcasting
   * a WLAN and a device whose wireless port named it — so the link is drawn
   * either way; without the table it is labeled "Wi-Fi".
   */
  readonly wlans?: readonly { readonly id: string; readonly ssid: string }[];
  /**
   * A manual layout, by node id: where a device was dragged to. A node the
   * object does not name keeps the place the automatic layout gave it, and the
   * sheet grows to hold whatever was moved outside it, so one arranged device
   * never hides the rest of the map.
   */
  readonly positions?: TopologyPositions;
  /**
   * Product pictures by model key, as data URIs: a device whose make and model
   * name one is drawn with it instead of its type icon. Data URIs, not
   * addresses, because the drawing is downloaded as a file and painted onto a
   * canvas for the PNG, neither of which fetches anything.
   */
  readonly pictures?: ReadonlyMap<string, string>;
}

const NODE_W = 124;
const ICON_BOX = 40;
const NODE_H = 72;
const H_GAP = 20;
/**
 * Between a parent's row and its children's. Fourteen more than it was: a
 * link's words under the bus sat a few units above the top edge of the boundary
 * round the row beneath, and read as written on it; the band now holds two
 * lines of words clear of that edge.
 */
const LEVEL_GAP = 74;
/**
 * How far below its parent a bus runs: a third of the way down rather than
 * half, so the band between the bus and the next row holds a link's words above
 * the boundary a room draws round that row — at half way the boundary's top
 * edge struck through them.
 */
const BUS_DROP = 20;
const TREE_GAP = 48;
const MARGIN = 24;
const UNLINKED_GAP = 44;
/**
 * Between two rows of unlinked devices or spare runs: room for the boundary
 * of the row below to write its name without overlapping the row above.
 */
const ROW_GAP = 36;
const CAPTION_H = 18;
const LABEL_MAX = 18;
/** A device's name: its type size, and how far it may run — its width and most of the gap to the next. */
const NAME_SIZE = 12;
/** The air kept between two neighbors' names, each at its longest. */
const NAME_AIR = 4;
const NAME_ROOM = NODE_W + H_GAP - NAME_AIR;
/** The names are semibold, a little wider than the regular glyphs `glyphEms` estimates. */
const NAME_BOLD_EM = 1.05;
const UNLINKED_MIN_COLUMNS = 4;
/** Text placement inside a node and beside a link, in SVG units. */
const ICON_INSET = 8;
const NAME_BASELINE = 14;
const SUB_BASELINE = 27;
const LINK_LABEL_OFFSET = 6;
/** A link's words just under its bus: above the band a room writes its name in. */
const LINK_LABEL_UNDER_BUS = 10;
/** A second line of links' words, under the first, for words the first had no room for. */
const LINK_LABEL_SECOND_LINE = 11;
/**
 * A link's words: a unit larger than they were, since "Fit" now shows the whole
 * map and draws it smaller than it did.
 */
const LINK_LABEL_SIZE = 10;
/** The halo round a link's words, in the ground beneath them, so a line under them breaks. */
const LINK_LABEL_HALO = 3;
/** A room's name along the top of its boundary. */
const GROUP_LABEL_SIZE = 11;
/** The halo round a room's name that lifts it off a line passing under it. */
const GROUP_LABEL_HALO = 4;
/**
 * How far either side of a line its ink is kept clear of words: half its 2-unit
 * stroke and a unit of air, so a name is never written over a drop line. A
 * boundary's own dashed outline is finer, and keeps half of that.
 */
const LINE_INK = 2;
const OUTLINE_INK = 1;
/** How far a line's ink rises above its baseline, and drops below it. */
const TEXT_ASCENT_EM = 0.8;
const TEXT_DESCENT_EM = 0.25;
const CAPTION_OFFSET = 6;
/** One line of caption text: two baselines closer than this print over each other. */
const CAPTION_LINE_HEIGHT = 14;
/** Invisible stroke around a run's line so it can be tapped. */
const HIT_WIDTH = 14;
/**
 * The key band at the foot of the map: the height of one line of it, and the
 * geometry of one entry — a swatch drawn as the line it stands for (its own
 * dash), its name, and the space before the next entry. Entries flow along the
 * line and wrap to another when the map is too narrow for them all.
 */
const LEGEND_H = 30;
const LEGEND_SWATCH = 28;
const LEGEND_SWATCH_H = 3;
const LEGEND_ENTRY_GAP = 24;
const LEGEND_TEXT_GAP = 6;
const LEGEND_TEXT_BASELINE = 4;
const LEGEND_TEXT_SIZE = 11;
/**
 * How far a map may be scaled: "Fit" enlarges it up to half again its own size,
 * so a small network fills a wide screen without its words turning
 * poster-sized. It has no floor: a large map is shown whole (`fitScale`).
 */
export const TOPOLOGY_FIT_MAX = 1.5;

/** Rack furniture and fittings never appear; patch panels only when not passed through. */
const NEVER_DRAWN: ReadonlySet<ItemType> = new Set<ItemType>([
  'blank_panel',
  'shelf',
  'drawer',
  'cable_manager',
  'power_strip',
]);

/** Where a device tends to sit in the hierarchy: lower ranks go up and left. */
export const TOPOLOGY_RANK: Readonly<Record<ItemType, number>> = {
  modem_ont: 0,
  router: 1,
  firewall: 2,
  switch: 3,
  patch_panel: 4,
  wall_patch_panel: 4,
  // A converter and a splitter sit in the run beside the panels they patch into.
  media_converter: 4,
  splitter: 4,
  access_point: 5,
  controller: 6,
  server_nas: 6,
  nvr: 6,
  camera: 7,
  computer: 7,
  laptop: 7,
  screen: 7,
  printer_3d: 7,
  phone: 7,
  printer: 7,
  outlet: 7,
  // A security or life-safety panel sits with the other head-end gear; the
  // reader, strike, and horn hang off it as endpoints.
  access_control_panel: 6,
  intrusion_panel: 6,
  fire_panel: 6,
  reader: 7,
  door_strike: 7,
  horn_strobe: 7,
  // AV and control endpoints hang off their amplifier, receiver, or controller
  // the way a camera hangs off its switch.
  amplifier: 6,
  receiver: 6,
  projector: 7,
  speaker: 7,
  keypad: 7,
  thermostat: 7,
  sensor: 7,
  ups: 8,
  pdu: 8,
  other: 9,
  blank_panel: 10,
  shelf: 10,
  drawer: 10,
  cable_manager: 10,
  power_strip: 10,
};

/**
 * Every medium draws in its own color and its own dash, so a printed map in one
 * ink still tells them apart.
 *
 * Each value is a mid-tone, the rule `CABLE_TYPE_HEX` already keeps: a link
 * color means the same thing in both themes, so it cannot be themed, and it
 * therefore has to read on the light ground of a printed map and on the dark
 * ground of a dark-theme screen alike. Speaker wire and RS-232 were a dark
 * brown and a slate that disappeared on the dark ground; they are now the same
 * hues at a readable weight.
 */
const MEDIUM_STROKE: Readonly<Record<ConnectionMedium, string>> = {
  cable: '#2457d6',
  fiber: '#d97706',
  mesh: '#7c3aed',
  vpn: '#059669',
  hdmi: '#be123c',
  sdi: '#0f766e',
  audio: '#4d7c0f',
  speaker: '#a1662f',
  rs232: '#64748b',
  ir: '#db2777',
  relay: '#0891b2',
};
const MEDIUM_DASH: Readonly<Record<ConnectionMedium, string>> = {
  cable: '',
  fiber: '8 4',
  mesh: '4 4',
  vpn: '2 4',
  hdmi: '6 3',
  sdi: '10 2 2 2',
  audio: '3 3',
  speaker: '1 4',
  rs232: '8 2 1 2',
  ir: '2 2',
  relay: '5 2 1 2',
};
// The signal-flow and interconnect diagram: the same hierarchy of devices, with
// every link drawn by the kind of signal it carries rather than by the medium
// it is made of — which is how an AV drawing reads, where a source, a switcher,
// and a display are joined by picture, sound, and control rather than by cable
// type.

/** The families a signal-flow diagram tells apart. */
export const SIGNAL_FAMILIES = ['video', 'audio', 'control', 'network'] as const;
export type SignalFamily = (typeof SIGNAL_FAMILIES)[number];

export const SIGNAL_FAMILY_LABELS: Readonly<Record<SignalFamily, string>> = commonRecord({
  video: 'label.signal_family.video',
  audio: 'label.signal_family.audio',
  control: 'label.signal_family.control',
  network: 'label.signal_family.network',
});

/** Each family's line: a color and a dash, so the diagram reads without color. */
const SIGNAL_LINE: Readonly<Record<SignalFamily, { stroke: string; dash: string }>> = {
  video: { stroke: '#c026d3', dash: '10 4' },
  audio: { stroke: '#ea580c', dash: '4 4' },
  control: { stroke: '#0f766e', dash: '2 3' },
  network: { stroke: '#2457d6', dash: '' },
};

/** What a medium this table does not name is drawn with, and called in the key. */
const SIGNAL_NEUTRAL = { stroke: '#57606a', dash: '6 3 2 3' } as const;
const SIGNAL_OTHER_LABEL = 'Other';

/**
 * Which signal family each link medium carries. This is the one table the
 * signal-flow map is keyed on: a medium added to `CONNECTION_MEDIA` is picked
 * up by adding a row here, and until it has one it draws in the neutral style
 * and is listed in the key as "other" — named, never silently colored as
 * something it is not.
 */
export const SIGNAL_FAMILY_OF: Partial<Readonly<Record<ConnectionMedium, SignalFamily>>> = {
  cable: 'network',
  fiber: 'network',
  mesh: 'network',
  vpn: 'network',
  hdmi: 'video',
  sdi: 'video',
  audio: 'audio',
  speaker: 'audio',
  rs232: 'control',
  ir: 'control',
  relay: 'control',
};

/** The family a medium carries, or null when the table does not name it. */
export function signalFamilyOf(medium: ConnectionMedium): SignalFamily | null {
  return SIGNAL_FAMILY_OF[medium] ?? null;
}

/**
 * The line a signal family is drawn with. Null — a medium the table does not
 * name — is the neutral style: drawn, and keyed as "other", never colored as
 * a family it has not been put in.
 */
export function signalStyle(family: SignalFamily | null): {
  readonly stroke: string;
  readonly dash: string;
} {
  return family === null ? SIGNAL_NEUTRAL : SIGNAL_LINE[family];
}

/** The line a medium takes on the signal-flow map. */
function signalLine(medium: ConnectionMedium): { readonly stroke: string; readonly dash: string } {
  return signalStyle(signalFamilyOf(medium));
}

// The map's own chrome — its ground, its boxes, its words — names a CSS custom
// property with the light value as the fallback. Inlined in the page
// (TopologyPage, the report's HTML) the stylesheet answers, so the map is dark
// on a dark page; loaded as a file of its own — the SVG and PNG downloads, the
// draw.io export, a printed report — nothing answers and the fallback draws the
// light map it always drew. The link colors are NOT themed: a color that means
// "fiber" has to mean it in both, which is why every one of them is a mid-tone.
const BACKGROUND = 'var(--map-bg, #ffffff)';
const NODE_FILL = 'var(--map-node-fill, #f6f8fa)';
const NODE_STROKE = 'var(--map-node-stroke, #d0d7de)';
const TEXT = 'var(--map-text, #1f2328)';
const MUTED = 'var(--map-muted, #57606a)';
/**
 * A boundary round a group of devices: the space it leaves round them, the
 * extra space at the top for its name, and where that name sits. The side
 * padding is under half the gap between two devices, so the boundaries of two
 * rooms side by side never overlap (at 14 they did, by eight units). A name
 * with no clear place in the head may go in a band added at the foot instead,
 * `GROUP_FOOT` tall, its baseline `GROUP_FOOT_BASELINE` below where the
 * boundary would otherwise end.
 */
const GROUP_PAD = 8;
const GROUP_HEAD = 24;
const GROUP_LABEL_BASELINE = 16;
const GROUP_FOOT = 18;
const GROUP_FOOT_BASELINE = 11;
const GROUP_ROOM_STROKE = 'var(--map-group-stroke, #8c96a0)';
const GROUP_ROOM_FILL = 'var(--map-group-fill, #f2f4f7)';
const GROUP_CHILD_STROKE = 'var(--map-group-child-stroke, #b0b8c1)';
const GROUP_ROOM_DASH = '6 4';
const GROUP_CHILD_DASH = '2 3';
/**
 * A parent with more devices beneath it than this, none of them with anything
 * beneath it in turn — a patch panel's outlets, a switch's endpoints — lays
 * them out in even rows of up to this many rather than in one. One row made the
 * map as wide as a building has desks: the dental clinic's panel alone drew
 * eleven across, and "Fit" could show the whole network on no screen narrower
 * than 3440px at a size its words could be read at. Up to ten stay in one row,
 * which a desktop's wide frame suits better than a tall block of short rows.
 */
const LEAF_ROW_MAX = 10;
/** The lane left of a parent's rows that the trunk joining their buses runs down. */
const TRUNK_LANE = 24;
/** The trunk's place in its lane, this far in from the lane's left edge. */
const TRUNK_INSET = 8;
/** Between two rows of one parent's devices: a level's gap, and a boundary's foot above it. */
const WRAP_GAP = LEVEL_GAP + GROUP_FOOT;

interface Placed {
  readonly item: Item;
  /** The model's product picture as a data URI, or null for none. */
  readonly picture: string | null;
  readonly roomId: string;
  readonly roomName: string;
  /** The property the device sits in, so a wireless join prefers an AP on site. */
  readonly propertyId: string;
  /** The stack this node stands for: its name and how many members are drawn in it. */
  readonly stack?: { readonly name: string; readonly size: number };
}

interface DropRef {
  readonly id: string;
  readonly label: string;
  readonly lengthValue: number | null;
  readonly lengthUnit: string;
  readonly color: string | null;
  readonly cableType: CableType;
  readonly status: DropStatus;
  readonly roomId: string;
  readonly fromText: string;
}

/** A link between two drawn things, possibly the sum of the hops through a panel. */
interface Link {
  readonly id: string;
  readonly a: string;
  readonly b: string;
  readonly aPort: number | null;
  readonly bPort: number | null;
  readonly medium: ConnectionMedium;
  /** The cable runs the link travels over, in order. */
  readonly drops: readonly DropRef[];
  /** The link's own chosen color as hex; null when it carries none. */
  readonly ownColor: string | null;
  /** A device hanging off a port rather than a wired link. */
  readonly child?: boolean;
  /** The SSID a wireless join runs over; '' on a wired link. */
  readonly wlanName?: string;
}

interface TreeNode {
  readonly id: string;
  readonly link: Link | null;
  readonly children: TreeNode[];
  width: number;
  /** How many of its children sit in each row when they are laid out in rows; 0 for one row. */
  columns: number;
}

/** Rooms to draw: a chosen room whole; an unchosen one only as far as its chosen sub-rooms. */
function keepRooms(rooms: readonly RoomTree[], chosen: ReadonlySet<string>): RoomTree[] {
  const kept: RoomTree[] = [];
  for (const room of rooms) {
    if (chosen.has(room.room.id)) {
      kept.push(room);
      continue;
    }
    const inside = keepRooms(room.rooms, chosen);
    if (inside.length > 0) {
      kept.push({ ...room, items: [], racks: [], rooms: inside });
    }
  }
  return kept;
}

function byRankThenName(a: Item, b: Item): number {
  return TOPOLOGY_RANK[a.type] - TOPOLOGY_RANK[b.type] || a.name.localeCompare(b.name);
}

/** The devices in hierarchy order (an ONT before a router before a switch), ties as given. */
export function inTopologyOrder<T extends Pick<Item, 'type'>>(items: readonly T[]): T[] {
  return items.toSorted((a, b) => TOPOLOGY_RANK[a.type] - TOPOLOGY_RANK[b.type]);
}

function ellipsis(text: string): string {
  return text.length > LABEL_MAX ? `${text.slice(0, LABEL_MAX - 1)}…` : text;
}

/**
 * A device's or a run's name as it fits beneath its box: whole when its glyphs
 * fit the room a name has, else cut to fit with an ellipsis. Cut at a count of
 * characters, "Spare — Sterilization" lost its last three letters with the room
 * to hold them all around it.
 */
function nodeName(text: string): string {
  if (fitsUnderNode(text)) {
    return text;
  }
  let kept = text;
  while (kept.length > 1 && !fitsUnderNode(`${kept}…`)) {
    kept = kept.slice(0, -1);
  }
  return `${kept.trimEnd()}…`;
}

/** Whether a name's glyphs fit the room a name has beneath its device. */
function fitsUnderNode(words: string): boolean {
  return glyphEms(words) * NAME_SIZE * NAME_BOLD_EM <= NAME_ROOM;
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** "Spectrum", from a modem's ISP choice (or the name typed for "other"). */
function ispOf(item: Item): string {
  const choice = textOf(item.details['isp']);
  const named = textOf(item.details['ispName']);
  return choice === 'other' || choice === '' ? named : choice;
}

/** "D-01 60 ft": a run and its length when known. */
function runLabel(drop: DropRef): string {
  return drop.lengthValue === null
    ? drop.label
    : `${drop.label} ${String(drop.lengthValue)} ${drop.lengthUnit}`;
}

/** This link's LAG or mirror note, from either end's port; '' when in none. */
function groupNoteFor(portGroups: readonly PortGroup[], link: Link): string {
  const a = link.aPort === null ? '' : portGroupRole(portGroups, link.a, link.aPort);
  if (a !== '') {
    return a;
  }
  return link.bPort === null ? '' : portGroupRole(portGroups, link.b, link.bPort);
}

/**
 * "1 → 12 · D-01 60 ft": ports, the medium unless cable, the run the link
 * travels over, and its LAG or mirror when it is part of one. A child hanging
 * off a port reads "off port N" instead.
 */
function linkLabel(link: Link, groupNote = ''): string {
  if (link.child === true) {
    return link.aPort === null ? 'child' : `off port ${String(link.aPort)}`;
  }
  // A WLAN join reads as the network it is on, since neither end has a port to
  // name.
  if (link.wlanName !== undefined) {
    return link.wlanName === '' ? 'Wi-Fi' : `Wi-Fi · ${link.wlanName}`;
  }
  const ports = [link.aPort, link.bPort]
    .map((port) => (port === null ? '' : String(port)))
    .join(' → ');
  const medium = link.medium === 'cable' ? '' : CONNECTION_MEDIUM_LABELS[link.medium];
  return [
    ports === ' → ' ? '' : ports,
    medium,
    link.drops.map((drop) => runLabel(drop)).join(' + '),
    groupNote,
  ]
    .filter((part) => part !== '')
    .join(' · ');
}

/**
 * The stroke a link's line takes: on the signal-flow map (`colorBy` 'signal')
 * its signal family's color, on the wiring map ('cableType') the color of
 * its first run's cable category, on the network map the run's own chosen
 * color (or null, which draws the medium's color). A link with no run keeps
 * the medium's color on both of the latter.
 */
function edgeStroke(link: Link, colorBy: TopologyColorBy): string | null {
  // The signal family is the whole point of that map, so it overrides a run's
  // or a link's chosen color there; every other map keeps it.
  if (colorBy === 'signal') {
    return signalLine(link.medium).stroke;
  }
  if (link.ownColor !== null) {
    return link.ownColor;
  }
  if (colorBy === 'cableType') {
    const type = link.drops[0]?.cableType;
    return type === undefined ? null : CABLE_TYPE_HEX[type];
  }
  return link.drops[0]?.color ?? null;
}

/** The dash a link's line takes: its signal family's, or null for the medium's own. */
function edgeDash(link: Link, colorBy: TopologyColorBy): string | null {
  return colorBy === 'signal' ? signalLine(link.medium).dash : null;
}

/**
 * Links as drawn: every connection as it is, or, passed through, the
 * device-to-device runs behind each panel port (a front patch and a rear
 * landing on the same port join into one link; a port patched on one side
 * only links nothing).
 */
/** A link's own chosen color as hex, or null when it carries none. */
function ownColorHex(connection: Pick<Connection, 'color'>): string | null {
  return connection.color === null ? null : DROP_COLOR_HEX[connection.color];
}

function linksOf(
  connections: readonly Connection[],
  typeOf: ReadonlyMap<string, ItemType>,
  dropsById: ReadonlyMap<string, DropRef>,
  passthrough: boolean,
): Link[] {
  const runs = (dropId: string | null): DropRef[] => {
    const drop = dropId === null ? undefined : dropsById.get(dropId);
    return drop === undefined ? [] : [drop];
  };
  // A connection as a direct link between its two devices, keeping its run and
  // chosen color — the shape both the plain and pass-through paths build.
  const asLink = (connection: Connection): Link => ({
    id: connection.id,
    a: connection.a.itemId,
    b: connection.b.itemId,
    aPort: connection.a.port,
    bPort: connection.b.port,
    medium: connection.medium,
    drops: runs(connection.dropId),
    ownColor: ownColorHex(connection),
  });
  if (!passthrough) {
    return connections.map((connection) => asLink(connection));
  }
  const links: Link[] = [];
  const slots = new Map<
    string,
    {
      front?: Connection & { device: Connection['a'] };
      rear?: Connection & { device: Connection['a'] };
    }
  >();
  for (const connection of connections) {
    const aType = typeOf.get(connection.a.itemId);
    const bType = typeOf.get(connection.b.itemId);
    const aPanel = aType !== undefined && isPanel(aType);
    const bPanel = bType !== undefined && isPanel(bType);
    if (aPanel === bPanel) {
      if (!aPanel) {
        links.push(asLink(connection));
      }
      continue;
    }
    const panel = aPanel ? connection.a : connection.b;
    const device = aPanel ? connection.b : connection.a;
    const key = `${panel.itemId}:${String(panel.port)}`;
    const slot = slots.get(key) ?? {};
    slot[sideOf(connection)] = { ...connection, device };
    slots.set(key, slot);
  }
  for (const slot of slots.values()) {
    if (slot.front !== undefined && slot.rear !== undefined) {
      links.push({
        id: `${slot.front.id}+${slot.rear.id}`,
        a: slot.front.device.itemId,
        b: slot.rear.device.itemId,
        aPort: slot.front.device.port,
        bPort: slot.rear.device.port,
        medium: slot.rear.medium,
        drops: [...runs(slot.front.dropId), ...runs(slot.rear.dropId)],
        ownColor: ownColorHex(slot.front) ?? ownColorHex(slot.rear),
      });
    }
  }
  return links;
}

/**
 * The wireless links a client's WLAN table implies: for every device whose
 * wireless port has joined a WLAN, a link to an access point broadcasting it.
 * Deterministic: an access point in the same property first, then by rank and
 * name. A pair already linked by a recorded connection is left to that
 * connection, so a hand-made mesh link is never drawn twice.
 */
function wirelessLinks(
  placedItems: ReadonlyMap<string, Placed>,
  wlans: readonly { readonly id: string; readonly ssid: string }[],
  existing: readonly Link[],
): Link[] {
  const ssids = new Map(wlans.map((wlan) => [wlan.id, wlan.ssid]));
  const broadcasters = new Map<string, Placed[]>();
  for (const placed of placedItems.values()) {
    for (const wlanId of broadcastWlanIds(placed.item.details)) {
      broadcasters.set(wlanId, [...(broadcasters.get(wlanId) ?? []), placed]);
    }
  }
  const linked = new Set(
    existing.flatMap((link) => [`${link.a}|${link.b}`, `${link.b}|${link.a}`]),
  );
  const out: Link[] = [];
  for (const placed of [...placedItems.values()].toSorted((a, b) =>
    byRankThenName(a.item, b.item),
  )) {
    const wlanId = joinedWlanId(placed.item.details);
    if (wlanId === '') {
      continue;
    }
    const candidates = (broadcasters.get(wlanId) ?? []).toSorted((a, b) =>
      byRankThenName(a.item, b.item),
    );
    const near =
      candidates.find((entry) => entry.propertyId === placed.propertyId) ?? candidates[0];
    if (near === undefined || near.item.id === placed.item.id) {
      continue;
    }
    if (linked.has(`${near.item.id}|${placed.item.id}`)) {
      continue;
    }
    linked.add(`${near.item.id}|${placed.item.id}`);
    out.push({
      id: `wlan:${placed.item.id}`,
      a: near.item.id,
      b: placed.item.id,
      aPort: null,
      bPort: null,
      medium: 'mesh',
      drops: [],
      ownColor: null,
      wlanName: ssids.get(wlanId) ?? '',
    });
  }
  return out;
}

/**
 * Devices ranked then named, with each room's devices kept side by side:
 * a room comes in where its first device would by rank, and its
 * other devices follow it there rather than wherever their own rank fell. A row
 * of cameras, phones, and workstations under one patch panel used to alternate
 * rooms device by device, so each room's boundary was a box round one device
 * too narrow for its name, or one box spanning the whole row round every other
 * room's devices.
 */
function inRoomOrder<T>(
  entries: readonly T[],
  itemOf: (entry: T) => Item | undefined,
  roomOf: (entry: T) => string,
): T[] {
  const ranked = entries.toSorted((a, b) => {
    const left = itemOf(a);
    const right = itemOf(b);
    return left === undefined || right === undefined ? 0 : byRankThenName(left, right);
  });
  const firstAt = new Map<string, number>();
  for (const [at, entry] of ranked.entries()) {
    if (!firstAt.has(roomOf(entry))) {
      firstAt.set(roomOf(entry), at);
    }
  }
  return ranked.toSorted((a, b) => (firstAt.get(roomOf(a)) ?? 0) - (firstAt.get(roomOf(b)) ?? 0));
}

/** Grow the hierarchy from a root, each device once, children by room, ranked then named. */
function grow(
  id: string,
  link: Link | null,
  neighbours: ReadonlyMap<string, { id: string; link: Link }[]>,
  items: ReadonlyMap<string, Item>,
  roomOf: ReadonlyMap<string, string>,
  visited: Set<string>,
): TreeNode {
  visited.add(id);
  const node: TreeNode = { id, link, children: [], width: NODE_W, columns: 0 };
  const open = (neighbours.get(id) ?? []).filter((entry) => !visited.has(entry.id));
  const itemOf = (entry: { id: string }) => items.get(entry.id);
  // The unmanaged things hanging off this device's ports come first, so they
  // sit together under it and the boundary drawn round them covers them and
  // nothing else.
  const next = [
    ...inRoomOrder(
      open.filter((entry) => entry.link.child === true),
      itemOf,
      () => '',
    ),
    ...inRoomOrder(
      open.filter((entry) => entry.link.child !== true),
      itemOf,
      (entry) => roomOf.get(entry.id) ?? '',
    ),
  ];
  for (const entry of next) {
    if (!visited.has(entry.id)) {
      node.children.push(grow(entry.id, entry.link, neighbours, items, roomOf, visited));
    }
  }
  // Many devices with nothing beneath them go in rows (`LEAF_ROW_MAX`), the
  // rows as even as the count allows, beside the lane their trunk runs down.
  if (
    node.children.length > LEAF_ROW_MAX &&
    node.children.every((child) => child.children.length === 0)
  ) {
    const rows = Math.ceil(node.children.length / LEAF_ROW_MAX);
    node.columns = Math.ceil(node.children.length / rows);
    node.width = TRUNK_LANE + node.columns * NODE_W + (node.columns - 1) * H_GAP;
    return node;
  }
  node.width = Math.max(
    NODE_W,
    node.children.reduce((sum, child) => sum + child.width, 0) +
      Math.max(0, node.children.length - 1) * H_GAP,
  );
  return node;
}

interface Drawn {
  readonly nodes: TopologyNode[];
  readonly edges: TopologyEdge[];
}

/**
 * Fold each stack of the client into its master: the master's placement takes
 * the stack's name and size, the other drawn members are taken out of `placed`,
 * and the map returned sends each member to the node drawn for it. A stack with
 * fewer than two members drawn is left alone, so a filtered map still shows the
 * one switch it can.
 */
function stackStandIns(tree: ClientTree, placed: Map<string, Placed>): Map<string, string> {
  const standIn = new Map<string, string>();
  for (const stack of tree.stacks ?? []) {
    const drawn = stackMembers(stack).filter((member) => placed.has(member.itemId));
    const lead = drawn.find((member) => member.master) ?? drawn[0];
    const leader = lead === undefined ? undefined : placed.get(lead.itemId);
    if (drawn.length < 2 || lead === undefined || leader === undefined) {
      continue;
    }
    placed.set(lead.itemId, { ...leader, stack: { name: stack.name, size: drawn.length } });
    for (const member of drawn) {
      standIn.set(member.itemId, lead.itemId);
      if (member.itemId !== lead.itemId) {
        placed.delete(member.itemId);
      }
    }
  }
  return standIn;
}

function deviceNode(placed: Placed, x: number, y: number): TopologyNode {
  const { stack } = placed;
  return {
    id: placed.item.id,
    kind: 'device',
    // A stack is one node named for the stack, its size beneath.
    label: nodeName(stack === undefined ? placed.item.name : stack.name),
    sub: ellipsis(
      stack === undefined
        ? placed.item.ipAddress === ''
          ? placed.roomName
          : placed.item.ipAddress
        : `Stack of ${String(stack.size)}`,
    ),
    icon: ITEM_ICONS[placed.item.type],
    picture: placed.picture,
    color: null,
    x,
    y,
    w: NODE_W,
    h: NODE_H,
  };
}

/**
 * The signal-flow map's key: the families actually drawn, in the fixed order,
 * and a last "Other" row when a drawn link's medium has no family yet — so the
 * key names every line the picture uses and nothing it does not. Each row
 * carries its family's dash as well as its color, the way the lines are
 * drawn, so the key reads in gray too.
 */
export function signalLegend(drawn: readonly (SignalFamily | null)[]): LegendRow[] {
  const families = new Set(drawn);
  const row = (label: string, family: SignalFamily | null): LegendRow => {
    const style = signalStyle(family);
    return { label, color: style.stroke, dash: style.dash };
  };
  const rows: LegendRow[] = SIGNAL_FAMILIES.filter((family) => families.has(family)).map((family) =>
    row(SIGNAL_FAMILY_LABELS[family], family),
  );
  if (families.has(null)) {
    rows.push(row(SIGNAL_OTHER_LABEL, null));
  }
  return rows;
}

/** Lay a tree out under (x, y): the node centered over its children. */
function place(
  node: TreeNode,
  x: number,
  y: number,
  placedItems: ReadonlyMap<string, Placed>,
  drawn: Drawn,
  colorBy: TopologyColorBy,
  portGroups: readonly PortGroup[],
): void {
  const placed = placedItems.get(node.id);
  if (placed === undefined) {
    return;
  }
  drawn.nodes.push(deviceNode(placed, x + (node.width - NODE_W) / 2, y));
  let cursor = x;
  for (const [at, child] of node.children.entries()) {
    // In rows (`grow`), a device takes its row and column right of the trunk's
    // lane, and its line hangs from its row's bus.
    const row = node.columns === 0 ? 0 : Math.floor(at / node.columns);
    const childX =
      node.columns === 0 ? cursor : x + TRUNK_LANE + (at % node.columns) * (NODE_W + H_GAP);
    const childY = y + NODE_H + LEVEL_GAP + row * (NODE_H + WRAP_GAP);
    if (child.link !== null) {
      drawn.edges.push({
        id: child.link.id,
        from: node.id,
        to: child.id,
        medium: child.link.medium,
        label: linkLabel(child.link, groupNoteFor(portGroups, child.link)),
        dropId: child.link.drops[0]?.id ?? null,
        color: edgeStroke(child.link, colorBy),
        dash: edgeDash(child.link, colorBy),
        tree: true,
        ...(node.columns === 0
          ? {}
          : { bus: { x: x + TRUNK_INSET, y: childY - LEVEL_GAP + BUS_DROP } }),
      });
    }
    place(child, childX, childY, placedItems, drawn, colorBy, portGroups);
    cursor += child.width + H_GAP;
  }
}

/**
 * The laid-out nodes with a manual layout applied: a node the layout names
 * moves to the place it was dragged to, the rest stay where the automatic
 * layout put them.
 */
function positioned(nodes: readonly TopologyNode[], positions: TopologyPositions): TopologyNode[] {
  return nodes.map((node) => {
    const at = positions[node.id];
    return at === undefined ? node : { ...node, x: at.x, y: at.y };
  });
}

/**
 * The boundary round a set of drawn nodes: their bounding box with room to
 * breathe, and a band at the top for the group's name. Null when none of the
 * nodes was drawn, so an empty group is never a box round nothing.
 */
function boundaryOf(
  id: string,
  kind: TopologyGroup['kind'],
  label: string,
  members: readonly TopologyNode[],
): TopologyGroup | null {
  if (members.length === 0) {
    return null;
  }
  const left = Math.min(...members.map((node) => node.x));
  const right = Math.max(...members.map((node) => node.x + node.w));
  const top = Math.min(...members.map((node) => node.y));
  const bottom = Math.max(...members.map((node) => node.y + node.h));
  return {
    id,
    kind,
    label,
    x: left - GROUP_PAD,
    y: top - GROUP_HEAD,
    w: right - left + 2 * GROUP_PAD,
    h: bottom - top + GROUP_HEAD + GROUP_PAD,
  };
}

/** Whether a boundary and a node's box share any area. */
function coversAny(group: TopologyGroup, node: TopologyNode): boolean {
  return (
    node.x < group.x + group.w &&
    group.x < node.x + node.w &&
    node.y < group.y + group.h &&
    group.y < node.y + node.h
  );
}

/**
 * A room's boundaries: one box round each run of its devices that no other
 * room's device falls inside, each carrying the room's name. The hierarchy
 * draws a device beneath what it links to, wherever its room is, so one room's
 * devices can land in several places; a single box round all of them held every
 * other room's devices between, read as that room holding them, and its fill
 * hid the other rooms' outlines and names. `others` is every node a box may not
 * take in — another room's devices, an ISP, a spare run — and leaves out a room
 * nested in this one, whose devices may sit inside it. The first box keeps the
 * room's own id, the others are numbered after it.
 *
 * A device joins a box in its own row before one above it, and never one in
 * another part of the map (`partOf`: the hierarchy, or the rows of devices
 * linked to nothing). Taking the first box that would have it, a device in the
 * "Not linked" rows joined a box round one device in the hierarchy straight
 * above it: the box reached down across the caption, over the room's own row
 * box, and the two outlines and fills lay over each other.
 *
 */
function roomBoundaries(
  roomId: string,
  label: string,
  members: readonly TopologyNode[],
  others: readonly TopologyNode[],
  partOf: (node: TopologyNode) => string,
): TopologyGroup[] {
  const clusters: TopologyNode[][] = [];
  for (const node of members.toSorted((a, b) => a.y - b.y || a.x - b.x)) {
    const takes = (cluster: readonly TopologyNode[]): boolean => {
      const box = boundaryOf(roomId, 'room', label, [...cluster, node]);
      return (
        box !== null &&
        cluster.every((member) => partOf(member) === partOf(node)) &&
        !others.some((other) => coversAny(box, other))
      );
    };
    const home =
      clusters.find((cluster) => cluster.some((member) => member.y === node.y) && takes(cluster)) ??
      clusters.find((cluster) => takes(cluster));
    if (home === undefined) {
      clusters.push([node]);
    } else {
      home.push(node);
    }
  }
  return clusters.flatMap((cluster, at) => {
    const box = boundaryOf(
      at === 0 ? `room:${roomId}` : `room:${roomId}:${String(at + 1)}`,
      'room',
      label,
      cluster,
    );
    return box === null ? [] : [box];
  });
}

/** The two ends of a link, the same whichever way round it was recorded. */
function pairOf(edge: Pick<TopologyEdge, 'from' | 'to'>): string {
  return [edge.from, edge.to].toSorted().join('\n');
}

/**
 * Links between two devices the hierarchy already joins — a switch patched to
 * its panel by a dozen cords — ride on that line: the hierarchy's link says how
 * many more run beside it, and the drawing leaves them out rather than lay them
 * one over another as a stray diagonal across the bus. They stay in the list,
 * so the page's count and the draw.io file still hold every link.
 */
function withAlongside(edges: readonly TopologyEdge[]): TopologyEdge[] {
  const joined = new Set(edges.filter((edge) => edge.tree).map((edge) => pairOf(edge)));
  const more = new Map<string, number>();
  for (const edge of edges) {
    if (!edge.tree && joined.has(pairOf(edge))) {
      more.set(pairOf(edge), (more.get(pairOf(edge)) ?? 0) + 1);
    }
  }
  return edges.map((edge) => {
    const count = edge.tree ? (more.get(pairOf(edge)) ?? 0) : 0;
    if (count === 0) {
      return edge;
    }
    const label =
      edge.label === '' ? `${String(count + 1)} links` : `${edge.label} + ${String(count)} more`;
    return { ...edge, label };
  });
}

/**
 * The scale "Fit" draws a map at in a frame: the whole drawing in the frame's
 * width and its height, enlarged where the screen has room to spare up to
 * `TOPOLOGY_FIT_MAX`. 1 until both the frame and the drawing have a size.
 *
 * Fit shows the whole map, however small that makes it, and nothing is cut off
 * at the sides; "Actual size" is the way to read the small print, and a long
 * row of devices is laid out in rows (`LEAF_ROW_MAX`) so the whole map is
 * seldom very small.
 */
export function fitScale(
  drawing: { readonly width: number; readonly height: number },
  frame: { readonly width: number; readonly height: number },
): number {
  if (drawing.width <= 0 || drawing.height <= 0 || frame.width <= 0 || frame.height <= 0) {
    return 1;
  }
  return Math.min(TOPOLOGY_FIT_MAX, frame.width / drawing.width, frame.height / drawing.height);
}

/**
 * Where a node lands when it is dragged by (dx, dy) from where the map drew
 * it, kept inside the map's own margin so a device can never be dropped off
 * the top or left of the sheet. The page and the tests share this, so the
 * saved position is the one the drawing used.
 */
export function movedPosition(
  node: Pick<TopologyNode, 'x' | 'y'>,
  dx: number,
  dy: number,
): TopologyPosition {
  return { x: Math.max(MARGIN, node.x + dx), y: Math.max(MARGIN, node.y + dy) };
}

/**
 * The map of a client, or of one of its properties when `propertyId` is
 * given, narrowed to chosen rooms and link media. Links with an end
 * outside the scope are counted, not drawn; so are links the medium
 * filter leaves out.
 */
export function buildTopology(
  tree: ClientTree,
  connections: readonly Connection[],
  options: TopologyOptions = {},
): Topology {
  const propertyId = options.propertyId ?? null;
  const chosenRooms = new Set(options.roomIds);
  const media = new Set(options.media);
  const passthrough = options.passthrough ?? false;
  const colorBy = options.colorBy ?? 'medium';
  // The model's product picture is matched by make and model, so no device
  // records which preset it came from; a model with none keeps its type icon,
  // which is every device until a picture is uploaded.
  const pictures = options.pictures ?? new Map<string, string>();
  const pictureOf = (item: Item): string | null => pictures.get(modelKey(item)) ?? null;
  const portGroups = tree.portGroups ?? [];
  const runStates = new Set(options.runStates);
  const showActive = runStates.size === 0 || runStates.has('active');
  const showSpare = runStates.size === 0 || runStates.has('spare');
  const properties: PropertyTree[] = (
    propertyId === null
      ? tree.properties
      : tree.properties.filter((entry) => entry.property.id === propertyId)
  ).map((property) =>
    chosenRooms.size === 0
      ? property
      : { ...property, rooms: keepRooms(property.rooms, chosenRooms) },
  );

  const roomNames = new Map<string, string>();
  const dropsById = new Map<string, DropRef>();
  const typeOf = new Map<string, ItemType>();
  walkProperties(tree.properties, (room) => {
    roomNames.set(room.room.id, room.room.name);
    for (const drop of room.drops) {
      dropsById.set(drop.id, {
        id: drop.id,
        label: drop.label,
        lengthValue: drop.lengthValue,
        lengthUnit: drop.lengthUnit,
        color: drop.color === null ? null : DROP_COLOR_HEX[drop.color],
        cableType: drop.cableType,
        status: drop.status,
        roomId: drop.roomId,
        fromText: drop.fromLocationText,
      });
    }
  });
  for (const { item } of tree.properties.flatMap((property) => itemsIn(property.rooms))) {
    typeOf.set(item.id, item.type);
  }

  const placedItems = new Map<string, Placed>();
  for (const property of properties) {
    for (const { item, roomId } of itemsIn(property.rooms, property.property.id)) {
      if (NEVER_DRAWN.has(item.type) || (passthrough && isPanel(item.type))) {
        continue;
      }
      placedItems.set(item.id, {
        item,
        picture: pictureOf(item),
        roomId,
        roomName: roomNames.get(roomId) ?? '',
        propertyId: property.property.id,
      });
    }
  }
  // Switch stacks draw as one node, the way a controller shows a virtual
  // chassis: the master stands for the stack, named for it with the count of
  // its members; the other members leave the drawing, their links are drawn
  // from the master, and the stacking cables between members — a link from the
  // stack to itself — leave with them. Every mode draws from here, so the
  // network, wiring, and signal maps all agree.
  const standIn = stackStandIns(tree, placedItems);
  const items = new Map([...placedItems].map(([id, placed]) => [id, placed.item]));
  const roomOf = new Map([...placedItems].map(([id, placed]) => [id, placed.roomId]));
  const drawnAs = (id: string): string => standIn.get(id) ?? id;

  let hidden = 0;
  let filtered = 0;
  const links: Link[] = [];
  for (const raw of linksOf(connections, typeOf, dropsById, passthrough)) {
    const link = { ...raw, a: drawnAs(raw.a), b: drawnAs(raw.b) };
    if (link.a === link.b && standIn.has(raw.a)) {
      continue;
    }
    const aDrawn = items.has(link.a);
    const bDrawn = items.has(link.b);
    if (aDrawn && bDrawn) {
      const overRun = link.drops.length > 0;
      if ((media.size > 0 && !media.has(link.medium)) || (overRun && !showActive)) {
        filtered += 1;
      } else {
        links.push(link);
      }
    } else if (aDrawn || bDrawn) {
      hidden += 1;
    }
  }
  // Children hanging off a port grow under their parent device, drawn as a "off
  // port N" branch rather than a wired link. Only drawn when both devices are
  // in scope; they are not counted as links or in the legend.
  const childLinks: Link[] = [];
  for (const { item } of placedItems.values()) {
    if (
      item.portParentItemId === null ||
      item.portParentPort === null ||
      !items.has(drawnAs(item.portParentItemId)) ||
      !items.has(item.id)
    ) {
      continue;
    }
    childLinks.push({
      id: `child:${item.id}`,
      a: drawnAs(item.portParentItemId),
      b: item.id,
      aPort: item.portParentPort,
      bPort: null,
      medium: 'cable',
      drops: [],
      ownColor: null,
      child: true,
    });
  }
  // Wireless joins: a device whose wireless port named a WLAN is drawn under an
  // access point broadcasting it — one in its own property where there is one,
  // else the first by rank and name — unless a link between the two is already
  // recorded, which is drawn instead.
  const wireless = wirelessLinks(placedItems, options.wlans ?? [], links);
  const drawnWireless =
    media.size > 0 && !media.has('mesh')
      ? []
      : wireless.filter((link) => items.has(link.a) && items.has(link.b));
  filtered += wireless.length - drawnWireless.length;
  links.push(...drawnWireless);

  const neighbours = new Map<string, { id: string; link: Link }[]>();
  for (const link of [...links, ...childLinks]) {
    neighbours.set(link.a, [...(neighbours.get(link.a) ?? []), { id: link.b, link }]);
    neighbours.set(link.b, [...(neighbours.get(link.b) ?? []), { id: link.a, link }]);
  }

  // Roots in rank order (a modem before a router before a switch), each
  // growing a tree over the devices it reaches first.
  const drawn: Drawn = { nodes: [], edges: [] };
  const visited = new Set<string>();
  const roots = [...items.values()]
    .filter((item) => (neighbours.get(item.id) ?? []).length > 0)
    .toSorted(byRankThenName);
  let x = MARGIN;
  let bottom = MARGIN;
  for (const root of roots) {
    if (visited.has(root.id)) {
      continue;
    }
    const node = grow(root.id, null, neighbours, items, roomOf, visited);
    const isp = root.type === 'modem_ont' ? ispOf(root) : '';
    let y = MARGIN;
    if (isp !== '') {
      drawn.nodes.push({
        id: `isp:${root.id}`,
        kind: 'isp',
        label: ellipsis(isp),
        sub: 'Internet',
        icon: null,
        picture: null,
        color: null,
        x: x + (node.width - NODE_W) / 2,
        y,
        w: NODE_W,
        h: NODE_H,
      });
      drawn.edges.push({
        id: `isp:${root.id}`,
        from: `isp:${root.id}`,
        to: root.id,
        medium: 'cable',
        label: '',
        dropId: null,
        color: null,
        dash: null,
        tree: true,
      });
      y += NODE_H + LEVEL_GAP;
    }
    place(node, x, y, placedItems, drawn, colorBy, portGroups);
    // The foot of the tree as drawn: a parent's rows of devices run deeper
    // than one level each.
    bottom = Math.max(bottom, ...drawn.nodes.map((placed) => placed.y + placed.h));
    x += node.width + TREE_GAP;
  }
  const inTree = new Set(drawn.edges.map((edge) => edge.id));
  for (const link of links) {
    if (!inTree.has(link.id)) {
      drawn.edges.push({
        id: link.id,
        from: link.a,
        to: link.b,
        medium: link.medium,
        label: linkLabel(link, groupNoteFor(portGroups, link)),
        dropId: link.drops[0]?.id ?? null,
        color: edgeStroke(link, colorBy),
        dash: edgeDash(link, colorBy),
        tree: false,
      });
    }
  }
  const edges = withAlongside(drawn.edges);
  const treesWidth = Math.max(0, x - TREE_GAP - MARGIN);

  // Devices linked to nothing, in rows of their own beneath the trees, each
  // room's side by side so its boundary is one box.
  const loose = inRoomOrder(
    [...items.values()].filter((item) => !visited.has(item.id)),
    (item) => item,
    (item) => roomOf.get(item.id) ?? '',
  );
  const perRow = Math.max(
    UNLINKED_MIN_COLUMNS,
    Math.floor((treesWidth + H_GAP) / (NODE_W + H_GAP)),
  );
  let rowsWidth = 0;
  if (loose.length > 0) {
    const top = (roots.length === 0 ? MARGIN : bottom + UNLINKED_GAP) + CAPTION_H;
    for (const [at, item] of loose.entries()) {
      const placed = placedItems.get(item.id);
      if (placed === undefined) {
        continue;
      }
      const column = at % perRow;
      const row = Math.floor(at / perRow);
      drawn.nodes.push(
        deviceNode(placed, MARGIN + column * (NODE_W + H_GAP), top + row * (NODE_H + ROW_GAP)),
      );
    }
    const rows = Math.ceil(loose.length / perRow);
    bottom = top + rows * (NODE_H + ROW_GAP) - ROW_GAP;
    rowsWidth = Math.min(loose.length, perRow) * (NODE_W + H_GAP) - H_GAP;
  }

  // Spare runs: pulled and labeled, linking nothing, in a row of their own
  const scopedRooms = new Set<string>();
  for (const property of properties) {
    walkProperties([property], (room) => {
      scopedRooms.add(room.room.id);
    });
  }
  const spares = showSpare
    ? [...dropsById.values()]
        .filter((drop) => drop.status === 'spare' && scopedRooms.has(drop.roomId))
        .toSorted((a, b) => a.label.localeCompare(b.label))
    : [];
  let sparesWidth = 0;
  if (spares.length > 0) {
    const top = (drawn.nodes.length === 0 ? MARGIN : bottom + UNLINKED_GAP) + CAPTION_H;
    for (const [at, drop] of spares.entries()) {
      const column = at % perRow;
      const row = Math.floor(at / perRow);
      drawn.nodes.push({
        id: `run:${drop.id}`,
        kind: 'run',
        label: nodeName(drop.label),
        sub: ellipsis(
          `${drop.fromText === '' ? '' : `${drop.fromText} → `}${roomNames.get(drop.roomId) ?? ''}`,
        ),
        icon: 'cable',
        picture: null,
        color: drop.color,
        x: MARGIN + column * (NODE_W + H_GAP),
        y: top + row * (NODE_H + ROW_GAP),
        w: NODE_W,
        h: NODE_H,
      });
    }
    const rows = Math.ceil(spares.length / perRow);
    bottom = top + rows * (NODE_H + ROW_GAP) - ROW_GAP;
    sparesWidth = Math.min(spares.length, perRow) * (NODE_W + H_GAP) - H_GAP;
  }

  // The key: on the wiring map, the cable types actually drawn, in the fixed
  // order; on the network map, the media present, in the media's own order and
  // carrying the dash each is drawn with. Every mode leaves out what the
  // filters removed, so the key never names a color the picture does not use —
  // and on a map with no links at all it is empty, for the page to say so in a
  // line rather than list every medium the product knows.
  const drawnMedia = new Set(links.map((link) => link.medium));
  const legend: LegendRow[] =
    colorBy === 'cableType'
      ? cableTypeLegend(
          links.flatMap((link) => (link.drops[0] === undefined ? [] : [link.drops[0].cableType])),
        ).map((row) => ({ label: row.label, color: row.color }))
      : colorBy === 'signal'
        ? signalLegend(links.map((link) => signalFamilyOf(link.medium)))
        : mediumLegend().filter((row) => drawnMedia.has(row.medium));

  const scope = propertyId === null ? undefined : properties[0]?.property.name;
  const body = (drawn.nodes.length === 0 ? MARGIN : bottom) + MARGIN;
  // The manual layout is applied to the finished drawing, and the sheet is then
  // grown to hold every node — a device dragged to the right or below what the
  // automatic layout needed is still on the map, in the page, the SVG and PNG
  // downloads, the draw.io file, and the report.
  const nodes = positioned(drawn.nodes, options.positions ?? {});
  // The groups, read off the finished drawing so they follow a hand-arranged
  // map too: a boundary round each run of a room's devices that no other room's
  // device falls inside, and one round each device that has unmanaged things
  // hanging off its ports, which the layout has already placed together beneath
  // it.
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const drawnOf = (ids: readonly string[]): TopologyNode[] =>
    ids.flatMap((id) => {
      const node = nodeById.get(id);
      return node === undefined ? [] : [node];
    });
  const parentRoom = new Map<string, string | null>();
  walkProperties(tree.properties, (room, context) => {
    parentRoom.set(room.room.id, context.parentId);
  });
  /** Whether `roomId` is `ancestorId` or a room nested, at any depth, inside it. */
  const within = (roomId: string | undefined, ancestorId: string): boolean => {
    for (let at = roomId; at !== undefined; at = parentRoom.get(at) ?? undefined) {
      if (at === ancestorId) {
        return true;
      }
    }
    return false;
  };
  const byRoom = new Map<string, string[]>();
  for (const placed of placedItems.values()) {
    if (nodeById.has(placed.item.id)) {
      byRoom.set(placed.roomId, [...(byRoom.get(placed.roomId) ?? []), placed.item.id]);
    }
  }
  const groups: TopologyGroup[] = [];
  const looseIds = new Set(loose.map((item) => item.id));
  for (const [roomId, memberIds] of byRoom) {
    groups.push(
      ...roomBoundaries(
        roomId,
        ellipsis(roomNames.get(roomId) ?? roomId),
        drawnOf(memberIds),
        nodes.filter((node) => node.kind !== 'device' || !within(roomOf.get(node.id), roomId)),
        (node) => (looseIds.has(node.id) ? 'loose' : 'tree'),
      ),
    );
  }
  const byParent = new Map<string, string[]>();
  for (const link of childLinks) {
    byParent.set(link.a, [...(byParent.get(link.a) ?? []), link.b]);
  }
  for (const [parentId, childIds] of byParent) {
    const parent = placedItems.get(parentId);
    const boundary =
      parent === undefined
        ? null
        : boundaryOf(
            `children:${parentId}`,
            'children',
            `Off ${ellipsis(parent.item.name)}`,
            drawnOf([parentId, ...childIds]),
          );
    if (boundary !== null) {
      groups.push(boundary);
    }
  }
  // Each boundary's name where no line runs through it, then every link's words
  // clear of those names; the sheet holds them all, so a name or a link's words
  // at the right-hand edge is never cut off.
  const named = nameGroups(groups, nodes, edges);
  const placedWords = wordBoxes({ nodes, edges, groups: named });
  /** The sheet holds every node, every boundary drawn round them, and every word. */
  const rightmost = [
    ...nodes.map((node) => node.x + node.w),
    ...named.map((group) => group.x + group.w),
    ...placedWords.map((box) => box.right),
  ];
  const lowest = [
    ...nodes.map((node) => node.y + node.h),
    ...named.map((group) => group.y + group.h),
  ];
  const width = Math.max(
    treesWidth + 2 * MARGIN,
    rowsWidth + 2 * MARGIN,
    sparesWidth + 2 * MARGIN,
    NODE_W + 2 * MARGIN,
    ...rightmost.map((edge) => edge + MARGIN),
  );
  return {
    title: `${tree.client.name}${scope === undefined ? '' : ` · ${scope}`}`,
    width,
    height:
      Math.max(body, ...lowest.map((edge) => edge + MARGIN)) +
      legendLines(legend, width) * LEGEND_H,
    nodes,
    edges,
    legend,
    hidden,
    filtered,
    unlinked: loose.length,
    spares: spares.length,
    groups: named,
  };
}

// The layer-3 map: the subnets as swimlanes, each device drawn in every subnet
// it holds an address in, and a route line between the two copies of a device
// that sits in two — which is what routing between them means. Pure and
// deterministic like the physical map, and the same `Topology` shape, so the
// page, the report, and the SVG renderer are shared.

/** Lane geometry: the label gutter, the band, and the space between bands. */
const LANE_LABEL_W = 150;
const LANE_PAD = 16;
const LANE_GAP = 20;
const LANE_LABEL_BASELINE = 18;
const LANE_SUB_BASELINE = 34;
const LANE_FILL = 'var(--map-node-fill, #f6f8fa)';
const LANE_STROKE = 'var(--map-node-stroke, #d0d7de)';
/** Devices drawn across one lane before it wraps to a second row. */
const LANE_MIN_COLUMNS = 3;

/** What the layer-3 map needs of a VLAN row: its name, tag, and subnets. */
export interface L3Vlan {
  readonly id: string;
  readonly tag: number;
  readonly name: string;
  readonly subnet: string;
  readonly subnet6: string;
}

/** Every address a device holds: its own, and each WAN link's. */
function addressesOf(item: Item): string[] {
  const addresses = item.ipAddress === '' ? [] : [item.ipAddress];
  const wans = item.details['wans'];
  if (isWanList(wans)) {
    for (const wan of wans) {
      if (wan.ipAddress !== '') {
        addresses.push(wan.ipAddress);
      }
    }
  }
  return addresses;
}

/** The VLANs with a subnet, each as a lane, in tag order; both families count. */
function lanesOf(vlans: readonly L3Vlan[]): { vlan: L3Vlan; subnets: Subnet[] }[] {
  return vlans
    .map((vlan) => ({
      vlan,
      subnets: [vlan.subnet, vlan.subnet6]
        .map((text) => (text === '' ? null : parseSubnet(text)))
        .filter((subnet): subnet is Subnet => subnet !== null),
    }))
    .filter((lane) => lane.subnets.length > 0)
    .toSorted((a, b) => a.vlan.tag - b.vlan.tag);
}

/**
 * The layer-3 map of a client, or of one of its properties: one band per
 * subnet the VLAN table records, the devices placed in the bands their
 * addresses fall in, a route drawn between the bands a device bridges, and a
 * last band for the addressed devices no subnet holds.
 */
export function buildL3Topology(
  tree: ClientTree,
  vlans: readonly L3Vlan[],
  options: TopologyOptions = {},
): Topology {
  const propertyId = options.propertyId ?? null;
  const pictures = options.pictures ?? new Map<string, string>();
  const properties =
    propertyId === null
      ? tree.properties
      : tree.properties.filter((entry) => entry.property.id === propertyId);
  const roomNames = new Map<string, string>();
  walkProperties(tree.properties, (room) => {
    roomNames.set(room.room.id, room.room.name);
  });
  const addressed: Placed[] = [];
  for (const property of properties) {
    for (const { item, roomId } of itemsIn(property.rooms, property.property.id)) {
      if (!NEVER_DRAWN.has(item.type) && addressesOf(item).length > 0) {
        addressed.push({
          item,
          picture: pictures.get(modelKey(item)) ?? null,
          roomId,
          roomName: roomNames.get(roomId) ?? '',
          propertyId: property.property.id,
        });
      }
    }
  }
  const drawn: Drawn = { nodes: [], edges: [] };
  const bands: TopologyLane[] = [];
  /** Where each device was drawn, so a device in two lanes gets a route line. */
  const copies = new Map<string, string[]>();
  const layout = { y: MARGIN, widest: 0 };
  const placeLane = (id: string, label: string, sub: string, members: readonly Placed[]): void => {
    if (members.length === 0) {
      return;
    }
    const perRow = Math.max(LANE_MIN_COLUMNS, Math.ceil(Math.sqrt(members.length)));
    const rows = Math.ceil(members.length / perRow);
    const height = rows * (NODE_H + H_GAP) - H_GAP + 2 * LANE_PAD;
    const width =
      LANE_LABEL_W + Math.min(members.length, perRow) * (NODE_W + H_GAP) - H_GAP + 2 * LANE_PAD;
    bands.push({ id, label, sub, x: MARGIN, y: layout.y, w: width, h: height });
    for (const [at, member] of members.entries()) {
      const column = at % perRow;
      const row = Math.floor(at / perRow);
      const nodeId = `${id}:${member.item.id}`;
      drawn.nodes.push({
        ...deviceNode(
          member,
          MARGIN + LANE_LABEL_W + LANE_PAD + column * (NODE_W + H_GAP),
          layout.y + LANE_PAD + row * (NODE_H + H_GAP),
        ),
        id: nodeId,
      });
      copies.set(member.item.id, [...(copies.get(member.item.id) ?? []), nodeId]);
    }
    layout.widest = Math.max(layout.widest, width);
    layout.y += height + LANE_GAP;
  };
  const taken = new Set<string>();
  for (const lane of lanesOf(vlans)) {
    const members = addressed.filter((entry) =>
      addressesOf(entry.item).some((address) =>
        lane.subnets.some((subnet) => isInSubnet(address, subnet)),
      ),
    );
    for (const member of members) {
      taken.add(member.item.id);
    }
    placeLane(
      lane.vlan.id,
      `${String(lane.vlan.tag)} · ${lane.vlan.name}`,
      [lane.vlan.subnet, lane.vlan.subnet6].filter((text) => text !== '').join(' · '),
      members.toSorted((a, b) => byRankThenName(a.item, b.item)),
    );
  }
  placeLane(
    'unplaced',
    'No subnet',
    'Addresses no subnet of this table holds',
    addressed
      .filter((entry) => !taken.has(entry.item.id))
      .toSorted((a, b) => byRankThenName(a.item, b.item)),
  );
  // A device drawn in two lanes routes between them: one line per pair, in
  // the order the lanes are drawn.
  for (const [itemId, nodes] of copies) {
    for (let index = 1; index < nodes.length; index += 1) {
      drawn.edges.push({
        id: `route:${itemId}:${String(index)}`,
        from: nodes[index - 1] ?? '',
        to: nodes[index] ?? '',
        medium: 'cable',
        label: 'routes',
        dropId: null,
        color: null,
        dash: null,
        tree: false,
      });
    }
  }
  const scope = propertyId === null ? undefined : properties[0]?.property.name;
  return {
    title: `${tree.client.name}${scope === undefined ? '' : ` · ${scope}`} · layer 3`,
    width: Math.max(layout.widest, NODE_W) + 2 * MARGIN,
    height: (bands.length === 0 ? MARGIN : layout.y - LANE_GAP) + MARGIN,
    nodes: drawn.nodes,
    edges: drawn.edges,
    legend: [],
    hidden: 0,
    filtered: 0,
    unlinked: 0,
    spares: 0,
    lanes: bands,
  };
}

/** The four characters an XML attribute or text cannot carry bare. */
export function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function centerX(node: TopologyNode): number {
  return node.x + node.w / 2;
}

/**
 * The color and dash a link is drawn with: its own color, else its medium's,
 * and its own dash, else the medium's ('' solid). Both are set on the
 * signal-flow map, where the family rather than the medium says how the line
 * looks; the SVG and the draw.io writer share this one answer.
 */
export function edgeLine(
  medium: ConnectionMedium,
  color: string | null = null,
  dash: string | null = null,
): { readonly stroke: string; readonly dash: string } {
  return { stroke: color ?? MEDIUM_STROKE[medium], dash: dash ?? MEDIUM_DASH[medium] };
}

function strokeAttributes(
  medium: ConnectionMedium,
  color: string | null = null,
  dash: string | null = null,
): string {
  const line = edgeLine(medium, color, dash);
  return `stroke="${line.stroke}" stroke-width="2"${line.dash === '' ? '' : ` stroke-dasharray="${line.dash}"`}`;
}

/** Where the bus a parent's children hang from runs. */
function busYOf(parent: Pick<TopologyNode, 'y'>): number {
  return parent.y + NODE_H + BUS_DROP;
}

/** Where a tree link's line leaves its bus: its row's bus, else the one beneath its parent. */
function busYFor(parent: Pick<TopologyNode, 'y'>, edge: Pick<TopologyEdge, 'bus'>): number {
  return edge.bus?.y ?? busYOf(parent);
}

/** One parent's lines (`busLines`): what `busSvg` draws and `lineBoxes` keeps words off. */
interface BusLines {
  /** The parent's drop to its junction: x, and the two heights. */
  readonly trunkTop: { readonly x: number; readonly top: number; readonly bottom: number };
  /** Each bus, across its row: its height and its two ends. */
  readonly buses: readonly { readonly y: number; readonly left: number; readonly right: number }[];
  /** The trunk down the lane beside a parent's rows of devices, joining their buses; null for one row. */
  readonly lane: { readonly x: number; readonly top: number; readonly bottom: number } | null;
}

/**
 * The lines beneath one parent: its drop to the junction, the bus across its
 * children — one per row when they are laid out in rows, joined by a trunk down
 * the lane beside them — and nothing else; each child's own drop from its bus
 * is drawn with the child.
 */
function busLines(
  parent: TopologyNode,
  children: readonly (readonly [TopologyNode, Pick<TopologyEdge, 'bus'>])[],
): BusLines {
  const px = centerX(parent);
  const busY = busYOf(parent);
  const rows = new Map<number, number[]>([[busY, [px]]]);
  let laneX: number | null = null;
  for (const [child, edge] of children) {
    const y = busYFor(parent, edge);
    rows.set(y, [...(rows.get(y) ?? []), centerX(child)]);
    laneX = edge.bus?.x ?? laneX;
  }
  const buses = [...rows].flatMap(([y, xs]) => {
    const ends = laneX === null ? xs : [...xs, laneX];
    const left = Math.min(...ends);
    const right = Math.max(...ends);
    return right > left ? [{ y, left, right }] : [];
  });
  const deepest = Math.max(...rows.keys());
  return {
    trunkTop: { x: px, top: parent.y + NODE_H, bottom: busY },
    buses,
    lane: laneX === null || deepest <= busY ? null : { x: laneX, top: busY, bottom: deepest },
  };
}

/**
 * The bus beneath one parent: a drop to a junction dot, a bar across the
 * children, a drop to each. A link's words are haloed in the ground they sit
 * on, so a line that still runs under them breaks rather than striking them
 * out.
 */
function busSvg(
  parent: TopologyNode,
  children: readonly [TopologyNode, TopologyEdge][],
  places: ReadonlyMap<string, EdgeLabelPlace>,
  groups: readonly TopologyGroup[],
): string {
  // Lines leave a node below its name and address, never through them.
  const { trunkTop, buses, lane } = busLines(parent, children);
  const media = new Set(children.map(([, edge]) => edge.medium));
  const busMedium: ConnectionMedium =
    media.size === 1 ? (children[0]?.[1].medium ?? 'cable') : 'cable';
  // The trunk takes the children's own dash when every one of them agrees —
  // which on the signal-flow map means a bus of one family reads as that family
  // rather than as a plain cable.
  const dashes = new Set(children.map(([, edge]) => edge.dash));
  const busDash = dashes.size === 1 ? (children[0]?.[1].dash ?? null) : null;
  const busStroke = edgeLine(busMedium, null, busDash).stroke;
  const busInk = strokeAttributes(busMedium, null, busDash);
  const parts = [
    `<line x1="${String(trunkTop.x)}" y1="${String(trunkTop.top)}" x2="${String(trunkTop.x)}" y2="${String(trunkTop.bottom)}" ${busInk} />`,
    `<circle cx="${String(trunkTop.x)}" cy="${String(trunkTop.bottom)}" r="5" fill="${busStroke}" />`,
    ...buses.map(
      (bus) =>
        `<line x1="${String(bus.left)}" y1="${String(bus.y)}" x2="${String(bus.right)}" y2="${String(bus.y)}" ${busInk} />`,
    ),
    lane === null
      ? ''
      : `<line x1="${String(lane.x)}" y1="${String(lane.top)}" x2="${String(lane.x)}" y2="${String(lane.bottom)}" ${busInk} />`,
  ];
  for (const [child, edge] of children) {
    const cx = centerX(child);
    const busY = busYFor(parent, edge);
    const line = `<line x1="${String(cx)}" y1="${String(busY)}" x2="${String(cx)}" y2="${String(child.y)}" ${strokeAttributes(edge.medium, edge.color, edge.dash)} />`;
    const place = places.get(edge.id);
    const label =
      edge.label === '' || place === undefined
        ? ''
        : `<text x="${String(place.x)}" y="${String(place.y)}"${place.anchor === 'end' ? ' text-anchor="end"' : ''} fill="${MUTED}" font-size="${String(LINK_LABEL_SIZE)}" stroke="${groundUnder(groups, textBox(place.x, place.y, place.anchor, edge.label, LINK_LABEL_SIZE))}" stroke-width="${String(LINK_LABEL_HALO)}" stroke-linejoin="round" paint-order="stroke">${escapeXml(edge.label)}</text>`;
    // A link over a run opens the run: the line, a wider invisible hit area, and the label
    parts.push(
      edge.dropId === null
        ? `${line}${label}`
        : `<a href="/drops/${edge.dropId}" data-drop-id="${edge.dropId}" role="link" aria-label="Run ${escapeXml(edge.label)}"><title>Run ${escapeXml(edge.label)}</title><line x1="${String(cx)}" y1="${String(busY)}" x2="${String(cx)}" y2="${String(child.y)}" stroke="transparent" stroke-width="${String(HIT_WIDTH)}" />${line}${label}</a>`,
    );
  }
  return parts.join('');
}

/**
 * The ground a word is written on, for its halo: a room's faint fill when the
 * word sits inside a room's boundary, else the map's own ground.
 */
function groundUnder(groups: readonly TopologyGroup[], box: TextBox): string {
  const inRoom = groups.some(
    (group) =>
      group.kind === 'room' &&
      box.left >= group.x &&
      box.right <= group.x + group.w &&
      box.top >= group.y &&
      box.bottom <= group.y + group.h,
  );
  return inRoom ? GROUP_ROOM_FILL : BACKGROUND;
}

/**
 * The device a node stands for. On the Layer 3 map a device is drawn once in
 * each subnet it has an address in, and each copy's id is the subnet's id and
 * the device's, with a colon between.
 */
function nodeItemId(node: TopologyNode): string {
  return node.id.slice(node.id.lastIndexOf(':') + 1);
}

/**
 * How many devices and links the map shows: each device once however many
 * subnets it is drawn in, and none of what the map adds to explain itself (the
 * internet over a modem, a spare run's square, the line between two copies of
 * one device).
 */
export function topologyTally(
  topology: Pick<Topology, 'nodes' | 'edges'>,
): Readonly<Record<'devices' | 'links', number>> {
  const devices = new Map(
    topology.nodes
      .filter((node) => node.kind === 'device')
      .map((node) => [node.id, nodeItemId(node)] as const),
  );
  return {
    devices: new Set(devices.values()).size,
    links: topology.edges.filter((edge) => {
      const from = devices.get(edge.from);
      const to = devices.get(edge.to);
      return from !== undefined && to !== undefined && from !== to;
    }).length,
  };
}

/** A device links to its own page; the app catches the click, a report or an SVG viewer follows it. */
function nodeSvg(node: TopologyNode): string {
  const body = nodeBodySvg(node);
  if (node.kind === 'device') {
    const itemId = nodeItemId(node);
    return `<a href="/items/${itemId}" data-node-id="${itemId}" role="link"><title>${escapeXml(nodeSpokenName(node))}</title>${body}</a>`;
  }
  if (node.kind === 'run') {
    const dropId = node.id.slice('run:'.length);
    return `<a href="/drops/${dropId}" data-drop-id="${dropId}" role="link"><title>Spare run ${escapeXml(nodeSpokenName(node))}</title>${body}</a>`;
  }
  return body;
}

function nodeBodySvg(node: TopologyNode): string {
  const cx = centerX(node);
  const boxX = node.x + (NODE_W - ICON_BOX) / 2;
  // The model's product picture fills the icon's own square, whole rather than
  // cropped, clipped to the square's rounded corners; a device whose model has
  // no picture keeps its line icon.
  const plate = `<rect x="${String(boxX)}" y="${String(node.y)}" width="${String(ICON_BOX)}" height="${String(ICON_BOX)}" rx="10" fill="${NODE_FILL}" stroke="${node.color ?? NODE_STROKE}"${node.color === null ? '' : ' stroke-width="2" stroke-dasharray="4 3"'} />`;
  if (node.picture !== null) {
    const clip = `clip-${node.id}`;
    return `<g>${plate}<clipPath id="${escapeXml(clip)}"><rect x="${String(boxX)}" y="${String(node.y)}" width="${String(ICON_BOX)}" height="${String(ICON_BOX)}" rx="10" /></clipPath><image href="${escapeXml(node.picture)}" x="${String(boxX)}" y="${String(node.y)}" width="${String(ICON_BOX)}" height="${String(ICON_BOX)}" preserveAspectRatio="xMidYMid meet" clip-path="url(#${escapeXml(clip)})" />${nodeTextSvg(node, cx)}</g>`;
  }
  const glyph =
    node.icon === null
      ? `<path d="M -8,-11 L 11,0 L -8,11 Z" fill="${MEDIUM_STROKE.cable}" transform="translate(${String(cx)} ${String(node.y + ICON_BOX / 2)})" />`
      : `<rect x="${String(boxX)}" y="${String(node.y)}" width="${String(ICON_BOX)}" height="${String(ICON_BOX)}" rx="10" fill="${NODE_FILL}" stroke="${node.color ?? NODE_STROKE}"${node.color === null ? '' : ' stroke-width="2" stroke-dasharray="4 3"'} /><path d="${ICON_PATHS[node.icon]}" transform="translate(${String(boxX + ICON_INSET)} ${String(node.y + ICON_INSET)})" fill="none" stroke="${TEXT}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />`;
  return `<g>${glyph}${nodeTextSvg(node, cx)}</g>`;
}

/**
 * What a node's link is called: the two lines it draws, name then the line
 * beneath. It is the link's `<title>`, which names an SVG link (SVG-AAM) and
 * shows as its tooltip, rather than an aria-label: axe counts the title among
 * the link's visible words, so no label could contain them (WCAG 2.5.3).
 */
function nodeSpokenName(node: TopologyNode): string {
  return node.sub === '' ? node.label : `${node.label} ${node.sub}`;
}

/** A node's name and the line beneath it, centered under whatever the node draws. */
function nodeTextSvg(node: TopologyNode, cx: number): string {
  return `<text x="${String(cx)}" y="${String(node.y + ICON_BOX + NAME_BASELINE)}" text-anchor="middle" fill="${TEXT}" font-size="${String(NAME_SIZE)}" font-weight="600">${escapeXml(node.label)}</text><text x="${String(cx)}" y="${String(node.y + ICON_BOX + SUB_BASELINE)}" text-anchor="middle" fill="${MUTED}" font-size="10">${escapeXml(node.sub)}</text>`;
}

interface TextBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * How wide a line of text runs, glyph by glyph (`glyphEms`), each erring a
 * little wide. An even 0.6em a character overstated a link's words by a fifth,
 * so words that fitted beside their line were moved off it, or across the next.
 */
function textWidth(text: string, size: number): number {
  return glyphEms(text) * size;
}

/**
 * The box a line of text takes, by an estimate of its width (the layout runs
 * before anything is drawn, and must agree in the page, the SVG download, and
 * the report).
 */
function textBox(
  x: number,
  baseline: number,
  anchor: 'start' | 'end',
  text: string,
  size: number,
): TextBox {
  const width = textWidth(text, size);
  const left = anchor === 'start' ? x : x - width;
  return {
    left,
    top: baseline - size * TEXT_ASCENT_EM,
    right: left + width,
    bottom: baseline + size * TEXT_DESCENT_EM,
  };
}

function boxesOverlap(a: TextBox, b: TextBox): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

function nodeBox(node: Pick<TopologyNode, 'x' | 'y' | 'w' | 'h'>): TextBox {
  return { left: node.x, top: node.y, right: node.x + node.w, bottom: node.y + node.h };
}

/** Where a boundary's name is written: where `nameGroups` put it, else the head's top-left. */
function groupLabelAt(group: TopologyGroup): { readonly x: number; readonly y: number } {
  return {
    x: group.labelX ?? group.x + GROUP_PAD,
    y: group.labelY ?? group.y + GROUP_LABEL_BASELINE,
  };
}

function groupLabelBox(group: TopologyGroup): TextBox {
  const at = groupLabelAt(group);
  return textBox(at.x, at.y, 'start', group.label, GROUP_LABEL_SIZE);
}

/** A boundary's dashed outline along its top and down its sides, where words run into it. */
function outlineBoxes(group: TopologyGroup): TextBox[] {
  const right = group.x + group.w;
  const bottom = group.y + group.h;
  return [
    { left: group.x, top: group.y - OUTLINE_INK, right, bottom: group.y + OUTLINE_INK },
    { left: group.x - OUTLINE_INK, top: group.y, right: group.x + OUTLINE_INK, bottom },
    { left: right - OUTLINE_INK, top: group.y, right: right + OUTLINE_INK, bottom },
  ];
}

/**
 * The ink of every line the hierarchy draws, as thin boxes: each parent's trunk
 * down to its bus, the bus across its children, and the drop from the bus into
 * each child — the lines `busSvg` draws. A boundary's name and a link's words
 * are kept off them. The extra links drawn straight from one device to another
 * are not here: they run at an angle, faintly, and the words' halo breaks them.
 */
function lineBoxes(nodes: readonly TopologyNode[], edges: readonly TopologyEdge[]): TextBox[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const children = new Map<TopologyNode, [TopologyNode, TopologyEdge][]>();
  for (const edge of edges) {
    const parent = byId.get(edge.from);
    const child = byId.get(edge.to);
    if (edge.tree && parent !== undefined && child !== undefined) {
      children.set(parent, [...(children.get(parent) ?? []), [child, edge]]);
    }
  }
  const vertical = (x: number, top: number, bottom: number): TextBox => ({
    left: x - LINE_INK,
    top: Math.min(top, bottom),
    right: x + LINE_INK,
    bottom: Math.max(top, bottom),
  });
  const boxes: TextBox[] = [];
  for (const [parent, below] of children) {
    const { trunkTop, buses, lane } = busLines(parent, below);
    boxes.push(
      vertical(trunkTop.x, trunkTop.top, trunkTop.bottom),
      ...buses.map((bus) => ({
        left: bus.left,
        top: bus.y - LINE_INK,
        right: bus.right,
        bottom: bus.y + LINE_INK,
      })),
      ...(lane === null ? [] : [vertical(lane.x, lane.top, lane.bottom)]),
    );
    for (const [child, edge] of below) {
      boxes.push(vertical(centerX(child), busYFor(parent, edge), child.y));
    }
  }
  return boxes;
}

/**
 * Where a name may start on one band of a boundary: at its left inset, then
 * just past each line that crosses the band inside the boundary, left to right.
 */
function nameStarts(group: TopologyGroup, band: TextBox, lines: readonly TextBox[]): number[] {
  const past = lines
    .filter(
      (line) =>
        line.bottom - line.top > line.right - line.left &&
        line.top < band.bottom &&
        band.top < line.bottom &&
        line.left >= group.x &&
        line.right <= group.x + group.w,
    )
    .map((line) => line.right - LINE_INK + LINK_LABEL_OFFSET)
    .toSorted((a, b) => a - b);
  return [group.x + GROUP_PAD, ...past];
}

/** One place a boundary's name may go, and the boundary it needs to go there. */
interface NamePlace {
  readonly x: number;
  readonly y: number;
  readonly box: TextBox;
  readonly group: TopologyGroup;
}

/** A name fits a place inside its boundary that nothing already drawn or written covers. */
function nameFits(place: NamePlace, taken: readonly TextBox[]): boolean {
  return (
    place.box.right <= place.group.x + place.group.w - GROUP_PAD / 2 &&
    !taken.some((other) => boxesOverlap(other, place.box))
  );
}

/**
 * Where each boundary writes its name. A room's name used to sit at the
 * top-left of its boundary, which is where the drop line into its first device
 * runs: every name longer than half a device was struck through. Each now takes
 * the first place, inside its boundary, that no line, device, outline, or name
 * already written covers — at the head's left, then just past each line into
 * the head; failing those, in a band added at the foot (left, then past each
 * line out of it), where a row of devices with nothing beneath them has no
 * lines at all. The foot is only added where the taller boundary would cover no
 * device or boundary it did not cover already. When nowhere is clear the name
 * keeps the head's left, haloed over the line, so every boundary is always
 * named.
 *
 * The boundaries along one row — their heads level — write their names in one
 * place: where any of them has no clear place at its head, all of them take
 * their feet where they can. Each choosing for itself, a row of rooms named
 * some at the top-left and some at the bottom-left, and read as if the names
 * had been dropped there at random.
 */
function nameGroups(
  groups: readonly TopologyGroup[],
  nodes: readonly TopologyNode[],
  edges: readonly TopologyEdge[],
): TopologyGroup[] {
  const lines = lineBoxes(nodes, edges);
  const nodeBoxes = nodes.map((node) => nodeBox(node));
  const named = [...groups];
  const written: TextBox[] = [];
  const placeFor =
    (group: TopologyGroup) =>
    (x: number, y: number, within: TopologyGroup): NamePlace => ({
      x,
      y,
      box: textBox(x, y, 'start', group.label, GROUP_LABEL_SIZE),
      group: within,
    });
  const headsOf = (group: TopologyGroup): NamePlace[] => {
    const placeAt = placeFor(group);
    const headY = group.y + GROUP_LABEL_BASELINE;
    return nameStarts(group, placeAt(group.x + GROUP_PAD, headY, group).box, lines).map((x) =>
      placeAt(x, headY, group),
    );
  };
  // The rows (by the top of their heads) where some boundary's head has no
  // place clear of the lines, the devices, and the other outlines.
  const footRows = new Set(
    groups
      .filter((group, at) => {
        const fixed = [
          ...lines,
          ...nodeBoxes,
          ...groups.filter((_, index) => index !== at).flatMap((other) => outlineBoxes(other)),
        ];
        return !headsOf(group).some((place) => nameFits(place, fixed));
      })
      .map((group) => group.y),
  );
  for (const [at, group] of groups.entries()) {
    const others = named.filter((_, index) => index !== at);
    const taken = [
      ...lines,
      ...nodeBoxes,
      ...written,
      ...others.flatMap((other) => outlineBoxes(other)),
    ];
    const placeAt = placeFor(group);
    const heads = headsOf(group);
    const first = heads[0] ?? placeAt(group.x + GROUP_PAD, group.y + GROUP_LABEL_BASELINE, group);
    const head = heads.find((place) => nameFits(place, taken));
    const footFirst = footRows.has(group.y);
    const footed: TopologyGroup = { ...group, h: group.h + GROUP_FOOT };
    const footY = group.y + group.h + GROUP_FOOT_BASELINE;
    const roomy =
      !nodes.some((node) => coversAny(footed, node) && !holdsNode(group, node)) &&
      !others.some(
        (other) =>
          boxesOverlap(groupBox(footed), groupBox(other)) &&
          !boxesOverlap(groupBox(group), groupBox(other)),
      );
    const foot =
      (head !== undefined && !footFirst) || !roomy
        ? undefined
        : nameStarts(footed, placeAt(footed.x + GROUP_PAD, footY, footed).box, lines)
            .map((x) => placeAt(x, footY, footed))
            .find((place) => nameFits(place, taken));
    const chosen = footFirst ? (foot ?? head ?? first) : (head ?? foot ?? first);
    named[at] = { ...chosen.group, labelX: chosen.x, labelY: chosen.y };
    written.push(chosen.box);
  }
  return named;
}

function groupBox(group: TopologyGroup): TextBox {
  return nodeBox(group);
}

/** Where one link's words are written: the baseline, and the end of the line they hang from. */
export interface EdgeLabelPlace {
  readonly x: number;
  readonly y: number;
  /** 'start' writes rightward from x, beside the line; 'end' leftward, on its other side. */
  readonly anchor: 'start' | 'end';
}

/** Whether a box is clear of every box in a list. */
function clearOf(box: TextBox, others: readonly TextBox[]): boolean {
  return !others.some((other) => boxesOverlap(other, box));
}

/**
 * Where each link's words go on the drop line from its bus to the device.
 * Each link takes the first of six places clear of every
 * boundary's name, every device, every line the hierarchy draws, every
 * boundary's outline, and every link placed before it: beside its line just
 * under the bus — above the boundary a room draws round the row, whose top edge
 * used to strike the words through — then the same on the line's left, then a
 * line lower on either side, still above the boundary, then inside the head of
 * the device's boundary, on either side. Where none of them is clear inside the
 * drawing it takes the first that is clear past its right-hand edge (the sheet
 * grows to hold it); then the first that crosses only a line, which its halo
 * breaks — a label longer than the space between two devices' lines; and never
 * writes over other words unless nothing else is left, keeping the first place.
 * Places are held to the drawing's own extent rather than the sheet's width, so
 * the answer is the same while `buildTopology` is still sizing the sheet and
 * once it has.
 */
export function edgeLabelPlaces(
  topology: Pick<Topology, 'nodes' | 'edges' | 'groups'>,
): Map<string, EdgeLabelPlace> {
  const byId = new Map(topology.nodes.map((node) => [node.id, node]));
  const groups = topology.groups ?? [];
  const extent =
    Math.max(
      0,
      ...topology.nodes.map((node) => node.x + node.w),
      ...groups.map((group) => group.x + group.w),
    ) + MARGIN;
  // Words and devices cannot be written over; a line or an outline can, at a
  // pinch, because the words' halo breaks it round the letters.
  const words: TextBox[] = [
    ...groups.map((group) => groupLabelBox(group)),
    ...topology.nodes.map((node) => nodeBox(node)),
  ];
  const lines: TextBox[] = [
    ...groups.flatMap((group) => outlineBoxes(group)),
    ...lineBoxes(topology.nodes, topology.edges),
  ];
  const inside = (box: TextBox): boolean => box.left >= 0 && box.right <= extent;
  const clear = (box: TextBox): boolean => clearOf(box, words) && clearOf(box, lines);
  const places = new Map<string, EdgeLabelPlace>();
  for (const edge of topology.edges) {
    const parent = byId.get(edge.from);
    const child = byId.get(edge.to);
    if (!edge.tree || edge.label === '' || parent === undefined || child === undefined) {
      continue;
    }
    const cx = centerX(child);
    const busY = busYFor(parent, edge);
    // The lowest place is inside the head of the boundary drawn round the
    // device, on the line its name is written on: the middle of the drop line
    // straddled the boundary's top edge.
    const inHead = child.y - GROUP_HEAD + GROUP_LABEL_BASELINE;
    const underBus = busY + LINK_LABEL_UNDER_BUS;
    const secondLine = underBus + LINK_LABEL_SECOND_LINE;
    const candidates: EdgeLabelPlace[] = [
      { x: cx + LINK_LABEL_OFFSET, y: underBus, anchor: 'start' },
      { x: cx - LINK_LABEL_OFFSET, y: underBus, anchor: 'end' },
      { x: cx + LINK_LABEL_OFFSET, y: secondLine, anchor: 'start' },
      { x: cx - LINK_LABEL_OFFSET, y: secondLine, anchor: 'end' },
      { x: cx + LINK_LABEL_OFFSET, y: inHead, anchor: 'start' },
      { x: cx - LINK_LABEL_OFFSET, y: inHead, anchor: 'end' },
    ];
    const boxes = candidates.map((place) =>
      textBox(place.x, place.y, place.anchor, edge.label, LINK_LABEL_SIZE),
    );
    const first = [
      (box: TextBox) => inside(box) && clear(box),
      (box: TextBox) => box.left >= 0 && clear(box),
      (box: TextBox) => inside(box) && clearOf(box, words),
    ]
      .map((fits) => boxes.findIndex((box) => fits(box)))
      .find((found) => found !== -1);
    const at = first ?? 0;
    const place = candidates[at];
    const box = boxes[at];
    if (place !== undefined && box !== undefined) {
      places.set(edge.id, place);
      words.push(box);
    }
  }
  return places;
}

/** Every word the map writes outside its devices: the boundaries' names and the links' words. */
function wordBoxes(topology: Pick<Topology, 'nodes' | 'edges' | 'groups'>): TextBox[] {
  const labels = new Map(topology.edges.map((edge) => [edge.id, edge.label]));
  return [
    ...(topology.groups ?? []).map((group) => groupLabelBox(group)),
    ...[...edgeLabelPlaces(topology)].map(([id, place]) =>
      textBox(place.x, place.y, place.anchor, labels.get(id) ?? '', LINK_LABEL_SIZE),
    ),
  ];
}

/** A standalone SVG document of the map. */
export function topologySvg(topology: Topology): string {
  const byId = new Map(topology.nodes.map((node) => [node.id, node]));
  const buses = new Map<string, [TopologyNode, TopologyEdge][]>();
  const extras: string[] = [];
  // A link beside one the hierarchy draws rides on its line (`withAlongside`).
  const joined = new Set(topology.edges.filter((edge) => edge.tree).map((edge) => pairOf(edge)));
  for (const edge of topology.edges) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (from === undefined || to === undefined || (!edge.tree && joined.has(pairOf(edge)))) {
      continue;
    }
    if (edge.tree) {
      buses.set(edge.from, [...(buses.get(edge.from) ?? []), [to, edge]]);
    } else {
      const [upper, lower] = from.y <= to.y ? [from, to] : [to, from];
      extras.push(
        `<line x1="${String(centerX(upper))}" y1="${String(upper.y + NODE_H)}" x2="${String(centerX(lower))}" y2="${String(lower.y)}" ${strokeAttributes(edge.medium, edge.color, edge.dash)} opacity="0.5" />`,
      );
    }
  }
  const places = edgeLabelPlaces(topology);
  const lines = [...buses].map(([parentId, children]) => {
    const parent = byId.get(parentId);
    return parent === undefined ? '' : busSvg(parent, children, places, topology.groups ?? []);
  });
  const loose = topology.nodes.find(
    (node) =>
      node.kind === 'device' &&
      !buses.has(node.id) &&
      !topology.edges.some((edge) => edge.to === node.id || edge.from === node.id),
  );
  const spare = topology.nodes.find((node) => node.kind === 'run');
  const spareCaption =
    spare === undefined
      ? ''
      : `<text x="${String(MARGIN)}" y="${String(captionY(topology, spare))}" fill="${MUTED}" font-size="11">Spare runs</text>`;
  const caption =
    topology.unlinked > 0 && loose !== undefined
      ? `<text x="${String(MARGIN)}" y="${String(captionY(topology, loose))}" fill="${MUTED}" font-size="11">Not linked</text>`
      : '';
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(topology.width)}" height="${String(topology.height)}" viewBox="0 0 ${String(topology.width)} ${String(topology.height)}" role="group" aria-label="Topology of ${escapeXml(topology.title)}" font-family="system-ui, -apple-system, Segoe UI, sans-serif">`,
    `<rect width="${String(topology.width)}" height="${String(topology.height)}" rx="12" fill="${BACKGROUND}" />`,
    ...(topology.lanes ?? []).map((lane) => laneSvg(lane)),
    ...(topology.groups ?? []).map((group) => groupSvg(group)),
    ...lines,
    ...extras,
    // A boundary's name is written over the lines: a drop line through "Comms
    // closet" struck the name out when it was drawn beneath.
    ...(topology.groups ?? []).map((group) => groupNameSvg(group)),
    caption,
    spareCaption,
    ...topology.nodes.map((node) => nodeSvg(node)),
    legendSvg(topology),
    '</svg>',
  ].join('');
}

/** A boundary holds a node when the node is drawn wholly inside it. */
function holdsNode(group: TopologyGroup, node: TopologyNode): boolean {
  return (
    node.x >= group.x &&
    node.y >= group.y &&
    node.x + node.w <= group.x + group.w &&
    node.y + node.h <= group.y + group.h
  );
}

/**
 * Where a row's caption ("Not linked", "Spare runs") sits. Its place is the
 * line above the node it names, except when a boundary drawn round that node
 * writes its own name on the same line: a boundary whose head sits directly
 * above the row starts at the same left edge and two pixels from the same
 * baseline, and the two were printed one over the other so that neither could
 * be read. The caption then goes above that boundary's head, which is where the
 * row's reserved band already leaves room. A boundary that begins higher up — a
 * room whose other devices are drawn above — writes its name far from this line
 * and moves nothing.
 */
function captionY(topology: Topology, node: TopologyNode): number {
  const line = node.y - CAPTION_OFFSET;
  const overprinted = (topology.groups ?? []).filter(
    (group) =>
      holdsNode(group, node) && Math.abs(groupLabelAt(group).y - line) < CAPTION_LINE_HEIGHT,
  );
  return overprinted.length === 0
    ? line
    : Math.min(line, ...overprinted.map((group) => group.y - CAPTION_OFFSET));
}

/**
 * One boundary: a dashed outline drawn behind the devices — a room's boundary
 * filled faintly so the room reads as an area, a device's own children ringed
 * with a finer dotted line and no fill, since they sit inside their room's
 * boundary. Its name is drawn later, over the lines (`groupNameSvg`); the
 * outline carries it as its spoken name.
 */
function groupSvg(group: TopologyGroup): string {
  const room = group.kind === 'room';
  const name = escapeXml(group.label);
  return `<g role="group" aria-label="${room ? `Room ${name}` : name}"><rect x="${String(group.x)}" y="${String(group.y)}" width="${String(group.w)}" height="${String(group.h)}" rx="12" fill="${room ? GROUP_ROOM_FILL : 'none'}" stroke="${room ? GROUP_ROOM_STROKE : GROUP_CHILD_STROKE}" stroke-dasharray="${room ? GROUP_ROOM_DASH : GROUP_CHILD_DASH}" /></g>`;
}

/**
 * A boundary's name where `nameGroups` put it — clear of the lines wherever
 * there was room, and drawn over them so that where there was none a line
 * passing under it breaks in the halo (the room's own fill) rather than
 * striking through the words. Hidden from a screen reader, which hears the
 * name on the outline itself.
 */
function groupNameSvg(group: TopologyGroup): string {
  const at = groupLabelAt(group);
  return `<text x="${String(at.x)}" y="${String(at.y)}" fill="${MUTED}" font-size="${String(GROUP_LABEL_SIZE)}" stroke="${GROUP_ROOM_FILL}" stroke-width="${String(GROUP_LABEL_HALO)}" stroke-linejoin="round" paint-order="stroke" aria-hidden="true">${escapeXml(group.label)}</text>`;
}

/** One swimlane of the layer-3 map: its band and the subnet named down its left. */
function laneSvg(lane: TopologyLane): string {
  const name = escapeXml(`${lane.label} ${lane.sub}`);
  return `<g role="group" aria-label="${name}"><rect x="${String(lane.x)}" y="${String(lane.y)}" width="${String(lane.w)}" height="${String(lane.h)}" rx="10" fill="${LANE_FILL}" stroke="${LANE_STROKE}" /><text x="${String(lane.x + LANE_PAD)}" y="${String(lane.y + LANE_LABEL_BASELINE)}" fill="${TEXT}" font-size="12" font-weight="600">${escapeXml(lane.label)}</text><text x="${String(lane.x + LANE_PAD)}" y="${String(lane.y + LANE_SUB_BASELINE)}" fill="${MUTED}" font-size="10">${escapeXml(lane.sub)}</text></g>`;
}

/** One entry of the key: its row, where it starts, and which line of the band it is on. */
interface LegendEntry {
  readonly row: LegendRow;
  readonly x: number;
  readonly line: number;
}

/**
 * The key laid out along the foot of a map this wide: each entry as wide as its
 * swatch and words, the next after a gap, wrapping to a new line of the band
 * before an entry would run past the margin — the fixed 150-unit spacing ran a
 * long key off the side of a narrow map.
 */
function legendLayout(legend: readonly LegendRow[], width: number): LegendEntry[] {
  let x = MARGIN;
  let line = 0;
  return legend.map((row) => {
    const span = LEGEND_SWATCH + LEGEND_TEXT_GAP + textWidth(row.label, LEGEND_TEXT_SIZE);
    if (x > MARGIN && x + span > width - MARGIN) {
      x = MARGIN;
      line += 1;
    }
    const entry = { row, x, line };
    x += span + LEGEND_ENTRY_GAP;
    return entry;
  });
}

/** How many lines the key takes on a map this wide; none for an empty key. */
function legendLines(legend: readonly LegendRow[], width: number): number {
  return legend.length === 0
    ? 0
    : 1 + Math.max(...legendLayout(legend, width).map((entry) => entry.line));
}

/**
 * The same map without the key along its foot, the sheet that much shorter. The
 * page lists the key beside the map, in type that stays readable however small
 * "Fit" draws the drawing, and with the drawing's own key as well it showed the
 * key twice. The downloads and the report, which have no key beside them, keep
 * it in the drawing.
 */
export function withoutKey(topology: Topology): Topology {
  return {
    ...topology,
    legend: [],
    height: topology.height - legendLines(topology.legend, topology.width) * LEGEND_H,
  };
}

/**
 * The key band along the foot of the map: per entry a swatch drawn as the line
 * it stands for — its color and its own dash, the way the page's key draws it
 * (the swatch used to be a solid bar, so VPN read as solid in the drawing and
 * dotted on the page) — and its name.
 */
function legendSvg(topology: Topology): string {
  if (topology.legend.length === 0) {
    return '';
  }
  const top = topology.height - legendLines(topology.legend, topology.width) * LEGEND_H;
  const rows = legendLayout(topology.legend, topology.width).map(({ row, x, line }) => {
    const y = top + line * LEGEND_H + LEGEND_H / 2;
    const dash = row.dash === undefined || row.dash === '' ? '' : ` stroke-dasharray="${row.dash}"`;
    // Each swatch-and-label pair is a listitem so the role="list" key has the
    // children its role requires (axe aria-required-children).
    return `<g role="listitem" aria-label="${escapeXml(row.label)}"><line x1="${String(x)}" y1="${String(y)}" x2="${String(x + LEGEND_SWATCH)}" y2="${String(y)}" stroke="${row.color}" stroke-width="${String(LEGEND_SWATCH_H)}"${dash} /><text x="${String(x + LEGEND_SWATCH + LEGEND_TEXT_GAP)}" y="${String(y + LEGEND_TEXT_BASELINE)}" fill="${MUTED}" font-size="${String(LEGEND_TEXT_SIZE)}">${escapeXml(row.label)}</text></g>`;
  });
  return `<g role="list" aria-label="Cable key">${rows.join('')}</g>`;
}
