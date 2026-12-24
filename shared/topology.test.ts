// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { CABLE_TYPE_LABELS, DROP_COLOR_HEX } from './cable.ts';
import {
  BLANK_LINK_DETAILS,
  CONNECTION_MEDIA,
  CONNECTION_MEDIUM_LABELS,
} from './schemas/connection.ts';
import { FIXTURE_AT as AT, itemFixture, propertyFixture, roomFixture } from './test-fixtures.ts';
import {
  buildL3Topology,
  buildTopology,
  edgeLabelPlaces,
  fitScale,
  movedPosition,
  signalFamilyOf,
  signalLegend,
  signalStyle,
  TOPOLOGY_FIT_MAX,
  type Topology,
  type TopologyNode,
  topologySvg,
  topologyTally,
  withoutKey,
} from './topology.ts';
import { CABLE_TYPE_HEX } from './wiring-colors.ts';
import type { CableDrop } from './schemas/cable-drop.ts';
import type { Connection } from './schemas/connection.ts';
import type { Item } from './schemas/item.ts';
import type { ClientTree } from './schemas/responses.ts';

// The hierarchy: modem (with its ISP above) → router → switch → panel →
// devices, wireless links dashed, unlinked network devices in a row of
// their own, and pass-through mode joining the hops behind a panel port.

/** Two baselines this far apart are on separate lines of 11px caption text. */
const CAPTION_CLEARANCE = 12;

/** The baseline of the one `<text>` in the SVG whose whole content is `text`. */
function textBaseline(svg: string, text: string): number {
  const found = new RegExp(String.raw`<text x="\d+" y="(-?\d+)"[^>]*>${text}</text>`, 'u').exec(
    svg,
  );
  if (found === null) {
    throw new Error(`The map draws no text "${text}"`);
  }
  return Number(found[1]);
}

/** The whole map with one link of the given medium between two devices. */
function mapOfMedium(medium: Connection['medium']) {
  return buildTopology(TREE, [
    {
      id: `x-${medium}`,
      clientId: 'c',
      a: { itemId: 'i-core', port: null },
      b: { itemId: 'i-cam', port: null },
      medium,
      fiberMode: null,
      termination: null,
      dropId: null,
      ...BLANK_LINK_DETAILS,
      notes: '',
      createdAt: AT,
      updatedAt: AT,
    },
  ]);
}

const rack = {
  identifier: '',
  id: 'k-1',
  roomId: 'r-closet',
  name: 'Rack 1',
  depth: '',
  mountType: '',
  kind: '' as const,
  role: '',
  units: 12,
  numbering: 'bottom' as const,
  sortOrder: 0,
  createdAt: AT,
  updatedAt: AT,
};

const runToDesk: CableDrop = {
  identifier: '',
  id: 'd-1',
  roomId: 'r-desk',
  cableId: 'CBL-0001',
  label: 'D-01',
  lengthValue: 60,
  lengthUnit: 'ft',
  cableType: 'cat6',
  terminationType: 'rj45_keystone',
  fromLocationText: '',
  fromNode: { type: 'item', id: 'i-panel', port: 3 },
  toNode: null,
  color: null,
  status: 'active',
  testedOn: null,
  testResult: '',
  measuredLength: null,
  sortOrder: 0,
  createdAt: AT,
  updatedAt: AT,
};

const TREE: ClientTree = {
  client: { identifier: '', id: 'c', name: 'Acme & Co', createdAt: AT, updatedAt: AT },
  properties: [
    propertyFixture('p-clinic', 'Clinic', [
      roomFixture('r-closet', {
        racks: [
          {
            rack,
            items: [
              itemFixture('i-modem', 'modem_ont', { name: 'ONT', details: { isp: 'Spectrum' } }),
              itemFixture('i-gw', 'router', { name: 'Gateway', ipAddress: '10.0.0.1' }),
              itemFixture('i-core', 'switch', { name: 'Core <1>', details: { portCount: 8 } }),
              itemFixture('i-panel', 'patch_panel', { name: 'Panel', details: { portCount: 4 } }),
              itemFixture('i-shelf', 'shelf', { name: 'Shelf' }),
            ],
          },
        ],
        items: [itemFixture('i-ap', 'access_point', { name: 'AP 1' })],
        rooms: [
          roomFixture('r-desk', {
            items: [itemFixture('i-cam', 'camera', { name: 'Cam' })],
            drops: [runToDesk],
          }),
        ],
      }),
      roomFixture('r-reception', {
        items: [
          itemFixture('i-ap2', 'access_point', { name: 'AP 2' }),
          itemFixture('i-spare', 'switch', { name: 'Spare switch', details: { portCount: 8 } }),
        ],
      }),
    ]),
    propertyFixture('p-warehouse', 'Warehouse', [
      roomFixture('r-office', { items: [itemFixture('i-wh', 'router', { name: 'WH gateway' })] }),
    ]),
  ],
};

function link(
  id: string,
  a: string,
  b: string,
  medium: Connection['medium'],
  ports: [number | null, number | null],
  dropId: string | null = null,
): Connection {
  return {
    id,
    clientId: 'c',
    a: { itemId: a, port: ports[0] },
    b: { itemId: b, port: ports[1] },
    medium,
    fiberMode: null,
    termination: medium === 'cable' ? 'rj45' : null,
    dropId,
    ...BLANK_LINK_DETAILS,
    notes: '',
    createdAt: AT,
    updatedAt: AT,
  };
}

const LINKS = [
  link('l-wan', 'i-modem', 'i-gw', 'cable', [1, 1]),
  link('l-lan', 'i-gw', 'i-core', 'cable', [2, 1]),
  link('l-patch', 'i-core', 'i-panel', 'cable', [3, 3]),
  link('l-run', 'i-panel', 'i-cam', 'cable', [3, 1], 'd-1'),
  link('l-ap', 'i-core', 'i-ap', 'cable', [2, null]),
  link('l-mesh', 'i-ap2', 'i-ap', 'mesh', [null, null]),
  link('l-vpn', 'i-gw', 'i-wh', 'vpn', [null, null]),
];

/** The fixture tree with the desk's drops replaced. */
function withDeskDrops(drops: readonly CableDrop[]): ClientTree {
  return {
    ...TREE,
    properties: TREE.properties.map((property) =>
      property.property.id === 'p-clinic'
        ? {
            ...property,
            rooms: property.rooms.map((room) =>
              room.room.id === 'r-closet'
                ? { ...room, rooms: room.rooms.map((sub) => ({ ...sub, drops: [...drops] })) }
                : room,
            ),
          }
        : property,
    ),
  };
}

function labels(topology: ReturnType<typeof buildTopology>): string[] {
  return topology.nodes.map((node) => node.label);
}

function tree(topology: ReturnType<typeof buildTopology>): string[] {
  return topology.edges
    .filter((edge) => edge.tree)
    .map((edge) => `${edge.from} → ${edge.to}${edge.label === '' ? '' : ` (${edge.label})`}`);
}

/** The WLANs the wireless-join tests name. */
const WLANS = [
  { id: 'w-staff', ssid: 'Acme' },
  { id: 'w-guest', ssid: 'Acme-Guest' },
];

/** A client with an access point in each property and a camera joined to a WLAN. */
function wirelessTree(cameraDetails: Record<string, unknown>): ClientTree {
  return {
    client: { identifier: '', id: 'c', name: 'Wireless Co', createdAt: AT, updatedAt: AT },
    properties: [
      propertyFixture('p-1', 'Clinic', [
        roomFixture('r-1', {
          items: [
            itemFixture('i-ap', 'access_point', {
              name: 'Lobby AP',
              details: { ssids: ['w-staff', 'w-guest'] },
            }),
            itemFixture('i-cam', 'camera', { name: 'Door camera', details: cameraDetails }),
          ],
        }),
      ]),
      propertyFixture('p-2', 'Warehouse', [
        roomFixture('r-2', {
          items: [
            itemFixture('i-ap-far', 'access_point', {
              name: 'Far AP',
              details: { ssids: ['w-staff'] },
            }),
          ],
        }),
      ]),
    ],
  };
}

/** A client whose rack holds the core switch, with the given devices in the room. */
function childTree(items: readonly Item[]): ClientTree {
  return {
    client: { identifier: '', id: 'c', name: 'Acme', createdAt: AT, updatedAt: AT },
    properties: [
      propertyFixture('p', 'P', [
        roomFixture('r', {
          racks: [
            {
              rack,
              items: [itemFixture('i-core', 'switch', { name: 'Core', details: { portCount: 8 } })],
            },
          ],
          items,
        }),
      ]),
    ],
  };
}

