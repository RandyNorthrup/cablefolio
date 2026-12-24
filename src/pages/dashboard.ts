// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { CABLE_TYPE_LABELS } from '../../shared/cable.ts';
import {
  ACTIVITY_DAYS,
  ATTENTION_RECORD_DAYS,
  ATTENTION_WARRANTY_DAYS,
  OVERVIEW_TOP_CLIENTS,
  OVERVIEW_WHEEL_SLICES,
  VERIFY_STALE_MONTHS,
} from '../../shared/constants.ts';
import { formatShortDay } from '../../shared/date-format.ts';
import { formatFigure, PENDING_FIGURE } from '../../shared/number-format.ts';
import { plural, pluralWord } from '../../shared/plural.ts';
import { cableHeadline, typeCounts } from '../../shared/summary.ts';
import type { AttentionGap } from '../../shared/schemas/attention.ts';
import type { Overview } from '../../shared/schemas/overview.ts';
import type { ClientListEntry } from '../../shared/schemas/responses.ts';
import type { ChartCardWidth, Point, Slice } from '../components/Charts.tsx';
import type { IconName } from '../components/Icon.tsx';
import type { Stat } from '../components/Summary.tsx';

// What the dashboard draws, worked out from the overview: the headline
// tiles, each wheel's slices and center, the activity columns day by day,
// the clients ranked by what they hold, and the gaps worth closing.

const PERCENT = 100;
const TWO_DIGITS = 2;

/** The headline tiles: what each counts. */
const TILES: readonly { icon: IconName; label: string; figure: (overview: Overview) => number }[] =
  [
    { icon: 'user', label: 'Clients', figure: (overview) => overview.clients },
    { icon: 'building', label: 'Business', figure: (overview) => overview.business },
    { icon: 'home', label: 'Residential', figure: (overview) => overview.residential },
    { icon: 'door', label: 'Rooms', figure: (overview) => overview.rooms },
    { icon: 'device', label: 'Devices', figure: (overview) => overview.items },
    { icon: 'cable', label: 'Cable runs', figure: (overview) => overview.drops },
    { icon: 'link', label: 'Links', figure: (overview) => overview.links },
    { icon: 'image', label: 'Photos', figure: (overview) => overview.photos },
  ];

/** Everything under one's care, added up across the clients. */
export function totals(overview: Overview): Stat[] {
  return TILES.map((tile) => ({
    icon: tile.icon,
    label: tile.label,
    value: formatFigure(tile.figure(overview)),
  }));
}

/** The same tiles before the figures arrive, so the page keeps its shape. */
export function pendingTotals(): Stat[] {
  return TILES.map((tile) => ({ icon: tile.icon, label: tile.label, value: PENDING_FIGURE }));
}

/** The chart cards in order, for the pending shape; the cards themselves are in ClientsPage. */
export const CHART_CARDS: readonly {
  readonly title: string;
  readonly wide?: ChartCardWidth;
}[] = [
  { title: 'Properties' },
  { title: 'Devices by type' },
  { title: 'Cable' },
  { title: 'Switch ports' },
  { title: 'Rack space' },
  { title: 'PoE in use' },
  { title: 'Devices per client', wide: true },
  { title: 'Activity', wide: 'full' },
];

/** The biggest slices by name, and the rest gathered into one gray slice. */
function topSlices(slices: readonly Slice[], restLabel: (count: number) => string): Slice[] {
  if (slices.length <= OVERVIEW_WHEEL_SLICES) {
    return [...slices];
  }
  const named = slices.slice(0, OVERVIEW_WHEEL_SLICES - 1);
  const rest = slices.slice(OVERVIEW_WHEEL_SLICES - 1);
  return [
    ...named,
    {
      label: restLabel(rest.length),
      value: rest.reduce((sum, slice) => sum + slice.value, 0),
      rest: true,
    },
  ];
}

export function propertySlices(overview: Overview): Slice[] {
  return [
    { label: 'Business', value: overview.business },
    { label: 'Residential', value: overview.residential },
  ];
}

