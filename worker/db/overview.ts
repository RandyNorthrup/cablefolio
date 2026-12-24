// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  CABLE_TYPE_LABELS,
  type CableType,
  isOverLength,
  maxLengthText,
} from '../../shared/cable.ts';
import { PORTED_TYPES, portCapacity } from '../../shared/connections.ts';
import { ATTENTION_ROW_LIMIT } from '../../shared/constants.ts';
import { addressText } from '../../shared/directions.ts';
import { ADDRESSED_TYPES, ITEM_TYPE_DEFINITIONS, type ItemType } from '../../shared/item-types.ts';
import { checklistHref, pathwaysHref, sectionHref } from '../../shared/navigation.ts';
import { isInSubnet, parseSubnet } from '../../shared/network.ts';
import { poeBudgetWatts, poeWattsUsed, roundWatts } from '../../shared/poe.ts';
import {
  isOverCapacity,
  POWER_SOURCE_TYPES,
  type PowerLoad,
  powerLoadFigure,
  powerLoadOf,
  powerDependents,
} from '../../shared/power.ts';
import { articleHref } from '../../shared/schemas/article.ts';
import { BACKUPS_HREF, type Attention, type AttentionRow } from '../../shared/schemas/attention.ts';
import { modelKey } from '../../shared/schemas/item-preset.ts';
import { NOTE_LEVEL_LABELS, noteHeadline } from '../../shared/schemas/note.ts';
import { RECORD_KIND_LABELS, type RecordKind } from '../../shared/schemas/record.ts';
import {
  type PortUsage,
  portUsage,
  type UnusedPortKey,
  usageMetric,
} from '../../shared/unused-ports.ts';
import { unknownVlanUse } from '../../shared/vlan.ts';
import { listModelLifecycles } from './item-presets.ts';
import { parseDetails } from './items.ts';
import { type EstateScope, type Prepare, scopedPrepare } from './scope.ts';
import { selectVlanSubnets, selectVlanTags, subnetsByProperty, tagsByProperty } from './vlans.ts';
import type { NodeType, PathEntry } from '../../shared/schemas/common.ts';
import type { Overview } from '../../shared/schemas/overview.ts';

// The dashboard's figures across every client, in one batch: the counts and
// sums as one row, the per-type and per-half-hour breakdowns as small
// group-bys, and the switches' declared ports and PoE, which the shared
// rules read from their details the way the ports page does. The "Needs
// attention" lists come from the same predicates as their counts, so the
// page behind a count always holds what the count said.

/** The days the figures are judged against, worked out once per request by the route. */
export interface OverviewDates {
  /** The first UTC day the activity chart covers, 'YYYY-MM-DD'. */
  readonly activitySince: string;
  /** Today, 'YYYY-MM-DD': a support end before it has passed. */
  readonly today: string;
  /** ATTENTION_WARRANTY_DAYS from today: a warranty ending by then is ending soon. */
  readonly warrantyHorizon: string;
  /** ATTENTION_RECORD_DAYS from today: a record expiring by then is expiring soon. */
  readonly recordsHorizon: string;
  /**
   * VERIFY_STALE_MONTHS ago, as an ISO timestamp: a device last verified before
   * then has not been seen on site in that long.
   */
  readonly verifiedSince: string;
}

interface TotalsRow {
  clients: number;
  business: number;
  residential: number;
  rooms: number;
  racks: number;
  items: number;
  drops: number;
  spare_drops: number;
  links: number;
  photos: number;
  cable_feet: number;
  cable_meters: number;
  drops_without_length: number;
  drops_without_far_end: number;
  devices_without_ip: number;
  warranty_ending_soon: number;
  past_support_end: number;
  properties_without_address: number;
  properties_unplaced: number;
  drops_never_tested: number;
  drops_failed_test: number;
  drops_marginal_test: number;
  pathways_over_capacity: number;
  open_deficiencies: number;
  danger_flags: number;
  devices_not_verified: number;
  articles_review_overdue: number;
  checklists_overdue: number;
  duplicate_ips: number;
  records_expiring_soon: number;
  records_expired: number;
  rack_units: number;
  rack_units_used: number;
  switch_ports_used: number;
}

interface TypeRow {
  type: ItemType;
  count: number;
}

interface CableRow {
  cable_type: CableType;
  count: number;
}

interface SlotRow {
  slot: string;
  changes: number;
}

interface SwitchRow {
  type: ItemType;
  details: string;
}

const NO_ADDRESS =
  "address_line1 = '' AND address_line2 = '' AND city = '' AND region = '' AND postal_code = ''";

/** `?1, ?2, …`: the addressed types are the only parameters of the queries that name them. */
const ADDRESSED = [...ADDRESSED_TYPES];
const ADDRESSED_PARAMS = ADDRESSED.map((_, index) => `?${String(index + 1)}`).join(', ');
// The totals query binds four dates after the addressed types, in this order:
// the warranty horizon, today, the records horizon, and the verified cut-off;
// then the models' support ends, as the JSON `modelSupportJson` makes.
const DATE_PARAM_START = ADDRESSED.length + 1;
const DATE_PARAM_ORDER = { horizon: 0, today: 1, records: 2, verified: 3, models: 4 } as const;
function dateParam(which: keyof typeof DATE_PARAM_ORDER): string {
  return `?${String(DATE_PARAM_START + DATE_PARAM_ORDER[which])}`;
}
const HORIZON_PARAM = dateParam('horizon');
const TODAY_PARAM = dateParam('today');
const RECORDS_HORIZON_PARAM = dateParam('records');
const VERIFIED_SINCE_PARAM = dateParam('verified');
const MODEL_SUPPORT_PARAM = dateParam('models');

/**
 * Another device of the same property recorded with this device's address.
 * Blank addresses are not a clash: most devices have none.
 */
const SHARES_IP = `SELECT other.name FROM items other
  WHERE other.property_id = items.property_id AND other.ip_address = items.ip_address
    AND other.id <> items.id
  ORDER BY lower(other.name), other.id`;

/** What makes a node a gap, once each, for the counts and the lists alike. */
const GAP = {
  devicesWithoutIp: `ip_address = '' AND type IN (${ADDRESSED_PARAMS})`,
  duplicateIps: `ip_address <> '' AND EXISTS (${SHARES_IP})`,
  dropsWithoutFarEnd: "status = 'active' AND to_node_id IS NULL",
  dropsWithoutLength: 'length_value IS NULL',
  propertiesWithoutAddress: NO_ADDRESS,
  propertiesUnplaced: `latitude IS NULL AND NOT (${NO_ADDRESS})`,
  dropsNeverTested: "status = 'active' AND tested_on IS NULL",
  dropsFailedTest: "test_result = 'fail'",
  dropsMarginalTest: "test_result = 'marginal'",
} as const;

/**
 * The pathways holding more runs than their capacity allows. A pathway with no
 * capacity (0) has no ceiling, so it is never over. The fill is a correlated
 * count of its members, read the same way for the count and the list so the
 * page behind the figure always matches it.
 */
const PATHWAY_OVER_CAPACITY = `SELECT p.id, p.name, p.property_id, p.capacity,
    (SELECT count(*) FROM pathway_runs pr WHERE pr.pathway_id = p.id) AS fill
  FROM pathways p
  WHERE p.capacity > 0
    AND (SELECT count(*) FROM pathway_runs pr WHERE pr.pathway_id = p.id) > p.capacity`;

/**
 * Deficiencies nobody has closed: the one service entry kind that means
 * something is wrong. The count and the list read the same predicate, so the
 * page behind the figure always matches it.
 */
const OPEN_DEFICIENCIES = `SELECT s.id FROM item_service_entries s
  WHERE s.kind = 'deficiency' AND s.status = 'open'`;

/** The same rows with the device they are about, for the list. */
const OPEN_DEFICIENCY_ROWS = `SELECT s.summary, s.occurred_on, s.technician,
    i.id AS id, i.name, i.type, i.room_id, i.rack_id, i.property_id,
    i.warranty_ends, i.support_ends
  FROM item_service_entries s JOIN items i ON i.id = s.item_id
  WHERE s.kind = 'deficiency' AND s.status = 'open'
  ORDER BY (s.occurred_on IS NULL), s.occurred_on, lower(i.name), s.id`;

