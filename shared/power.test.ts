// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { type ClientIndex, indexClient } from './connections.ts';
import { OUTLET_MAX } from './constants.ts';
import {
  brokenFeeds,
  describeFeed,
  describeOutlet,
  feedableCandidates,
  feedOf,
  freeOutlets,
  isPowerSource,
  outletCapacity,
  outletRows,
  drawWatts,
  isOverCapacity,
  loadWithFeed,
  powerCapacity,
  powerDependents,
  powerFacts,
  powerFeedRefusal,
  powerLoadFigure,
  powerLoadOf,
  sourceCandidates,
  sourceLoad,
} from './power.ts';
import {
  FIXTURE_AT as AT,
  itemFixture,
  propertyFixture,
  rackFixture,
  roomFixture,
} from './test-fixtures.ts';
import type { Item } from './schemas/item.ts';
import type { PowerFeed } from './schemas/power.ts';
import type { ClientTree } from './schemas/responses.ts';

// One client, two properties. Clinic: a closet with a rack holding a
// 4-outlet UPS, an 8-outlet PDU, and a switch, plus an access point in the
// room and a strip with no outlet count declared. Warehouse: one switch,
// out of reach of anything at the clinic.

const IDS = {
  clinic: 'p-clinic',
  warehouse: 'p-warehouse',
  closet: 'r-closet',
  bay: 'r-bay',
  rack: 'k-rack',
  ups: 'i-ups',
  pdu: 'i-pdu',
  core: 'i-core',
  ap: 'i-ap',
  strip: 'i-strip',
  far: 'i-far',
} as const;

const UPS_OUTLETS = 4;
const PDU_OUTLETS = 8;

/** The clinic: its closet's rack holding `racked`, and the closet itself holding `loose`. */
function clinic(racked: Item[], loose: Item[]) {
  return propertyFixture(IDS.clinic, 'Clinic', [
    roomFixture(IDS.closet, {
      racks: [rackFixture(IDS.rack, IDS.closet, 'Rack A', racked)],
      items: loose,
    }),
  ]);
}

const TREE: ClientTree = {
  client: { identifier: '', id: 'c', name: 'Acme', createdAt: AT, updatedAt: AT },
  properties: [
    clinic(
      [
        itemFixture(IDS.ups, 'ups', {
          name: 'UPS 1',
          rackId: IDS.rack,
          details: { outlets: UPS_OUTLETS },
        }),
        itemFixture(IDS.pdu, 'pdu', {
          name: 'PDU 1',
          rackId: IDS.rack,
          details: { outlets: PDU_OUTLETS },
        }),
        itemFixture(IDS.core, 'switch', { name: 'Core switch', rackId: IDS.rack }),
        itemFixture(IDS.strip, 'power_strip', { name: 'Strip', rackId: IDS.rack }),
      ],
      [itemFixture(IDS.ap, 'access_point', { name: 'AP 1', roomId: IDS.closet })],
    ),
    propertyFixture(IDS.warehouse, 'Warehouse', [
      roomFixture(IDS.bay, {
        items: [itemFixture(IDS.far, 'switch', { name: 'Far switch', roomId: IDS.bay })],
      }),
    ]),
  ],
};

const index = indexClient(TREE);

function feed(id: string, sourceItemId: string, outlet: number, fedItemId: string): PowerFeed {
  return { id, clientId: 'c', sourceItemId, outlet, fedItemId, createdAt: AT };
}

/** UPS 1 feeds the switch and the PDU; the PDU feeds the access point. */
const FEEDS: PowerFeed[] = [
  feed('f-core', IDS.ups, 1, IDS.core),
  feed('f-pdu', IDS.ups, 2, IDS.pdu),
  feed('f-ap', IDS.pdu, 1, IDS.ap),
];

const input = (sourceItemId: string, outlet: number, fedItemId: string) => ({
  sourceItemId,
  outlet,
  fedItemId,
});

