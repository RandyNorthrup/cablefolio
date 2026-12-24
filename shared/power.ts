// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ClientIndex, placeLabel } from './connections.ts';
import { OUTLET_MAX, UPS_DEFAULT_POWER_FACTOR } from './constants.ts';
import { CAPACITY_WATTS_FIELD, DRAW_WATTS_FIELD, drawsPower, type ItemType } from './item-types.ts';
import { roundWatts } from './poe.ts';
import type { Item } from './schemas/item.ts';
import type { OutletRow, PowerFeed, PowerFeedInput } from './schemas/power.ts';

// The rules of a power feed, shared by the form (which offers only valid
// choices) and the Worker (which refuses everything else):
//   - the source is a UPS, PDU, or power strip;
//   - the outlet is within the count the source declares, or any outlet up
//     to OUTLET_MAX when the count is blank;
//   - the fed device is another item of the same property; it may itself be
//     a source, so a UPS feeding a PDU is a feed like any other;
//   - an outlet carries one feed and a device draws from one outlet.
// Nothing here forbids a chain that leads back to its own source: the walk
// below carries a visited set instead, so a miswired record still answers.

/** Devices that hand out numbered outlets. */
export const POWER_SOURCE_TYPES: ReadonlySet<ItemType> = new Set<ItemType>([
  'ups',
  'pdu',
  'power_strip',
]);

export function isPowerSource(type: ItemType): boolean {
  return POWER_SOURCE_TYPES.has(type);
}

/** Outlets the source declares, or null when the field is blank (or not a source). */
export function outletCapacity(item: Pick<Item, 'type' | 'details'>): number | null {
  if (!isPowerSource(item.type)) {
    return null;
  }
  const declared = item.details['outlets'];
  return typeof declared === 'number' && Number.isInteger(declared) && declared > 0
    ? Math.min(declared, OUTLET_MAX)
    : null;
}

/** The feed powering `itemId`, or undefined when nothing does. */
export function feedOf(feeds: readonly PowerFeed[], itemId: string): PowerFeed | undefined {
  return feeds.find((feed) => feed.fedItemId === itemId);
}

/** The feeds coming out of `sourceId`, by outlet number. */
export function outletsInUse(
  feeds: readonly PowerFeed[],
  sourceId: string,
): Map<number, PowerFeed> {
  const used = new Map<number, PowerFeed>();
  for (const feed of feeds) {
    if (feed.sourceItemId === sourceId) {
      used.set(feed.outlet, feed);
    }
  }
  return used;
}

function nameOf(index: ClientIndex, itemId: string): string {
  return index.items.get(itemId)?.name ?? 'Removed device';
}

/**
 * Every outlet of a source in order with what it feeds: one row per
 * declared outlet, or, when the count is blank, only the outlets in use.
 * Empty for anything that is not a power source.
 */
export function outletRows(
  index: ClientIndex,
  feeds: readonly PowerFeed[],
  sourceId: string,
): OutletRow[] {
  const source = index.items.get(sourceId);
  if (source === undefined || !isPowerSource(source.type)) {
    return [];
  }
  const used = outletsInUse(feeds, sourceId);
  const capacity = outletCapacity(source);
  const numbers =
    capacity === null
      ? [...used.keys()].toSorted((left, right) => left - right)
      : Array.from({ length: capacity }, (_unused, offset) => offset + 1);
  return numbers.map((outlet) => {
    const feed = used.get(outlet);
    return {
      outlet,
      feedId: feed?.id ?? null,
      fedItemId: feed?.fedItemId ?? null,
      fedName: feed === undefined ? '' : nameOf(index, feed.fedItemId),
    };
  });
}

/** The outlets of a source nothing is plugged into yet. */
export function freeOutlets(
  index: ClientIndex,
  feeds: readonly PowerFeed[],
  sourceId: string,
): number[] {
  const source = index.items.get(sourceId);
  if (source === undefined || !isPowerSource(source.type)) {
    return [];
  }
  const used = outletsInUse(feeds, sourceId);
  const capacity = outletCapacity(source);
  if (capacity === null) {
    // No declared count: the next unused outlet is the only one to offer.
    let next = 1;
    while (used.has(next)) {
      next += 1;
    }
    return next > OUTLET_MAX ? [] : [next];
  }
  return Array.from({ length: capacity }, (_unused, offset) => offset + 1).filter(
    (outlet) => !used.has(outlet),
  );
}