/**
 * A flag somebody raised and nobody has cleared: a pinned danger note.
 * Unpinning it, or lowering its level, is how it is closed.
 */
const DANGER_FLAG = "pinned = 1 AND level = 'danger'";

/**
 * The flags with the node each is on, newest first. A device or a run is
 * read here for its name and container; the spine names the rest.
 */
const DANGER_FLAG_ROWS = `SELECT n.node_type, n.node_id, n.body,
    i.name AS item_name, i.type AS item_type, i.room_id AS item_room_id,
    i.rack_id AS item_rack_id, i.property_id AS item_property_id,
    d.label AS drop_label, d.room_id AS drop_room_id
  FROM notes n
  LEFT JOIN items i ON n.node_type = 'item' AND i.id = n.node_id
  LEFT JOIN cable_drops d ON n.node_type = 'drop' AND d.id = n.node_id
  WHERE n.pinned = 1 AND n.level = 'danger'
  ORDER BY n.created_at DESC, n.id DESC`;

/**
 * A published article past the day it should have been read through again,
 * against the day the caller binds. A draft is not judged: it is read by its
 * author and the managers alone, and is not yet anyone's reference.
 * 'YYYY-MM-DD' text compares as dates.
 */
function articleReviewOverdue(today: string): string {
  return `draft = 0 AND review_by IS NOT NULL AND review_by < ${today}`;
}

/**
 * A checklist past the day it was due and still not complete: a list with no
 * due date is never late, and finishing it clears the row.
 */
function checklistOverdue(today: string): string {
  return `due_on IS NOT NULL AND due_on < ${today} AND completed_at IS NULL`;
}

/**
 * A device not seen on site for a while: at a property that has been audited at
 * least once, on site (in a room or a rack, not waiting in stock) and in
 * service, and last verified before the bound cut-off — or never. A property
 * nobody has audited yet is not judged: every device there would count, and the
 * list would say nothing.
 */
function notVerified(since: string): string {
  return `(verified_at IS NULL OR verified_at < ${since})
    AND status <> 'retired' AND (room_id IS NOT NULL OR rack_id IS NOT NULL)
    AND property_id IN (SELECT id FROM properties WHERE audited_at IS NOT NULL)`;
}

/**
 * The support end a device goes by: its own, or else its model's. `models` is
 * the placeholder of the JSON `modelSupportJson` binds — `[[make, model,
 * 'YYYY-MM-DD'], …]` for each make and model as devices record them, already
 * matched to their model in TypeScript by the shared `modelKey` — so the SQL
 * only compares the stored text exactly, and a device is dated by the same rule
 * here as on its own page and in the report. `coalesce` reads the model only
 * when the device has no date of its own.
 */
function effectiveSupportEnds(models: string): string {
  return `coalesce(support_ends, (SELECT json_extract(m.value, '$[2]') FROM json_each(${models}) m
    WHERE json_extract(m.value, '$[0]') = items.make AND json_extract(m.value, '$[1]') = items.model))`;
}

/**
 * The lifecycle gaps compare a date column against a day the caller binds
 * (the placeholder is given, since the totals query numbers its own). A
 * retired device is past caring about; 'YYYY-MM-DD' text compares as dates,
 * and a device with no support end at all (NULL) is never past one.
 */
const LIFECYCLE_GAP = {
  warrantyEndingSoon: (horizon: string) =>
    `warranty_ends IS NOT NULL AND warranty_ends <= ${horizon} AND status <> 'retired'`,
  pastSupportEnd: (today: string, models: string) =>
    `${effectiveSupportEnds(models)} < ${today} AND status <> 'retired'`,
} as const;

interface MakeModelRow {
  make: string;
  model: string;
}

/**
 * The models' support ends as the past-support gap reads them: each make and
 * model a device without a date of its own is recorded with, paired with its
 * model's support end where a preset records one. The pairing is the shared
 * `modelKey` — trimmed, case and inner spacing ignored — which SQLite cannot
 * reproduce exactly (its `lower` knows ASCII only), so it is done here and
 * handed to the query as JSON. '[]' when no model is dated.
 */
async function modelSupportJson(db: D1Database, organizationId: string): Promise<string> {
  const models = await listModelLifecycles(db, organizationId);
  if (![...models.values()].some((model) => model.supportEnds !== null)) {
    return '[]';
  }
  const pairs = await db
    .prepare(
      `SELECT DISTINCT make, model FROM items
       WHERE support_ends IS NULL AND make <> '' AND model <> ''`,
    )
    .all<MakeModelRow>();
  return JSON.stringify(
    pairs.results.flatMap((pair) => {
      const date = models.get(modelKey(pair))?.supportEnds ?? null;
      return date === null ? [] : [[pair.make, pair.model, date]];
    }),
  );
}

/**
 * Expiring records compare their `expires_on` against a day the caller binds,
 * the same way the lifecycle gaps do: one already past today, one still ahead
 * but within the horizon. 'YYYY-MM-DD' text compares as dates.
 */
/**
 * Everything with a renewal date, as one list: the records themselves and the
 * ISP circuits, whose contract end is the same kind of fact. A circuit with no
 * contract end is not expiring; it simply has no end.
 */
const EXPIRING = `SELECT id, client_id, kind, name, expires_on FROM records
  UNION ALL
  SELECT id, client_id, 'circuit' AS kind,
    CASE WHEN reference = '' THEN provider ELSE provider || ' · ' || reference END AS name,
    contract_end AS expires_on
  FROM circuits WHERE contract_end <> ''`;

const RECORD_GAP = {
  recordsExpiringSoon: (today: string, horizon: string) =>
    `expires_on >= ${today} AND expires_on <= ${horizon}`,
  recordsExpired: (today: string) => `expires_on <> '' AND expires_on < ${today}`,
} as const;

/**
 * Devices worth reading for the "not in the table" gap: a device of a
 * property that has a VLAN table, whose details hold at least one tag cell
 * (a port row and a WAN link both write `"vlan":`; a router's free-text
 * `"vlans"` field does not). The tags themselves are compared in
 * TypeScript, where the shared rules already know which fields hold them.
 */
const VLAN_SCAN = `property_id IN (
    SELECT p.id FROM properties p
    WHERE EXISTS (
      SELECT 1 FROM vlans v
      WHERE v.property_id = p.id OR (v.property_id IS NULL AND v.client_id = p.client_id)
    )
  ) AND details LIKE '%"vlan":%'`;

interface VlanTagRow {
  property_id: string;
  tag: number;
}

interface VlanSubnetRow {
  property_id: string;
  subnet: string;
  subnet6: string;
}

interface AddressedItemRow extends GapItemRow {
  ip_address: string;
}

/**
 * A device whose address is worth judging against the subnets: one with an
 * address, on a property whose VLAN table records at least one subnet. With no
 * subnet written down there is nothing to be outside of.
 */
const SUBNET_SCAN = `ip_address <> '' AND property_id IN (
    SELECT p.id FROM properties p
    WHERE EXISTS (
      SELECT 1 FROM vlans v
      WHERE (v.property_id = p.id OR (v.property_id IS NULL AND v.client_id = p.client_id))
        AND (v.subnet <> '' OR v.subnet6 <> '')
    )
  )`;

/** The scan's two statements, in the order the callers destructure them. */
function subnetScanStatements(prepare: Prepare): D1PreparedStatement[] {
  return [
    selectVlanSubnets(prepare),
    prepare(
      `SELECT ${ITEM_COLUMNS}, ip_address FROM items WHERE ${SUBNET_SCAN} ORDER BY lower(name), id`,
    ),
  ];
}

/**
 * The devices the scan found whose address is in none of the subnets their
 * property's VLAN table records — a typo, or a device left on a plan nobody
 * wrote down. The comparison is the shared one, so the page and the subnet's
 * own address list agree about what is inside a block.
 */
function outOfSubnetDevices(
  subnetResult: D1Result | undefined,
  itemResult: D1Result | undefined,
): AddressedItemRow[] {
  const byProperty = subnetsByProperty(rows<VlanSubnetRow>(subnetResult));
  return rows<AddressedItemRow>(itemResult).filter((row) => {
    const subnets = byProperty.get(row.property_id) ?? [];
    return (
      subnets.length > 0 &&
      !subnets.some((text) => {
        const subnet = parseSubnet(text);
        return subnet !== null && isInSubnet(row.ip_address, subnet);
      })
    );
  });
}