describe('power sources', () => {
  it('counts a UPS, PDU, and power strip as sources and nothing else', () => {
    expect(isPowerSource('ups')).toBe(true);
    expect(isPowerSource('pdu')).toBe(true);
    expect(isPowerSource('power_strip')).toBe(true);
    expect(isPowerSource('switch')).toBe(false);
  });

  it('reads the declared outlet count, and null when it is blank or not a source', () => {
    expect(outletCapacity({ type: 'ups', details: { outlets: UPS_OUTLETS } })).toBe(UPS_OUTLETS);
    expect(outletCapacity({ type: 'power_strip', details: {} })).toBeNull();
    expect(outletCapacity({ type: 'ups', details: { outlets: 0 } })).toBeNull();
    expect(outletCapacity({ type: 'ups', details: { outlets: 2.5 } })).toBeNull();
    // A switch with an "outlets" extra is still not a power source.
    expect(outletCapacity({ type: 'switch', details: { outlets: UPS_OUTLETS } })).toBeNull();
    // Beyond the ceiling the rules hold it to the ceiling.
    expect(outletCapacity({ type: 'pdu', details: { outlets: OUTLET_MAX + 1 } })).toBe(OUTLET_MAX);
  });
});

describe('outlets', () => {
  it('lists every declared outlet with what it feeds, free ones included', () => {
    expect(outletRows(index, FEEDS, IDS.ups)).toEqual([
      { outlet: 1, feedId: 'f-core', fedItemId: IDS.core, fedName: 'Core switch' },
      { outlet: 2, feedId: 'f-pdu', fedItemId: IDS.pdu, fedName: 'PDU 1' },
      { outlet: 3, feedId: null, fedItemId: null, fedName: '' },
      { outlet: 4, feedId: null, fedItemId: null, fedName: '' },
    ]);
    expect(freeOutlets(index, FEEDS, IDS.ups)).toEqual([3, 4]);
  });

  it('lists only the outlets in use when the count is blank, and offers the next one', () => {
    const stripFeeds = [...FEEDS, feed('f-strip', IDS.strip, 2, IDS.far)];
    expect(outletRows(index, stripFeeds, IDS.strip)).toEqual([
      { outlet: 2, feedId: 'f-strip', fedItemId: IDS.far, fedName: 'Far switch' },
    ]);
    expect(freeOutlets(index, stripFeeds, IDS.strip)).toEqual([1]);
    expect(freeOutlets(index, [feed('f-1', IDS.strip, 1, IDS.far)], IDS.strip)).toEqual([2]);
  });

  it('gives a device that is not a source no outlets at all', () => {
    expect(outletRows(index, FEEDS, IDS.core)).toEqual([]);
    expect(freeOutlets(index, FEEDS, IDS.core)).toEqual([]);
    expect(outletRows(index, FEEDS, 'i-missing')).toEqual([]);
  });

  it('finds the feed powering a device, and none for one that is unplugged', () => {
    expect(feedOf(FEEDS, IDS.core)?.id).toBe('f-core');
    expect(feedOf(FEEDS, IDS.far)).toBeUndefined();
  });
});

describe('powerFeedRefusal', () => {
  it('allows a free outlet feeding an unfed device at the same property', () => {
    expect(powerFeedRefusal(index, FEEDS, input(IDS.ups, 3, IDS.strip))).toBeNull();
  });

  it('refuses a source that is not a UPS, PDU, or power strip', () => {
    expect(powerFeedRefusal(index, FEEDS, input(IDS.core, 1, IDS.strip))).toEqual({
      reason: 'Core switch is not a UPS, PDU, or power strip',
      kind: 'rule',
    });
  });

  it('refuses a device that does not exist and a source feeding itself', () => {
    expect(powerFeedRefusal(index, FEEDS, input(IDS.ups, 3, 'i-missing'))?.reason).toBe(
      'One of the devices does not exist at this client',
    );
    expect(powerFeedRefusal(index, FEEDS, input(IDS.ups, 3, IDS.ups))?.reason).toBe(
      'A power source cannot feed itself',
    );
  });

  it('refuses a device at another property', () => {
    expect(powerFeedRefusal(index, FEEDS, input(IDS.ups, 3, IDS.far))).toEqual({
      reason: 'Far switch is not at the same property as UPS 1',
      kind: 'rule',
    });
  });

  it('refuses an outlet the source does not have, by its count or by the ceiling', () => {
    expect(powerFeedRefusal(index, FEEDS, input(IDS.ups, UPS_OUTLETS + 1, IDS.strip))).toEqual({
      reason: `UPS 1 has only ${String(UPS_OUTLETS)} outlets`,
      kind: 'rule',
    });
    expect(powerFeedRefusal(index, FEEDS, input(IDS.strip, OUTLET_MAX + 1, IDS.core))?.reason).toBe(
      `An outlet is numbered 1 to ${String(OUTLET_MAX)}`,
    );
    // The strip declares no count, so any outlet within the ceiling is fine
    // (the far switch is refused for its property, not its outlet).
    expect(powerFeedRefusal(index, FEEDS, input(IDS.strip, OUTLET_MAX, IDS.core))?.reason).toBe(
      'Core switch is already fed by UPS 1 outlet 1',
    );
  });

  it('reports a taken outlet and an already-fed device as clashes, not rules', () => {
    expect(powerFeedRefusal(index, FEEDS, input(IDS.ups, 1, IDS.strip))).toEqual({
      reason: 'Outlet 1 on UPS 1 already feeds Core switch',
      kind: 'clash',
    });
    expect(powerFeedRefusal(index, FEEDS, input(IDS.ups, 3, IDS.ap))).toEqual({
      reason: 'AP 1 is already fed by PDU 1 outlet 1',
      kind: 'clash',
    });
  });
});