/** Why a feed cannot be made: a rule refused it, or something already holds the place. */
export interface PowerRefusal {
  readonly reason: string;
  /** `clash` is an outlet or a device that is already taken (409); `rule` is a 400. */
  readonly kind: 'rule' | 'clash';
}

function rule(reason: string): PowerRefusal {
  return { reason, kind: 'rule' };
}

/** The reason a feed cannot be made, or null when it can. */
export function powerFeedRefusal(
  index: ClientIndex,
  feeds: readonly PowerFeed[],
  input: PowerFeedInput,
): PowerRefusal | null {
  const source = index.items.get(input.sourceItemId);
  const fed = index.items.get(input.fedItemId);
  if (source === undefined || fed === undefined) {
    return rule('One of the devices does not exist at this client');
  }
  if (!isPowerSource(source.type)) {
    return rule(`${source.name} is not a UPS, PDU, or power strip`);
  }
  if (source.id === fed.id) {
    return rule('A power source cannot feed itself');
  }
  const sourceProperty = index.placements.get(source.id)?.propertyId;
  const fedProperty = index.placements.get(fed.id)?.propertyId;
  if (sourceProperty === undefined || sourceProperty !== fedProperty) {
    return rule(`${fed.name} is not at the same property as ${source.name}`);
  }
  const capacity = outletCapacity(source);
  if (input.outlet < 1 || input.outlet > (capacity ?? OUTLET_MAX)) {
    return rule(
      capacity === null
        ? `An outlet is numbered 1 to ${String(OUTLET_MAX)}`
        : `${source.name} has only ${String(capacity)} outlets`,
    );
  }
  const taken = outletsInUse(feeds, source.id).get(input.outlet);
  if (taken !== undefined) {
    return {
      reason: `Outlet ${String(input.outlet)} on ${source.name} already feeds ${nameOf(index, taken.fedItemId)}`,
      kind: 'clash',
    };
  }
  const already = feedOf(feeds, fed.id);
  if (already !== undefined) {
    return {
      reason: `${fed.name} is already fed by ${describeOutlet(nameOf(index, already.sourceItemId), already.outlet)}`,
      kind: 'clash',
    };
  }
  return null;
}

/** The feeds touching `itemId` that this index no longer allows (a changed device). */
export function brokenFeeds(
  index: ClientIndex,
  feeds: readonly PowerFeed[],
  itemId: string,
): PowerFeed[] {
  return feeds.filter((feed) => {
    if (feed.sourceItemId !== itemId && feed.fedItemId !== itemId) {
      return false;
    }
    const others = feeds.filter((entry) => entry.id !== feed.id);
    const { sourceItemId, outlet, fedItemId } = feed;
    return powerFeedRefusal(index, others, { sourceItemId, outlet, fedItemId }) !== null;
  });
}

/** A device a picker offers, with where it sits ("Rack 1", "Reception"). */
export interface PowerCandidate {
  readonly item: Item;
  readonly place: string;
  /** For a source: the outlets it still has free. Empty for a device to feed. */
  readonly freeOutlets: readonly number[];
}

function byName(left: PowerCandidate, right: PowerCandidate): number {
  return left.item.name.localeCompare(right.item.name);
}

/** The devices this source could still power: same property, not yet fed. */
export function feedableCandidates(
  index: ClientIndex,
  feeds: readonly PowerFeed[],
  sourceId: string,
): PowerCandidate[] {
  const source = index.placements.get(sourceId);
  const out: PowerCandidate[] = [];
  for (const item of index.items.values()) {
    const place = index.placements.get(item.id);
    if (
      item.id !== sourceId &&
      place?.propertyId === source?.propertyId &&
      feedOf(feeds, item.id) === undefined
    ) {
      out.push({ item, place: placeLabel(index, item.id, sourceId), freeOutlets: [] });
    }
  }
  return out.toSorted(byName);
}