interface VlanScanRow extends GapItemRow {
  details: string;
}

/** A device that carries an unknown tag, and the sentence its row shows. */
interface UnknownVlan {
  readonly row: VlanScanRow;
  readonly detail: string;
}

/** Every port a link or a run has taken, once each, on the device it sits on. */
const PORTS_TAKEN = `
  SELECT a_item_id AS item_id, a_port AS port FROM connections WHERE a_port IS NOT NULL
  UNION SELECT b_item_id, b_port FROM connections WHERE b_port IS NOT NULL
  UNION SELECT from_node_id, from_port FROM cable_drops
    WHERE from_node_type = 'item' AND from_port IS NOT NULL
  UNION SELECT to_node_id, to_port FROM cable_drops
    WHERE to_node_type = 'item' AND to_port IS NOT NULL`;

/** 'YYYY-MM-DDTHH:' is the first 14 characters of an ISO timestamp; the 15th is the tens of minutes. */
const HALF_HOUR_SLOT =
  "substr(at, 1, 14) || CASE WHEN substr(at, 15, 1) < '3' THEN '00' ELSE '30' END";

function rows<T>(result: D1Result | undefined): T[] {
  return (result?.results ?? []) as T[];
}

/** The scan's two statements, in the order the callers destructure them. */
function vlanScanStatements(prepare: Prepare): D1PreparedStatement[] {
  return [
    selectVlanTags(prepare),
    prepare(
      `SELECT ${ITEM_COLUMNS}, details FROM items WHERE ${VLAN_SCAN} ORDER BY lower(name), id`,
    ),
  ];
}

/**
 * The devices the scan found that carry a tag their property's table does
 * not list, in name order. A device whose property has no table is not one:
 * with no table there is nothing to be missing from.
 */
function unknownVlans(
  tagResult: D1Result | undefined,
  itemResult: D1Result | undefined,
): UnknownVlan[] {
  const known = tagsByProperty(rows<VlanTagRow>(tagResult));
  const found: UnknownVlan[] = [];
  for (const row of rows<VlanScanRow>(itemResult)) {
    const tags = known.get(row.property_id);
    const detail =
      tags === undefined ? null : unknownVlanUse(row.type, parseDetails(row.details), tags);
    if (detail !== null) {
      found.push({ row, detail });
    }
  }
  return found;
}

// The unused-ports report. Ported devices are read once with their details
// (capacity lives in the JSON, so it is worked out in TypeScript the way the
// switch figures are); the ports a link holds and the ports a run has landed on
// are read as two id/port lists, and shared/unused-ports.ts splits each
// device's capacity into free, landed-not-linked, and never-used.

const PORTED = [...PORTED_TYPES];
const PORTED_PARAMS = PORTED.map((_, index) => `?${String(index + 1)}`).join(', ');
const LINKED_PORTS = `SELECT a_item_id AS item_id, a_port AS port FROM connections WHERE a_port IS NOT NULL
  UNION SELECT b_item_id, b_port FROM connections WHERE b_port IS NOT NULL`;
const LANDED_PORTS = `SELECT from_node_id AS item_id, from_port AS port FROM cable_drops
    WHERE from_node_type = 'item' AND from_port IS NOT NULL
  UNION SELECT to_node_id, to_port FROM cable_drops
    WHERE to_node_type = 'item' AND to_port IS NOT NULL`;

interface PortPairRow {
  item_id: string;
  port: number;
}
interface PortedDeviceRow extends GapItemRow {
  details: string;
}
interface DeviceUsage {
  readonly row: PortedDeviceRow;
  readonly capacity: number;
  readonly usage: PortUsage;
}

const NO_PORTS: ReadonlySet<number> = new Set<number>();

/** The three statements the unused-ports report reads, in destructure order. */
function unusedPortStatements(prepare: Prepare): D1PreparedStatement[] {
  return [
    prepare(
      `SELECT ${ITEM_COLUMNS}, details FROM items WHERE type IN (${PORTED_PARAMS}) ORDER BY lower(name), id`,
    ).bind(...PORTED),
    prepare(LINKED_PORTS),
    prepare(LANDED_PORTS),
  ];
}

/** Which ports each device holds, from an id/port list. */
function portsByItem(result: D1Result | undefined): Map<string, Set<number>> {
  const map = new Map<string, Set<number>>();
  for (const pair of rows<PortPairRow>(result)) {
    const set = map.get(pair.item_id) ?? new Set<number>();
    set.add(pair.port);
    map.set(pair.item_id, set);
  }
  return map;
}

/**
 * The runs longer than their cable type's recommended maximum. The ceiling
 * varies by cable type and unit, so the rows are read with their cable and
 * length and filtered in TypeScript by the one shared rule (`isOverLength`),
 * the way the VLAN and unused-port gaps are.
 */
function overLengthDrops(result: D1Result | undefined): GapDropRow[] {
  return rows<GapDropRow>(result).filter((row) =>
    isOverLength(row.cable_type, row.length_value, row.length_unit),
  );
}

/** Each ported device with a declared capacity, and how its ports split. */
function deviceUsages(
  devices: D1Result | undefined,
  links: D1Result | undefined,
  runs: D1Result | undefined,
): DeviceUsage[] {
  const linked = portsByItem(links);
  const landed = portsByItem(runs);
  const out: DeviceUsage[] = [];
  for (const row of rows<PortedDeviceRow>(devices)) {
    const capacity = portCapacity({ type: row.type, details: parseDetails(row.details) }) ?? 0;
    if (capacity > 0) {
      out.push({
        row,
        capacity,
        usage: portUsage(capacity, linked.get(row.id) ?? NO_PORTS, landed.get(row.id) ?? NO_PORTS),
      });
    }
  }
  return out;
}

// Power over capacity. The sources are read with their details (capacity lives
// in the JSON), with every feed and every device a feed powers; the load is the
// one shared sum (shared/power.ts) the device page and the report show, so a
// source listed here is over there too.

const SOURCES = [...POWER_SOURCE_TYPES];
const SOURCE_PARAMS = SOURCES.map((_, index) => `?${String(index + 1)}`).join(', ');

interface FeedPairRow {
  source_item_id: string;
  fed_item_id: string;
}
interface FedItemRow {
  id: string;
  type: ItemType;
  details: string;
}
interface Overloaded {
  readonly row: PortedDeviceRow;
  readonly load: PowerLoad;
}

/** The three statements the power check reads, in destructure order. */
function powerStatements(prepare: Prepare): D1PreparedStatement[] {
  return [
    prepare(
      `SELECT ${ITEM_COLUMNS}, details FROM items WHERE type IN (${SOURCE_PARAMS}) ORDER BY lower(name), id`,
    ).bind(...SOURCES),
    prepare('SELECT source_item_id, fed_item_id FROM power_feeds'),
    prepare(
      'SELECT id, type, details FROM items WHERE id IN (SELECT fed_item_id FROM power_feeds)',
    ),
  ];
}

/** Each source asked for more watts than it can supply, with its load. */
function overloadedSources(
  sources: D1Result | undefined,
  feeds: D1Result | undefined,
  fed: D1Result | undefined,
): Overloaded[] {
  const pairs = rows<FeedPairRow>(feeds).map((pair) => ({
    sourceItemId: pair.source_item_id,
    fedItemId: pair.fed_item_id,
  }));
  const powered = new Map(
    rows<FedItemRow>(fed).map((row) => [
      row.id,
      { type: row.type, details: parseDetails(row.details) },
    ]),
  );
  const out: Overloaded[] = [];
  for (const row of rows<PortedDeviceRow>(sources)) {
    const items = powerDependents(pairs, row.id).flatMap((id) => {
      const item = powered.get(id);
      return item === undefined ? [] : [item];
    });
    const load = powerLoadOf({ type: row.type, details: parseDetails(row.details) }, items);
    if (isOverCapacity(load)) {
      out.push({ row, load });
    }
  }
  return out;
}