describe('buildTopology', () => {
  it('hangs every device beneath what it links to, the ISP on top, hops through the panel', () => {
    const topology = buildTopology(TREE, LINKS);
    expect(topology.title).toBe('Acme & Co');
    // Depth first, children in rank order (a router before a switch)
    expect(tree(topology)).toEqual([
      'isp:i-modem → i-modem',
      'i-modem → i-gw (1 → 1)',
      'i-gw → i-wh (VPN)',
      'i-gw → i-core (2 → 1)',
      'i-core → i-panel (3 → 3)',
      'i-panel → i-cam (3 → 1 · D-01 60 ft)',
      'i-core → i-ap (2 → )',
      'i-ap → i-ap2 (Mesh (wireless))',
    ]);
    // Rack furniture is never drawn; a linked device shows its IP, others their room
    expect(labels(topology)).not.toContain('Shelf');
    const gateway = topology.nodes.find((node) => node.id === 'i-gw');
    expect(gateway?.sub).toBe('10.0.0.1');
    expect(topology.nodes.find((node) => node.id === 'i-cam')?.sub).toBe('r-desk');
    const isp = topology.nodes.find((node) => node.kind === 'isp');
    expect(isp).toMatchObject({ label: 'Spectrum', sub: 'Internet', icon: null });
    // Children sit below their parent, the parent centered over them
    const core = topology.nodes.find((node) => node.id === 'i-core');
    const panel = topology.nodes.find((node) => node.id === 'i-panel');
    expect((panel?.y ?? 0) > (core?.y ?? 0)).toBe(true);
    expect(topology.hidden).toBe(0);
    expect(topology.filtered).toBe(0);
  });

  it('puts devices that link to nothing in a row of their own', () => {
    const topology = buildTopology(TREE, LINKS);
    expect(topology.unlinked).toBe(1);
    const spare = topology.nodes.find((node) => node.id === 'i-spare');
    const lowest = Math.max(
      ...topology.nodes.filter((node) => node.id !== 'i-spare').map((node) => node.y),
    );
    expect((spare?.y ?? 0) > lowest).toBe(true);
    expect(topologySvg(topology)).toContain('Not linked');
  });

  it('keeps the row caption clear of the room boundary’s own name', () => {
    // Every device unlinked, all in one room: the room's boundary is drawn
    // directly round the unlinked row, so its name lands on the same line the
    // caption wants — the case the screenshots caught, where the two were
    // printed one over the other and neither could be read.
    const topology = buildTopology(
      {
        client: { identifier: '', id: 'c', name: 'Acme', createdAt: AT, updatedAt: AT },
        properties: [
          propertyFixture('p', 'P', [
            roomFixture('r-closet', {
              items: [
                itemFixture('i-a', 'switch', { name: 'Core' }),
                itemFixture('i-b', 'access_point', { name: 'AP' }),
              ],
            }),
          ]),
        ],
      },
      [],
    );
    const svg = topologySvg(topology);
    const closet = (topology.groups ?? []).find((group) => group.id === 'room:r-closet');
    expect(closet).toBeDefined();
    const caption = textBaseline(svg, 'Not linked');
    const name = textBaseline(svg, closet?.label ?? '');
    expect(name - caption).toBeGreaterThanOrEqual(CAPTION_CLEARANCE);
    // The caption is still on the sheet, and one boundary carries the name.
    expect(caption).toBeGreaterThan(0);
    expect(svg.split(`aria-label="Room ${closet?.label ?? ''}"`)).toHaveLength(2);
  });

  it('passes through patch panels: one link per run, its length added up', () => {
    const topology = buildTopology(TREE, LINKS, { passthrough: true });
    expect(labels(topology)).not.toContain('Panel');
    expect(tree(topology)).toContain('i-core → i-cam (3 → 1 · D-01 60 ft)');
    expect(topology.edges.some((edge) => edge.id === 'l-patch+l-run')).toBe(true);
    // A port patched on one side only links nothing
    const dangling = buildTopology(TREE, LINKS.slice(2, 3), { passthrough: true });
    expect(dangling.edges).toEqual([]);
  });

  it('draws a wiring map keyed by cable type, with a legend', () => {
    const network = buildTopology(TREE, LINKS);
    // The network map's key names the media present.
    expect(network.legend.map((row) => row.label)).toEqual(
      expect.arrayContaining(['Ethernet cable', 'Mesh (wireless)', 'VPN']),
    );
    const wiring = buildTopology(TREE, LINKS, { colorBy: 'cableType' });
    // The wiring map's key names the cable types drawn, in the fixed order.
    expect(wiring.legend).toContainEqual({
      label: CABLE_TYPE_LABELS.cat6,
      color: CABLE_TYPE_HEX.cat6,
    });
    // The run over the cat6 drop is drawn in the cat6 color.
    const run = wiring.edges.find((edge) => edge.id === 'l-run');
    expect(run?.color).toBe(CABLE_TYPE_HEX.cat6);
    // The key is rendered into the SVG and the height makes room for it.
    const svg = topologySvg(wiring);
    expect(svg).toContain('Cable key');
    expect(svg).toContain(CABLE_TYPE_LABELS.cat6);
    // The height leaves room for the key below the lowest node.
    const lowest = Math.max(...wiring.nodes.map((node) => node.y));
    expect(wiring.height).toBeGreaterThan(lowest);
  });

  it('names a run without a known length, and forgets a drop it cannot find', () => {
    const unmeasured = withDeskDrops([{ ...runToDesk, lengthValue: null }]);
    expect(tree(buildTopology(unmeasured, LINKS))).toContain('i-panel → i-cam (3 → 1 · D-01)');
    const unknownDrop = buildTopology(TREE, [
      link('l-x', 'i-core', 'i-ap', 'cable', [2, null], 'd-9'),
    ]);
    expect(tree(unknownDrop)).toContain('i-core → i-ap (2 → )');
  });

  it('scopes to one property and counts the links that leave it', () => {
    const topology = buildTopology(TREE, LINKS, { propertyId: 'p-clinic' });
    expect(topology.title).toBe('Acme & Co · Clinic');
    expect(labels(topology)).not.toContain('WH gateway');
    expect(topology.hidden).toBe(1);
  });

  it('keeps chosen rooms whole and draws only the chosen media', () => {
    const rooms = buildTopology(TREE, LINKS, { roomIds: ['r-desk', 'r-office'] });
    expect(labels(rooms)).toEqual(['WH gateway', 'Cam']);
    expect(rooms.edges).toEqual([]);
    expect(rooms.hidden).toBe(2);

    const wireless = buildTopology(TREE, LINKS, { media: ['mesh', 'vpn'] });
    expect(wireless.edges.map((edge) => edge.medium)).toEqual(['vpn', 'mesh']);
    expect(wireless.filtered).toBe(5);
    // Every link, plus the one from the ISP down to the modem
    expect(buildTopology(TREE, LINKS, { media: [] }).edges).toHaveLength(LINKS.length + 1);
  });

  it('renders a standalone SVG with escaped names, a link per device, and dashed wireless', () => {
    const svg = topologySvg(buildTopology(TREE, LINKS));
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain('aria-label="Topology of Acme &amp; Co"');
    expect(svg).toContain('Core &lt;1&gt;');
    expect(svg).not.toContain('<1>');
    expect(svg).toContain(
      '<a href="/items/i-cam" data-node-id="i-cam" role="link"><title>Cam r-desk</title>',
    );
    expect(svg).not.toContain('href="/items/isp:');
    expect(svg).toContain('stroke-dasharray="4 4"');
    expect(svg).toContain('3 → 1 · D-01 60 ft');
    expect(svg).toContain(
      '<a href="/drops/d-1" data-drop-id="d-1" role="link" aria-label="Run 3 → 1 · D-01 60 ft">',
    );
  });

  it('gives every medium its own color, so one printed map tells them apart', () => {
    const strokes = new Set<string>();
    for (const medium of CONNECTION_MEDIA) {
      const row = mapOfMedium(medium).legend.find(
        (entry) => entry.label === CONNECTION_MEDIUM_LABELS[medium],
      );
      expect(row, `no legend key for ${medium}`).toBeDefined();
      strokes.add(row?.color ?? '');
    }
    expect(strokes.size).toBe(CONNECTION_MEDIA.length);
    // An AV run draws in its own color and dash, not the plain cable line.
    const hdmi = topologySvg(mapOfMedium('hdmi'));
    expect(hdmi).toContain('stroke="#be123c"');
    expect(hdmi).toContain('stroke-dasharray="6 3"');
  });

  it('draws nothing but the frame for a client without devices', () => {
    const empty = buildTopology({ ...TREE, properties: [] }, []);
    expect(empty.nodes).toEqual([]);
    expect(empty.unlinked).toBe(0);
    expect(topologySvg(empty)).toContain('<svg');
  });
});

