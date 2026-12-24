// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  brokenLinks,
  childrenOffPort,
  connectionCandidates,
  connectionPhrases,
  describeConnection,
  describeLinkCable,
  describePhysicalPath,
  freePorts,
  freePositions,
  hasFreePort,
  indexClient,
  lengthText,
  linkCable,
  movedIndex,
  occupiedPorts,
  portCapacity,
  portTerminationState,
  positionsOfPort,
  rackDistanceUnits,
  runEndsForLink,
  shortCordNote,
  tracePath,
  usedPorts,
  usedPositions,
  validateConnection,
  viewConnection,
  wiredReach,
} from './connections.ts';
import { AV_MEDIA, BLANK_LINK_DETAILS } from './schemas/connection.ts';
import {
  FIXTURE_AT as AT,
  itemFixture,
  propertyFixture,
  rackFixture,
  roomFixture,
} from './test-fixtures.ts';
import type { CableDrop } from './schemas/cable-drop.ts';
import type { Connection, ConnectionInput } from './schemas/connection.ts';
import type { Item } from './schemas/item.ts';
import type { ClientTree } from './schemas/responses.ts';

// One client, two properties. Clinic: a server closet with a rack (patch
// panel, switch, router), an access point in the room, and a sub-room with
// a camera; a reception room joined to the closet by one copper drop and
// one fiber drop, holding an access point and a switch; a storage room with
// no drop. Warehouse: a router only.

const IDS = {
  clinic: 'p-clinic',
  warehouse: 'p-warehouse',
  closet: 'r-closet',
  underDesk: 'r-under-desk',
  reception: 'r-reception',
  storage: 'r-storage',
  rack: 'k-rack',
  panel: 'i-panel',
  core: 'i-core',
  router: 'i-router',
  ap1: 'i-ap1',
  camera: 'i-camera',
  ap2: 'i-ap2',
  edge: 'i-edge',
  far: 'i-far',
  warehouseRouter: 'i-wh-router',
  copper: 'd-copper',
  fiber: 'd-fiber',
} as const;