/** The dashboard's totals: one count or sum each, named as `TotalsRow` names it. */
const TOTALS_COLUMNS: readonly string[] = [
  '(SELECT count(*) FROM clients) AS clients',
  "(SELECT count(*) FROM properties WHERE kind = 'business') AS business",
  "(SELECT count(*) FROM properties WHERE kind = 'residential') AS residential",
  '(SELECT count(*) FROM rooms) AS rooms',
  '(SELECT count(*) FROM racks) AS racks',
  '(SELECT count(*) FROM items) AS items',
  '(SELECT count(*) FROM cable_drops) AS drops',
  "(SELECT count(*) FROM cable_drops WHERE status = 'spare') AS spare_drops",
  '(SELECT count(*) FROM connections) AS links',
  '(SELECT count(*) FROM photos WHERE archived_at IS NULL) AS photos',
  "(SELECT coalesce(sum(length_value), 0) FROM cable_drops WHERE length_unit = 'ft') AS cable_feet",
  "(SELECT coalesce(sum(length_value), 0) FROM cable_drops WHERE length_unit = 'm') AS cable_meters",
  `(SELECT count(*) FROM cable_drops WHERE ${GAP.dropsWithoutLength}) AS drops_without_length`,
  `(SELECT count(*) FROM cable_drops WHERE ${GAP.dropsWithoutFarEnd}) AS drops_without_far_end`,
  `(SELECT count(*) FROM items WHERE ${GAP.devicesWithoutIp}) AS devices_without_ip`,
  `(SELECT count(*) FROM items WHERE ${LIFECYCLE_GAP.warrantyEndingSoon(HORIZON_PARAM)}) AS warranty_ending_soon`,
  `(SELECT count(*) FROM items WHERE ${LIFECYCLE_GAP.pastSupportEnd(TODAY_PARAM, MODEL_SUPPORT_PARAM)}) AS past_support_end`,
  `(SELECT count(*) FROM properties WHERE ${GAP.propertiesWithoutAddress}) AS properties_without_address`,
  `(SELECT count(*) FROM properties WHERE ${GAP.propertiesUnplaced}) AS properties_unplaced`,
  `(SELECT count(*) FROM cable_drops WHERE ${GAP.dropsNeverTested}) AS drops_never_tested`,
  `(SELECT count(*) FROM cable_drops WHERE ${GAP.dropsFailedTest}) AS drops_failed_test`,
  `(SELECT count(*) FROM cable_drops WHERE ${GAP.dropsMarginalTest}) AS drops_marginal_test`,
  `(SELECT count(*) FROM (${PATHWAY_OVER_CAPACITY})) AS pathways_over_capacity`,
  `(SELECT count(*) FROM (${OPEN_DEFICIENCIES})) AS open_deficiencies`,
  `(SELECT count(*) FROM notes WHERE ${DANGER_FLAG}) AS danger_flags`,
  `(SELECT count(*) FROM items WHERE ${notVerified(VERIFIED_SINCE_PARAM)}) AS devices_not_verified`,
  `(SELECT count(*) FROM articles WHERE ${articleReviewOverdue(TODAY_PARAM)}) AS articles_review_overdue`,
  `(SELECT count(*) FROM checklists WHERE ${checklistOverdue(TODAY_PARAM)}) AS checklists_overdue`,
  `(SELECT count(*) FROM items WHERE ${GAP.duplicateIps}) AS duplicate_ips`,
  `(SELECT count(*) FROM (${EXPIRING}) WHERE ${RECORD_GAP.recordsExpiringSoon(TODAY_PARAM, RECORDS_HORIZON_PARAM)}) AS records_expiring_soon`,
  `(SELECT count(*) FROM (${EXPIRING}) WHERE ${RECORD_GAP.recordsExpired(TODAY_PARAM)}) AS records_expired`,
  '(SELECT coalesce(sum(units), 0) FROM racks WHERE units IS NOT NULL) AS rack_units',
  `(SELECT coalesce(sum(coalesce(i.units, 1)), 0) FROM items i
     JOIN racks r ON r.id = i.rack_id
     WHERE r.units IS NOT NULL AND i.parent_item_id IS NULL) AS rack_units_used`,
  `(SELECT count(*) FROM (${PORTS_TAKEN}) taken
     JOIN items ON items.id = taken.item_id WHERE items.type = 'switch') AS switch_ports_used`,
];

/** How many of the totals go in one statement. */
const TOTALS_PER_STATEMENT = 4;

/**
 * The totals as several statements of a few counts each, each bound with the
 * values up to the highest numbered parameter it names: D1 refuses a value a
 * statement has no parameter for. In one statement, the thirty-odd counts
 * behind the estate scope went past newer workerd's cap on the views and
 * subqueries a statement may expand (2026-11-16, "VIEWs and/or subqueries
 * nested too deep"); a few counts stay well under it, whatever the scope.
 */
function totalsStatements(prepare: Prepare, values: readonly unknown[]): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [];
  for (let at = 0; at < TOTALS_COLUMNS.length; at += TOTALS_PER_STATEMENT) {
    const sql = `SELECT ${TOTALS_COLUMNS.slice(at, at + TOTALS_PER_STATEMENT).join(',\n')}`;
    const named = [...sql.matchAll(/\?(\d+)/gu)].map((match) => Number(match[1]));
    statements.push(prepare(sql).bind(...values.slice(0, Math.max(0, ...named))));
  }
  return statements;
}

/** The totals statements' one row each, as the one row the totals were. */
function mergedTotals(parts: readonly D1Result[]): TotalsRow {
  const merged: Record<string, unknown> = {};
  for (const part of parts) {
    const row = rows<Record<string, unknown>>(part)[0];
    if (row === undefined) {
      throw new Error('The overview query returned no row');
    }
    Object.assign(merged, row);
  }
  return merged as unknown as TotalsRow;
}

export async function overview(
  db: D1Database,
  dates: OverviewDates,
  scope: EstateScope,
  includeArchived = false,
  seesBackups = false,
): Promise<Overview> {
  const prepare = scopedPrepare(db, scope, includeArchived);
  const backups = seesBackups ? await failedBackups(db, scope.organizationId) : [];
  const modelSupport = await modelSupportJson(db, scope.organizationId);
  const totals = await db.batch(
    totalsStatements(prepare, [
      ...ADDRESSED,
      dates.warrantyHorizon,
      dates.today,
      dates.recordsHorizon,
      dates.verifiedSince,
      modelSupport,
    ]),
  );
  const [
    types,
    cables,
    slots,
    switches,
    vlanTags,
    vlanItems,
    vlanSubnets,
    addressedItems,
    portedDevices,
    linkPorts,
    runPorts,
    overLen,
    powerSources,
    powerFeedPairs,
    poweredItems,
  ] = await db.batch([
    prepare('SELECT type, count(*) AS count FROM items GROUP BY type ORDER BY count DESC, type'),
    prepare(
      `SELECT cable_type, count(*) AS count FROM cable_drops
       WHERE cable_type <> '' GROUP BY cable_type ORDER BY count DESC, cable_type`,
    ),
    prepare(
      `SELECT ${HALF_HOUR_SLOT} AS slot, count(*) AS changes FROM changes
         WHERE at >= ?1 GROUP BY slot ORDER BY slot`,
    ).bind(dates.activitySince),
    prepare("SELECT type, details FROM items WHERE type = 'switch'"),
    ...vlanScanStatements(prepare),
    ...subnetScanStatements(prepare),
    ...unusedPortStatements(prepare),
    prepare(OVER_LENGTH_QUERY),
    ...powerStatements(prepare),
  ]);
  const row = mergedTotals(totals);
  let capacity = 0;
  const poeWatts = { capacity: 0, used: 0 };
  for (const item of rows<SwitchRow>(switches)) {
    const details = parseDetails(item.details);
    capacity += portCapacity({ type: item.type, details }) ?? 0;
    poeWatts.capacity += poeBudgetWatts(details);
    poeWatts.used += poeWattsUsed(details);
  }
  const usages = deviceUsages(portedDevices, linkPorts, runPorts);
  const ports = { free: 0, landedNotLinked: 0, neverUsed: 0 };
  for (const device of usages) {
    ports.free += device.usage.free;
    ports.landedNotLinked += device.usage.landedNotLinked;
    ports.neverUsed += device.usage.neverUsed;
  }
  return {
    clients: row.clients,
    business: row.business,
    residential: row.residential,
    rooms: row.rooms,
    racks: row.racks,
    items: row.items,
    drops: row.drops,
    spareDrops: row.spare_drops,
    links: row.links,
    photos: row.photos,
    itemsByType: rows<TypeRow>(types).map((entry) => ({ type: entry.type, count: entry.count })),
    dropsByCable: rows<CableRow>(cables).map((entry) => ({
      cableType: entry.cable_type,
      count: entry.count,
    })),
    cableFeet: row.cable_feet,
    cableMeters: row.cable_meters,
    dropsWithoutLength: row.drops_without_length,
    switchPorts: { capacity, used: row.switch_ports_used },
    rackUnits: { capacity: row.rack_units, used: row.rack_units_used },
    poeWatts: { capacity: poeWatts.capacity, used: roundWatts(poeWatts.used) },
    activity: rows<SlotRow>(slots).map((entry) => ({ slot: entry.slot, changes: entry.changes })),
    gaps: {
      devicesWithoutIp: row.devices_without_ip,
      warrantyEndingSoon: row.warranty_ending_soon,
      pastSupportEnd: row.past_support_end,
      dropsWithoutFarEnd: row.drops_without_far_end,
      propertiesWithoutAddress: row.properties_without_address,
      propertiesUnplaced: row.properties_unplaced,
      dropsNeverTested: row.drops_never_tested,
      dropsFailedTest: row.drops_failed_test,
      dropsMarginalTest: row.drops_marginal_test,
      duplicateIps: row.duplicate_ips,
      devicesOutOfSubnet: outOfSubnetDevices(vlanSubnets, addressedItems).length,
      portsOnUnknownVlans: unknownVlans(vlanTags, vlanItems).length,
      recordsExpiringSoon: row.records_expiring_soon,
      recordsExpired: row.records_expired,
      portsFree: ports.free,
      portsLandedNotLinked: ports.landedNotLinked,
      portsNeverUsed: ports.neverUsed,
      runsOverLength: overLengthDrops(overLen).length,
      pathwaysOverCapacity: row.pathways_over_capacity,
      openDeficiencies: row.open_deficiencies,
      dangerFlags: row.danger_flags,
      devicesNotVerified: row.devices_not_verified,
      powerOverCapacity: overloadedSources(powerSources, powerFeedPairs, poweredItems).length,
      articlesReviewOverdue: row.articles_review_overdue,
      checklistsOverdue: row.checklists_overdue,
      backupsFailed: backups.length,
    },
  };
}