describe('a manual layout on the map', () => {
  it('draws an arranged device where it was put, leaves the rest, and grows the sheet', () => {
    const auto = buildTopology(TREE, LINKS);
    const arranged = buildTopology(TREE, LINKS, { positions: { 'i-core': { x: 900, y: 1200 } } });
    expect(arranged.nodes.find((node) => node.id === 'i-core')).toMatchObject({ x: 900, y: 1200 });
    // Every node the layout does not name keeps the place it was given.
    const autoGateway = auto.nodes.find((node) => node.id === 'i-gw');
    expect(arranged.nodes.find((node) => node.id === 'i-gw')).toMatchObject({
      x: autoGateway?.x,
      y: autoGateway?.y,
    });
    // The sheet grows to hold it, so a device is never dragged off the map.
    expect(arranged.width).toBeGreaterThan(auto.width);
    expect(arranged.height).toBeGreaterThan(auto.height);
    // The drawing follows: the device's icon box sits at the arranged place.
    expect(topologySvg(arranged)).toContain('<rect x="942" y="1200" width="40" height="40"');
  });

  it('keeps a dragged node inside the map margin, however far it is dragged', () => {
    expect(movedPosition({ x: 100, y: 100 }, 40, -30)).toEqual({ x: 140, y: 70 });
    expect(movedPosition({ x: 30, y: 30 }, -500, -500)).toEqual({ x: 24, y: 24 });
  });
});

/** Every corner of `node` is inside `group`, for the H4 boundary cases. */
function holds(
  group: { x: number; y: number; w: number; h: number } | undefined,
  node: { x: number; y: number; w: number; h: number } | undefined,
): boolean {
  if (group === undefined || node === undefined) {
    return false;
  }
  return (
    node.x >= group.x &&
    node.y >= group.y &&
    node.x + node.w <= group.x + group.w &&
    node.y + node.h <= group.y + group.h
  );
}

/** Whether a node's box and a boundary share any area. */
function overlapsBox(
  group: { x: number; y: number; w: number; h: number },
  node: { x: number; y: number; w: number; h: number },
): boolean {
  return (
    node.x < group.x + group.w &&
    group.x < node.x + node.w &&
    node.y < group.y + group.h &&
    group.y < node.y + node.h
  );
}

describe('rooms and off-port children grouped on the map', () => {
  it('draws a boundary round each room that has a device, named for the room', () => {
    const topology = buildTopology(TREE, LINKS);
    const rooms = (topology.groups ?? []).filter((group) => group.kind === 'room');
    // Reception's access point hangs under the closet's by its mesh link and
    // its spare switch links to nothing, so the hierarchy draws them far apart:
    // two boundaries, each named, rather than one box round both and the
    // closet's devices between them.
    expect(rooms.map((group) => group.id).toSorted()).toEqual([
      'room:r-closet',
      'room:r-desk',
      'room:r-office',
      'room:r-reception',
      'room:r-reception:2',
    ]);
    const reception = rooms.filter((group) => group.label === 'r-reception');
    expect(reception).toHaveLength(2);
    for (const id of ['i-ap2', 'i-spare']) {
      const node = topology.nodes.find((entry) => entry.id === id);
      expect(reception.filter((group) => holds(group, node))).toHaveLength(1);
    }
    for (const group of reception) {
      const strangers = topology.nodes.filter(
        (node) => !['i-ap2', 'i-spare'].includes(node.id) && overlapsBox(group, node),
      );
      expect({ group: group.id, strangers }).toEqual({ group: group.id, strangers: [] });
    }
    // The closet's boundary holds every device of the closet, wherever the
    // hierarchy put it, and the rack furniture that is never drawn adds none.
    const closet = rooms.find((group) => group.id === 'room:r-closet');
    for (const id of ['i-modem', 'i-gw', 'i-core', 'i-panel', 'i-ap']) {
      expect({
        id,
        inside: holds(
          closet,
          topology.nodes.find((node) => node.id === id),
        ),
      }).toEqual({
        id,
        inside: true,
      });
    }
    // A device of another room is not inside it.
    expect(
      holds(
        closet,
        topology.nodes.find((node) => node.id === 'i-wh'),
      ),
    ).toBe(false);
    // The room reads as a room to a screen reader, and the sheet holds the box.
    expect(topologySvg(topology)).toContain('aria-label="Room r-closet"');
    expect(topology.width).toBeGreaterThanOrEqual(
      Math.max(...rooms.map((group) => group.x + group.w)),
    );
    // The layer-3 map groups by subnet band instead, so it draws no rooms.
    expect(buildL3Topology(TREE, []).groups).toBeUndefined();
  });

  it('rings a device together with the unmanaged things hanging off its ports', () => {
    const topo = buildTopology(
      childTree([
        itemFixture('i-phone', 'phone', {
          name: 'Desk phone',
          portParentItemId: 'i-core',
          portParentPort: 5,
        }),
        itemFixture('i-printer', 'printer', {
          name: 'Printer',
          portParentItemId: 'i-core',
          portParentPort: 6,
        }),
      ]),
      [],
    );
    const group = (topo.groups ?? []).find((entry) => entry.kind === 'children');
    expect(group).toMatchObject({ id: 'children:i-core', label: 'Off Core' });
    for (const id of ['i-core', 'i-phone', 'i-printer']) {
      expect({
        id,
        inside: holds(
          group,
          topo.nodes.find((node) => node.id === id),
        ),
      }).toEqual({
        id,
        inside: true,
      });
    }
    expect(topologySvg(topo)).toContain('aria-label="Off Core"');
  });
});

describe('product pictures on the map', () => {
  /** A one-pixel PNG, the shape a preset picture reaches the map as. */
  const PICTURE = 'data:image/png;base64,iVBORw0KGgo=';

  it('draws a device of a pictured model with its picture, and every other with its icon', () => {
    const pictured: ClientTree = {
      ...TREE,
      properties: TREE.properties.map((property) =>
        property.property.id === 'p-clinic'
          ? {
              ...property,
              rooms: property.rooms.map((room) =>
                room.room.id === 'r-closet'
                  ? {
                      ...room,
                      racks: room.racks.map((rack) => ({
                        ...rack,
                        items: rack.items.map((item) =>
                          item.id === 'i-core'
                            ? { ...item, make: 'Ubiquiti', model: 'USW-24-PoE' }
                            : item,
                        ),
                      })),
                    }
                  : room,
              ),
            }
          : property,
      ),
    };
    const topology = buildTopology(pictured, LINKS, {
      // The key is the model, matched without regard to case or spacing.
      pictures: new Map([['ubiquiti|usw-24-poe', PICTURE]]),
    });
    expect(topology.nodes.find((node) => node.id === 'i-core')?.picture).toBe(PICTURE);
    // A device whose model has no picture keeps its line icon.
    expect(topology.nodes.find((node) => node.id === 'i-gw')?.picture).toBeNull();

    const svg = topologySvg(topology);
    // Drawn as a data URI, so the downloaded SVG and the PNG carry it too.
    expect(svg).toContain(`<image href="${PICTURE}"`);
    expect(svg).toContain('clip-path="url(#clip-i-core)"');
    // The name and the address still read beneath the picture.
    expect(svg).toContain('Core &lt;1&gt;');
    // Without any pictures, the map is the drawing it always was.
    expect(topologySvg(buildTopology(pictured, LINKS))).not.toContain('<image');
  });
});