function drop(
  id: string,
  cableType: CableDrop['cableType'],
  roomId: string,
  from: string,
): CableDrop {
  return {
    identifier: '',
    id,
    roomId,
    cableId: id,
    label: id,
    lengthValue: 30,
    lengthUnit: 'ft',
    cableType,
    terminationType: 'rj45_keystone',
    fromLocationText: '',
    fromNode: { type: 'rack', id: from, port: null },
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
}

const TREE: ClientTree = {
  client: { identifier: '', id: 'c', name: 'Acme', createdAt: AT, updatedAt: AT },
  properties: [
    propertyFixture(IDS.clinic, 'Clinic', [
      roomFixture(IDS.closet, {
        racks: [
          {
            rack: {
              identifier: '',
              id: IDS.rack,
              roomId: IDS.closet,
              name: 'Rack 1',
              depth: '',
              mountType: '',
              kind: '',
              role: '',
              units: null,
              numbering: 'bottom' as const,
              sortOrder: 0,
              createdAt: AT,
              updatedAt: AT,
            },
            items: [
              itemFixture(IDS.panel, 'patch_panel', { name: 'Panel A', details: { portCount: 4 } }),
              itemFixture(IDS.core, 'switch', { name: 'Core', details: { portCount: 2 } }),
              itemFixture(IDS.router, 'router', { name: 'Gateway', details: { wifi: true } }),
            ],
          },
        ],
        items: [itemFixture(IDS.ap1, 'access_point', { name: 'AP 1' })],
        drops: [],
        rooms: [
          roomFixture(IDS.underDesk, {
            items: [itemFixture(IDS.camera, 'camera', { name: 'Cam' })],
          }),
        ],
      }),
      roomFixture(IDS.reception, {
        items: [
          itemFixture(IDS.ap2, 'access_point', { name: 'AP 2' }),
          itemFixture(IDS.edge, 'switch', { name: 'Edge', details: { portCount: 8 } }),
        ],
        drops: [
          drop(IDS.copper, 'cat6', IDS.reception, IDS.rack),
          drop(IDS.fiber, 'fiber_os2', IDS.reception, IDS.rack),
        ],
      }),
      roomFixture(IDS.storage, { items: [itemFixture(IDS.far, 'camera', { name: 'Far cam' })] }),
    ]),
    propertyFixture(IDS.warehouse, 'Warehouse', [
      roomFixture('r-office', {
        items: [itemFixture(IDS.warehouseRouter, 'router', { name: 'WH gateway' })],
      }),
    ]),
  ],
};

const index = indexClient(TREE);

/** The client with these runs added to Reception's, for the cases a landing or a spare changes. */
function withReceptionDrops(extra: readonly CableDrop[]): ClientTree {
  return {
    ...TREE,
    properties: TREE.properties.map((property) =>
      property.property.id === IDS.clinic
        ? {
            ...property,
            rooms: property.rooms.map((room) =>
              room.room.id === IDS.reception ? { ...room, drops: [...extra, ...room.drops] } : room,
            ),
          }
        : property,
    ),
  };
}

function link(input: ConnectionInput, id = 'x'): Connection {
  return { id, clientId: 'c', ...input, createdAt: AT, updatedAt: AT };
}

function cable(
  a: ConnectionInput['a'],
  b: ConnectionInput['b'],
  dropId: string | null = null,
): ConnectionInput {
  return {
    a,
    b,
    medium: 'cable',
    fiberMode: null,
    termination: 'rj45',
    dropId,
    ...BLANK_LINK_DETAILS,
    notes: '',
  };
}

/** A cable link from a device port onto a leg of the breakout panel `pp`. */
const legLink = (
  device: string,
  port: number,
  position: number,
  id: string,
  dropId: string | null = null,
): Connection =>
  link(cable({ itemId: device, port }, { itemId: 'pp', port: 1, position }, dropId), id);

const b3Port = (number: number, connector: string) => ({
  number,
  label: '',
  vlan: '',
  connectedTo: '',
  poe: false,
  connector,
});

/** A two-port switch whose first port carries the given connector. */
const connectorSwitch = (id: string, name: string, connector: string): Item =>
  itemFixture(id, 'switch', { name, details: { portCount: 2, ports: [b3Port(1, connector)] } });

/** A client whose single rack holds the given devices, and nothing else. */
function rackedTree(items: readonly Item[]): ClientTree {
  return {
    client: { identifier: '', id: 'c', name: 'Acme', createdAt: AT, updatedAt: AT },
    properties: [
      propertyFixture('p', 'P', [
        roomFixture('r', { racks: [rackFixture('k', 'r', 'Rack', items)] }),
      ]),
    ],
  };
}

/** One end of a link: a device and the numbered port it lands on. */
const at = (item: string, portNumber: number) => ({ itemId: item, port: portNumber });

/** An AV or control link: two devices, a medium, and no ports. */
const avLink = (
  a: string,
  b: string,
  medium: ConnectionInput['medium'],
  overrides: Partial<ConnectionInput> = {},
): ConnectionInput => ({
  a: { itemId: a, port: null },
  b: { itemId: b, port: null },
  medium,
  fiberMode: null,
  termination: null,
  dropId: null,
  ...BLANK_LINK_DETAILS,
  notes: '',
  ...overrides,
});

describe('connector compatibility in a link', () => {
  const b3Tree = rackedTree([
    connectorSwitch('rj', 'RJ switch', 'RJ45'),
    connectorSwitch('lc', 'LC switch', 'LC'),
    connectorSwitch('cage', 'SFP switch', 'SFP+'),
    itemFixture('ont', 'modem_ont', {
      name: 'ONT',
      details: { portCount: 2, ports: [b3Port(1, 'LC')] },
    }),
  ]);
  const b3 = indexClient(b3Tree);
  const between = (a: string, b: string): string | null =>
    validateConnection(b3, [], cable({ itemId: a, port: 1 }, { itemId: b, port: 1 }));

  it('refuses a copper port linked to a fiber port, either way round', () => {
    expect(between('rj', 'lc')).toMatch(/do not mate/u);
    expect(between('lc', 'rj')).toMatch(/do not mate/u);
  });

  it('allows a matching or cage-adapted pair', () => {
    expect(between('cage', 'lc')).toBeNull();
    expect(between('cage', 'rj')).toBeNull();
  });

  it('allows the mismatch when one end is a media converter', () => {
    // The ONT's fiber port linking to the RJ45 switch is fine: it converts media.
    expect(between('ont', 'rj')).toBeNull();
  });
});

describe('AV and control links', () => {
  const avTree: ClientTree = {
    client: { identifier: '', id: 'c', name: 'Acme', createdAt: AT, updatedAt: AT },
    properties: [
      propertyFixture('p', 'P', [
        roomFixture('board', {
          items: [
            itemFixture('tv', 'screen', { name: 'Board screen' }),
            itemFixture('amp', 'amplifier', { name: 'Amp 1' }),
            itemFixture('ctl', 'controller', { name: 'Control processor' }),
            itemFixture('sw', 'switch', { name: 'Core', details: { portCount: 8 } }),
          ],
        }),
        roomFixture('lobby', { items: [itemFixture('spk', 'speaker', { name: 'Lobby speaker' })] }),
      ]),
      propertyFixture('p2', 'Other site', [
        roomFixture('far', { items: [itemFixture('tv2', 'screen', { name: 'Far screen' })] }),
      ]),
    ],
  };
  const av = indexClient(avTree);

  it('joins two AV devices anywhere at one property, in any of the seven media', () => {
    for (const medium of AV_MEDIA) {
      expect(validateConnection(av, [], avLink('ctl', 'tv', medium))).toBeNull();
    }
    // Across rooms is fine: the run is its own cable, not a data drop.
    expect(validateConnection(av, [], avLink('amp', 'spk', 'speaker'))).toBeNull();
  });

  it('refuses a run to another property, or to gear that takes none', () => {
    expect(validateConnection(av, [], avLink('tv', 'tv2', 'hdmi'))).toMatch(/same property/u);
    // An HDMI cable does not plug into a switch.
    expect(validateConnection(av, [], avLink('sw', 'tv', 'hdmi'))).toMatch(
      /AV or control devices/u,
    );
  });

  it('takes no port, termination, fiber mode, or drop', () => {
    expect(
      validateConnection(av, [], { ...avLink('ctl', 'tv', 'rs232'), termination: 'rj45' }),
    ).toMatch(/no cable run, termination, or fiber mode/u);
    expect(
      validateConnection(av, [], { ...avLink('ctl', 'tv', 'ir'), fiberMode: 'single_mode' }),
    ).toMatch(/no cable run, termination, or fiber mode/u);
    const withPort = avLink('sw', 'tv', 'hdmi');
    expect(validateConnection(av, [], { ...withPort, a: { itemId: 'sw', port: 1 } })).toMatch(
      /takes no port/u,
    );
  });

  it('allows a second run between the same pair, unlike mesh and VPN', () => {
    const first = link(avLink('ctl', 'tv', 'hdmi'), 'h1');
    // A screen fed twice from one matrix is an ordinary install.
    expect(validateConnection(av, [first], avLink('ctl', 'tv', 'hdmi'))).toBeNull();
  });

  it('offers every AV medium to an AV device and none to a switch', () => {
    const forController = connectionCandidates(av, [], 'ctl').filter((candidate) =>
      (AV_MEDIA as readonly string[]).includes(candidate.medium),
    );
    expect(new Set(forController.map((candidate) => candidate.medium))).toEqual(new Set(AV_MEDIA));
    expect(new Set(forController.map((candidate) => candidate.item.id))).toEqual(
      new Set(['tv', 'amp', 'spk']),
    );
    expect(
      connectionCandidates(av, [], 'sw').filter((candidate) =>
        (AV_MEDIA as readonly string[]).includes(candidate.medium),
      ),
    ).toEqual([]);
  });

  it('names the medium on the line the list and the report read', () => {
    const view = viewConnection(av, link(avLink('amp', 'spk', 'speaker'), 's1'), 'amp');
    expect(describeConnection(view)).toContain('Speaker wire');
    expect(describeConnection(view)).toContain('Lobby speaker');
  });
});

describe('media converters and splitters as link participants', () => {
  /** A converter mating LC on its A side and RJ45 on its B side. */
  const converterDetails = {
    portCount: 2,
    sideAConnector: 'LC',
    sideBConnector: 'RJ45',
  };
  const j5Tree = rackedTree([
    connectorSwitch('rj', 'RJ switch', 'RJ45'),
    connectorSwitch('lc', 'LC switch', 'LC'),
    itemFixture('mc', 'media_converter', { name: 'MC 1', details: converterDetails }),
    itemFixture('bare', 'media_converter', {
      name: 'Bare MC',
      details: { portCount: 2 },
    }),
    itemFixture('spl', 'splitter', {
      name: 'Splitter 1',
      details: { portCount: 3, sideAConnector: 'SC', sideBConnector: 'SC' },
    }),
  ]);
  const j5 = indexClient(j5Tree);
  const between = (
    a: string,
    aPort: number,
    b: string,
    bPort: number,
    links: readonly Connection[] = [],
  ): string | null => validateConnection(j5, links, cable(at(a, aPort), at(b, bPort)));

  it('gives a converter and a splitter numbered ports a run can land on', () => {
    expect(portCapacity(j5.items.get('mc')!)).toBe(2);
    expect(portCapacity(j5.items.get('spl')!)).toBe(3);
  });

  it('holds each side of a declared converter to its own connector', () => {
    // The A side is LC, the B side RJ45: the fiber switch belongs on port 1
    // and the copper switch on port 2, and the other way round does not mate.
    expect(between('lc', 1, 'mc', 1)).toBeNull();
    expect(between('rj', 1, 'mc', 2)).toBeNull();
    expect(between('rj', 1, 'mc', 1)).toMatch(/do not mate/u);
    expect(between('lc', 1, 'mc', 2)).toMatch(/do not mate/u);
  });

  it('leaves a converter that has not said what it mates unjudged', () => {
    expect(between('rj', 1, 'bare', 1)).toBeNull();
    expect(between('lc', 1, 'bare', 1)).toBeNull();
  });

  it('traces a fiber run through the converter to the copper device behind it', () => {
    const fiberSide = link(cable(at('lc', 1), at('mc', 1)), 'in');
    const copperSide = link(cable(at('rj', 1), at('mc', 2)), 'out');
    // One hop per device, as a panel gets: the converter is named once, at
    // the port the run arrived on.
    const hops = tracePath(j5, [fiberSide, copperSide], 'lc', 1);
    expect(hops.map((hop) => [hop.itemName, hop.port])).toEqual([
      ['LC switch', 1],
      ['MC 1', 1],
      ['RJ switch', 1],
    ]);
    expect(describePhysicalPath(hops)).toBe('LC switch port 1 → MC 1 port 1 → RJ switch port 1');
    // From the converter itself the trace reads both ways, as it does from a panel.
    expect(tracePath(j5, [fiberSide, copperSide], 'mc', 2).map((hop) => hop.itemName)).toEqual([
      'LC switch',
      'MC 1',
      'RJ switch',
    ]);
    // With nothing on the far side the trace stops at the converter.
    expect(tracePath(j5, [fiberSide], 'lc', 1).map((hop) => hop.itemName)).toEqual([
      'LC switch',
      'MC 1',
    ]);
  });

  it('passes a trace out of a splitter’s first patched leg', () => {
    const input = link(cable(at('lc', 1), at('spl', 1)), 'in');
    const leg = link(cable(at('rj', 1), at('spl', 3)), 'leg');
    expect(tracePath(j5, [input, leg], 'lc', 1).map((hop) => hop.itemName)).toEqual([
      'LC switch',
      'Splitter 1',
      'RJ switch',
    ]);
  });
});

describe('portCapacity and freePorts', () => {
  it('reads the declared count, falls back to the port table, and ignores devices without ports', () => {
    expect(portCapacity(itemFixture('s', 'switch', { details: { portCount: 24 } }))).toBe(24);
    expect(
      portCapacity(
        itemFixture('s', 'switch', { details: { ports: [{ number: 5 }, { number: 2 }] } }),
      ),
    ).toBe(5);
    expect(portCapacity(itemFixture('s', 'switch'))).toBeNull();
    // A gateway has ports once its LAN ports are declared; a camera never.
    expect(portCapacity(itemFixture('r', 'router', { details: { portCount: 4 } }))).toBe(4);
    expect(portCapacity(itemFixture('r', 'router'))).toBeNull();
    expect(portCapacity(itemFixture('c', 'camera', { details: { portCount: 4 } }))).toBeNull();
    const core = index.items.get(IDS.core);
    if (core === undefined) {
      throw new Error('fixture');
    }
    expect(
      freePorts(index, core, [
        link(cable({ itemId: IDS.core, port: 1 }, { itemId: IDS.router, port: null })),
      ]),
    ).toEqual([2]);
  });
});

describe('wiredReach', () => {
  it('finds the rack, the room (including a sub-room), and runs of the matching kind', () => {
    expect(wiredReach(index, 'cable', IDS.core, IDS.panel)).toEqual({ via: 'rack' });
    expect(wiredReach(index, 'cable', IDS.core, IDS.ap1)).toEqual({ via: 'room' });
    expect(wiredReach(index, 'cable', IDS.ap1, IDS.camera)).toEqual({ via: 'room' });
    expect(wiredReach(index, 'cable', IDS.core, IDS.edge)).toMatchObject({ via: 'run' });
    expect(
      wiredReach(index, 'cable', IDS.core, IDS.edge)?.via === 'run' &&
        wiredReach(index, 'cable', IDS.core, IDS.edge),
    ).toMatchObject({ drops: [expect.objectContaining({ id: IDS.copper })] });
    expect(wiredReach(index, 'fiber', IDS.core, IDS.edge)).toMatchObject({
      drops: [expect.objectContaining({ id: IDS.fiber })],
    });
    expect(wiredReach(index, 'cable', IDS.core, IDS.far)).toBeNull();
    expect(wiredReach(index, 'cable', IDS.router, IDS.warehouseRouter)).toBeNull();
  });
});

function names(fromId: string, connections: Connection[] = []): string[] {
  return connectionCandidates(index, connections, fromId).map(
    (candidate) =>
      `${candidate.medium}:${candidate.item.name}${candidate.reach === null ? '' : `@${candidate.reach.via}`}`,
  );
}

describe('brokenLinks', () => {
  it('names the links a move would break, and nothing else', () => {
    const links = [
      link(cable({ itemId: IDS.core, port: 1 }, { itemId: IDS.panel, port: 1 })),
      link(
        {
          ...cable({ itemId: IDS.core, port: 2 }, { itemId: IDS.edge, port: 1 }),
          dropId: IDS.copper,
        },
        'l-run',
      ),
    ];
    expect(brokenLinks(index, links, IDS.core)).toEqual([]);
    // The core switch moved to the warehouse: the rack link and the run both fail.
    const away = movedIndex(index, IDS.core, {
      propertyId: IDS.warehouse,
      roomId: 'r-office',
      rackId: null,
    });
    expect(brokenLinks(away, links, IDS.core).map((entry) => entry.id)).toEqual(
      links.map((entry) => entry.id),
    );
    // Moved into the same room as the panel, out of the rack: the rack link stays valid.
    const nearby = movedIndex(index, IDS.core, {
      propertyId: IDS.clinic,
      roomId: IDS.closet,
      rackId: null,
    });
    expect(brokenLinks(nearby, links, IDS.core)).toEqual([]);
  });
});

describe('connectionCandidates', () => {
  it('lists cable targets nearest first, then fiber, mesh, and VPN peers, skipping full devices and used runs', () => {
    expect(names(IDS.core)).toEqual([
      'cable:Gateway@rack',
      'cable:Panel A@rack',
      'cable:AP 1@room',
      'cable:Cam@room',
      'cable:AP 2@run',
      'cable:Edge@run',
      'fiber:Gateway@rack',
      'fiber:Panel A@rack',
      'fiber:Edge@run',
    ]);
    // Fiber joins only fiber-capable devices: never the access points or the camera.
    expect(names(IDS.core).filter((entry) => entry.startsWith('fiber:'))).toEqual([
      'fiber:Gateway@rack',
      'fiber:Panel A@rack',
      'fiber:Edge@run',
    ]);
    expect(names(IDS.ap1)).toContain('mesh:AP 2');
    expect(names(IDS.ap1)).toContain('mesh:Gateway');
    expect(names(IDS.router)).toContain('vpn:WH gateway');
    expect(names(IDS.router)).not.toContain('mesh:WH gateway');
    // Once the copper run carries a link, Reception is no longer reachable by cable.
    const usedRun = [
      link(cable({ itemId: IDS.core, port: 1 }, { itemId: IDS.edge, port: 1 }, IDS.copper)),
    ];
    expect(names(IDS.panel, usedRun)).not.toContain('cable:Edge@run');
    expect(names(IDS.panel, usedRun)).toContain('fiber:Edge@run');
    // A switch with every port taken offers nothing wired.
    const full = [
      link(cable({ itemId: IDS.core, port: 1 }, { itemId: IDS.router, port: null }), '1'),
      link(cable({ itemId: IDS.core, port: 2 }, { itemId: IDS.ap1, port: null }), '2'),
    ];
    expect(names(IDS.core, full)).toEqual([]);
  });
});

describe('validateConnection', () => {
  const ok = cable({ itemId: IDS.core, port: 1 }, { itemId: IDS.router, port: null });

  it('accepts a valid cable in the rack and refuses the obvious mistakes', () => {
    expect(validateConnection(index, [], ok)).toBeNull();
    expect(validateConnection(index, [], { ...ok, b: { itemId: IDS.core, port: 2 } })).toMatch(
      /itself/u,
    );
    expect(validateConnection(index, [], { ...ok, a: { itemId: IDS.core, port: null } })).toMatch(
      /Choose a port on Core/u,
    );
    expect(validateConnection(index, [], { ...ok, a: { itemId: IDS.core, port: 3 } })).toMatch(
      /only 2 ports/u,
    );
    expect(validateConnection(index, [], { ...ok, b: { itemId: IDS.router, port: 1 } })).toMatch(
      /no numbered ports/u,
    );
    expect(validateConnection(index, [link(ok)], ok)).toMatch(/already in use/u);
    expect(validateConnection(index, [], { ...ok, termination: null })).toMatch(
      /RJ45 or Keystone/u,
    );
    expect(validateConnection(index, [], { ...ok, termination: 'lc' })).toMatch(
      /RJ45 or Keystone/u,
    );
    expect(validateConnection(index, [], { ...ok, fiberMode: 'single_mode' })).toMatch(
      /no fiber mode/u,
    );
    // A drop within the rack must be the run whose ends are these two devices.
    expect(validateConnection(index, [], { ...ok, dropId: IDS.copper })).toMatch(
      /does not run between these two devices with ethernet cable/u,
    );
    const inRack = {
      ...drop('d-in-rack', 'cat6', IDS.rack, IDS.rack),
      fromNode: { type: 'item' as const, id: IDS.router, port: null },
      toNode: { type: 'item' as const, id: IDS.core, port: 1 },
    };
    const withRun = { ...index, drops: [...index.drops, inRack] };
    expect(validateConnection(withRun, [], { ...ok, dropId: inRack.id })).toBeNull();
    expect(
      validateConnection(withRun, [], {
        ...ok,
        a: { itemId: IDS.core, port: 2 },
        dropId: inRack.id,
      }),
    ).toMatch(/lands on port 1/u);
  });

  it('requires a free, matching run between rooms and refuses out-of-reach devices', () => {
    const toEdge = cable({ itemId: IDS.core, port: 1 }, { itemId: IDS.edge, port: 3 });
    expect(validateConnection(index, [], toEdge)).toMatch(/Choose the cable run/u);
    expect(validateConnection(index, [], { ...toEdge, dropId: IDS.fiber })).toMatch(
      /does not join these two rooms with ethernet cable/u,
    );
    expect(validateConnection(index, [], { ...toEdge, dropId: IDS.copper })).toBeNull();
    // A run that lands on the panel's port is consumed there: the link over it
    // starts at that port, and the switch reaches the panel by its own patch.
    const landed = {
      ...drop('d-landed', 'cat6', IDS.reception, IDS.rack),
      fromNode: { type: 'item' as const, id: IDS.panel, port: 3 },
    };
    const viaPanel = { ...index, drops: [landed] };
    expect(validateConnection(viaPanel, [], { ...toEdge, dropId: landed.id })).toMatch(
      /lands on Panel A port 3: link from that port/u,
    );
    expect(
      validateConnection(viaPanel, [], {
        ...toEdge,
        a: { itemId: IDS.panel, port: 3 },
        dropId: landed.id,
      }),
    ).toBeNull();
    expect(
      validateConnection(viaPanel, [], {
        ...toEdge,
        a: { itemId: IDS.panel, port: 2 },
        dropId: landed.id,
      }),
    ).toMatch(/lands on port 3; use that port/u);
    // So the switch is not offered the far device over that run at all.
    expect(
      connectionCandidates(viaPanel, [], IDS.core).some((entry) => entry.item.id === IDS.edge),
    ).toBe(false);
    expect(
      connectionCandidates(viaPanel, [], IDS.panel).some((entry) => entry.item.id === IDS.edge),
    ).toBe(true);
    expect(
      validateConnection(index, [link({ ...toEdge, dropId: IDS.copper })], {
        ...toEdge,
        a: { itemId: IDS.core, port: 2 },
        b: { itemId: IDS.edge, port: 4 },
        dropId: IDS.copper,
      }),
    ).toMatch(/already carries/u);
    expect(
      validateConnection(
        index,
        [],
        cable({ itemId: IDS.core, port: 1 }, { itemId: IDS.far, port: null }),
      ),
    ).toMatch(/not within reach/u);
    const fiber: ConnectionInput = {
      ...toEdge,
      medium: 'fiber',
      termination: 'lc',
      fiberMode: 'single_mode',
      dropId: IDS.fiber,
    };
    expect(validateConnection(index, [], fiber)).toBeNull();
    expect(validateConnection(index, [], { ...fiber, fiberMode: 'multi_mode' })).toMatch(
      /single-mode fiber/u,
    );
    expect(validateConnection(index, [], { ...fiber, fiberMode: null })).toMatch(
      /single-mode or multi-mode/u,
    );
    expect(validateConnection(index, [], { ...fiber, termination: 'rj45' })).toMatch(/LC or SC/u);
  });

  it('checks mesh and VPN eligibility and duplicates', () => {
    const mesh: ConnectionInput = {
      a: { itemId: IDS.ap1, port: null },
      b: { itemId: IDS.ap2, port: null },
      medium: 'mesh',
      fiberMode: null,
      termination: null,
      dropId: null,
      ...BLANK_LINK_DETAILS,
      notes: '',
    };
    expect(validateConnection(index, [], mesh)).toBeNull();
    expect(validateConnection(index, [link(mesh)], mesh)).toMatch(/already mesh-linked/u);
    expect(
      validateConnection(index, [], { ...mesh, b: { itemId: IDS.camera, port: null } }),
    ).toMatch(/mesh link joins an access point/u);
    expect(validateConnection(index, [], { ...mesh, dropId: IDS.copper })).toMatch(/no cable run/u);
    const vpn: ConnectionInput = {
      ...mesh,
      a: { itemId: IDS.router, port: null },
      b: { itemId: IDS.warehouseRouter, port: null },
      medium: 'vpn',
    };
    expect(validateConnection(index, [], vpn)).toBeNull();
    expect(validateConnection(index, [], { ...vpn, b: { itemId: IDS.ap2, port: null } })).toMatch(
      /VPN link joins two gateways/u,
    );
    expect(validateConnection(index, [], { ...vpn, a: { itemId: IDS.core, port: 1 } })).toMatch(
      /takes no port on a vpn link/u,
    );
  });
});

describe('a run with a device at both ends reaches across rooms', () => {
  // A run from the Core switch (in the closet rack) to the Far camera (in
  // storage), filed under the closet: neither device's room is joined to the
  // other by any other drop, so only the run's own two ends can span them.
  const runDrop: CableDrop = {
    identifier: '',
    id: 'd-run',
    roomId: IDS.closet,
    cableId: 'CBL-run',
    label: 'Run to storage',
    lengthValue: 40,
    lengthUnit: 'ft',
    cableType: 'cat6',
    terminationType: 'rj45_keystone',
    fromLocationText: '',
    fromNode: { type: 'item', id: IDS.core, port: 1 },
    toNode: { type: 'item', id: IDS.far, port: null },
    color: null,
    status: 'active',
    testedOn: null,
    testResult: '',
    measuredLength: null,
    sortOrder: 0,
    createdAt: AT,
    updatedAt: AT,
  };
  const crossed: ClientTree = {
    ...TREE,
    properties: TREE.properties.map((property) =>
      property.property.id === IDS.clinic
        ? {
            ...property,
            rooms: property.rooms.map((room) =>
              room.room.id === IDS.closet ? { ...room, drops: [runDrop] } : room,
            ),
          }
        : property,
    ),
  };
  const crossedIndex = indexClient(crossed);

  it('joins the two devices’ rooms and allows the link the run stands for', () => {
    // Nothing joined the closet and storage before this run existed.
    expect(wiredReach(index, 'cable', IDS.core, IDS.far)).toBeNull();
    const reach = wiredReach(crossedIndex, 'cable', IDS.core, IDS.far);
    expect(reach).toMatchObject({ via: 'run' });
    expect(reach?.via === 'run' && reach.drops.map((entry) => entry.id)).toEqual(['d-run']);
    const runLink = cable({ itemId: IDS.core, port: 1 }, { itemId: IDS.far, port: null }, 'd-run');
    expect(validateConnection(crossedIndex, [], runLink)).toBeNull();
    // The run lands on port 1 of the switch, so that port is no longer free.
    const core = crossedIndex.items.get(IDS.core);
    if (core === undefined) {
      throw new Error('fixture');
    }
    expect(freePorts(crossedIndex, core, [])).toEqual([2]);
  });
});

describe('viewConnection and describeConnection', () => {
  it('describes a link from either end with medium, details, run, and place', () => {
    const connection = link({
      ...cable({ itemId: IDS.core, port: 1 }, { itemId: IDS.edge, port: 3 }, IDS.fiber),
      medium: 'fiber',
      termination: 'lc',
      fiberMode: 'single_mode',
    });
    const fromCore = viewConnection(index, connection, IDS.core);
    expect(describeConnection(fromCore)).toBe(
      `Port 1 → Edge port 3 · Fiber, Single-mode, LC · via d-fiber · ${IDS.reception}`,
    );
    const fromEdge = viewConnection(index, connection, IDS.edge);
    expect(describeConnection(fromEdge)).toBe(
      `Port 3 → Core port 1 · Fiber, Single-mode, LC · via d-fiber · ${IDS.closet} · Rack 1`,
    );
    const vpn = link({
      a: { itemId: IDS.router, port: null },
      b: { itemId: IDS.warehouseRouter, port: null },
      medium: 'vpn',
      fiberMode: null,
      termination: null,
      dropId: null,
      ...BLANK_LINK_DETAILS,
      notes: '',
    });
    expect(describeConnection(viewConnection(index, vpn, IDS.router))).toBe(
      'WH gateway · VPN · Warehouse · r-office',
    );
    const gone = link({
      ...cable({ itemId: IDS.core, port: 2 }, { itemId: 'missing', port: null }),
    });
    expect(viewConnection(index, gone, IDS.core).otherName).toBe('Removed device');
  });

  it('gives the same line as separate phrases, the label one of them', () => {
    const labelled = link({
      ...cable({ itemId: IDS.core, port: 1 }, { itemId: IDS.edge, port: 3 }),
      label: 'PP1-12',
    });
    const view = viewConnection(index, labelled, IDS.core);
    const phrases = connectionPhrases(view);
    expect(phrases.slice(0, 2)).toEqual(['PP1-12', 'Port 1 → Edge port 3']);
    expect(phrases.join(' · ')).toBe(describeConnection(view));
    const unlabelled = viewConnection(index, { ...labelled, label: '' }, IDS.core);
    expect(connectionPhrases(unlabelled)[0]).toBe('Port 1 → Edge port 3');
  });
});

describe('panel port sides', () => {
  // A run from Reception lands at the rear of Panel A port 1; the switch patches into its front.
  const landing = drop('d-land', 'cat6', IDS.reception, IDS.rack);
  const landed = withReceptionDrops([
    { ...landing, fromNode: { type: 'item', id: IDS.panel, port: 1 } },
  ]);
  const landedIndex = indexClient(landed);
  const patch = link(cable({ itemId: IDS.core, port: 2 }, { itemId: IDS.panel, port: 1 }), 'patch');
  const run = link(
    { ...cable({ itemId: IDS.ap2, port: null }, { itemId: IDS.panel, port: 1 }), dropId: 'd-land' },
    'run',
  );

  it('keeps a landed port open at the front and a patched port open at the rear', () => {
    expect(freePorts(landedIndex, landedIndex.items.get(IDS.panel)!, [])).toContain(1);
    expect(
      freePorts(landedIndex, landedIndex.items.get(IDS.panel)!, [], null, 'rear'),
    ).not.toContain(1);
    expect(freePorts(landedIndex, landedIndex.items.get(IDS.panel)!, [patch])).not.toContain(1);
    expect(freePorts(landedIndex, landedIndex.items.get(IDS.panel)!, [patch], 'd-land')).toContain(
      1,
    );
    expect(validateConnection(landedIndex, [patch], run)).toBeNull();
    expect(validateConnection(landedIndex, [run], patch)).toBeNull();
    expect(occupiedPorts(landedIndex, [patch], IDS.panel)).toEqual(new Set([1]));
    // A switch port has one jack: the landing alone fills it.
    expect(usedPorts(landedIndex, [patch], IDS.core)).toEqual(new Set([2]));
    expect(hasFreePort(landedIndex, landedIndex.items.get(IDS.ap1)!, [])).toBe(true);
  });

  it('traces from the switch through the panel and the run to the far device', () => {
    const hops = tracePath(landedIndex, [patch, run], IDS.core, 2);
    expect(hops.map((hop) => [hop.itemName, hop.port, hop.side, hop.dropLabel])).toEqual([
      ['Core', 2, null, null],
      ['Panel A', 1, 'front', null],
      ['AP 2', null, null, 'd-land'],
    ]);
    const fromPanel = tracePath(landedIndex, [patch, run], IDS.panel, 1);
    expect(fromPanel.map((hop) => hop.itemName)).toEqual(['AP 2', 'Panel A', 'Core']);
    // Not yet patched at the far end: the trace ends at the drop and names its room.
    const unpatched = tracePath(landedIndex, [patch], IDS.core, 2);
    expect(unpatched.at(-1)).toMatchObject({
      itemId: '',
      dropLabel: 'd-land',
      roomName: IDS.reception,
    });
    expect(tracePath(landedIndex, [], IDS.core, 1)).toHaveLength(1);
  });

  it('flattens the whole physical path to one line', () => {
    const hops = tracePath(landedIndex, [patch, run], IDS.core, 2);
    expect(describePhysicalPath(hops)).toBe(
      'Core port 2 → Panel A A side port 1 → via d-land → AP 2',
    );
    // A run patched at the switch but not at the far end names where it leads.
    const unpatched = describePhysicalPath(tracePath(landedIndex, [patch], IDS.core, 2));
    expect(unpatched).toContain('via d-land');
    expect(unpatched).toContain('(not patched)');
    // A single hop (nothing connected) is no path at all.
    expect(describePhysicalPath(tracePath(landedIndex, [], IDS.core, 1))).toBe('');
  });

  it('names a port state the way the faceplate does', () => {
    // Panel port 1: patched through (a front cord and the rear run) either
    // with the run as a link or as a bare landing behind the cord.
    expect(portTerminationState(landedIndex, [patch, run], IDS.panel, 1)).toBe('linked');
    expect(portTerminationState(landedIndex, [patch], IDS.panel, 1)).toBe('linked');
    // The rear run with nothing patched in front: landed, not patched.
    expect(portTerminationState(landedIndex, [], IDS.panel, 1)).toBe('landed');
    // A front cord but the rear still open: patched one side.
    const front = link(cable({ itemId: IDS.core, port: 2 }, { itemId: IDS.panel, port: 3 }), 'f3');
    expect(portTerminationState(landedIndex, [front], IDS.panel, 3)).toBe('half');
    // A switch port with a link is simply linked; an empty one is free.
    expect(portTerminationState(landedIndex, [patch, run], IDS.core, 2)).toBe('linked');
    expect(portTerminationState(landedIndex, [], IDS.panel, 4)).toBe('free');
  });
});

describe('link detail resolution (I1/I4)', () => {
  it('reads a direct link’s own cable, length, status, and verdict', () => {
    const direct = link({
      ...cable({ itemId: IDS.core, port: 1 }, { itemId: IDS.edge, port: 1 }),
      label: 'PP1-1',
      cableType: 'cat6a',
      color: 'green',
      lengthValue: 25,
      lengthUnit: 'm',
      linkStatus: 'planned',
      testedOn: '2026-09-02',
      testResult: 'pass',
    });
    const cableFacts = linkCable(index, direct);
    expect(cableFacts.fromRun).toBe(false);
    expect(cableFacts.cableType).toBe('cat6a');
    const view = viewConnection(index, direct, IDS.core);
    expect(view.label).toBe('PP1-1');
    expect(view.cableTypeLabel).toBe('Cat6a');
    expect(view.lengthText).toBe('25 m');
    expect(view.statusLabel).toBe('Planned');
    expect(describeLinkCable(view)).toBe('Cat6a, 25 m · Tested 2026-09-02 · Pass');
    // The status and the label show on the main line; the cable is its own.
    expect(describeConnection(view)).toBe(
      `PP1-1 · Port 1 → Edge port 1 · RJ45 · Planned · ${IDS.reception}`,
    );
  });

  it('reads a run-carried link’s cable off the run, not the link', () => {
    const overRun = link({
      ...cable({ itemId: IDS.core, port: 1 }, { itemId: IDS.edge, port: 3 }, IDS.fiber),
      medium: 'fiber',
      termination: 'lc',
      fiberMode: 'single_mode',
    });
    const cableFacts = linkCable(index, overRun);
    expect(cableFacts.fromRun).toBe(true);
    expect(cableFacts.cableType).toBe('fiber_os2');
    const view = viewConnection(index, overRun, IDS.core);
    // The run's cable and length, and no label of the link's own (the run
    // shows as "via …" on the main line instead).
    expect(view.cableTypeLabel).toBe('Fiber, single-mode (OS2)');
    expect(view.lengthText).toBe('30 ft');
    expect(view.label).toBe('');
  });

  it('formats a length or nothing', () => {
    expect(lengthText(60, 'ft')).toBe('60 ft');
    expect(lengthText(null, 'm')).toBe('');
  });
});

describe('link color, over-length, groups, and children off a port', () => {
  const c10Tree: ClientTree = {
    client: { identifier: '', id: 'c', name: 'Acme', createdAt: AT, updatedAt: AT },
    properties: [
      propertyFixture('p', 'P', [
        roomFixture('r', {
          racks: [
            rackFixture('k', 'r', 'Rack', [
              itemFixture('sw', 'switch', { name: 'Core', details: { portCount: 8 } }),
            ]),
          ],
          items: [
            itemFixture('ph', 'phone', {
              name: 'Phone',
              portParentItemId: 'sw',
              portParentPort: 5,
            }),
            itemFixture('pc', 'computer', {
              name: 'PC',
              portParentItemId: 'ph',
              portParentPort: 2,
            }),
          ],
        }),
      ]),
    ],
    portGroups: [
      {
        id: 'g',
        clientId: 'c',
        itemId: 'sw',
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
  const c10 = indexClient(c10Tree);

  it('resolves a link’s own color and over-length, and its port’s LAG note', () => {
    const view = viewConnection(
      c10,
      link({
        ...cable({ itemId: 'sw', port: 1 }, { itemId: 'ph', port: null }),
        cableType: 'cat6',
        color: 'green',
        lengthValue: 130,
        lengthUnit: 'm',
      }),
      'sw',
    );
    expect(view.color).toBe('green');
    expect(view.overLength).toBe(true);
    expect(view.groupNote).toBe('LAG ag0');
  });

  it('reads no color, no over-length, and no note off a plain short link', () => {
    const view = viewConnection(
      c10,
      link({
        ...cable({ itemId: 'sw', port: 7 }, { itemId: 'ph', port: null }),
        cableType: 'cat6',
        lengthValue: 20,
        lengthUnit: 'm',
      }),
      'sw',
    );
    expect(view.color).toBeNull();
    expect(view.overLength).toBe(false);
    expect(view.groupNote).toBe('');
  });

  it('lists the children hanging off a port', () => {
    expect(childrenOffPort(c10, 'sw', 5).map((item) => item.id)).toEqual(['ph']);
    expect(childrenOffPort(c10, 'sw', 6)).toEqual([]);
  });

  it('traces through a child hanging off a port to the device behind it', () => {
    const hops = tracePath(c10, [], 'sw', 5);
    expect(hops.map((hop) => hop.itemId)).toEqual(['sw', 'ph', 'pc']);
  });
});

describe('multi-position rear ports and breakout cables', () => {
  // A panel whose rear port 1 is an MPO fanning to four legs; the rest of its
  // ports are plain. Three switches sit in the rack to patch its legs to.
  const mpoTree: ClientTree = {
    client: { identifier: '', id: 'c', name: 'Acme', createdAt: AT, updatedAt: AT },
    properties: [
      propertyFixture('p', 'P', [
        roomFixture('r', {
          racks: [
            rackFixture('k', 'r', 'Rack', [
              itemFixture('pp', 'patch_panel', {
                name: 'MPO panel',
                details: {
                  portCount: 4,
                  ports: [
                    { number: 1, label: '', vlan: '', connectedTo: '', poe: false, positions: 4 },
                  ],
                },
              }),
              itemFixture('sw1', 'switch', { name: 'Sw1', details: { portCount: 4 } }),
              itemFixture('sw2', 'switch', { name: 'Sw2', details: { portCount: 4 } }),
              itemFixture('sw3', 'switch', { name: 'Sw3', details: { portCount: 4 } }),
            ]),
          ],
        }),
      ]),
    ],
  };
  const mpo = indexClient(mpoTree);

  it('knows a port’s position count and refuses a link with no leg on a breakout', () => {
    expect(positionsOfPort(mpo, 'pp', 1)).toBe(4);
    expect(positionsOfPort(mpo, 'pp', 2)).toBe(1);
    // A link onto the breakout port must name a leg.
    expect(
      validateConnection(mpo, [], cable({ itemId: 'sw1', port: 1 }, { itemId: 'pp', port: 1 })),
    ).toMatch(/Choose a position on MPO panel port 1 \(1–4\)/u);
    // A leg past the count, and a leg on a plain port, are both refused.
    expect(
      validateConnection(
        mpo,
        [],
        cable({ itemId: 'sw1', port: 1 }, { itemId: 'pp', port: 1, position: 5 }),
      ),
    ).toMatch(/has only 4 positions/u);
    expect(
      validateConnection(
        mpo,
        [],
        cable({ itemId: 'sw1', port: 1 }, { itemId: 'pp', port: 2, position: 1 }),
      ),
    ).toMatch(/port 2 has no positions/u);
  });

  it('lets each leg carry its own link and refuses a leg already taken', () => {
    const first = legLink('sw1', 1, 1, 'l1');
    // A second link on leg 1 (same side) is refused; leg 2 is free.
    expect(
      validateConnection(
        mpo,
        [first],
        cable({ itemId: 'sw2', port: 1 }, { itemId: 'pp', port: 1, position: 1 }),
      ),
    ).toMatch(/Position 1 on MPO panel port 1 is already in use/u);
    expect(
      validateConnection(
        mpo,
        [first],
        cable({ itemId: 'sw2', port: 1 }, { itemId: 'pp', port: 1, position: 2 }),
      ),
    ).toBeNull();
    // The breakout port keeps free legs, so it is not a "used" whole port.
    expect(usedPorts(mpo, [first], 'pp', null, 'front').has(1)).toBe(false);
    expect(usedPositions(mpo, [first], 'pp', 1, null, 'front')).toEqual(new Set([1]));
    expect(freePositions(mpo, [first], 'pp', 1, null, 'front')).toEqual([2, 3, 4]);
    expect(freePositions(mpo, [first], 'sw1', 1)).toEqual([]);
  });

  it('traces a run through the breakout out of the matching leg, not another', () => {
    const front = legLink('sw1', 1, 1, 'l-front'); // patch on leg 1 (front)
    const rear = legLink('sw2', 1, 1, 'l-rear', IDS.copper); // run on leg 1 (rear)
    const other = legLink('sw3', 1, 2, 'l-other'); // patch on leg 2 (front)
    const hops = tracePath(mpo, [front, rear, other], 'sw1', 1);
    // Sw1 → panel leg 1 → Sw2; leg 2's Sw3 is never reached.
    expect(hops.map((hop) => hop.itemName)).toEqual(['Sw1', 'MPO panel', 'Sw2']);
    expect(hops.some((hop) => hop.itemName === 'Sw3')).toBe(false);
    expect(hops[1]?.position).toBe(1);
    expect(describePhysicalPath(hops)).toContain('leg 1');
  });
});

describe('a modular panel’s capacity comes from its cassettes', () => {
  it('sums the cassettes’ ports for the panel capacity', () => {
    const panel = itemFixture('pp', 'patch_panel', {
      details: {
        cassettes: [
          { id: 'a', name: 'A', portCount: 6 },
          { id: 'b', name: 'B', portCount: 12 },
        ],
      },
    });
    expect(portCapacity(panel)).toBe(18);
    // A flat panel still reads its declared count.
    expect(portCapacity(itemFixture('flat', 'patch_panel', { details: { portCount: 24 } }))).toBe(
      24,
    );
  });
});

describe('a link made over a run fills the run’s ends', () => {
  const landing: CableDrop = {
    ...drop('d-land', 'cat6', IDS.reception, IDS.rack),
    fromNode: { type: 'item', id: IDS.panel, port: 1 },
  };
  const apEnd = { itemId: IDS.ap2, port: null };
  const panelEnd = { itemId: IDS.panel, port: 1 };
  const apOrigin = { type: 'item' as const, id: IDS.ap2, port: null };

  it('gives a run landed on a panel port the link’s far device as its destination', () => {
    expect(runEndsForLink(landing, { a: apEnd, b: panelEnd })).toEqual({ toNode: apOrigin });
    // Whichever end of the link the landing is, it is kept and the other fills the run.
    expect(runEndsForLink(landing, { a: panelEnd, b: apEnd })).toEqual({ toNode: apOrigin });
  });

  it('fills the origin when the run lands by its destination', () => {
    const arriving: CableDrop = {
      ...landing,
      fromNode: { type: 'room', id: IDS.closet, port: null },
      toNode: { type: 'item', id: IDS.panel, port: 1 },
    };
    expect(runEndsForLink(arriving, { a: apEnd, b: panelEnd })).toEqual({ fromNode: apOrigin });
  });

  it('names both devices in the link’s order on a run between rooms', () => {
    const roomToRoom: CableDrop = {
      ...landing,
      fromNode: { type: 'room', id: IDS.closet, port: null },
    };
    expect(runEndsForLink(roomToRoom, { a: apEnd, b: { itemId: IDS.edge, port: 3 } })).toEqual({
      fromNode: apOrigin,
      toNode: { type: 'item', id: IDS.edge, port: 3 },
    });
  });

  it('leaves a spare, a run already between two devices, or a run from a third device alone', () => {
    expect(runEndsForLink({ ...landing, status: 'spare' }, { a: apEnd, b: panelEnd })).toBeNull();
    expect(runEndsForLink({ ...landing, toNode: apOrigin }, { a: apEnd, b: panelEnd })).toBeNull();
    expect(
      runEndsForLink(
        { ...landing, fromNode: { type: 'item', id: IDS.core, port: 2 } },
        { a: apEnd, b: panelEnd },
      ),
    ).toBeNull();
  });

  it('refuses a link over a spare run, and never offers one', () => {
    const spare: CableDrop = {
      ...drop('d-spare', 'cat6', IDS.reception, IDS.rack),
      status: 'spare',
    };
    const spareIndex = indexClient(withReceptionDrops([spare]));
    expect(validateConnection(spareIndex, [], cable(apEnd, panelEnd, 'd-spare'))).toBe(
      'd-spare is a spare and carries no link; make it active first',
    );
    const toPanel = connectionCandidates(spareIndex, [], IDS.ap2).find(
      (candidate) => candidate.item.id === IDS.panel && candidate.medium === 'cable',
    );
    expect(toPanel?.freeDrops.map((entry) => entry.id)).toEqual([IDS.copper]);
  });
});

/** A Cat6 patch cord of this length between port 1 of each device. */
function cord(a: string, b: string, lengthValue: number | null, lengthUnit: 'm' | 'ft' = 'm') {
  return link({
    ...cable({ itemId: a, port: 1 }, { itemId: b, port: 1 }),
    cableType: 'cat6',
    lengthValue,
    lengthUnit,
  });
}

describe('patch-cord length against rack distance', () => {
  // One 24U rack, top down: a 1U switch, a 1U panel, a 4U filler (U22–19), a 2U
  // shelf holding an NVR (U18–17), and a 1U switch at the foot. A desk in the
  // same room holds a phone.
  const rackTree: ClientTree = {
    client: { identifier: '', id: 'c', name: 'Acme', createdAt: AT, updatedAt: AT },
    properties: [
      propertyFixture('p', 'P', [
        roomFixture('r', {
          racks: [
            rackFixture('k', 'r', 'Rack', [
              itemFixture('top', 'switch', { name: 'Top', units: 1, details: { portCount: 8 } }),
              itemFixture('pp', 'patch_panel', {
                name: 'Panel',
                units: 1,
                details: { portCount: 24 },
              }),
              itemFixture('fill', 'blank_panel', { name: 'Filler', units: 4 }),
              itemFixture('shelf', 'shelf', { name: 'Shelf', units: 2 }),
              itemFixture('nvr', 'nvr', { name: 'NVR', parentItemId: 'shelf' }),
              itemFixture('low', 'switch', { name: 'Low', units: 1, details: { portCount: 8 } }),
            ]),
          ],
          items: [itemFixture('ph', 'phone', { name: 'Phone' })],
        }),
      ]),
    ],
  };
  const index = indexClient(rackTree);

  it('measures the whole units between two devices of one rack, and nothing across racks', () => {
    expect(rackDistanceUnits(index, 'top', 'pp')).toBe(1);
    expect(rackDistanceUnits(index, 'pp', 'top')).toBe(1);
    // From the panel's U23 down to the foot switch's U16.
    expect(rackDistanceUnits(index, 'pp', 'low')).toBe(7);
    // What a shelf holds sits at the shelf.
    expect(rackDistanceUnits(index, 'nvr', 'shelf')).toBe(0);
    expect(rackDistanceUnits(index, 'top', 'nvr')).toBe(6);
    // A device outside the rack has no rack distance to anything in it.
    expect(rackDistanceUnits(index, 'top', 'ph')).toBeNull();
  });

  it('flags a cord too short for the units between its ends, and never one that reaches', () => {
    // 7U is 311 mm plus 150 mm of slack: 0.3 m cannot reach, 0.5 m can.
    expect(shortCordNote(index, cord('pp', 'low', 0.3))).toBe(
      'shorter than the 7U between its ends',
    );
    expect(shortCordNote(index, cord('pp', 'low', 0.5))).toBe('');
    // In feet: 1 ft (0.30 m) is short, 2 ft (0.61 m) is not.
    expect(shortCordNote(index, cord('pp', 'low', 1, 'ft'))).not.toBe('');
    expect(shortCordNote(index, cord('pp', 'low', 2, 'ft'))).toBe('');
    // One unit apart, a 0.3 m cord is plenty.
    expect(shortCordNote(index, cord('top', 'pp', 0.3))).toBe('');
  });

  it('says nothing without a length, or for a link that leaves the rack', () => {
    expect(shortCordNote(index, cord('pp', 'low', null))).toBe('');
    expect(shortCordNote(index, cord('top', 'ph', 0.1))).toBe('');
  });

  it('carries the warning on the link as each end lists it, beside the A13 flag', () => {
    const short = cord('pp', 'low', 0.3);
    expect(viewConnection(index, short, 'pp').shortCord).toBe(
      'shorter than the 7U between its ends',
    );
    expect(viewConnection(index, short, 'low').shortCord).toBe(
      'shorter than the 7U between its ends',
    );
    expect(viewConnection(index, short, 'pp').overLength).toBe(false);
    expect(viewConnection(index, cord('pp', 'low', 1), 'pp').shortCord).toBe('');
  });
});