/** Devices by type, most common first, the long tail as "other types". */
export function typeSlices(overview: Overview): Slice[] {
  const counts = typeCounts({
    byType: new Map(overview.itemsByType.map((entry) => [entry.type, entry.count])),
  });
  return topSlices(
    counts.map((entry) => ({ label: entry.label, value: entry.count })),
    (count) => `${formatFigure(count)} other ${pluralWord(count, 'type', 'types')}`,
  );
}

export function cableSlices(overview: Overview): Slice[] {
  return topSlices(
    overview.dropsByCable.map((entry) => ({
      label: CABLE_TYPE_LABELS[entry.cableType],
      value: entry.count,
    })),
    (count) => `${formatFigure(count)} other cable ${pluralWord(count, 'type', 'types')}`,
  );
}

/** The cable wheel's middle: the length when any is known, else how many drops. */
export function cableCentre(overview: Overview): { value: string; label: string } {
  const headline = cableHeadline(overview);
  return headline === ''
    ? { value: formatFigure(overview.drops), label: 'cable runs' }
    : { value: headline, label: 'of cable' };
}

/** "12 active · 2 spare · 3 without a length", leaving out what is zero. */
export function cableNote(overview: Overview): string {
  const active = overview.drops - overview.spareDrops;
  return [
    active > 0 ? `${formatFigure(active)} active` : '',
    overview.spareDrops > 0 ? `${formatFigure(overview.spareDrops)} spare` : '',
    overview.dropsWithoutLength > 0
      ? `${formatFigure(overview.dropsWithoutLength)} without a length`
      : '',
  ]
    .filter((part) => part !== '')
    .join(' · ');
}

/** "37 of 72 ports carry a link or a run"; '' until any capacity is declared. */
export function gaugeNote(
  figure: { readonly capacity: number; readonly used: number },
  what: string,
): string {
  return figure.capacity === 0
    ? ''
    : `${formatFigure(figure.used)} of ${formatFigure(figure.capacity)} ${what}`;
}

/** A gauge's middle: the share in use, or what is in use when nothing is declared. */
export function gaugeCentre(
  figure: { readonly capacity: number; readonly used: number },
  unit: string,
): { value: string; label: string } {
  return figure.capacity === 0
    ? { value: formatFigure(figure.used), label: unit }
    : {
        value: `${String(Math.round((figure.used / figure.capacity) * PERCENT))}%`,
        label: 'in use',
      };
}