// The lists behind the counts. The whole map's spine (clients, properties,
// rooms, racks: names and parents) is read once and the path to every
// listed node is worked out from it, rather than a walk per node.

interface NamedRow {
  id: string;
  name: string;
}

interface PropertySpineRow extends NamedRow {
  client_id: string;
}

interface RoomSpineRow extends NamedRow {
  parent_room_id: string | null;
  property_id: string;
}

interface RackSpineRow extends NamedRow {
  room_id: string;
}

interface GapItemRow {
  id: string;
  name: string;
  type: ItemType;
  room_id: string | null;
  rack_id: string | null;
  property_id: string;
  warranty_ends: string | null;
  support_ends: string | null;
}

interface GapDropRow {
  id: string;
  label: string;
  cable_type: CableType;
  length_value: number | null;
  length_unit: 'ft' | 'm';
  room_id: string;
}

interface GapPathwayRow {
  id: string;
  name: string;
  property_id: string;
  capacity: number;
  fill: number;
}

/** One open deficiency with the device it is about. */
interface GapDeficiencyRow extends GapItemRow {
  summary: string;
  occurred_on: string | null;
  technician: string;
}

/** A pinned danger note with the device or run it is on, when it is on one. */
interface GapFlagRow {
  node_type: NodeType;
  node_id: string;
  body: string;
  item_name: string | null;
  item_type: ItemType | null;
  item_room_id: string | null;
  item_rack_id: string | null;
  item_property_id: string | null;
  drop_label: string | null;
  drop_room_id: string | null;
}

/** A device past the support end it goes by: its own, or its model's when it has none. */
interface GapSupportRow extends GapItemRow {
  effective_support_ends: string;
}

/** A device and when it was last seen on site, if ever. */
interface GapVerifyRow extends GapItemRow {
  verified_at: string | null;
}

/** A published article past its review-by date, and where it is filed. */
interface GapArticleRow {
  id: string;
  client_id: string;
  property_id: string | null;
  title: string;
  review_by: string;
}

interface GapPropertyRow extends PropertySpineRow {
  address_line1: string;
  address_line2: string;
  city: string;
  region: string;
  postal_code: string;
}

interface DuplicateIpRow extends GapItemRow {
  ip_address: string;
  /** The predicate guarantees one; the row names the first by name. */
  shared_with: string;
}

interface GapRecordRow {
  id: string;
  client_id: string;
  /** A record's own kind, or 'circuit' for an ISP contract. */
  kind: RecordKind | 'circuit';
  name: string;
  expires_on: string;
}

interface CountRow {
  n: number;
}

/** The map's containers by id, and the paths down to them. */
class Spine {
  private readonly clients: ReadonlyMap<string, NamedRow>;
  private readonly properties: ReadonlyMap<string, PropertySpineRow>;
  private readonly rooms: ReadonlyMap<string, RoomSpineRow>;
  private readonly racks: ReadonlyMap<string, RackSpineRow>;

  constructor(
    clients: readonly NamedRow[],
    properties: readonly PropertySpineRow[],
    rooms: readonly RoomSpineRow[],
    racks: readonly RackSpineRow[],
  ) {
    this.clients = new Map(clients.map((row) => [row.id, row]));
    this.properties = new Map(properties.map((row) => [row.id, row]));
    this.rooms = new Map(rooms.map((row) => [row.id, row]));
    this.racks = new Map(racks.map((row) => [row.id, row]));
  }

  /** Just the client, as a one-entry path (a record belongs to a client, not a node under it). */
  client(id: string): PathEntry[] {
    const client = this.clients.get(id);
    return client === undefined ? [] : [{ type: 'client', id: client.id, name: client.name }];
  }

  /** The client and the property. */
  property(id: string): PathEntry[] {
    const property = this.properties.get(id);
    if (property === undefined) {
      return [];
    }
    const client = this.clients.get(property.client_id);
    return [
      ...(client === undefined
        ? []
        : [{ type: 'client' as const, id: client.id, name: client.name }]),
      { type: 'property', id: property.id, name: property.name },
    ];
  }

  /** Down through the sub-rooms to the room itself. */
  room(id: string): PathEntry[] {
    const chain: PathEntry[] = [];
    let room = this.rooms.get(id);
    // Up to the top-level room; a room cannot be stored inside itself (the API refuses it).
    while (room !== undefined) {
      chain.unshift({ type: 'room', id: room.id, name: room.name });
      room = room.parent_room_id === null ? undefined : this.rooms.get(room.parent_room_id);
    }
    const top = this.rooms.get(chain[0]?.id ?? '');
    return top === undefined ? chain : [...this.property(top.property_id), ...chain];
  }

  rack(id: string): PathEntry[] {
    const rack = this.racks.get(id);
    return rack === undefined
      ? []
      : [...this.room(rack.room_id), { type: 'rack', id: rack.id, name: rack.name }];
  }

  /** Down to an item's container: its rack, its room, or (unplaced inventory) its property. */
  item(row: GapItemRow): PathEntry[] {
    if (row.rack_id !== null) {
      return this.rack(row.rack_id);
    }
    return row.room_id === null ? this.property(row.property_id) : this.room(row.room_id);
  }
}

function total(result: D1Result | undefined): number {
  return rows<CountRow>(result)[0]?.n ?? 0;
}

/** "Switch", or "Switch · warranty ends 2026-10-01" when the gap is a date: the row names it. */
function itemRow(spine: Spine, row: GapItemRow, why = ''): AttentionRow {
  const label = ITEM_TYPE_DEFINITIONS[row.type].label;
  return {
    type: 'item',
    id: row.id,
    name: row.name,
    detail: why === '' ? label : `${label} · ${why}`,
    path: spine.item(row),
    itemType: row.type,
  };
}

/** A device whose gap is about its ports or its power: the row opens the part that shows them. */
function connectionsRow(spine: Spine, row: GapItemRow, why: string): AttentionRow {
  return { ...itemRow(spine, row, why), href: sectionHref('item', row.id, 'connections') };
}