describe('run color and state on the map', () => {
  const coloured = withDeskDrops([
    { ...runToDesk, color: 'green' },
    {
      ...runToDesk,
      id: 'd-spare',
      label: 'D-09',
      status: 'spare',
      color: 'red',
      fromNode: null,
      toNode: null,
      fromLocationText: 'Panel',
    },
  ]);

  it('draws a run in its chosen color and lists spare runs in a row of their own', () => {
    const topology = buildTopology(coloured, LINKS);
    const run = topology.edges.find((edge) => edge.dropId === 'd-1');
    expect(run?.color).toBe('#16a34a');
    expect(topology.spares).toBe(1);
    const spare = topology.nodes.find((node) => node.kind === 'run');
    expect(spare).toMatchObject({ id: 'run:d-spare', label: 'D-09', sub: 'Panel → r-desk' });
    const svg = topologySvg(topology);
    expect(svg).toContain('stroke="#16a34a"');
    expect(svg).toContain('Spare runs');
    expect(svg).toContain(
      '<a href="/drops/d-spare" data-drop-id="d-spare" role="link"><title>Spare run D-09 Panel → r-desk</title>',
    );
  });

  it('filters by run state: spare only hides links over runs, active only hides the spare row', () => {
    const spareOnly = buildTopology(coloured, LINKS, { runStates: ['spare'] });
    expect(spareOnly.edges.some((edge) => edge.dropId === 'd-1')).toBe(false);
    expect(spareOnly.filtered).toBe(1);
    expect(spareOnly.spares).toBe(1);
    const activeOnly = buildTopology(coloured, LINKS, { runStates: ['active'] });
    expect(activeOnly.edges.some((edge) => edge.dropId === 'd-1')).toBe(true);
    expect(activeOnly.spares).toBe(0);
    expect(activeOnly.nodes.some((node) => node.kind === 'run')).toBe(false);
  });
});

describe('link color, aggregation, and children off a port', () => {
  it('draws a link in its own chosen color, overriding the cable-type key', () => {
    const colored: Connection = {
      ...link('l-lan', 'i-gw', 'i-core', 'cable', [2, 1]),
      color: 'green',
    };
    const topo = buildTopology(TREE, [colored], { colorBy: 'cableType' });
    const edge = topo.edges.find((entry) => entry.to === 'i-core');
    expect(edge?.color).toBe(DROP_COLOR_HEX.green);
  });

  it('labels an aggregated link with its LAG', () => {
    const tree: ClientTree = {
      ...TREE,
      portGroups: [
        {
          id: 'g',
          clientId: 'c',
          itemId: 'i-core',
          kind: 'lag',
          label: 'ag0',
          memberPorts: [1, 2],
          monitorPort: null,
          notes: '',
          createdAt: AT,
          updatedAt: AT,
        },
      ],
    };
    const topo = buildTopology(tree, [link('l-lan', 'i-gw', 'i-core', 'cable', [2, 1])]);
    const edge = topo.edges.find((entry) => entry.to === 'i-core');
    expect(edge?.label).toContain('LAG ag0');
  });

  it('grows a child hanging off a port under its parent, labeled by the port', () => {
    const topo = buildTopology(
      childTree([
        itemFixture('i-phone', 'phone', {
          name: 'Phone',
          portParentItemId: 'i-core',
          portParentPort: 5,
        }),
      ]),
      [],
    );
    expect(topo.nodes.some((node) => node.id === 'i-phone')).toBe(true);
    const edge = topo.edges.find((entry) => entry.to === 'i-phone');
    expect(edge?.from).toBe('i-core');
    expect(edge?.label).toBe('off port 5');
    expect(edge?.tree).toBe(true);
  });

  describe('wireless joins', () => {
    it('draws a device under an access point broadcasting the WLAN it joined', () => {
      const topo = buildTopology(wirelessTree({ wirelessWlan: 'w-staff' }), [], { wlans: WLANS });
      const edge = topo.edges.find((entry) => entry.to === 'i-cam');
      expect(edge?.from).toBe('i-ap');
      expect(edge?.label).toBe('Wi-Fi · Acme');
      expect(edge?.medium).toBe('mesh');
      // It is a link like any other, so the key names the medium it is drawn in.
      expect(topo.legend.map((row) => row.label)).toContain('Mesh (wireless)');
      // Only the far access point is left out of the hierarchy: the camera
      // hangs off the one it actually associates with.
      expect(topo.unlinked).toBe(1);
    });

    it('names the link Wi-Fi without the table, and draws none for a WLAN nobody broadcasts', () => {
      // The join is what the two devices recorded; the table only names it.
      const noTable = buildTopology(wirelessTree({ wirelessWlan: 'w-staff' }), []);
      expect(noTable.edges.map((edge) => edge.label)).toEqual(['Wi-Fi']);
      const wired = buildTopology(wirelessTree({}), [], { wlans: WLANS });
      expect(wired.edges).toEqual([]);
      const unknown = buildTopology(wirelessTree({ wirelessWlan: 'w-nobody' }), [], {
        wlans: WLANS,
      });
      expect(unknown.edges).toEqual([]);
    });

    it('leaves a recorded link to do the drawing, and obeys the medium filter', () => {
      const tree = wirelessTree({ wirelessWlan: 'w-staff' });
      const recorded = buildTopology(tree, [link('l-air', 'i-ap', 'i-cam', 'mesh', [null, null])], {
        wlans: WLANS,
      });
      // One edge between them, the recorded one, rather than two.
      expect(recorded.edges.filter((edge) => edge.to === 'i-cam' || edge.from === 'i-cam')).toEqual(
        [expect.objectContaining({ id: 'l-air' })],
      );
      const wiredOnly = buildTopology(tree, [], { wlans: WLANS, media: ['cable'] });
      expect(wiredOnly.edges).toEqual([]);
      expect(wiredOnly.filtered).toBe(1);
    });
  });
});

describe('a switch stack drawn as one node', () => {
  const stacked: ClientTree = {
    ...TREE,
    stacks: [
      {
        id: 'st-core',
        clientId: 'c',
        name: 'Core stack',
        members: [
          { itemId: 'i-core', position: 1, master: true },
          { itemId: 'i-spare', position: 2, master: false },
        ],
        createdAt: AT,
        updatedAt: AT,
      },
    ],
  };
  const links = [
    link('l-lan', 'i-gw', 'i-core', 'cable', [2, 1]),
    link('l-ap2', 'i-spare', 'i-ap2', 'cable', [3, null]),
    link('l-stack', 'i-core', 'i-spare', 'cable', [8, 8]),
  ];

  it('draws the master as the stack, with its count, and the members’ links from it', () => {
    const topo = buildTopology(stacked, links);
    const node = topo.nodes.find((entry) => entry.id === 'i-core');
    expect(node).toMatchObject({ label: 'Core stack', sub: 'Stack of 2' });
    // The second member is inside the stack's node, not a node of its own.
    expect(topo.nodes.some((entry) => entry.id === 'i-spare')).toBe(false);
    // Its link to the access point is drawn from the stack.
    expect(topo.edges.find((entry) => entry.id === 'l-ap2')).toMatchObject({
      from: 'i-core',
      to: 'i-ap2',
    });
    // The stacking cable between the members is inside the node: no edge, nothing hidden.
    expect(topo.edges.some((entry) => entry.id === 'l-stack')).toBe(false);
    expect(topo.hidden).toBe(0);
    // Every mode draws from the same fold.
    const wiring = buildTopology(stacked, links, { colorBy: 'cableType' });
    expect(wiring.nodes.find((entry) => entry.id === 'i-core')?.label).toBe('Core stack');
  });

  it('draws each switch as before without a stack, and one switch alone when a filter leaves one', () => {
    const plain = buildTopology(TREE, links);
    expect(plain.nodes.find((entry) => entry.id === 'i-core')?.label).toBe('Core <1>');
    expect(plain.nodes.some((entry) => entry.id === 'i-spare')).toBe(true);
    expect(plain.edges.some((entry) => entry.id === 'l-stack')).toBe(true);
    // Only the closet drawn: the spare switch in reception is out of scope, so the core stands alone.
    const closet = buildTopology(stacked, links, { roomIds: ['r-closet'] });
    expect(closet.nodes.find((entry) => entry.id === 'i-core')?.label).toBe('Core <1>');
  });
});