/** 'YYYY-MM-DD' of a moment, in the browser's own zone. */
export function localDay(at: Date): string {
  const pad = (part: number) => String(part).padStart(TWO_DIGITS, '0');
  return `${String(at.getFullYear())}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/**
 * A column per day for the last ACTIVITY_DAYS days up to `now`, empty days
 * included. The days are the browser's: the API counts by half hour in
 * UTC, and each half hour is added to the local day it falls in.
 */
export function activityPoints(overview: Overview, now: number): Point[] {
  const byDay = new Map<string, number>();
  for (const entry of overview.activity) {
    const day = localDay(new Date(`${entry.slot}:00Z`));
    byDay.set(day, (byDay.get(day) ?? 0) + entry.changes);
  }
  return Array.from({ length: ACTIVITY_DAYS }, (_, index) => {
    const at = new Date(now);
    at.setHours(0, 0, 0, 0);
    at.setDate(at.getDate() - (ACTIVITY_DAYS - 1 - index));
    const key = localDay(at);
    return { key, label: formatShortDay(at), value: byDay.get(key) ?? 0 };
  });
}

/** The clients with the most devices first, as many as the chart ranks. */
export function topClients(clients: readonly ClientListEntry[]): ClientListEntry[] {
  return clients
    .toSorted((a, b) => b.summary.items - a.summary.items || a.name.localeCompare(b.name))
    .slice(0, OVERVIEW_TOP_CLIENTS);
}

export interface Gap {
  readonly kind: AttentionGap;
  readonly icon: IconName;
  readonly count: number;
  readonly text: string;
}

/** Where each gap's list sits on the attention page. */
export const GAP_ANCHORS: Readonly<Record<AttentionGap, string>> = {
  devicesWithoutIp: 'devices-without-ip',
  warrantyEndingSoon: 'warranty-ending-soon',
  pastSupportEnd: 'past-support-end',
  dropsWithoutFarEnd: 'runs-without-far-end',
  dropsWithoutLength: 'runs-without-length',
  propertiesWithoutAddress: 'properties-without-address',
  propertiesUnplaced: 'addresses-unplaced',
  dropsNeverTested: 'runs-never-tested',
  dropsFailedTest: 'runs-failed-test',
  dropsMarginalTest: 'runs-marginal-test',
  duplicateIps: 'duplicate-ip-addresses',
  devicesOutOfSubnet: 'addresses-outside-their-subnet',
  portsOnUnknownVlans: 'vlans-not-in-the-table',
  recordsExpiringSoon: 'records-expiring-soon',
  recordsExpired: 'records-expired',
  portsFree: 'ports-free',
  portsLandedNotLinked: 'ports-landed-not-linked',
  portsNeverUsed: 'ports-never-used',
  runsOverLength: 'runs-over-length',
  pathwaysOverCapacity: 'pathways-over-capacity',
  openDeficiencies: 'open-deficiencies',
  dangerFlags: 'danger-flags',
  devicesNotVerified: 'devices-not-verified',
  powerOverCapacity: 'power-over-capacity',
  articlesReviewOverdue: 'articles-review-overdue',
  checklistsOverdue: 'checklists-overdue',
  backupsFailed: 'backups-failed',
};

/** The attention page, opened at one gap's list. */
export function gapHref(kind: AttentionGap): string {
  return `/attention#${GAP_ANCHORS[kind]}`;
}