/** "warranty ends 2026-10-01", or "warranty ended 2026-08-01" once the day has passed. */
function dateWord(what: string, date: string | null, today: string): string {
  if (date === null) {
    return '';
  }
  return `${what} ${date < today ? 'ended' : 'ends'} ${date}`;
}

function dropRow(spine: Spine, row: GapDropRow): AttentionRow {
  const length =
    row.length_value === null ? '' : `, ${String(row.length_value)} ${row.length_unit}`;
  return {
    type: 'drop',
    id: row.id,
    name: row.label,
    detail: `${CABLE_TYPE_LABELS[row.cable_type]}${length}`,
    path: spine.room(row.room_id),
  };
}

/** A run flagged as too long: the drop, plus the ceiling it passed. */
function overLengthRow(spine: Spine, row: GapDropRow): AttentionRow {
  const base = dropRow(spine, row);
  return { ...base, detail: `${base.detail} · over ${maxLengthText(row.cable_type)}` };
}

/** A pathway over its capacity: its property, with the fill against the ceiling. */
function pathwayRow(spine: Spine, row: GapPathwayRow): AttentionRow {
  return {
    type: 'property',
    id: row.property_id,
    name: row.name,
    detail: `${String(row.fill)} of ${String(row.capacity)} cables · over capacity`,
    // The client alone: a pathway is not a tree node, so its row opens its
    // property's pathways, where they are managed.
    path: spine.property(row.property_id).slice(0, -1),
    href: pathwaysHref(row.property_id),
  };
}

/**
 * A device with a deficiency open on it. The row opens the device's history,
 * where the entry can be read and closed; the detail is what was found, with
 * the day and whoever found it.
 */
function deficiencyRow(spine: Spine, row: GapDeficiencyRow): AttentionRow {
  const when = [row.occurred_on ?? '', row.technician].filter((part) => part !== '').join(' · ');
  return {
    ...itemRow(spine, row, when === '' ? row.summary : `${row.summary} · ${when}`),
    href: sectionHref('item', row.id, 'history'),
  };
}

function propertyRow(spine: Spine, row: GapPropertyRow): AttentionRow {
  return {
    type: 'property',
    id: row.id,
    name: row.name,
    detail: addressText({
      addressLine1: row.address_line1,
      addressLine2: row.address_line2,
      city: row.city,
      region: row.region,
      postalCode: row.postal_code,
    }),
    // The client alone: the property is the node itself.
    path: spine.property(row.id).slice(0, -1),
  };
}

/** Where a flagged node sits and what it is called, from the joined row or the spine. */
function flaggedNode(spine: Spine, row: GapFlagRow): { name: string; path: PathEntry[] } | null {
  if (row.node_type === 'item') {
    if (row.item_name === null || row.item_type === null || row.item_property_id === null) {
      return null;
    }
    return {
      name: row.item_name,
      path: spine.item({
        id: row.node_id,
        name: row.item_name,
        type: row.item_type,
        room_id: row.item_room_id,
        rack_id: row.item_rack_id,
        property_id: row.item_property_id,
        warranty_ends: null,
        support_ends: null,
      }),
    };
  }
  if (row.node_type === 'drop') {
    return row.drop_label === null || row.drop_room_id === null
      ? null
      : { name: row.drop_label, path: spine.room(row.drop_room_id) };
  }
  const own = {
    client: () => spine.client(row.node_id),
    property: () => spine.property(row.node_id),
    room: () => spine.room(row.node_id),
    rack: () => spine.rack(row.node_id),
  }[row.node_type]();
  const node = own.at(-1);
  return node?.id === row.node_id ? { name: node.name, path: own.slice(0, -1) } : null;
}

/**
 * A danger flag: the row is the node it is pinned on, so it opens the page that
 * shows the banner; the detail is the flag's opening line.
 */
function flagRow(spine: Spine, row: GapFlagRow): AttentionRow[] {
  const node = flaggedNode(spine, row);
  return node === null
    ? []
    : [
        {
          type: row.node_type,
          id: row.node_id,
          name: node.name,
          detail: `${NOTE_LEVEL_LABELS.danger} · ${noteHeadline(row.body)}`,
          path: node.path,
          ...(row.item_type === null ? {} : { itemType: row.item_type }),
        },
      ];
}

/** A device not seen on site in a while: when it last was, or that it never was. */
function notVerifiedRow(spine: Spine, row: GapVerifyRow): AttentionRow {
  return itemRow(
    spine,
    row,
    row.verified_at === null
      ? 'never verified on site'
      : `last verified ${row.verified_at.slice(0, ISO_DAY_LENGTH)}`,
  );
}

/**
 * An article past its review date. The row names the client or the property it
 * is filed under, so it reads and is placed like any other, and opens the
 * article itself, where it can be read through and marked reviewed.
 */
function overdueArticleRow(spine: Spine, row: GapArticleRow): AttentionRow {
  return {
    type: row.property_id === null ? 'client' : 'property',
    id: row.property_id ?? row.client_id,
    name: row.title,
    detail: `Article · review was due ${row.review_by}`,
    path: row.property_id === null ? spine.client(row.client_id) : spine.property(row.property_id),
    href: articleHref(row.id),
  };
}

interface GapChecklistRow {
  id: string;
  property_id: string;
  name: string;
  due_on: string;
}

/**
 * A checklist past its due date. The row names the property it is on, so it
 * reads and is placed like any other, and opens the checklist itself.
 */
function overdueChecklistRow(spine: Spine, row: GapChecklistRow): AttentionRow {
  return {
    type: 'property',
    id: row.property_id,
    name: row.name,
    detail: `Checklist · was due ${row.due_on}`,
    path: spine.property(row.property_id),
    href: checklistHref(row.id),
  };
}

/**
 * "Domain · expires 2026-11-01", or "… · expired 2026-08-01" once the day has
 * passed. A circuit is listed with the client's network, a record with its files.
 */
function recordRow(spine: Spine, row: GapRecordRow, today: string): AttentionRow {
  const when = row.expires_on < today ? 'expired' : 'expires';
  const kind = row.kind === 'circuit' ? 'Circuit' : RECORD_KIND_LABELS[row.kind];
  return {
    type: 'client',
    id: row.client_id,
    name: row.name,
    detail: `${kind} · ${when} ${row.expires_on}`,
    path: spine.client(row.client_id),
    href: sectionHref('client', row.client_id, row.kind === 'circuit' ? 'network' : 'files'),
  };
}

/** The sentence each unused-ports gap shows on a device's attention row. */
const PORT_DETAIL: Readonly<Record<UnusedPortKey, (usage: PortUsage, capacity: number) => string>> =
  {
    portsFree: (usage, capacity) => `${String(usage.free)} of ${String(capacity)} ports free`,
    portsLandedNotLinked: (usage, capacity) =>
      `${String(usage.landedNotLinked)} of ${String(capacity)} ports with a run landed, not linked`,
    portsNeverUsed: (usage, capacity) =>
      `${String(usage.neverUsed)} of ${String(capacity)} ports never used`,
  };

/** The devices whose metric for `key` is above zero, as an attention list. */
function portsList(spine: Spine, usages: readonly DeviceUsage[], key: UnusedPortKey) {
  const matching = usages.filter((device) => usageMetric(device.usage, key) > 0);
  return {
    rows: matching
      .slice(0, ATTENTION_ROW_LIMIT)
      .map((device) =>
        connectionsRow(spine, device.row, PORT_DETAIL[key](device.usage, device.capacity)),
      ),
    total: matching.length,
  };
}

interface FailedBackupRow {
  id: string;
  name: string;
  bucket: string;
  started_at: string;
  message: string;
}

/**
 * The organization's backup destinations whose newest run failed: the newest
 * run decides, so the row clears itself the moment a run succeeds. Read only
 * for an owner or admin with every client, who are the ones who can act on it;
 * another organization's destination is never named.
 */
async function failedBackups(db: D1Database, organizationId: string): Promise<FailedBackupRow[]> {
  const result = await db
    .prepare(
      `SELECT d.id, d.name, d.bucket, r.started_at, r.message
       FROM backup_destinations d JOIN backup_runs r ON r.destination_id = d.id
       WHERE d.organization_id = ?1
         AND r.id = (SELECT x.id FROM backup_runs x WHERE x.destination_id = d.id
                     ORDER BY x.started_at DESC, x.id DESC LIMIT 1)
         AND r.outcome = 'failed'
       ORDER BY r.started_at DESC, d.id`,
    )
    .bind(organizationId)
    .all<FailedBackupRow>();
  return result.results;
}

