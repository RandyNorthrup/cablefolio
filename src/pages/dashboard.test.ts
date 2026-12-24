// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { ACTIVITY_DAYS } from '../../shared/constants.ts';
import { client, emptyOverview, IDS, overview } from '../test-utils/fixtures.ts';
import {
  activityPoints,
  cableCentre,
  cableNote,
  cableSlices,
  gapHref,
  gapLines,
  gaugeCentre,
  gaugeNote,
  localDay,
  topClients,
  totals,
  typeSlices,
} from './dashboard.ts';

const NOON_3_SEP = Date.UTC(2026, 8, 3, 12);
/** A day's label the way the chart writes it, whatever the test machine's locale and zone. */
const DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

/** A moment `days` before another, by the calendar of the test machine's zone. */
function daysBefore(at: number, days: number): Date {
  const date = new Date(at);
  date.setDate(date.getDate() - days);
  return date;
}

/** A client list entry with this many devices. */
function entry(id: string, name: string, items: number) {
  return {
    ...client,
    id,
    name,
    summary: { properties: 1, residential: 0, rooms: 1, items, drops: 0 },
  };
}

describe('dashboard figures', () => {
  it('tiles the headline counts, business and residential apart', () => {
    expect(totals(overview).map((stat) => `${stat.label} ${stat.value}`)).toEqual([
      'Clients 2',
      'Business 2',
      'Residential 1',
      'Rooms 7',
      'Devices 31',
      'Cable runs 12',
      'Links 9',
      'Photos 4',
    ]);
  });

  it('names the biggest types and gathers the tail, or names them all when few', () => {
    expect(typeSlices(overview).map((slice) => [slice.label, slice.value, slice.rest])).toEqual([
      ['Camera', 12, undefined],
      ['Access point', 6, undefined],
      ['Switch', 4, undefined],
      ['Patch panel', 3, undefined],
      ['Computer', 2, undefined],
      ['3 other types', 4, true],
    ]);
    expect(cableSlices(overview)).toEqual([
      { label: 'Cat6', value: 9 },
      { label: 'Fiber, single-mode (OS2)', value: 3 },
    ]);
    expect(typeSlices(emptyOverview)).toEqual([]);
  });

  it('puts the cable length in the middle when any is known, else the cable runs', () => {
    expect(cableCentre(overview)).toEqual({ value: '640 ft', label: 'of cable' });
    expect(cableCentre({ ...overview, cableFeet: 0, cableMeters: 12.34 })).toEqual({
      value: '12.3 m',
      label: 'of cable',
    });
    expect(cableCentre({ ...overview, cableFeet: 0 })).toEqual({
      value: '12',
      label: 'cable runs',
    });
    expect(cableNote(overview)).toBe('10 active · 2 spare · 3 without a length');
    expect(cableNote({ ...overview, spareDrops: 0, dropsWithoutLength: 0 })).toBe('12 active');
    expect(cableNote(emptyOverview)).toBe('');
  });

  it('reads a gauge as a share, or as nothing declared', () => {
    expect(gaugeCentre({ capacity: 72, used: 37 }, 'ports')).toEqual({
      value: '51%',
      label: 'in use',
    });
    expect(gaugeCentre({ capacity: 0, used: 0 }, 'ports')).toEqual({ value: '0', label: 'ports' });
    // Watts drawn with no budget declared: the draw is still a figure worth showing.
    expect(gaugeCentre({ capacity: 0, used: 45 }, 'W')).toEqual({ value: '45', label: 'W' });
    expect(gaugeCentre(overview.poeWatts, 'W')).toEqual({ value: '25%', label: 'in use' });
    expect(gaugeNote({ capacity: 72, used: 37 }, 'ports carry a link')).toBe(
      '37 of 72 ports carry a link',
    );
    expect(gaugeNote({ capacity: 0, used: 0 }, 'ports carry a link')).toBe('');
  });

  it('fills every local day of the stretch, ending today, with the changes it had', () => {
    const points = activityPoints(overview, NOON_3_SEP);
    expect(points).toHaveLength(ACTIVITY_DAYS);
    expect(points[0]?.key).toBe(localDay(daysBefore(NOON_3_SEP, ACTIVITY_DAYS - 1)));
    expect(points.at(-1)?.key).toBe(localDay(new Date(NOON_3_SEP)));
    // The half hours (noon UTC) land in the local day they fall in, added up per day.
    const first = new Date('2026-09-01T12:00:00Z');
    const second = new Date('2026-09-02T12:30:00Z');
    expect(points.filter((point) => point.value > 0)).toEqual([
      { key: localDay(first), label: DAY.format(first), value: 4 },
      { key: localDay(second), label: DAY.format(second), value: 9 },
    ]);
    // Two half hours of one day add up; a day is 'YYYY-MM-DD' with zeros kept.
    const twice = activityPoints(
      {
        ...overview,
        activity: [
          { slot: '2026-09-02T12:00', changes: 1 },
          { slot: '2026-09-02T12:30', changes: 2 },
        ],
      },
      NOON_3_SEP,
    );
    expect(twice.find((point) => point.key === localDay(second))?.value).toBe(3);
    expect(localDay(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('links each gap to its list on the attention page', () => {
    expect(gapHref('devicesWithoutIp')).toBe('/attention#devices-without-ip');
    expect(gapHref('pastSupportEnd')).toBe('/attention#past-support-end');
    expect(gapLines(overview).map((gap) => gap.kind)).toEqual([
      'devicesWithoutIp',
      'warrantyEndingSoon',
      'dropsWithoutFarEnd',
      'dropsWithoutLength',
      'propertiesUnplaced',
      'dropsNeverTested',
      'dropsFailedTest',
      'duplicateIps',
      'portsOnUnknownVlans',
      'recordsExpiringSoon',
      'recordsExpired',
    ]);
    expect(gapHref('dropsFailedTest')).toBe('/attention#runs-failed-test');
    expect(gapHref('duplicateIps')).toBe('/attention#duplicate-ip-addresses');
    expect(gapHref('portsOnUnknownVlans')).toBe('/attention#vlans-not-in-the-table');
  });

  it('ranks the clients by devices, ties by name, as many as the chart shows', () => {
    const many = Array.from({ length: 10 }, (_, index) =>
      entry(`${IDS.client}-${String(index)}`, `Client ${String(index)}`, index),
    );
    const ranked = topClients([...many, entry(IDS.owner, 'Acme', 9)]);
    expect(ranked).toHaveLength(8);
    expect(ranked.slice(0, 3).map((row) => row.name)).toEqual(['Acme', 'Client 9', 'Client 8']);
  });

  it('lists only the gaps there are, singular or plural', () => {
    expect(gapLines(overview).map((gap) => gap.text)).toEqual([
      '5 network devices without an IP address',
      '2 warranties ending within 90 days or ended',
      '1 active run with no far end',
      '3 runs without a length',
      '1 address the map could not place',
      '2 active runs never tested',
      '1 run failed the last test',
      '2 devices share an IP address',
      '1 device carries a VLAN not in the table',
      '1 record expiring within 90 days',
      '1 record already expired',
    ]);
    expect(
      gapLines({
        ...emptyOverview,
        dropsWithoutLength: 1,
        gaps: {
          ...emptyOverview.gaps,
          devicesWithoutIp: 1,
          warrantyEndingSoon: 1,
          pastSupportEnd: 3,
          propertiesWithoutAddress: 2,
          dropsNeverTested: 1,
          dropsFailedTest: 2,
          duplicateIps: 1,
          portsOnUnknownVlans: 3,
        },
      }).map((gap) => gap.text),
    ).toEqual([
      '1 network device without an IP address',
      '1 warranty ending within 90 days or ended',
      '3 devices past end of support',
      '1 run without a length',
      '2 properties without an address',
      '1 active run never tested',
      '2 runs failed the last test',
      '1 device shares an IP address',
      '3 devices carry a VLAN not in the table',
    ]);
    expect(gapLines(emptyOverview)).toEqual([]);
  });

  it('lists the unused-ports gaps worth closing, and links them', () => {
    const lines = gapLines({
      ...emptyOverview,
      gaps: { ...emptyOverview.gaps, portsLandedNotLinked: 2, portsNeverUsed: 5 },
    });
    expect(lines.map((gap) => gap.kind)).toEqual(['portsLandedNotLinked', 'portsNeverUsed']);
    expect(lines.map((gap) => gap.text)).toEqual([
      '2 ports with a run landed but nothing linked',
      '5 ports never used',
    ]);
    expect(gapHref('portsFree')).toBe('/attention#ports-free');
    expect(gapHref('portsNeverUsed')).toBe('/attention#ports-never-used');
  });

  it('counts the articles past their review date, and links them', () => {
    const lines = gapLines({
      ...emptyOverview,
      gaps: { ...emptyOverview.gaps, articlesReviewOverdue: 1 },
    });
    expect(lines.map((gap) => gap.text)).toEqual(['1 article past the review date']);
    expect(gapHref('articlesReviewOverdue')).toBe('/attention#articles-review-overdue');
    expect(
      gapLines({ ...emptyOverview, gaps: { ...emptyOverview.gaps, articlesReviewOverdue: 3 } })[0]
        ?.text,
    ).toBe('3 articles past the review date');
  });
});