/** The same client with one racked device changed: a smaller UPS, a retyped PDU. */
function indexWith(itemId: string, change: (item: Item) => Item): ClientIndex {
  return indexClient({
    ...TREE,
    properties: TREE.properties.map((property) => ({
      ...property,
      rooms: property.rooms.map((room) => ({
        ...room,
        racks: room.racks.map((rack) => ({
          ...rack,
          items: rack.items.map((item) => (item.id === itemId ? change(item) : item)),
        })),
      })),
    })),
  });
}

describe('brokenFeeds', () => {
  it('keeps the feeds a changed device can still carry and drops the rest', () => {
    const smaller = indexWith(IDS.ups, (item) => ({ ...item, details: { outlets: 1 } }));
    expect(brokenFeeds(smaller, FEEDS, IDS.ups).map((entry) => entry.id)).toEqual(['f-pdu']);
    // Unchanged, every feed still holds, and a device with no feeds has none to lose.
    expect(brokenFeeds(index, FEEDS, IDS.ups)).toEqual([]);
    expect(brokenFeeds(index, FEEDS, IDS.far)).toEqual([]);
  });

  it('drops every feed of a source that is no longer a source', () => {
    const retyped = indexWith(IDS.pdu, (item) => ({ ...item, type: 'switch' }));
    expect(brokenFeeds(retyped, FEEDS, IDS.pdu).map((entry) => entry.id)).toEqual(['f-ap']);
  });
});

describe('candidates', () => {
  it('offers a source the devices at its property that nothing feeds yet', () => {
    const offered = feedableCandidates(index, FEEDS, IDS.ups);
    expect(offered.map((candidate) => candidate.item.name)).toEqual(['Strip']);
    expect(offered[0]?.place).toBe(`${IDS.closet} · Rack A`);
    // With nothing plugged in, every other device of the property is offered.
    expect(feedableCandidates(index, [], IDS.ups).map((candidate) => candidate.item.id)).toEqual([
      IDS.ap,
      IDS.core,
      IDS.pdu,
      IDS.strip,
    ]);
  });

  it('offers a device the sources of its property with an outlet free', () => {
    const offered = sourceCandidates(index, FEEDS, IDS.strip);
    expect(offered.map((candidate) => [candidate.item.name, candidate.freeOutlets.length])).toEqual(
      [
        ['PDU 1', PDU_OUTLETS - 1],
        ['UPS 1', UPS_OUTLETS - 2],
      ],
    );
    // A full UPS is not offered, and neither is the device itself.
    const full = [1, 2, 3, 4].map((outlet) => feed(`f-${String(outlet)}`, IDS.ups, outlet, IDS.ap));
    expect(sourceCandidates(index, full, IDS.core).map((entry) => entry.item.id)).toEqual([
      IDS.pdu,
      IDS.strip,
    ]);
    expect(sourceCandidates(index, FEEDS, IDS.far)).toEqual([]);
  });
});