/** What is still missing a detail, only the kinds with any; empty when nothing is. */
export function gapLines(overview: Overview): Gap[] {
  const { gaps } = overview;
  const lines: Gap[] = [
    {
      kind: 'devicesWithoutIp',
      icon: 'device',
      count: gaps.devicesWithoutIp,
      text: `${plural(gaps.devicesWithoutIp, 'network device', 'network devices')} without an IP address`,
    },
    {
      kind: 'warrantyEndingSoon',
      icon: 'shield',
      count: gaps.warrantyEndingSoon,
      text: `${plural(gaps.warrantyEndingSoon, 'warranty', 'warranties')} ending within ${String(ATTENTION_WARRANTY_DAYS)} days or ended`,
    },
    {
      kind: 'pastSupportEnd',
      icon: 'clock',
      count: gaps.pastSupportEnd,
      text: `${plural(gaps.pastSupportEnd, 'device', 'devices')} past end of support`,
    },
    {
      kind: 'dropsWithoutFarEnd',
      icon: 'cable',
      count: gaps.dropsWithoutFarEnd,
      text: `${plural(gaps.dropsWithoutFarEnd, 'active run', 'active runs')} with no far end`,
    },
    {
      kind: 'dropsWithoutLength',
      icon: 'layers',
      count: overview.dropsWithoutLength,
      text: `${plural(overview.dropsWithoutLength, 'run', 'runs')} without a length`,
    },
    {
      kind: 'propertiesWithoutAddress',
      icon: 'building',
      count: gaps.propertiesWithoutAddress,
      text: `${plural(gaps.propertiesWithoutAddress, 'property', 'properties')} without an address`,
    },
    {
      kind: 'propertiesUnplaced',
      icon: 'map-pin',
      count: gaps.propertiesUnplaced,
      text: `${plural(gaps.propertiesUnplaced, 'address', 'addresses')} the map could not place`,
    },
    {
      kind: 'dropsNeverTested',
      icon: 'cable',
      count: gaps.dropsNeverTested,
      text: `${plural(gaps.dropsNeverTested, 'active run', 'active runs')} never tested`,
    },
    {
      kind: 'dropsFailedTest',
      icon: 'cable',
      count: gaps.dropsFailedTest,
      text: `${plural(gaps.dropsFailedTest, 'run', 'runs')} failed the last test`,
    },
    {
      kind: 'dropsMarginalTest',
      icon: 'cable',
      count: gaps.dropsMarginalTest,
      text: `${plural(gaps.dropsMarginalTest, 'run', 'runs')} marginal on the last test`,
    },
    {
      kind: 'duplicateIps',
      icon: 'globe',
      count: gaps.duplicateIps,
      text: `${plural(gaps.duplicateIps, 'device shares', 'devices share')} an IP address`,
    },
    {
      kind: 'devicesOutOfSubnet',
      icon: 'globe',
      count: gaps.devicesOutOfSubnet,
      text: `${plural(gaps.devicesOutOfSubnet, 'device is', 'devices are')} on an address outside every subnet`,
    },
    {
      kind: 'portsOnUnknownVlans',
      icon: 'switch',
      count: gaps.portsOnUnknownVlans,
      text: `${plural(gaps.portsOnUnknownVlans, 'device carries', 'devices carry')} a VLAN not in the table`,
    },
    {
      kind: 'recordsExpiringSoon',
      icon: 'clock',
      count: gaps.recordsExpiringSoon,
      text: `${plural(gaps.recordsExpiringSoon, 'record', 'records')} expiring within ${String(ATTENTION_RECORD_DAYS)} days`,
    },
    {
      kind: 'recordsExpired',
      icon: 'file-text',
      count: gaps.recordsExpired,
      text: `${plural(gaps.recordsExpired, 'record', 'records')} already expired`,
    },
    {
      kind: 'portsLandedNotLinked',
      icon: 'switch',
      count: gaps.portsLandedNotLinked,
      text: `${plural(gaps.portsLandedNotLinked, 'port', 'ports')} with a run landed but nothing linked`,
    },
    {
      kind: 'portsNeverUsed',
      icon: 'switch',
      count: gaps.portsNeverUsed,
      text: `${plural(gaps.portsNeverUsed, 'port', 'ports')} never used`,
    },
    {
      kind: 'runsOverLength',
      icon: 'cable',
      count: gaps.runsOverLength,
      text: `${plural(gaps.runsOverLength, 'run', 'runs')} longer than the cable allows`,
    },
    {
      kind: 'pathwaysOverCapacity',
      icon: 'layers',
      count: gaps.pathwaysOverCapacity,
      text: `${plural(gaps.pathwaysOverCapacity, 'pathway', 'pathways')} over capacity`,
    },
    {
      kind: 'openDeficiencies',
      icon: 'info',
      count: gaps.openDeficiencies,
      text: `${plural(gaps.openDeficiencies, 'device', 'devices')} with an open deficiency`,
    },
    {
      kind: 'dangerFlags',
      icon: 'flag',
      count: gaps.dangerFlags,
      text: `${plural(gaps.dangerFlags, 'danger flag', 'danger flags')} pinned`,
    },
    {
      kind: 'devicesNotVerified',
      icon: 'eye',
      count: gaps.devicesNotVerified,
      text: `${plural(gaps.devicesNotVerified, 'device', 'devices')} not verified in ${String(VERIFY_STALE_MONTHS)} months`,
    },
    {
      kind: 'powerOverCapacity',
      icon: 'power',
      count: gaps.powerOverCapacity,
      text: `${plural(gaps.powerOverCapacity, 'power source', 'power sources')} over capacity`,
    },
    {
      kind: 'articlesReviewOverdue',
      icon: 'file-text',
      count: gaps.articlesReviewOverdue,
      text: `${plural(gaps.articlesReviewOverdue, 'article', 'articles')} past the review date`,
    },
    {
      kind: 'checklistsOverdue',
      icon: 'check',
      count: gaps.checklistsOverdue,
      text: `${plural(gaps.checklistsOverdue, 'checklist', 'checklists')} past the due date`,
    },
    {
      kind: 'backupsFailed',
      icon: 'drive',
      count: gaps.backupsFailed,
      text: `${plural(gaps.backupsFailed, 'backup', 'backups')} failed`,
    },
  ];
  return lines.filter((line) => line.count > 0);
}