describe('the layer-3 map', () => {
  const VLANS = [
    { id: 'v-cam', tag: 20, name: 'Cameras', subnet: '10.0.20.0/24', subnet6: '' },
    { id: 'v-staff', tag: 10, name: 'Staff', subnet: '10.0.10.0/24', subnet6: '2001:db8:10::/64' },
    { id: 'v-empty', tag: 30, name: 'Guest', subnet: '', subnet6: '' },
  ];

  const TREE_L3: ClientTree = {
    client: { identifier: '', id: 'c', name: 'Layer Co', createdAt: AT, updatedAt: AT },
    properties: [
      propertyFixture('p', 'Clinic', [
        roomFixture('r', {
          items: [
            itemFixture('i-gw', 'router', {
              name: 'Gateway',
              ipAddress: '10.0.10.1',
              details: {
                wans: [
                  {
                    label: 'Fiber',
                    isp: 'Quantum',
                    mode: 'Static',
                    ipAddress: '10.0.20.1',
                    gateway: '',
                    vlan: '',
                    interfaceName: '',
                  },
                ],
              },
            }),
            itemFixture('i-cam', 'camera', { name: 'Door camera', ipAddress: '10.0.20.50' }),
            itemFixture('i-pc', 'computer', { name: 'Desk PC', ipAddress: '10.0.10.40' }),
            itemFixture('i-odd', 'printer', { name: 'Old printer', ipAddress: '192.168.1.9' }),
            itemFixture('i-none', 'switch', { name: 'Unaddressed switch' }),
          ],
        }),
      ]),
    ],
  };

  it('draws a lane per subnet, by tag, with each device in the lane it is addressed in', () => {
    const map = buildL3Topology(TREE_L3, VLANS);
    // Lowest tag first; a VLAN with no subnet is no lane, and what fits none
    // of them is named at the end rather than dropped.
    expect((map.lanes ?? []).map((lane) => [lane.label, lane.sub])).toEqual([
      ['10 · Staff', '10.0.10.0/24 · 2001:db8:10::/64'],
      ['20 · Cameras', '10.0.20.0/24'],
      ['No subnet', 'Addresses no subnet of this table holds'],
    ]);
    expect(map.nodes.map((node) => node.id)).toEqual([
      'v-staff:i-gw',
      'v-staff:i-pc',
      'v-cam:i-gw',
      'v-cam:i-cam',
      'unplaced:i-odd',
    ]);
    // A device with no address at all is not on a layer-3 map.
    expect(map.nodes.some((node) => node.id.endsWith('i-none'))).toBe(false);
  });

  it('opens the device from each of its copies, and counts it once', () => {
    const map = buildL3Topology(TREE_L3, VLANS);
    const links = [...topologySvg(map).matchAll(/href="([^"]+)" data-node-id="([^"]+)"/gu)].map(
      ([, href, id]) => [href, id],
    );
    expect(links.filter(([, id]) => id === 'i-gw')).toEqual([
      ['/items/i-gw', 'i-gw'],
      ['/items/i-gw', 'i-gw'],
    ]);
    // The line between the two copies is the device itself, not a link.
    expect(topologyTally(map)).toEqual({ devices: 4, links: 0 });
  });

  it('draws a route between the lanes a device bridges, and nothing without a subnet', () => {
    const map = buildL3Topology(TREE_L3, VLANS);
    expect(map.edges.map((edge) => [edge.from, edge.to, edge.label])).toEqual([
      ['v-staff:i-gw', 'v-cam:i-gw', 'routes'],
    ]);
    // The bands are drawn behind the devices, each named for a screen reader.
    expect(topologySvg(map)).toContain('aria-label="10 · Staff 10.0.10.0/24 · 2001:db8:10::/64"');
    const bare = buildL3Topology(TREE_L3, [
      { id: 'v', tag: 1, name: 'None', subnet: '', subnet6: '' },
    ]);
    expect(bare.lanes?.map((lane) => lane.label)).toEqual(['No subnet']);
    expect(bare.edges).toEqual([]);
  });
});

/** How one link's line is drawn: its color and its dash, for the H3 cases. */
function lineOf(topology: ReturnType<typeof buildTopology>, id: string) {
  const edge = topology.edges.find((entry) => entry.id === id);
  return { color: edge?.color, dash: edge?.dash };
}

describe('the signal-flow and interconnect diagram', () => {
  /** A small AV chain: a player into a switcher, out to a display, with control and sound. */
  const AV_TREE: ClientTree = {
    client: { identifier: '', id: 'c', name: 'AV Co', createdAt: AT, updatedAt: AT },
    properties: [
      propertyFixture('p', 'Hall', [
        roomFixture('r-rack', {
          items: [
            itemFixture('i-switcher', 'other', { name: 'Matrix switcher' }),
            itemFixture('i-player', 'other', { name: 'Media player' }),
            itemFixture('i-amp', 'other', { name: 'Amplifier' }),
            itemFixture('i-control', 'controller', { name: 'Control processor' }),
            itemFixture('i-display', 'other', { name: 'Lobby display' }),
          ],
        }),
      ]),
    ],
  };

  const AV_LINKS = [
    link('l-in', 'i-player', 'i-switcher', 'hdmi', [null, null]),
    link('l-out', 'i-switcher', 'i-display', 'hdmi', [null, null]),
    link('l-sound', 'i-switcher', 'i-amp', 'audio', [null, null]),
    link('l-control', 'i-control', 'i-switcher', 'rs232', [null, null]),
    link('l-lan', 'i-control', 'i-player', 'cable', [1, 1]),
  ];

  it('draws every link by the signal it carries, and keys the families drawn', () => {
    const diagram = buildTopology(AV_TREE, AV_LINKS, { colorBy: 'signal' });
    // Picture, sound, control, and network each read as themselves, in color
    // and in dash, so the drawing survives being printed in gray.
    expect(lineOf(diagram, 'l-in')).toEqual({ color: '#c026d3', dash: '10 4' });
    expect(lineOf(diagram, 'l-sound')).toEqual({ color: '#ea580c', dash: '4 4' });
    expect(lineOf(diagram, 'l-control')).toEqual({ color: '#0f766e', dash: '2 3' });
    expect(lineOf(diagram, 'l-lan')).toEqual({ color: '#2457d6', dash: '' });
    // Two media of one family share its line: HDMI and SDI are both video.
    const sdi = buildTopology(
      AV_TREE,
      [link('l-sdi', 'i-player', 'i-switcher', 'sdi', [null, null])],
      { colorBy: 'signal' },
    );
    expect(lineOf(sdi, 'l-sdi')).toEqual(lineOf(diagram, 'l-in'));
    // The key names the families drawn, in the fixed order, and nothing else.
    expect(diagram.legend.map((row) => row.label)).toEqual([
      'Video',
      'Audio',
      'Control',
      'Network',
    ]);
    const soundOnly = buildTopology(
      AV_TREE,
      [link('l-sound-only', 'i-switcher', 'i-amp', 'audio', [null, null])],
      { colorBy: 'signal' },
    );
    expect(soundOnly.legend.map((row) => row.label)).toEqual(['Audio']);
  });

  it('draws a medium the family table does not name neutrally, and calls it "other"', () => {
    // The table is keyed off the medium list: a medium added to
    // CONNECTION_MEDIA without a row here has no family, which is drawn in
    // the neutral style and named in the key rather than colored as
    // something it is not.
    expect(signalStyle(null)).toEqual({ stroke: '#57606a', dash: '6 3 2 3' });
    expect(signalLegend(['video', null]).map((row) => row.label)).toEqual(['Video', 'Other']);
    expect(signalLegend([null]).map((row) => row.color)).toEqual(['#57606a']);
    expect(signalLegend([])).toEqual([]);
  });

  it('gives every medium the app has a family, so none falls to "other" unnoticed', () => {
    const unnamed = CONNECTION_MEDIA.filter((medium) => signalFamilyOf(medium) === null);
    expect(unnamed).toEqual([]);
  });

  it('leaves the network and wiring maps as they were, and draws the dashes it chose', () => {
    // On the network map a link still reads as its medium, not its family.
    const network = buildTopology(AV_TREE, AV_LINKS);
    expect(lineOf(network, 'l-in')).toEqual({ color: null, dash: null });
    expect(network.legend.map((row) => row.label)).toEqual(
      expect.arrayContaining(['HDMI', 'Analog audio', 'RS-232']),
    );
    // The drawing carries the family's own color and dash on the link's line.
    const svg = topologySvg(buildTopology(AV_TREE, AV_LINKS, { colorBy: 'signal' }));
    expect(svg).toContain('stroke="#c026d3" stroke-width="2" stroke-dasharray="10 4"');
    expect(svg).toContain('stroke="#0f766e" stroke-width="2" stroke-dasharray="2 3"');
  });
});

/** A device drawn on a hand-built map, and a tree link to it from the switch. */
const mapNode = (id: string, x: number, y: number): TopologyNode => ({
  id,
  kind: 'device',
  label: id,
  sub: '',
  icon: null,
  picture: null,
  color: null,
  x,
  y,
  w: 124,
  h: 72,
});
const treeLink = (id: string, to: string, label: string) => ({
  id,
  from: 'sw',
  to,
  medium: 'cable' as const,
  label,
  dropId: null,
  color: null,
  dash: null,
  tree: true,
});