/** "Backup to bucket failed 2026-11-14 · <why>": no node, so it opens the backups page. */
function failedBackupRow(row: FailedBackupRow): AttentionRow {
  return {
    type: 'backup',
    id: row.id,
    name: row.name,
    detail: `Backup to ${row.bucket} failed ${row.started_at.slice(0, ISO_DAY_LENGTH)} · ${row.message}`,
    path: [],
    href: BACKUPS_HREF,
  };
}

const RECORD_COLUMNS = 'id, client_id, kind, name, expires_on';
/** 'YYYY-MM-DD' is the first ten characters of an ISO timestamp. */
const ISO_DAY_LENGTH = 'YYYY-MM-DD'.length;
const ITEM_COLUMNS = 'id, name, type, room_id, rack_id, property_id, warranty_ends, support_ends';
/** The clashing address and the other device holding it, so the row can name both. */
const DUPLICATE_IP_COLUMNS = `${ITEM_COLUMNS}, ip_address, (${SHARES_IP} LIMIT 1) AS shared_with`;
const DROP_COLUMNS = 'id, label, cable_type, length_value, length_unit, room_id';
/** Active or spare, every run that records both a cable type and a length can be judged too long. */
const OVER_LENGTH_QUERY = `SELECT ${DROP_COLUMNS} FROM cable_drops WHERE length_value IS NOT NULL AND cable_type <> '' ORDER BY lower(label), id`;
const PROPERTY_COLUMNS =
  'id, name, client_id, address_line1, address_line2, city, region, postal_code';
const LIMIT = `LIMIT ${String(ATTENTION_ROW_LIMIT)}`;