/** The sources that could power this device: same property, an outlet free. */
export function sourceCandidates(
  index: ClientIndex,
  feeds: readonly PowerFeed[],
  fedId: string,
): PowerCandidate[] {
  const fed = index.placements.get(fedId);
  const out: PowerCandidate[] = [];
  for (const item of index.items.values()) {
    const place = index.placements.get(item.id);
    const free = item.id === fedId ? [] : freeOutlets(index, feeds, item.id);
    if (free.length > 0 && place?.propertyId === fed?.propertyId) {
      out.push({ item, place: placeLabel(index, item.id, fedId), freeOutlets: free });
    }
  }
  return out.toSorted(byName);
}

/** "UPS 1 outlet 3": where a device draws its power. */
export function describeOutlet(sourceName: string, outlet: number): string {
  return `${sourceName} outlet ${String(outlet)}`;
}

/** "Core switch ← UPS 1 outlet 3": the whole feed, as the history writes it. */
export function describeFeed(fedName: string, sourceName: string, outlet: number): string {
  return `${fedName} ← ${describeOutlet(sourceName, outlet)}`;
}

/**
 * Every device this source powers, directly or through a PDU or strip it
 * feeds, in the order the walk reaches them. A record that loops back on
 * itself is walked once, not forever.
 */
export function powerDependents(
  feeds: readonly Pick<PowerFeed, 'sourceItemId' | 'fedItemId'>[],
  sourceId: string,
): string[] {
  const reached: string[] = [];
  const visited = new Set<string>([sourceId]);
  let frontier = [sourceId];
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const feed of feeds) {
      if (!frontier.includes(feed.sourceItemId) || visited.has(feed.fedItemId)) {
        continue;
      }
      visited.add(feed.fedItemId);
      reached.push(feed.fedItemId);
      next.push(feed.fedItemId);
    }
    frontier = next;
  }
  return reached;
}

// --- Load ---------------------------------------------------
//
// What a UPS, PDU, or strip is asked to carry, the way shared/poe.ts adds up
// a switch's PoE: every device it powers, directly or through a PDU or strip
// it feeds, at the watts each records drawing, against what the source can
// supply. A device that records no draw adds nothing and is counted, so the
// figure never claims more certainty than the record has.

/** What a device records drawing, in watts; null when it records none. */
export function drawWatts(details: Readonly<Record<string, unknown>>): number | null {
  const draw = details[DRAW_WATTS_FIELD];
  return typeof draw === 'number' ? draw : null;
}

/** What a source can supply and where the figure came from. */
export interface PowerCapacity {
  readonly watts: number;
  /** 'watts' when the source records its watts; 'va' when they are its VA at the stated power factor. */
  readonly from: 'watts' | 'va';
}

/**
 * A source's capacity: the watts it records, or for a UPS that records only
 * its VA rating, that at UPS_DEFAULT_POWER_FACTOR; null when it records
 * neither, or is not a source.
 */
export function powerCapacity(item: Pick<Item, 'type' | 'details'>): PowerCapacity | null {
  if (!isPowerSource(item.type)) {
    return null;
  }
  const watts = item.details[CAPACITY_WATTS_FIELD];
  if (typeof watts === 'number' && watts > 0) {
    return { watts, from: 'watts' };
  }
  const va = item.details['va'];
  return item.type === 'ups' && typeof va === 'number' && va > 0
    ? { watts: Math.round(va * UPS_DEFAULT_POWER_FACTOR), from: 'va' }
    : null;
}

/** A source's load against its capacity. */
export interface PowerLoad {
  /** The watts its devices record drawing, added up. */
  readonly drawn: number;
  readonly capacity: PowerCapacity | null;
  /** Devices it powers that draw power, directly or downstream. */
  readonly devices: number;
  /** Of those, the ones that record no draw, so the sum leaves them out. */
  readonly unrecorded: number;
}

/**
 * The load on a source from the devices it powers: their recorded draw
 * added up against its capacity. Pure, given the source and what it powers,
 * so the device page, the report, and the attention list share one sum.
 */
export function powerLoadOf(
  source: Pick<Item, 'type' | 'details'>,
  powered: readonly Pick<Item, 'type' | 'details'>[],
): PowerLoad {
  let drawn = 0;
  let devices = 0;
  let unrecorded = 0;
  for (const item of powered) {
    if (!drawsPower(item.type)) {
      continue;
    }
    devices += 1;
    const draw = drawWatts(item.details);
    if (draw === null) {
      unrecorded += 1;
    } else {
      drawn += draw;
    }
  }
  return { drawn: roundWatts(drawn), capacity: powerCapacity(source), devices, unrecorded };
}