describe('link words placed clear of room names', () => {
  // A switch with two devices beneath it, each in a room of its own: the
  // right-hand room's name sits where the left-hand link's words would run.
  const parent = mapNode('sw', 100, 24);
  const left = mapNode('cam', 40, 156);
  const right = mapNode('ap', 184, 156);
  const map: Topology = {
    title: 'Test',
    width: 400,
    height: 300,
    nodes: [parent, left, right],
    edges: [treeLink('e-cam', 'cam', '3 → 1 · CAM 95 ft'), treeLink('e-ap', 'ap', '4 → 1')],
    legend: [],
    hidden: 0,
    filtered: 0,
    unlinked: 0,
    spares: 0,
    groups: [
      { id: 'room:a', kind: 'room', label: 'Lobby', x: 26, y: 132, w: 152, h: 110 },
      { id: 'room:b', kind: 'room', label: 'Pole', x: 170, y: 132, w: 152, h: 110 },
    ],
  };

  it('writes a link’s words under its bus, above the row’s boundaries, haloed', () => {
    const places = edgeLabelPlaces(map);
    const busY = parent.y + 72 + 20;
    // Just under the bus, beside the line: above the boundaries drawn round
    // the row, whose top edge (y 132) struck the words through when they
    // hung halfway down, and above the band the rooms write their names in.
    expect(places.get('e-cam')).toEqual({ x: 40 + 62 + 6, y: busY + 10, anchor: 'start' });
    expect(places.get('e-ap')).toEqual({ x: 184 + 62 + 6, y: busY + 10, anchor: 'start' });
    expect(busY + 10 + 10 * 0.25).toBeLessThan(132 - 1);
    // A room's name is drawn over the drop lines, haloed in the room's fill,
    // so a line under it breaks instead of striking the word out; the outline
    // itself is drawn before the lines and keeps the name as its spoken one.
    const svg = topologySvg(map);
    const name = svg.indexOf('>Pole</text>');
    const outline = svg.indexOf('aria-label="Room Pole"');
    const firstLine = svg.indexOf('<line');
    expect(outline).toBeGreaterThan(-1);
    expect(outline).toBeLessThan(firstLine);
    expect(name).toBeGreaterThan(svg.lastIndexOf('<line'));
    expect(svg.slice(svg.lastIndexOf('<text', name), name)).toContain('paint-order="stroke"');
    // And the SVG draws the link's words there, haloed in the map's ground: a
    // line that still runs under them breaks round the letters.
    expect(svg).toContain(
      `<text x="108" y="${String(busY + 10)}" fill="var(--map-muted, #57606a)" font-size="10" stroke="var(--map-bg, #ffffff)" stroke-width="3" stroke-linejoin="round" paint-order="stroke">3 → 1 · CAM 95 ft</text>`,
    );
  });

  it('crosses a line, or runs past the edge, before it writes over other words', () => {
    // Three devices under one bus. The access point's long words run across the
    // NVR's drop line on the right and into the camera's words on the left, so
    // they keep the right and cross the line, which their halo breaks. The
    // NVR's words then have the access point's words on both sides under the
    // bus: they go a line lower on the right, still above the row's boundaries,
    // past the drawing's edge, and the sheet grows to hold them.
    const crowded: Topology = {
      ...map,
      nodes: [...map.nodes, mapNode('nvr', 328, 156)],
      edges: [
        treeLink('e-cam', 'cam', '3 → 1 · CAM 95 ft'),
        treeLink('e-ap', 'ap', '4 → 1 · AP Lobby uplink 140 ft'),
        treeLink('e-nvr', 'nvr', '5 → 1 · NVR uplink run 60 ft'),
      ],
      groups: [],
    };
    const places = edgeLabelPlaces(crowded);
    const busY = parent.y + 72 + 20;
    const lower = busY + 10 + 11;
    expect(places.get('e-cam')).toEqual({ x: 108, y: busY + 10, anchor: 'start' });
    expect(places.get('e-ap')).toEqual({ x: 252, y: busY + 10, anchor: 'start' });
    expect(places.get('e-nvr')).toEqual({ x: 328 + 62 + 6, y: lower, anchor: 'start' });
  });
});

/** Every vertical stroke the hierarchy draws: each parent's trunk and each drop. */
function verticals(topology: Topology): { x: number; top: number; bottom: number }[] {
  const byId = new Map(topology.nodes.map((node) => [node.id, node]));
  return topology.edges.flatMap((edge) => {
    const parent = byId.get(edge.from);
    const child = byId.get(edge.to);
    if (!edge.tree || parent === undefined || child === undefined) {
      return [];
    }
    // A device in a parent's rows hangs from its row's bus, which the trunk
    // down the rows' lane joins to the parent's own.
    const parentBus = parent.y + 72 + 20;
    const busY = edge.bus?.y ?? parentBus;
    return [
      { x: parent.x + 62, top: parent.y + 72, bottom: parentBus },
      { x: child.x + 62, top: busY, bottom: child.y },
      ...(edge.bus === undefined ? [] : [{ x: edge.bus.x, top: parentBus, bottom: edge.bus.y }]),
    ];
  });
}