describe('what a source takes down with it', () => {
  it('walks the chain from a UPS through the PDU it feeds', () => {
    expect(powerDependents(FEEDS, IDS.ups)).toEqual([IDS.core, IDS.pdu, IDS.ap]);
    expect(powerDependents(FEEDS, IDS.pdu)).toEqual([IDS.ap]);
    expect(powerDependents(FEEDS, IDS.strip)).toEqual([]);
  });

  it('walks a record that loops back on itself once, not forever', () => {
    const loop = [feed('f-a', IDS.ups, 1, IDS.pdu), feed('f-b', IDS.pdu, 1, IDS.ups)];
    expect(powerDependents(loop, IDS.ups)).toEqual([IDS.pdu]);
  });
});

describe('powerFacts', () => {
  it('gives a UPS its outlets and everything it would take down', () => {
    const facts = powerFacts(index, FEEDS, IDS.ups);
    expect(facts?.outlets).toHaveLength(UPS_OUTLETS);
    expect(facts?.dependents).toEqual(['Core switch', 'PDU 1', 'AP 1']);
    expect(facts?.fedBy).toBe('');
  });

  it('gives a fed device the outlet it draws from, and no failure list', () => {
    expect(powerFacts(index, FEEDS, IDS.ap)).toEqual({
      outlets: [],
      fedBy: 'PDU 1, outlet 1',
      dependents: [],
      load: null,
    });
    // A PDU is both fed and a source, but only a UPS gets the failure list.
    expect(powerFacts(index, FEEDS, IDS.pdu)?.dependents).toEqual([]);
    expect(powerFacts(index, FEEDS, IDS.pdu)?.fedBy).toBe('UPS 1, outlet 2');
  });

  it('says nothing about a device with no part in any feed', () => {
    expect(powerFacts(index, FEEDS, IDS.far)).toBeNull();
    expect(powerFacts(index, FEEDS, 'i-missing')).toBeNull();
    // A strip with no outlet count and nothing plugged in has no story either.
    expect(powerFacts(index, FEEDS, IDS.strip)).toBeNull();
  });
});

describe('how a feed reads', () => {
  it('names the outlet and the whole feed', () => {
    expect(describeOutlet('UPS 1', 3)).toBe('UPS 1 outlet 3');
    expect(describeFeed('Core switch', 'UPS 1', 3)).toBe('Core switch ← UPS 1 outlet 3');
    expect(describeFeed('Core switch', 'UPS 1', 3)).not.toBe('Core switch ← UPS 1 outlet 4');
  });
});