/** The load on `sourceId` from what it powers at this client; null for anything not a source. */
export function sourceLoad(
  index: ClientIndex,
  feeds: readonly Pick<PowerFeed, 'sourceItemId' | 'fedItemId'>[],
  sourceId: string,
): PowerLoad | null {
  const source = index.items.get(sourceId);
  if (source === undefined || !isPowerSource(source.type)) {
    return null;
  }
  const powered = powerDependents(feeds, sourceId).flatMap((id) => {
    const item = index.items.get(id);
    return item === undefined ? [] : [item];
  });
  return powerLoadOf(source, powered);
}

/**
 * "With it, UPS 1 carries 495 of 900 W": a source's load once a new feed is
 * made, for the form that makes it. It warns, never refuses: a load over
 * capacity is a fact to fix on site, not a record to keep out. '' when the
 * source would still carry nothing the record can count.
 */
export function loadWithFeed(
  index: ClientIndex,
  feeds: readonly PowerFeed[],
  input: Pick<PowerFeedInput, 'sourceItemId' | 'fedItemId'>,
): string {
  const load = sourceLoad(index, [...feeds, input], input.sourceItemId);
  const figure = load === null ? null : powerLoadFigure(load);
  return figure === null ? '' : `With it, ${nameOf(index, input.sourceItemId)} carries ${figure}`;
}

/** Whether a source is asked for more than it can supply; never when its capacity is unknown. */
export function isOverCapacity(load: PowerLoad): boolean {
  return load.capacity !== null && load.drawn > load.capacity.watts;
}

/**
 * "450 of 900 W" (or "450 W drawn" with no capacity recorded), with what the
 * capacity rests on and the devices that record no draw; null when nothing
 * is fed and no capacity is recorded, so the line stays away — the shape of
 * shared/poe.ts poeFigure.
 */
export function powerLoadFigure(load: PowerLoad): string | null {
  if (load.devices === 0 && load.capacity === null) {
    return null;
  }
  const figure =
    load.capacity === null
      ? `${String(load.drawn)} W drawn`
      : `${String(load.drawn)} of ${String(load.capacity.watts)} W`;
  const parts = [
    figure,
    load.capacity?.from === 'va' ? `from the VA rating at ${String(UPS_DEFAULT_POWER_FACTOR)}` : '',
    load.unrecorded === 0
      ? ''
      : `${String(load.unrecorded)} ${load.unrecorded === 1 ? 'device records' : 'devices record'} no draw`,
    isOverCapacity(load) ? 'over capacity' : '',
  ];
  return parts.filter((part) => part !== '').join(' · ');
}

/** What a report says about one device's power; null when it has no part in any feed. */
export interface PowerFacts {
  /** For a source: every outlet with the device it feeds. */
  readonly outlets: readonly OutletRow[];
  /** "UPS 1, outlet 3" when this device draws from an outlet; '' otherwise. */
  readonly fedBy: string;
  /** For a UPS: every device that loses power with it, directly or downstream. */
  readonly dependents: readonly string[];
  /** For a source: its load against its capacity; null for anything else. */
  readonly load: PowerLoad | null;
}

export function powerFacts(
  index: ClientIndex,
  feeds: readonly PowerFeed[],
  itemId: string,
): PowerFacts | null {
  const item = index.items.get(itemId);
  if (item === undefined) {
    return null;
  }
  const feed = feedOf(feeds, itemId);
  const outlets = outletRows(index, feeds, itemId);
  const dependents =
    item.type === 'ups' ? powerDependents(feeds, itemId).map((id) => nameOf(index, id)) : [];
  if (feed === undefined && outlets.length === 0) {
    return null;
  }
  return {
    outlets,
    fedBy:
      feed === undefined
        ? ''
        : `${nameOf(index, feed.sourceItemId)}, outlet ${String(feed.outlet)}`,
    dependents,
    load: sourceLoad(index, feeds, itemId),
  };
}