describe('names, words, and lines that keep clear of each other', () => {
  const ROOMS = ['Conference room', 'Parking lot pole', 'Operatory 3'];

  /** A switch in its rack room, a camera beneath it in each of the given rooms. */
  function rowTree(drops: readonly CableDrop[] = []): ClientTree {
    return {
      client: { identifier: '', id: 'c', name: 'Row Co', createdAt: AT, updatedAt: AT },
      properties: [
        propertyFixture('p', 'P', [
          roomFixture('Server room', {
            items: [itemFixture('i-sw', 'switch', { name: 'SW', details: { portCount: 8 } })],
            drops: [...drops],
          }),
          ...ROOMS.map((room, at) =>
            roomFixture(room, {
              items: [itemFixture(`i-${String(at)}`, 'camera', { name: `CAM-${String(at)}` })],
            }),
          ),
        ]),
      ],
    };
  }
  const rowLinks = ROOMS.map((_, at) =>
    link(`l-${String(at)}`, 'i-sw', `i-${String(at)}`, 'cable', [at + 1, 1]),
  );

  it('writes every room’s name clear of the lines into its boundary, at the foot when the head has no room', () => {
    const topology = buildTopology(rowTree(), rowLinks);
    const rooms = (topology.groups ?? []).filter((group) => group.kind === 'room');
    expect(rooms.map((group) => group.label).toSorted()).toEqual(
      [...ROOMS, 'Server room'].toSorted(),
    );
    for (const group of rooms) {
      const left = group.labelX ?? 0;
      const right = left + group.label.length * 11 * 0.6;
      const baseline = group.labelY ?? 0;
      const crossed = verticals(topology).filter(
        (line) =>
          line.x + 2 > left &&
          line.x - 2 < right &&
          line.top < baseline + 11 * 0.25 &&
          baseline - 11 * 0.8 < line.bottom,
      );
      expect({ room: group.label, crossed }).toEqual({ room: group.label, crossed: [] });
      // Inside its own boundary, never spilling into the next room's.
      expect(left).toBeGreaterThanOrEqual(group.x);
      expect(right).toBeLessThanOrEqual(group.x + group.w);
      expect(baseline).toBeLessThanOrEqual(group.y + group.h);
    }
    // A one-device room's long name cannot fit beside the drop line into its
    // head, so it is written in a band at its foot, below the device's words.
    const conference = rooms.find((group) => group.label === 'Conference room');
    const camera = topology.nodes.find((node) => node.id === 'i-0');
    expect(conference?.labelY ?? 0).toBeGreaterThan((camera?.y ?? 0) + 72);
    // The switch's own room has nothing above it: its name keeps the head.
    const server = rooms.find((group) => group.label === 'Server room');
    expect(server?.labelY).toBe((server?.y ?? 0) + 16);
    // The SVG writes each name where it was placed.
    expect(topologySvg(topology)).toContain(
      `<text x="${String(conference?.labelX)}" y="${String(conference?.labelY)}"`,
    );
  });

  it('names a row’s rooms all in one place, at their feet when any one has no room at its head', () => {
    // "Lab" fits beside the drop line into its head; "Parking lot pole" does
    // not. Each choosing for itself, one was named at the top and the other at
    // the bottom of the same row.
    const tree: ClientTree = {
      client: { identifier: '', id: 'c', name: 'Row Co', createdAt: AT, updatedAt: AT },
      properties: [
        propertyFixture('p', 'P', [
          roomFixture('Server room', {
            items: [itemFixture('i-sw', 'switch', { name: 'SW', details: { portCount: 8 } })],
          }),
          roomFixture('Lab', { items: [itemFixture('i-lab', 'camera', { name: 'CAM-LAB' })] }),
          roomFixture('Parking lot pole', {
            items: [itemFixture('i-lot', 'camera', { name: 'CAM-LOT' })],
          }),
        ]),
      ],
    };
    const topology = buildTopology(tree, [
      link('l-lab', 'i-sw', 'i-lab', 'cable', [1, 1]),
      link('l-lot', 'i-sw', 'i-lot', 'cable', [2, 1]),
    ]);
    const row = (topology.groups ?? []).filter((group) =>
      ['Lab', 'Parking lot pole'].includes(group.label),
    );
    expect(row).toHaveLength(2);
    expect(new Set(row.map((group) => group.labelY)).size).toBe(1);
    const lab = topology.nodes.find((node) => node.id === 'i-lab');
    expect(row[0]?.labelY ?? 0).toBeGreaterThan((lab?.y ?? 0) + 72);
  });

  it('keeps a device’s name whole while its letters fit beneath it, and cuts only a longer one', () => {
    const tree: ClientTree = {
      client: { identifier: '', id: 'c', name: 'Name Co', createdAt: AT, updatedAt: AT },
      properties: [
        propertyFixture('p', 'P', [
          roomFixture('r', {
            items: [
              // 21 characters, more than the 18 a name was once cut at.
              itemFixture('i-a', 'server_nas', { name: 'Spare — Sterilization' }),
              itemFixture('i-b', 'server_nas', { name: 'WWWWWWWWWWWWWWWWWWWW' }),
            ],
          }),
        ]),
      ],
    };
    const names = buildTopology(tree, []).nodes.map((node) => node.label);
    expect(names).toContain('Spare — Sterilization');
    const cut = names.find((name) => name.startsWith('W')) ?? '';
    expect(cut.endsWith('…')).toBe(true);
    // Capitals as wide as W run out of room well before 18 of them.
    expect(cut.length).toBeLessThan(18);
  });

  it('keeps a room’s devices side by side under their parent, so it takes one boundary', () => {
    // By rank the access point leads, then the cameras and phones by name:
    // the lot's camera would sit between the lobby's two devices.
    const tree: ClientTree = {
      client: { identifier: '', id: 'c', name: 'Order Co', createdAt: AT, updatedAt: AT },
      properties: [
        propertyFixture('p', 'P', [
          roomFixture('Closet', {
            items: [itemFixture('i-sw', 'switch', { name: 'SW', details: { portCount: 8 } })],
          }),
          roomFixture('Lobby', {
            items: [
              itemFixture('i-ap', 'access_point', { name: 'AP' }),
              itemFixture('i-phone', 'phone', { name: 'Phone' }),
            ],
          }),
          roomFixture('Lot', { items: [itemFixture('i-cam', 'camera', { name: 'Cam' })] }),
        ]),
      ],
    };
    const topology = buildTopology(tree, [
      link('l-ap', 'i-sw', 'i-ap', 'cable', [1, 1]),
      link('l-phone', 'i-sw', 'i-phone', 'cable', [2, 1]),
      link('l-cam', 'i-sw', 'i-cam', 'cable', [3, 1]),
    ]);
    const xOf = (id: string) => topology.nodes.find((node) => node.id === id)?.x ?? 0;
    expect(xOf('i-ap')).toBeLessThan(xOf('i-phone'));
    expect(xOf('i-phone')).toBeLessThan(xOf('i-cam'));
    expect((topology.groups ?? []).filter((group) => group.label === 'Lobby')).toHaveLength(1);
  });

  it('draws the links beside one the hierarchy draws as that one line, counted', () => {
    // A switch patched to its panel by three cords: one bus line, its words
    // saying two more run beside it, and no stray diagonal across the bus.
    const topology = buildTopology(TREE, [
      ...LINKS,
      link('l-patch-2', 'i-core', 'i-panel', 'cable', [4, 4]),
      link('l-patch-3', 'i-panel', 'i-core', 'cable', [5, 5]),
    ]);
    expect(topology.edges).toHaveLength(LINKS.length + 3);
    expect(tree(topology)).toContain('i-core → i-panel (3 → 3 + 2 more)');
    const svg = topologySvg(topology);
    expect(svg).toContain('3 → 3 + 2 more');
    expect(svg).not.toContain('opacity="0.5"');
    // A link between two devices the hierarchy does not join is still drawn.
    const crossLink = topologySvg(
      buildTopology(TREE, [...LINKS, link('l-x', 'i-cam', 'i-ap', 'cable', [null, null])]),
    );
    expect(crossLink).toContain('opacity="0.5"');
  });

  it('grows the sheet to hold the words at its right-hand edge, so none is cut off', () => {
    // The right-hand camera's run has a long name: right of its line it runs
    // past the last device, left of it into the middle camera's words.
    const run = { ...runToDesk, id: 'd-long', roomId: 'Server room', label: 'Studio run 7 138' };
    const topology = buildTopology(rowTree([run]), [
      link('l-0', 'i-sw', 'i-0', 'cable', [1, 1], 'd-long'),
      link('l-1', 'i-sw', 'i-1', 'cable', [2, 1], 'd-long'),
      link('l-2', 'i-sw', 'i-2', 'cable', [3, 1], 'd-long'),
    ]);
    const places = edgeLabelPlaces(topology);
    const words = topology.edges.flatMap((edge) => {
      const place = places.get(edge.id);
      if (place === undefined) {
        return [];
      }
      const width = edge.label.length * 9 * 0.6;
      return [
        {
          id: edge.id,
          left: place.anchor === 'start' ? place.x : place.x - width,
          right: place.anchor === 'start' ? place.x + width : place.x,
        },
      ];
    });
    expect(words).toHaveLength(3);
    const furthest = Math.max(...topology.nodes.map((node) => node.x + node.w));
    expect(Math.max(...words.map((box) => box.right))).toBeGreaterThan(furthest);
    for (const box of words) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(topology.width);
    }
  });

  it('draws each key entry as the line it stands for, and wraps a long key', () => {
    const svg = topologySvg(buildTopology(TREE, LINKS));
    const key = svg.slice(svg.indexOf('aria-label="Cable key"'));
    // VPN is dotted and mesh dashed in the drawing's own key, as on the lines.
    expect(key).toMatch(/aria-label="VPN"><line [^>]*stroke-dasharray="2 4"/u);
    expect(key).toMatch(/aria-label="Mesh \(wireless\)"><line [^>]*stroke-dasharray="4 4"/u);
    expect(key).toMatch(/aria-label="Ethernet cable"><line (?:(?!stroke-dasharray)[^>])*\/>/u);
    // The signal-flow key carries each family's dash too.
    expect(signalLegend(['control']).map((row) => row.dash)).toEqual(['2 3']);
    // Every medium on a narrow map: the key wraps onto more lines, and the
    // sheet grows to hold them rather than running them off its side.
    const every = buildTopology(
      TREE,
      CONNECTION_MEDIA.map((medium, at) =>
        link(`l-${medium}`, 'i-core', 'i-ap', medium, [at + 1, null]),
      ),
      { roomIds: ['r-closet'] },
    );
    const entries = [
      ...topologySvg(every).matchAll(
        /role="listitem" aria-label="([^"]+)"><line x1="([\d.]+)" y1="([\d.]+)"/gu,
      ),
    ];
    expect(entries).toHaveLength(CONNECTION_MEDIA.length);
    expect(new Set(entries.map((found) => found[3])).size).toBeGreaterThan(1);
    for (const found of entries) {
      const right = Number(found[2]) + 28 + 6 + (found[1] ?? '').length * 11 * 0.6;
      expect({ entry: found[1], inside: right <= every.width }).toEqual({
        entry: found[1],
        inside: true,
      });
    }
  });
});

/** A switch in the closet with `count` cameras beneath it, in the given rooms in turn. */
function busyTree(count: number, rooms: readonly string[] = ['r-floor']): ClientTree {
  return {
    client: { identifier: '', id: 'c', name: 'Busy Co', createdAt: AT, updatedAt: AT },
    properties: [
      propertyFixture('p', 'P', [
        roomFixture('r-closet', {
          items: [itemFixture('i-sw', 'switch', { name: 'SW', details: { portCount: 24 } })],
        }),
        ...rooms.map((room, at) =>
          roomFixture(room, {
            items: Array.from({ length: count }, (_, index) => index)
              .filter((index) => index % rooms.length === at)
              .map((index) =>
                itemFixture(`i-${String(index).padStart(2, '0')}`, 'camera', {
                  name: `CAM-${String(index).padStart(2, '0')}`,
                }),
              ),
          }),
        ),
      ]),
    ],
  };
}