export async function attention(
  db: D1Database,
  dates: OverviewDates,
  scope: EstateScope,
  includeArchived = false,
  seesBackups = false,
): Promise<Attention> {
  const prepare = scopedPrepare(db, scope, includeArchived);
  const backups = seesBackups ? await failedBackups(db, scope.organizationId) : [];
  const modelSupport = await modelSupportJson(db, scope.organizationId);
  const [
    clients,
    properties,
    rooms,
    racks,
    noIp,
    noIpTotal,
    warranty,
    warrantyTotal,
    support,
    supportTotal,
    noFarEnd,
    noFarEndTotal,
    noLength,
    noLengthTotal,
    noAddress,
    noAddressTotal,
    unplaced,
    unplacedTotal,
    neverTested,
    neverTestedTotal,
    failedTest,
    failedTestTotal,
    marginalTest,
    marginalTestTotal,
    sharedIps,
    sharedIpsTotal,
    vlanTags,
    vlanItems,
    vlanSubnets,
    addressedItems,
    recordsSoon,
    recordsSoonTotal,
    recordsExpiredList,
    recordsExpiredTotal,
    portedDevices,
    linkPorts,
    runPorts,
    overLen,
    pathwaysOver,
    pathwaysOverTotal,
    deficiencies,
    deficienciesTotal,
    dangerFlags,
    dangerFlagsTotal,
    unseen,
    unseenTotal,
    powerSources,
    powerFeedPairs,
    poweredItems,
    overdueArticles,
    overdueArticlesTotal,
    overdueChecklists,
    overdueChecklistsTotal,
  ] = await db.batch([
    prepare('SELECT id, name FROM clients'),
    prepare('SELECT id, name, client_id FROM properties'),
    prepare('SELECT id, name, parent_room_id, property_id FROM rooms'),
    prepare('SELECT id, name, room_id FROM racks'),
    prepare(
      `SELECT ${ITEM_COLUMNS} FROM items
         WHERE ${GAP.devicesWithoutIp} ORDER BY lower(name), id ${LIMIT}`,
    ).bind(...ADDRESSED),
    prepare(`SELECT count(*) AS n FROM items WHERE ${GAP.devicesWithoutIp}`).bind(...ADDRESSED),
    // The soonest to end first, so the list leads with what is already past.
    prepare(
      `SELECT ${ITEM_COLUMNS} FROM items
         WHERE ${LIFECYCLE_GAP.warrantyEndingSoon('?1')} ORDER BY warranty_ends, lower(name), id ${LIMIT}`,
    ).bind(dates.warrantyHorizon),
    prepare(`SELECT count(*) AS n FROM items WHERE ${LIFECYCLE_GAP.warrantyEndingSoon('?1')}`).bind(
      dates.warrantyHorizon,
    ),
    prepare(
      `SELECT ${ITEM_COLUMNS}, ${effectiveSupportEnds('?2')} AS effective_support_ends FROM items
         WHERE ${LIFECYCLE_GAP.pastSupportEnd('?1', '?2')}
         ORDER BY effective_support_ends, lower(name), id ${LIMIT}`,
    ).bind(dates.today, modelSupport),
    prepare(
      `SELECT count(*) AS n FROM items WHERE ${LIFECYCLE_GAP.pastSupportEnd('?1', '?2')}`,
    ).bind(dates.today, modelSupport),
    prepare(
      `SELECT ${DROP_COLUMNS} FROM cable_drops WHERE ${GAP.dropsWithoutFarEnd}
       ORDER BY lower(label), id ${LIMIT}`,
    ),
    prepare(`SELECT count(*) AS n FROM cable_drops WHERE ${GAP.dropsWithoutFarEnd}`),
    prepare(
      `SELECT ${DROP_COLUMNS} FROM cable_drops WHERE ${GAP.dropsWithoutLength}
       ORDER BY lower(label), id ${LIMIT}`,
    ),
    prepare(`SELECT count(*) AS n FROM cable_drops WHERE ${GAP.dropsWithoutLength}`),
    prepare(
      `SELECT ${PROPERTY_COLUMNS} FROM properties WHERE ${GAP.propertiesWithoutAddress}
       ORDER BY lower(name), id ${LIMIT}`,
    ),
    prepare(`SELECT count(*) AS n FROM properties WHERE ${GAP.propertiesWithoutAddress}`),
    prepare(
      `SELECT ${PROPERTY_COLUMNS} FROM properties WHERE ${GAP.propertiesUnplaced}
       ORDER BY lower(name), id ${LIMIT}`,
    ),
    prepare(`SELECT count(*) AS n FROM properties WHERE ${GAP.propertiesUnplaced}`),
    prepare(
      `SELECT ${DROP_COLUMNS} FROM cable_drops WHERE ${GAP.dropsNeverTested}
       ORDER BY lower(label), id ${LIMIT}`,
    ),
    prepare(`SELECT count(*) AS n FROM cable_drops WHERE ${GAP.dropsNeverTested}`),
    prepare(
      `SELECT ${DROP_COLUMNS} FROM cable_drops WHERE ${GAP.dropsFailedTest}
       ORDER BY lower(label), id ${LIMIT}`,
    ),
    prepare(`SELECT count(*) AS n FROM cable_drops WHERE ${GAP.dropsFailedTest}`),
    prepare(
      `SELECT ${DROP_COLUMNS} FROM cable_drops WHERE ${GAP.dropsMarginalTest}
       ORDER BY lower(label), id ${LIMIT}`,
    ),
    prepare(`SELECT count(*) AS n FROM cable_drops WHERE ${GAP.dropsMarginalTest}`),
    prepare(
      `SELECT ${DUPLICATE_IP_COLUMNS} FROM items WHERE ${GAP.duplicateIps}
       ORDER BY ip_address, lower(name), id ${LIMIT}`,
    ),
    prepare(`SELECT count(*) AS n FROM items WHERE ${GAP.duplicateIps}`),
    ...vlanScanStatements(prepare),
    ...subnetScanStatements(prepare),
    prepare(
      `SELECT ${RECORD_COLUMNS} FROM (${EXPIRING}) WHERE ${RECORD_GAP.recordsExpiringSoon('?1', '?2')}
         ORDER BY expires_on, lower(name), id ${LIMIT}`,
    ).bind(dates.today, dates.recordsHorizon),
    prepare(
      `SELECT count(*) AS n FROM (${EXPIRING}) WHERE ${RECORD_GAP.recordsExpiringSoon('?1', '?2')}`,
    ).bind(dates.today, dates.recordsHorizon),
    prepare(
      `SELECT ${RECORD_COLUMNS} FROM (${EXPIRING}) WHERE ${RECORD_GAP.recordsExpired('?1')}
         ORDER BY expires_on, lower(name), id ${LIMIT}`,
    ).bind(dates.today),
    prepare(
      `SELECT count(*) AS n FROM (${EXPIRING}) WHERE ${RECORD_GAP.recordsExpired('?1')}`,
    ).bind(dates.today),
    ...unusedPortStatements(prepare),
    prepare(OVER_LENGTH_QUERY),
    prepare(`${PATHWAY_OVER_CAPACITY} ORDER BY p.name COLLATE NOCASE, p.id ${LIMIT}`),
    prepare(`SELECT count(*) AS n FROM (${PATHWAY_OVER_CAPACITY})`),
    prepare(`${OPEN_DEFICIENCY_ROWS} ${LIMIT}`),
    prepare(`SELECT count(*) AS n FROM (${OPEN_DEFICIENCIES})`),
    prepare(`${DANGER_FLAG_ROWS} ${LIMIT}`),
    prepare(`SELECT count(*) AS n FROM notes WHERE ${DANGER_FLAG}`),
    // The longest unseen first: never, then the oldest stamp.
    prepare(
      `SELECT ${ITEM_COLUMNS}, verified_at FROM items WHERE ${notVerified('?1')}
         ORDER BY (verified_at IS NOT NULL), verified_at, lower(name), id ${LIMIT}`,
    ).bind(dates.verifiedSince),
    prepare(`SELECT count(*) AS n FROM items WHERE ${notVerified('?1')}`).bind(dates.verifiedSince),
    ...powerStatements(prepare),
    // The longest overdue first.
    prepare(
      `SELECT id, client_id, property_id, title, review_by FROM articles
         WHERE ${articleReviewOverdue('?1')} ORDER BY review_by, lower(title), id ${LIMIT}`,
    ).bind(dates.today),
    prepare(`SELECT count(*) AS n FROM articles WHERE ${articleReviewOverdue('?1')}`).bind(
      dates.today,
    ),
    // The longest overdue first.
    prepare(
      `SELECT id, property_id, name, due_on FROM checklists
         WHERE ${checklistOverdue('?1')} ORDER BY due_on, lower(name), id ${LIMIT}`,
    ).bind(dates.today),
    prepare(`SELECT count(*) AS n FROM checklists WHERE ${checklistOverdue('?1')}`).bind(
      dates.today,
    ),
  ]);
  const spine = new Spine(
    rows<NamedRow>(clients),
    rows<PropertySpineRow>(properties),
    rows<RoomSpineRow>(rooms),
    rows<RackSpineRow>(racks),
  );
  const unknownTags = unknownVlans(vlanTags, vlanItems);
  const usages = deviceUsages(portedDevices, linkPorts, runPorts);
  const overLength = overLengthDrops(overLen);
  const overloaded = overloadedSources(powerSources, powerFeedPairs, poweredItems);
  return {
    devicesWithoutIp: {
      rows: rows<GapItemRow>(noIp).map((row) => itemRow(spine, row)),
      total: total(noIpTotal),
    },
    warrantyEndingSoon: {
      rows: rows<GapItemRow>(warranty).map((row) =>
        itemRow(spine, row, dateWord('warranty', row.warranty_ends, dates.today)),
      ),
      total: total(warrantyTotal),
    },
    pastSupportEnd: {
      // The detail says whose date it is: the device's own, or its model's.
      rows: rows<GapSupportRow>(support).map((row) =>
        itemRow(
          spine,
          row,
          dateWord(
            row.support_ends === null ? 'model support' : 'support',
            row.effective_support_ends,
            dates.today,
          ),
        ),
      ),
      total: total(supportTotal),
    },
    dropsWithoutFarEnd: {
      rows: rows<GapDropRow>(noFarEnd).map((row) => dropRow(spine, row)),
      total: total(noFarEndTotal),
    },
    dropsWithoutLength: {
      rows: rows<GapDropRow>(noLength).map((row) => dropRow(spine, row)),
      total: total(noLengthTotal),
    },
    propertiesWithoutAddress: {
      rows: rows<GapPropertyRow>(noAddress).map((row) => propertyRow(spine, row)),
      total: total(noAddressTotal),
    },
    propertiesUnplaced: {
      rows: rows<GapPropertyRow>(unplaced).map((row) => propertyRow(spine, row)),
      total: total(unplacedTotal),
    },
    dropsNeverTested: {
      rows: rows<GapDropRow>(neverTested).map((row) => dropRow(spine, row)),
      total: total(neverTestedTotal),
    },
    dropsFailedTest: {
      rows: rows<GapDropRow>(failedTest).map((row) => dropRow(spine, row)),
      total: total(failedTestTotal),
    },
    dropsMarginalTest: {
      rows: rows<GapDropRow>(marginalTest).map((row) => dropRow(spine, row)),
      total: total(marginalTestTotal),
    },
    duplicateIps: {
      rows: rows<DuplicateIpRow>(sharedIps).map((row) =>
        itemRow(spine, row, `${row.ip_address} also on ${row.shared_with}`),
      ),
      total: total(sharedIpsTotal),
    },
    devicesOutOfSubnet: (() => {
      const outside = outOfSubnetDevices(vlanSubnets, addressedItems);
      return {
        // The scan is filtered in TypeScript, so the cap is applied here.
        rows: outside
          .slice(0, ATTENTION_ROW_LIMIT)
          .map((entry) =>
            itemRow(spine, entry, `${entry.ip_address} is in no subnet recorded here`),
          ),
        total: outside.length,
      };
    })(),
    portsOnUnknownVlans: {
      // The scan is filtered in TypeScript, so the cap is applied here.
      rows: unknownTags
        .slice(0, ATTENTION_ROW_LIMIT)
        .map((entry) => connectionsRow(spine, entry.row, entry.detail)),
      total: unknownTags.length,
    },
    recordsExpiringSoon: {
      rows: rows<GapRecordRow>(recordsSoon).map((row) => recordRow(spine, row, dates.today)),
      total: total(recordsSoonTotal),
    },
    recordsExpired: {
      rows: rows<GapRecordRow>(recordsExpiredList).map((row) => recordRow(spine, row, dates.today)),
      total: total(recordsExpiredTotal),
    },
    portsFree: portsList(spine, usages, 'portsFree'),
    portsLandedNotLinked: portsList(spine, usages, 'portsLandedNotLinked'),
    portsNeverUsed: portsList(spine, usages, 'portsNeverUsed'),
    runsOverLength: {
      rows: overLength.slice(0, ATTENTION_ROW_LIMIT).map((row) => overLengthRow(spine, row)),
      total: overLength.length,
    },
    pathwaysOverCapacity: {
      rows: rows<GapPathwayRow>(pathwaysOver).map((row) => pathwayRow(spine, row)),
      total: total(pathwaysOverTotal),
    },
    openDeficiencies: {
      rows: rows<GapDeficiencyRow>(deficiencies).map((row) => deficiencyRow(spine, row)),
      total: total(deficienciesTotal),
    },
    dangerFlags: {
      rows: rows<GapFlagRow>(dangerFlags).flatMap((row) => flagRow(spine, row)),
      total: total(dangerFlagsTotal),
    },
    devicesNotVerified: {
      rows: rows<GapVerifyRow>(unseen).map((row) => notVerifiedRow(spine, row)),
      total: total(unseenTotal),
    },
    powerOverCapacity: {
      // The load is worked out in TypeScript, so the cap is applied here.
      rows: overloaded
        .slice(0, ATTENTION_ROW_LIMIT)
        .map((entry) => connectionsRow(spine, entry.row, powerLoadFigure(entry.load) ?? '')),
      total: overloaded.length,
    },
    articlesReviewOverdue: {
      rows: rows<GapArticleRow>(overdueArticles).map((row) => overdueArticleRow(spine, row)),
      total: total(overdueArticlesTotal),
    },
    checklistsOverdue: {
      rows: rows<GapChecklistRow>(overdueChecklists).map((row) => overdueChecklistRow(spine, row)),
      total: total(overdueChecklistsTotal),
    },
    backupsFailed: {
      rows: backups.slice(0, ATTENTION_ROW_LIMIT).map((row) => failedBackupRow(row)),
      total: backups.length,
    },
  };
}