describe('load against capacity', () => {
  // The same clinic, with watts: a UPS rated 1500 VA (no watts of its own),
  // a PDU rated 600 W, a switch drawing 120 W on the UPS, an access point
  // drawing 15 W on the PDU, a camera on the PDU recording no draw, and a
  // 650 W NAS nothing feeds yet.
  const CAMERA = 'i-cam';
  const NAS = 'i-nas';
  const powered: ClientTree = {
    ...TREE,
    properties: [
      clinic(
        [
          itemFixture(IDS.ups, 'ups', {
            name: 'UPS 1',
            rackId: IDS.rack,
            details: { outlets: UPS_OUTLETS, va: 1500 },
          }),
          itemFixture(IDS.pdu, 'pdu', {
            name: 'PDU 1',
            rackId: IDS.rack,
            details: { outlets: PDU_OUTLETS, capacityWatts: 600 },
          }),
          itemFixture(IDS.core, 'switch', {
            name: 'Core switch',
            rackId: IDS.rack,
            details: { drawWatts: 120 },
          }),
        ],
        [
          itemFixture(IDS.ap, 'access_point', {
            name: 'AP 1',
            roomId: IDS.closet,
            details: { drawWatts: 15 },
          }),
          itemFixture(CAMERA, 'camera', { name: 'Cam 1', roomId: IDS.closet }),
          itemFixture(NAS, 'server_nas', {
            name: 'NAS',
            roomId: IDS.closet,
            details: { drawWatts: 650 },
          }),
        ],
      ),
    ],
  };
  const watts = indexClient(powered);
  const feeds = [...FEEDS, feed('f-cam', IDS.pdu, 2, CAMERA)];

  it('reads a draw and a capacity, a UPS rated only in VA at the stated power factor', () => {
    expect(drawWatts({ drawWatts: 45 })).toBe(45);
    expect(drawWatts({})).toBeNull();
    expect(powerCapacity({ type: 'pdu', details: { capacityWatts: 600 } })).toEqual({
      watts: 600,
      from: 'watts',
    });
    // 1500 VA at 0.6 is 900 W; a recorded watt rating wins over the VA.
    expect(powerCapacity({ type: 'ups', details: { va: 1500 } })).toEqual({
      watts: 900,
      from: 'va',
    });
    expect(powerCapacity({ type: 'ups', details: { va: 1500, capacityWatts: 1350 } })).toEqual({
      watts: 1350,
      from: 'watts',
    });
    // A PDU's VA is not a thing; a strip with nothing recorded has no capacity; a switch is no source.
    expect(powerCapacity({ type: 'pdu', details: { va: 1500 } })).toBeNull();
    expect(powerCapacity({ type: 'power_strip', details: {} })).toBeNull();
    expect(powerCapacity({ type: 'switch', details: { capacityWatts: 600 } })).toBeNull();
  });

  it('adds up what a source powers, through the PDU it feeds, and counts what records no draw', () => {
    expect(sourceLoad(watts, feeds, IDS.ups)).toEqual({
      drawn: 135,
      capacity: { watts: 900, from: 'va' },
      devices: 3,
      unrecorded: 1,
    });
    expect(sourceLoad(watts, feeds, IDS.pdu)).toEqual({
      drawn: 15,
      capacity: { watts: 600, from: 'watts' },
      devices: 2,
      unrecorded: 1,
    });
    // A device that is no source has no load.
    expect(sourceLoad(watts, feeds, IDS.core)).toBeNull();
    // A PDU in the chain adds nothing of its own: it is not a device that draws.
    expect(powerLoadOf({ type: 'ups', details: {} }, [{ type: 'pdu', details: {} }])).toEqual({
      drawn: 0,
      capacity: null,
      devices: 0,
      unrecorded: 0,
    });
  });

  it('is over capacity only past a known capacity, and says the figure the way PoE does', () => {
    const under = powerLoadOf({ type: 'pdu', details: { capacityWatts: 600 } }, [
      { type: 'switch', details: { drawWatts: 450 } },
    ]);
    const over = powerLoadOf({ type: 'pdu', details: { capacityWatts: 600 } }, [
      { type: 'switch', details: { drawWatts: 450 } },
      { type: 'server_nas', details: { drawWatts: 300 } },
    ]);
    const unknown = powerLoadOf({ type: 'power_strip', details: {} }, [
      { type: 'switch', details: { drawWatts: 9000 } },
    ]);
    expect(isOverCapacity(under)).toBe(false);
    expect(isOverCapacity(over)).toBe(true);
    expect(isOverCapacity(unknown)).toBe(false);
    expect(powerLoadFigure(under)).toBe('450 of 600 W');
    expect(powerLoadFigure(over)).toBe('750 of 600 W · over capacity');
    expect(powerLoadFigure(unknown)).toBe('9000 W drawn');
    const ups = sourceLoad(watts, feeds, IDS.ups);
    expect(ups === null ? null : powerLoadFigure(ups)).toBe(
      '135 of 900 W · from the VA rating at 0.6 · 1 device records no draw',
    );
    // Nothing fed and no capacity: no line at all.
    expect(powerLoadFigure(powerLoadOf({ type: 'power_strip', details: {} }, []))).toBeNull();
    // Tenths of a watt add up to the tenths they are, not 0.30000000000000004.
    const tenths = powerLoadOf({ type: 'pdu', details: { capacityWatts: 600 } }, [
      { type: 'switch', details: { drawWatts: 0.1 } },
      { type: 'switch', details: { drawWatts: 0.2 } },
    ]);
    expect(powerLoadFigure(tenths)).toBe('0.3 of 600 W');
  });

  it('tells the feed form what the source would carry with one more device', () => {
    // Plugging the 650 W NAS into the PDU would take it past its 600 W: said, not refused.
    expect(loadWithFeed(watts, feeds, { sourceItemId: IDS.pdu, fedItemId: NAS })).toBe(
      'With it, PDU 1 carries 665 of 600 W · 1 device records no draw · over capacity',
    );
    expect(powerFeedRefusal(watts, feeds, input(IDS.pdu, 3, NAS))).toBeNull();
    expect(powerFacts(watts, feeds, IDS.ups)?.load?.drawn).toBe(135);
  });
});