/** A link from the `busyTree` switch to each of its cameras. */
function busyLinks(count: number): Connection[] {
  return Array.from({ length: count }, (_, index) =>
    link(`l-${String(index)}`, 'i-sw', `i-${String(index).padStart(2, '0')}`, 'cable', [
      index + 1,
      1,
    ]),
  );
}

/** The cameras of a `busyTree` map: every device but its switch. */
function cameras(topology: Topology): TopologyNode[] {
  return topology.nodes.filter((node) => node.id.startsWith('i-') && node.id !== 'i-sw');
}

describe('a busy parent’s devices in rows', () => {
  it('lays a long row of devices with nothing beneath them out in even rows, joined by a trunk', () => {
    const topology = buildTopology(busyTree(11), busyLinks(11));
    const placed = cameras(topology);
    expect(placed).toHaveLength(11);
    // Two rows, as even as eleven allows: six and five.
    const rows = [...new Set(placed.map((node) => node.y))].map(
      (y) => placed.filter((node) => node.y === y).length,
    );
    expect(rows).toEqual([6, 5]);
    // The map is as wide as six devices and the trunk's lane, not eleven.
    expect(topology.width).toBeLessThan(8 * 124);
    // Each camera hangs from its own row's bus, as far above it as the
    // switch's bus is above the first row, and the trunk joins the second
    // row's bus to the switch's.
    const svg = topologySvg(topology);
    const sw = topology.nodes.find((node) => node.id === 'i-sw');
    const drop = Math.min(...placed.map((node) => node.y)) - ((sw?.y ?? 0) + 92);
    for (const node of placed) {
      const edge = topology.edges.find((entry) => entry.to === node.id);
      expect(edge?.bus?.y).toBe(node.y - drop);
      expect(svg).toContain(
        `<line x1="${String(node.x + 62)}" y1="${String(node.y - drop)}" x2="${String(node.x + 62)}" y2="${String(node.y)}"`,
      );
    }
    const lane = topology.edges.find((edge) => edge.bus !== undefined)?.bus;
    const lowest = Math.max(...placed.map((node) => node.y));
    expect(svg).toContain(
      `<line x1="${String(lane?.x)}" y1="${String((sw?.y ?? 0) + 92)}" x2="${String(lane?.x)}" y2="${String(lowest - drop)}"`,
    );
    // The trunk runs left of every camera, never through a row.
    expect(Math.min(...placed.map((node) => node.x))).toBeGreaterThan(lane?.x ?? 0);
  });

  it('keeps one row up to ten devices, and for a parent whose devices have devices of their own', () => {
    const ten = buildTopology(busyTree(10), busyLinks(10));
    expect(new Set(cameras(ten).map((node) => node.y)).size).toBe(1);
    expect(ten.edges.some((edge) => edge.bus !== undefined)).toBe(false);
    // The eleventh camera has a housing hanging off its port: the switch's
    // devices are no longer all ends, so it keeps its one row.
    const tree = busyTree(11);
    const nested: ClientTree = {
      ...tree,
      properties: tree.properties.map((property) => ({
        ...property,
        rooms: property.rooms.map((room) =>
          room.room.id === 'r-floor'
            ? {
                ...room,
                items: [
                  ...room.items,
                  itemFixture('i-x', 'other', {
                    name: 'Housing',
                    portParentItemId: 'i-10',
                    portParentPort: 1,
                  }),
                ],
              }
            : room,
        ),
      })),
    };
    const flat = buildTopology(nested, busyLinks(11));
    const row = cameras(flat).filter((node) => node.id !== 'i-x');
    expect(new Set(row.map((node) => node.y)).size).toBe(1);
  });

  it('draws no two room boundaries over each other, and none across the "Not linked" caption', () => {
    // Rooms alternate along the rows, and the first room has a device that
    // links to nothing, drawn in the row beneath the hierarchy.
    const tree = busyTree(11, ['r-a', 'r-b', 'r-c']);
    const loose: ClientTree = {
      ...tree,
      properties: tree.properties.map((property) => ({
        ...property,
        rooms: property.rooms.map((room) =>
          room.room.id === 'r-a'
            ? {
                ...room,
                items: [...room.items, itemFixture('i-loose', 'server_nas', { name: 'NAS' })],
              }
            : room,
        ),
      })),
    };
    const topology = buildTopology(loose, busyLinks(11));
    const rooms = (topology.groups ?? []).filter((group) => group.kind === 'room');
    for (const [at, group] of rooms.entries()) {
      for (const other of rooms.slice(at + 1)) {
        expect({ a: group.id, b: other.id, overlap: overlapsBox(group, other) }).toEqual({
          a: group.id,
          b: other.id,
          overlap: false,
        });
      }
    }
    const nas = topology.nodes.find((node) => node.id === 'i-loose');
    const home = rooms.filter((group) => holds(group, nas));
    expect(home).toHaveLength(1);
    // Its box holds nothing from the hierarchy above the caption.
    expect(topology.nodes.filter((node) => node.id !== 'i-loose' && holds(home[0], node))).toEqual(
      [],
    );
  });

  it('gives a room two boxes, not one across the caption, when its unlinked device sits under its linked one', () => {
    // The gateway's one switch and the room's unlinked NAS share a column:
    // nothing of another room lies between them, and one box round both
    // reached across the "Not linked" caption (the studio's NAS-STUDIO).
    const chain: ClientTree = {
      client: { identifier: '', id: 'c', name: 'Chain Co', createdAt: AT, updatedAt: AT },
      properties: [
        propertyFixture('p', 'P', [
          roomFixture('r-x', { items: [itemFixture('i-gw', 'router', { name: 'GW' })] }),
          roomFixture('r-y', {
            items: [
              itemFixture('i-sw', 'switch', { name: 'SW', details: { portCount: 8 } }),
              itemFixture('i-nas', 'server_nas', { name: 'NAS' }),
            ],
          }),
        ]),
      ],
    };
    const topology = buildTopology(chain, [link('l-1', 'i-gw', 'i-sw', 'cable', [1, 1])]);
    const sw = topology.nodes.find((node) => node.id === 'i-sw');
    const nas = topology.nodes.find((node) => node.id === 'i-nas');
    expect(sw?.x).toBe(nas?.x);
    const boxes = (topology.groups ?? []).filter((group) => group.label === 'r-y');
    expect(boxes).toHaveLength(2);
    expect(boxes.filter((group) => holds(group, sw) && holds(group, nas))).toEqual([]);
  });
});

describe('the map without its key, for a page that lists the key beside it', () => {
  it('drops the key and the band it took, and leaves the rest of the drawing as it was', () => {
    const topology = buildTopology(TREE, LINKS);
    expect(topology.legend.length).toBeGreaterThan(0);
    const bare = withoutKey(topology);
    expect(bare.legend).toEqual([]);
    expect(bare.height).toBe(topology.height - 30);
    expect(bare.nodes).toBe(topology.nodes);
    expect(topologySvg(topology)).toContain('aria-label="Cable key"');
    expect(topologySvg(bare)).not.toContain('aria-label="Cable key"');
    // A map with no key is already without one.
    const empty = buildTopology(TREE, []);
    expect(withoutKey(empty).height).toBe(empty.height);
  });
});

describe('fitting the map to its frame', () => {
  it('fits the whole drawing both ways, enlarging a small one only so far', () => {
    // Held by the frame's height when the drawing is tall for it.
    expect(fitScale({ width: 1000, height: 800 }, { width: 1200, height: 720 })).toBeCloseTo(0.9);
    // Held by its width when it is wide.
    expect(fitScale({ width: 1000, height: 300 }, { width: 900, height: 900 })).toBeCloseTo(0.9);
    // A small drawing on a wide screen grows, but no further than the cap.
    expect(fitScale({ width: 800, height: 400 }, { width: 1000, height: 1000 })).toBeCloseTo(1.25);
    expect(fitScale({ width: 400, height: 200 }, { width: 3000, height: 1200 })).toBe(
      TOPOLOGY_FIT_MAX,
    );
  });

  it('shrinks a map as far as the whole of it takes, and draws at its own size until measured', () => {
    // A wide map on a phone fits whole, however small, and is never cut off at
    // the sides.
    const phone = fitScale({ width: 3000, height: 900 }, { width: 360, height: 700 });
    expect(phone).toBeCloseTo(0.12);
    expect(3000 * phone).toBeLessThanOrEqual(360);
    expect(fitScale({ width: 3000, height: 900 }, { width: 0, height: 700 })).toBe(1);
    expect(fitScale({ width: 3000, height: 900 }, { width: 900, height: 0 })).toBe(1);
  });
});
